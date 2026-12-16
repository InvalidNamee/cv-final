import type { Stage } from '../../core/schema/pipeline'
import { DEEP_MODEL_SPECS, preprocessingPort } from '../../operations/backend/classification'
import {
  buildDeepModelAlgorithm,
  convReluCode,
  gradCamClassifyDescription,
  stageFromMicroSpecs,
  type MicroNodeSpec,
} from './shared'

const vggSpec = DEEP_MODEL_SPECS.find(spec => spec.id === 'vgg16')!

interface VggBlockSpec {
  block: number
  inCh: number
  outCh: number
  layers: number
  spatial: number
  defaultCollapsed: boolean
}

const VGG_BLOCKS: readonly VggBlockSpec[] = [
  { block: 1, inCh: 3, outCh: 64, layers: 2, spatial: 224, defaultCollapsed: false },
  { block: 2, inCh: 64, outCh: 128, layers: 2, spatial: 112, defaultCollapsed: true },
  { block: 3, inCh: 128, outCh: 256, layers: 3, spatial: 56, defaultCollapsed: true },
  { block: 4, inCh: 256, outCh: 512, layers: 3, spatial: 28, defaultCollapsed: true },
  { block: 5, inCh: 512, outCh: 512, layers: 3, spatial: 14, defaultCollapsed: false },
]

function buildBlockSpecs(spec: VggBlockSpec, upstreamDataId: string): MicroNodeSpec[] {
  const nodes: MicroNodeSpec[] = []
  let prevId = upstreamDataId
  let prevPort = spec.block === 1 ? preprocessingPort.id : 'in'
  for (let sub = 1; sub <= spec.layers; sub++) {
    const chIn = sub === 1 ? spec.inCh : spec.outCh
    const eqRf = 1 + 2 * sub
    const opId = `vgg-b${spec.block}-c${sub}`
    const dataId = `vgg-b${spec.block}-c${sub}-feat`
    nodes.push({
      opId,
      dataId,
      dataLabel: `Conv${spec.block}_${sub} (${spec.outCh}×${spec.spatial}×${spec.spatial})`,
      opLabel: `Conv${spec.block}_${sub} · 3×3 (${chIn}→${spec.outCh})`,
      operationId: spec.block === 1 && sub === 1 ? 'deep-micro-from-preprocess' : 'deep-micro-unary',
      detailKey: `conv${spec.block}_${sub}`,
      shape: [spec.outCh, spec.spatial, spec.spatial],
      dataRole: 'conv',
      opRole: 'conv',
      inputs: [{ dataId: prevId, portId: prevPort }],
      description: `Block ${spec.block} 第 ${sub}/${spec.layers} 层 3×3 卷积（stride=1, padding=1）+ ReLU：将通道${chIn === spec.outCh ? `保持 ${spec.outCh}` : `从 ${chIn} 扩至 ${spec.outCh}`}，空间保持 ${spec.spatial}×${spec.spatial}；连续 ${sub} 层 3×3 串联等价于 ${eqRf}×${eqRf} 感受野，却比单层大核更省参数且增加非线性次数。`,
      codeLabel: `VGG Block ${spec.block} · Conv${spec.block}_${sub} (3×3)`,
      codeSource: convReluCode(`conv${spec.block}_${sub}`, chIn, spec.outCh, 3, 1, 1, `(1, ${chIn}, ${spec.spatial}, ${spec.spatial})`, `(1, ${spec.outCh}, ${spec.spatial}, ${spec.spatial})`),
    })
    prevId = dataId
    prevPort = 'in'
  }
  const half = spec.spatial / 2
  const poolOpId = `vgg-b${spec.block}-pool`
  const poolDataId = `vgg-b${spec.block}-pool-feat`
  nodes.push({
    opId: poolOpId,
    dataId: poolDataId,
    dataLabel: `MaxPool${spec.block} (${spec.outCh}×${half}×${half})`,
    opLabel: `MaxPool${spec.block} · 2×2 (stride=2)`,
    operationId: 'deep-micro-unary',
    detailKey: `pool${spec.block}`,
    shape: [spec.outCh, half, half],
    dataRole: 'pool',
    opRole: 'pool',
    inputs: [{ dataId: prevId, portId: 'in' }],
    description: `Block ${spec.block} 末端 2×2 最大池化（stride=2），将空间分辨率从 ${spec.spatial}×${spec.spatial} 减半至 ${half}×${half}（通道 ${spec.outCh}）。`,
    codeLabel: `VGG Block ${spec.block} · MaxPool${spec.block} (2×2)`,
    codeSource: `maxpool${spec.block} = nn.MaxPool2d(kernel_size=2, stride=2, padding=0)
out = maxpool${spec.block}(x)  # (1, ${spec.outCh}, ${spec.spatial}, ${spec.spatial}) -> (1, ${spec.outCh}, ${half}, ${half})`,
  })
  return nodes
}

const blockSpecsList = VGG_BLOCKS.map((block, index) => {
  const upstream = index === 0 ? preprocessingPort.id : `vgg-b${index}-pool-feat`
  return { block, specs: buildBlockSpecs(block, upstream), upstream }
})

const allMicroSpecs = blockSpecsList.flatMap(entry => entry.specs)
const stages: Stage[] = blockSpecsList.map(({ block, specs, upstream }) => {
  const half = block.spatial / 2
  const eqRf = 1 + 2 * block.layers
  return stageFromMicroSpecs(
    `vgg-block-${block.block}`,
    `Block ${block.block} · ${block.layers}×(3×3) (${block.inCh}→${block.outCh})`,
    `串接 ${block.layers} 层 3×3 卷积等价 ${eqRf}×${eqRf} 感受野，再经 2×2 池化下采样至 ${block.outCh}×${half}×${half}。`,
    block.defaultCollapsed,
    block.defaultCollapsed ? '#4f46e5' : '#0f766e',
    upstream,
    specs,
    [specs[0].dataId, specs[specs.length - 1].dataId],
  )
})

export const vgg16Algorithm = buildDeepModelAlgorithm({
  spec: vggSpec,
  description: '完整 16 层权重架构（Block 1–5 共 13 层纯 3×3 卷积 + 5 次 2×2 最大池化 + 3 层全连接），以小核串联替代单层大核。',
  microSpecs: allMicroSpecs,
  stages,
  globalFeatureLabel: '全局展平特征 (avgpool 7×7 · 25088)',
  globalDim: 25088,
  globalPoolNode: {
    id: 'global-pool',
    operationId: 'deep-global-pool',
    label: '自适应池化 7×7 · Flatten(25088)',
    presentationOverrides: {
      description: '通过 AdaptiveAvgPool2d((7, 7)) 汇总 Block 5 输出为 512×7×7 空间网格，随后展平为 25088 维长向量送入 3 层 4096 宽全连接头。',
      formulas: [{ label: '自适应池化展平', latex: '\\mathbb{R}^{1\\times 512\\times 7\\times 7} \\xrightarrow{\\mathrm{Flatten}} \\mathbb{R}^{1\\times 25088}' }],
      codeTemplates: [{
        label: 'AdaptiveAvgPool2d((7, 7)) + Flatten',
        language: 'python',
        source: `avgpool = nn.AdaptiveAvgPool2d((7, 7))
pooled = avgpool(x)             # (1, 512, 7, 7)
feat = torch.flatten(pooled, 1) # -> (1, 25088)`,
      }],
    },
  },
  classifyHeadNode: {
    id: 'classify-head',
    operationId: 'deep-classify-head',
    label: '3 层 FC (25088→4096→4096→1000) · Softmax & Grad-CAM',
    presentationOverrides: {
      description: gradCamClassifyDescription(
        'VGG-16 全连接分类头依次通过 Linear(25088, 4096)+ReLU+Dropout(0.5) → Linear(4096, 4096)+ReLU+Dropout(0.5) → Linear(4096, 1000)，由 Softmax 转为 ImageNet-1K 概率（这也是 VGG-16 参数高达 1.38 亿的主要原因）。',
        'Conv5_3（features.28，14×14×512）',
      ),
      formulas: [
        { label: 'Softmax 概率', latex: 'p_i = \\frac{e^{z_i}}{\\sum_{j=1}^{1000} e^{z_j}}' },
        { label: 'Grad-CAM (Conv5_3)', latex: 'L^c = \\mathrm{ReLU}\\Big(\\sum_k \\alpha_k^c A^k\\Big),\\quad \\alpha_k^c = \\frac{1}{196}\\sum_{i=1}^{14}\\sum_{j=1}^{14}\\frac{\\partial y^c}{\\partial A_{ij}^k}' },
      ],
      codeTemplates: [{
        label: '3-Layer FC Classifier + Softmax + Grad-CAM',
        language: 'python',
        source: `classifier = nn.Sequential(
    nn.Linear(512 * 7 * 7, 4096),
    nn.ReLU(inplace=True),
    nn.Dropout(p=0.5),
    nn.Linear(4096, 4096),
    nn.ReLU(inplace=True),
    nn.Dropout(p=0.5),
    nn.Linear(4096, 1000),
)
logits = classifier(feat)       # (1, 25088) -> (1, 1000)
probs, indices = logits[0].softmax(dim=0).topk(topK)

# 以 targetClassIndex（默认首选类）对 Conv5_3 特征图求 Grad-CAM
target = indices[0] if targetClassIndex < 0 else targetClassIndex
grads = torch.autograd.grad(logits[0, target], feat_conv5_3)[0]
weights = grads.mean(dim=(2, 3), keepdim=True)
cam = torch.relu((weights * feat_conv5_3).sum(dim=1))`,
      }],
    },
  },
})
