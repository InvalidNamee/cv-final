import type { Stage } from '../../core/schema/pipeline'
import { DEEP_MODEL_SPECS, preprocessingPort } from '../../operations/backend/classification'
import {
  buildDeepModelAlgorithm,
  convBnReluCode,
  gradCamClassifyDescription,
  stageFromMicroSpecs,
  type MicroNodeSpec,
} from './shared'

const resnetSpec = DEEP_MODEL_SPECS.find(spec => spec.id === 'resnet18')!

interface BasicBlockSpec {
  stage: number
  block: number
  inCh: number
  outCh: number
  inSpatial: number
  outSpatial: number
  stride: 1 | 2
  projection: boolean
  defaultCollapsed: boolean
}

const RESNET_BLOCKS: readonly BasicBlockSpec[] = [
  { stage: 1, block: 0, inCh: 64, outCh: 64, inSpatial: 56, outSpatial: 56, stride: 1, projection: false, defaultCollapsed: true },
  { stage: 1, block: 1, inCh: 64, outCh: 64, inSpatial: 56, outSpatial: 56, stride: 1, projection: false, defaultCollapsed: true },
  { stage: 2, block: 0, inCh: 64, outCh: 128, inSpatial: 56, outSpatial: 28, stride: 2, projection: true, defaultCollapsed: false },
  { stage: 2, block: 1, inCh: 128, outCh: 128, inSpatial: 28, outSpatial: 28, stride: 1, projection: false, defaultCollapsed: true },
  { stage: 3, block: 0, inCh: 128, outCh: 256, inSpatial: 28, outSpatial: 14, stride: 2, projection: true, defaultCollapsed: true },
  { stage: 3, block: 1, inCh: 256, outCh: 256, inSpatial: 14, outSpatial: 14, stride: 1, projection: false, defaultCollapsed: true },
  { stage: 4, block: 0, inCh: 256, outCh: 512, inSpatial: 14, outSpatial: 7, stride: 2, projection: true, defaultCollapsed: true },
  { stage: 4, block: 1, inCh: 512, outCh: 512, inSpatial: 7, outSpatial: 7, stride: 1, projection: false, defaultCollapsed: false },
]

const stemSpecs: readonly MicroNodeSpec[] = [
  {
    opId: 'res-stem-conv1', dataId: 'res-stem-conv1-feat', dataLabel: 'Conv1+BN1 特征 (64×112×112)',
    opLabel: 'Stem Conv1 · 7×7 (stride=2)', operationId: 'deep-micro-from-preprocess', detailKey: 'stem_conv1',
    shape: [64, 112, 112], dataRole: 'conv', opRole: 'conv',
    inputs: [{ dataId: preprocessingPort.id, portId: preprocessingPort.id }],
    description: '7×7 卷积（stride=2, padding=3）接 BatchNorm2d 与 ReLU，将 3×224×224 输入转为 64×112×112 浅层特征响应。',
    codeLabel: 'ResNet Stem Conv1 (7×7 + BN + ReLU)',
    codeSource: convBnReluCode('stem_conv1', 3, 64, 7, 2, 3, '(1, 3, 224, 224)', '(1, 64, 112, 112)'),
  },
  {
    opId: 'res-stem-maxpool', dataId: 'res-stem-maxpool-feat', dataLabel: 'MaxPool 特征 (64×56×56)',
    opLabel: 'Stem MaxPool · 3×3 (stride=2)', operationId: 'deep-micro-unary', detailKey: 'stem_maxpool',
    shape: [64, 56, 56], dataRole: 'pool', opRole: 'pool',
    inputs: [{ dataId: 'res-stem-conv1-feat', portId: 'in' }],
    description: '3×3 最大池化（stride=2, padding=1）压缩空间至 56×56（64 通道），送入四组残差阶段共 8 个 BasicBlock。',
    codeLabel: 'ResNet Stem MaxPool (3×3, s=2)',
    codeSource: `maxpool = nn.MaxPool2d(kernel_size=3, stride=2, padding=1)
out = maxpool(x)  # (1, 64, 112, 112) -> (1, 64, 56, 56)`,
  },
]

function buildBasicBlock(
  spec: BasicBlockSpec,
  upstreamDataId: string,
  upstreamDetailKey: string,
): { specs: MicroNodeSpec[]; stage: Stage } {
  const tag = `l${spec.stage}-b${spec.block}`
  const dKey = `l${spec.stage}_b${spec.block}`
  const name = `Layer ${spec.stage}.${spec.block}`
  const inShape = `(1, ${spec.inCh}, ${spec.inSpatial}, ${spec.inSpatial})`
  const midShape = `(1, ${spec.outCh}, ${spec.outSpatial}, ${spec.outSpatial})`

  const conv1: MicroNodeSpec = {
    opId: `${tag}-conv1`, dataId: `${tag}-conv1-feat`, dataLabel: `${name} Conv1+BN1 (${spec.outCh}×${spec.outSpatial}×${spec.outSpatial})`,
    opLabel: `${name} · Conv1 3×3${spec.stride === 2 ? ' (s=2)' : ''}`,
    operationId: 'deep-micro-unary', detailKey: `${dKey}_conv1`,
    shape: [spec.outCh, spec.outSpatial, spec.outSpatial], dataRole: 'conv', opRole: 'conv',
    inputs: [{ dataId: upstreamDataId, portId: 'in' }],
    description: `${name} 主路径第一层 3×3 卷积（stride=${spec.stride}, padding=1）+ BN + ReLU，将张量由 ${spec.inCh}×${spec.inSpatial}×${spec.inSpatial} 变换至 ${spec.outCh}×${spec.outSpatial}×${spec.outSpatial}。`,
    codeLabel: `${name} · Conv1 + BN1`,
    codeSource: convBnReluCode('conv1_block', spec.inCh, spec.outCh, 3, spec.stride, 1, inShape, midShape),
  }

  const conv2: MicroNodeSpec = {
    opId: `${tag}-conv2`, dataId: `${tag}-conv2-feat`, dataLabel: `${name} 主路径残差 F(x)`,
    opLabel: `${name} · Conv2+BN2 F(x)`,
    operationId: 'deep-micro-unary', detailKey: `${dKey}_conv2`,
    shape: [spec.outCh, spec.outSpatial, spec.outSpatial], dataRole: 'conv', opRole: 'conv',
    inputs: [{ dataId: conv1.dataId, portId: 'in' }],
    description: `主路径第二层 3×3 卷积（stride=1, padding=1）+ BN（加合前先不激活），输出纯残差修正量 F(x)（${spec.outCh}×${spec.outSpatial}×${spec.outSpatial}）。`,
    codeLabel: `${name} · Residual Mapping F(x)`,
    codeSource: convBnReluCode('conv2_block', spec.outCh, spec.outCh, 3, 1, 1, midShape, midShape, { omitAct: true }),
  }

  const shortcut: MicroNodeSpec = spec.projection
    ? {
        opId: `${tag}-shortcut`, dataId: `${tag}-shortcut-feat`, dataLabel: `${name} 投影捷径 (1×1, s=2)`,
        opLabel: `${name} · 1×1 Downsample 捷径`,
        operationId: 'deep-micro-unary', detailKey: `${dKey}_downsample`,
        shape: [spec.outCh, spec.outSpatial, spec.outSpatial], dataRole: 'shortcut', opRole: 'conv',
        inputs: [{ dataId: upstreamDataId, portId: 'in' }],
        description: `由于通道与空间尺寸同时变化（${spec.inCh}×${spec.inSpatial} → ${spec.outCh}×${spec.outSpatial}），跳跃支路采用 1×1 卷积（stride=2）+ BN 对齐维度，使恒等信息跨层直达合流点。`,
        codeLabel: `${name} · 1×1 Projection Shortcut`,
        codeSource: convBnReluCode('downsample', spec.inCh, spec.outCh, 1, 2, 0, inShape, midShape, { omitAct: true }),
      }
    : {
        opId: `${tag}-shortcut`, dataId: `${tag}-shortcut-feat`, dataLabel: `${name} 恒等捷径 x`,
        opLabel: `${name} · Identity 恒等捷径`,
        operationId: 'deep-micro-unary', detailKey: upstreamDetailKey,
        shape: [spec.outCh, spec.outSpatial, spec.outSpatial], dataRole: 'shortcut', opRole: 'op',
        inputs: [{ dataId: upstreamDataId, portId: 'in' }],
        description: `输入与输出同维（${spec.outCh}×${spec.outSpatial}×${spec.outSpatial}），跳跃支路直接恒等前传 x，与残差 F(x) 共同形成无衰减梯度高速通路。`,
        codeLabel: `${name} · Identity Shortcut`,
        codeSource: `shortcut = x  # Identity Skip Connection, shape=${midShape}`,
      }

  const merge: MicroNodeSpec = {
    opId: `${tag}-add`, dataId: `${tag}-out-feat`, dataLabel: `${name} 残差输出 F(x)+x`,
    opLabel: `${name} · Add + ReLU`,
    operationId: 'deep-micro-merge-2', detailKey: `${dKey}_out`,
    shape: [spec.outCh, spec.outSpatial, spec.outSpatial], dataRole: 'merge', opRole: 'add',
    inputs: [{ dataId: conv2.dataId, portId: 'a' }, { dataId: shortcut.dataId, portId: 'b' }],
    description: `将主路径残差 F(x) 与${spec.projection ? '1×1 投影捷径 downsample(x)' : '恒等捷径 x'} 逐元素相加并执行 ReLU 激活，缓解深层网络梯度退化。`,
    formula: { label: '残差跳跃加合', latex: spec.projection ? 'y = \\mathrm{ReLU}\\big(\\mathcal{F}(x) + W_s x\\big)' : 'y = \\mathrm{ReLU}\\big(\\mathcal{F}(x) + x\\big)' },
    codeLabel: `${name} · Residual Add + ReLU`,
    codeSource: `out = torch.relu(fx + shortcut)  # ${midShape}`,
  }

  const specs = [conv1, conv2, shortcut, merge]
  const stage = stageFromMicroSpecs(
    `resnet-${tag}`,
    `${name} · ${spec.projection ? '1×1 投影残差块' : '恒等残差块'} (${spec.inCh}→${spec.outCh})`,
    `${spec.projection ? '通道升维并下采样（1×1 stride=2 投影捷径 ∥ 主路径）' : '同维恒等残差块（Identity 捷径 ∥ 主路径）'}，输出 ${spec.outCh}×${spec.outSpatial}×${spec.outSpatial}。`,
    spec.defaultCollapsed,
    spec.defaultCollapsed ? '#4f46e5' : '#0f766e',
    upstreamDataId,
    specs,
    [conv2.dataId, shortcut.dataId, merge.dataId],
  )
  return { specs, stage }
}

let prevData = 'res-stem-maxpool-feat'
let prevDetail = 'stem_maxpool'
const blockResults = RESNET_BLOCKS.map(spec => {
  const built = buildBasicBlock(spec, prevData, prevDetail)
  prevData = built.specs[built.specs.length - 1].dataId
  prevDetail = `l${spec.stage}_b${spec.block}_out`
  return built
})

const stemStage = stageFromMicroSpecs(
  'resnet-stem',
  'Stem 浅层主干 (224→56)',
  '7×7 步长 2 卷积与 3×3 最大池化快速下采样至 64×56×56。',
  false,
  '#2563eb',
  preprocessingPort.id,
  stemSpecs,
  ['res-stem-conv1-feat', 'res-stem-maxpool-feat'],
)

export const resnet18Algorithm = buildDeepModelAlgorithm({
  spec: resnetSpec,
  description: '完整 18 层残差架构（Stem + 4 阶段共 8 个双分支 BasicBlock + 全局平均池化），忠实区分 5 处恒等捷径与 3 处 1×1 投影下采样捷径。',
  microSpecs: [...stemSpecs, ...blockResults.flatMap(b => b.specs)],
  stages: [stemStage, ...blockResults.map(b => b.stage)],
  globalFeatureLabel: '全局特征 (avgpool · 512)',
  globalDim: 512,
  globalPoolNode: {
    id: 'global-pool',
    operationId: 'deep-global-pool',
    label: '全局平均池化 · AdaptiveAvgPool2d(1×1)',
    presentationOverrides: {
      description: '对 Layer 4.1 输出的 512×7×7 特征图执行全局平均池化 AdaptiveAvgPool2d((1, 1)) 并展平为 512 维语义向量，取代大参数全连接层。',
      formulas: [{ label: '全局平均池化', latex: 'z_c = \\frac{1}{7\\times 7}\\sum_{i=1}^{7}\\sum_{j=1}^{7} A_{c,i,j}' }],
      codeTemplates: [{
        label: 'AdaptiveAvgPool2d((1, 1)) + Flatten',
        language: 'python',
        source: `avgpool = nn.AdaptiveAvgPool2d((1, 1))
pooled = avgpool(x)             # (1, 512, 7, 7) -> (1, 512, 1, 1)
feat = torch.flatten(pooled, 1) # -> (1, 512)`,
      }],
    },
  },
  classifyHeadNode: {
    id: 'classify-head',
    operationId: 'deep-classify-head',
    label: 'Linear(512→1000) · Softmax & Grad-CAM',
    presentationOverrides: {
      description: gradCamClassifyDescription(
        '直接将 512 维全局语义向量经单层全连接 Linear(512, 1000) 映射至 ImageNet-1K 类别得分，经 Softmax 归一化为概率分布。',
        '末层残差块 Layer 4.1（layer4，7×7×512）',
      ),
      formulas: [
        { label: 'Softmax 概率', latex: 'p_i = \\frac{e^{z_i}}{\\sum_{j=1}^{1000} e^{z_j}}' },
        { label: 'Grad-CAM (Layer 4.1)', latex: 'L^c = \\mathrm{ReLU}\\Big(\\sum_k \\alpha_k^c A^k\\Big),\\quad \\alpha_k^c = \\frac{1}{49}\\sum_{i=1}^{7}\\sum_{j=1}^{7}\\frac{\\partial y^c}{\\partial A_{ij}^k}' },
      ],
      codeTemplates: [{
        label: 'Linear(512, 1000) + Softmax + Grad-CAM',
        language: 'python',
        source: `fc = nn.Linear(512, 1000)
logits = fc(feat)               # (1, 512) -> (1, 1000)
probs, indices = logits[0].softmax(dim=0).topk(topK)

# 以 targetClassIndex（默认首选类）对 Layer 4.1 输出特征图求 Grad-CAM
target = indices[0] if targetClassIndex < 0 else targetClassIndex
grads = torch.autograd.grad(logits[0, target], feat_layer4)[0]
weights = grads.mean(dim=(2, 3), keepdim=True)
cam = torch.relu((weights * feat_layer4).sum(dim=1))`,
      }],
    },
  },
})
