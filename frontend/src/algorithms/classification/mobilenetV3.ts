import type { Stage } from '../../core/schema/pipeline'
import { DEEP_MODEL_SPECS, preprocessingPort } from '../../operations/backend/classification'
import {
  buildDeepModelAlgorithm,
  convBnReluCode,
  gradCamClassifyDescription,
  stageFromMicroSpecs,
  type MicroNodeSpec,
} from './shared'

const mobilenetSpec = DEEP_MODEL_SPECS.find(spec => spec.id === 'mobilenet_v3_large')!

interface BneckSpec {
  idx: number
  inCh: number
  expCh: number
  outCh: number
  k: 3 | 5
  s: 1 | 2
  inSpatial: number
  outSpatial: number
  act: 'ReLU' | 'Hardswish'
  seHidden?: number
  residual: boolean
  noExpand?: boolean
  defaultCollapsed: boolean
}

const BNECKS: readonly BneckSpec[] = [
  { idx: 1, inCh: 16, expCh: 16, outCh: 16, k: 3, s: 1, inSpatial: 112, outSpatial: 112, act: 'ReLU', residual: true, noExpand: true, defaultCollapsed: true },
  { idx: 2, inCh: 16, expCh: 64, outCh: 24, k: 3, s: 2, inSpatial: 112, outSpatial: 56, act: 'ReLU', residual: false, defaultCollapsed: true },
  { idx: 3, inCh: 24, expCh: 72, outCh: 24, k: 3, s: 1, inSpatial: 56, outSpatial: 56, act: 'ReLU', residual: true, defaultCollapsed: true },
  { idx: 4, inCh: 24, expCh: 72, outCh: 40, k: 5, s: 2, inSpatial: 56, outSpatial: 28, act: 'ReLU', seHidden: 24, residual: false, defaultCollapsed: true },
  { idx: 5, inCh: 40, expCh: 120, outCh: 40, k: 5, s: 1, inSpatial: 28, outSpatial: 28, act: 'ReLU', seHidden: 32, residual: true, defaultCollapsed: false },
  { idx: 6, inCh: 40, expCh: 120, outCh: 40, k: 5, s: 1, inSpatial: 28, outSpatial: 28, act: 'ReLU', seHidden: 32, residual: true, defaultCollapsed: true },
  { idx: 7, inCh: 40, expCh: 240, outCh: 80, k: 3, s: 2, inSpatial: 28, outSpatial: 14, act: 'Hardswish', residual: false, defaultCollapsed: true },
  { idx: 8, inCh: 80, expCh: 200, outCh: 80, k: 3, s: 1, inSpatial: 14, outSpatial: 14, act: 'Hardswish', residual: true, defaultCollapsed: true },
  { idx: 9, inCh: 80, expCh: 184, outCh: 80, k: 3, s: 1, inSpatial: 14, outSpatial: 14, act: 'Hardswish', residual: true, defaultCollapsed: true },
  { idx: 10, inCh: 80, expCh: 184, outCh: 80, k: 3, s: 1, inSpatial: 14, outSpatial: 14, act: 'Hardswish', residual: true, defaultCollapsed: true },
  { idx: 11, inCh: 80, expCh: 480, outCh: 112, k: 3, s: 1, inSpatial: 14, outSpatial: 14, act: 'Hardswish', seHidden: 120, residual: false, defaultCollapsed: true },
  { idx: 12, inCh: 112, expCh: 672, outCh: 112, k: 3, s: 1, inSpatial: 14, outSpatial: 14, act: 'Hardswish', seHidden: 168, residual: true, defaultCollapsed: true },
  { idx: 13, inCh: 112, expCh: 672, outCh: 160, k: 5, s: 2, inSpatial: 14, outSpatial: 7, act: 'Hardswish', seHidden: 168, residual: false, defaultCollapsed: true },
  { idx: 14, inCh: 160, expCh: 960, outCh: 160, k: 5, s: 1, inSpatial: 7, outSpatial: 7, act: 'Hardswish', seHidden: 240, residual: true, defaultCollapsed: true },
  { idx: 15, inCh: 160, expCh: 960, outCh: 160, k: 5, s: 1, inSpatial: 7, outSpatial: 7, act: 'Hardswish', seHidden: 240, residual: true, defaultCollapsed: false },
]

const stemNode: MicroNodeSpec = {
  opId: 'mb-stem', dataId: 'mb-stem-feat', dataLabel: 'Stem 卷积特征 (16×112×112)',
  opLabel: 'Stem · 3×3 (3→16, Hardswish)', operationId: 'deep-micro-from-preprocess', detailKey: 'stem',
  shape: [16, 112, 112], dataRole: 'conv', opRole: 'conv',
  inputs: [{ dataId: preprocessingPort.id, portId: preprocessingPort.id }],
  description: '入口 3×3 卷积（stride=2, padding=1）+ BN + Hardswish 将输入由 3×224×224 下采样至 16×112×112，作为 15 级 InvertedResidual 瓶颈主干的起点。',
  codeLabel: 'MobileNetV3 Stem (3×3 + BN + Hardswish)',
  codeSource: convBnReluCode('stem_conv', 3, 16, 3, 2, 1, '(1, 3, 224, 224)', '(1, 16, 112, 112)', { act: 'nn.Hardswish(inplace=True)' }),
}

function buildBneckStage(spec: BneckSpec, upstreamDataId: string, upstreamDetailKey: string): { specs: MicroNodeSpec[]; stage: Stage } {
  const tag = `mb-b${spec.idx}`
  const dKey = `bneck${spec.idx}`
  const actCls = `nn.${spec.act}(inplace=True)`
  const inShape = `(1, ${spec.inCh}, ${spec.inSpatial}, ${spec.inSpatial})`
  const expShape = `(1, ${spec.expCh}, ${spec.inSpatial}, ${spec.inSpatial})`
  const dwShape = `(1, ${spec.expCh}, ${spec.outSpatial}, ${spec.outSpatial})`
  const outShape = `(1, ${spec.outCh}, ${spec.outSpatial}, ${spec.outSpatial})`
  const pad = Math.floor(spec.k / 2)
  const nodes: MicroNodeSpec[] = []

  let curDataId = upstreamDataId
  if (!spec.noExpand) {
    const exp: MicroNodeSpec = {
      opId: `${tag}-expand`, dataId: `${tag}-expand-feat`, dataLabel: `Bneck ${spec.idx} 1×1 升维 (${spec.expCh})`,
      opLabel: `Bneck ${spec.idx} · 1×1 Expand (${spec.inCh}→${spec.expCh})`,
      operationId: 'deep-micro-unary', detailKey: `${dKey}_expand`,
      shape: [spec.expCh, spec.inSpatial, spec.inSpatial], dataRole: 'conv', opRole: 'conv',
      inputs: [{ dataId: curDataId, portId: 'in' }],
      description: `倒残差升维：使用 1×1 逐点卷积 + BN + ${spec.act} 将低维通道从 ${spec.inCh} 扩张至 ${spec.expCh}，为紧接的轻量深度卷积展开表达空间。`,
      codeLabel: `Bneck ${spec.idx} · 1×1 Expand`,
      codeSource: convBnReluCode('expand', spec.inCh, spec.expCh, 1, 1, 0, inShape, expShape, { act: actCls }),
    }
    nodes.push(exp)
    curDataId = exp.dataId
  }

  const dw: MicroNodeSpec = {
    opId: `${tag}-dwconv`, dataId: `${tag}-dwconv-feat`, dataLabel: `Bneck ${spec.idx} ${spec.k}×${spec.k} DWConv`,
    opLabel: `Bneck ${spec.idx} · ${spec.k}×${spec.k} DWConv${spec.s === 2 ? ' (s=2)' : ''}`,
    operationId: 'deep-micro-unary', detailKey: `${dKey}_dwconv`,
    shape: [spec.expCh, spec.outSpatial, spec.outSpatial], dataRole: 'conv', opRole: 'conv',
    inputs: [{ dataId: curDataId, portId: 'in' }],
    description: `深度可分离卷积：groups=${spec.expCh} 使每个通道各自独立进行 ${spec.k}×${spec.k}（stride=${spec.s}, padding=${pad}）空间滤波 + ${spec.act}，将计算量降至标准卷积的 1/${spec.expCh}。`,
    codeLabel: `Bneck ${spec.idx} · ${spec.k}×${spec.k} Depthwise Conv`,
    codeSource: convBnReluCode('dwconv', spec.expCh, spec.expCh, spec.k, spec.s, pad, expShape, dwShape, { groups: spec.expCh, act: actCls }),
  }
  nodes.push(dw)
  curDataId = dw.dataId

  if (spec.seHidden) {
    const se: MicroNodeSpec = {
      opId: `${tag}-se`, dataId: `${tag}-se-feat`, dataLabel: `Bneck ${spec.idx} SE 通道注意力`,
      opLabel: `Bneck ${spec.idx} · SE (${spec.expCh}→${spec.seHidden}→${spec.expCh})`,
      operationId: 'deep-micro-unary', detailKey: `${dKey}_se`,
      shape: [spec.expCh, spec.outSpatial, spec.outSpatial], dataRole: 'attention', opRole: 'attention',
      inputs: [{ dataId: curDataId, portId: 'in' }],
      description: `Squeeze-and-Excitation 注意力门控：全局均值压缩至 1×1 后经瓶颈卷积 ${spec.expCh}→${spec.seHidden}→${spec.expCh} 与 Hardsigmoid 产生通道权重，与特征图逐通道相乘凸显重要语义。`,
      formula: { label: 'SE 通道重标定', latex: '\\tilde{X}_c = X_c \\cdot \\sigma_{\\mathrm{hard}}(W_2\\,\\mathrm{ReLU}(W_1\\,\\mathrm{GAP}(X)))' },
      codeLabel: `Bneck ${spec.idx} · Squeeze-and-Excitation`,
      codeSource: `squeezed = F.adaptive_avg_pool2d(x, 1)         # ${dwShape} -> (1, ${spec.expCh}, 1, 1)
scale = fc2(torch.relu(fc1(squeezed)))        # 瓶颈 ${spec.expCh} -> ${spec.seHidden} -> ${spec.expCh}
out = x * F.hardsigmoid(scale, inplace=True)`,
    }
    nodes.push(se)
    curDataId = se.dataId
  }

  const project: MicroNodeSpec = {
    opId: `${tag}-project`, dataId: `${tag}-project-feat`, dataLabel: `Bneck ${spec.idx} 1×1 投影 (${spec.outCh})`,
    opLabel: `Bneck ${spec.idx} · 1×1 线性投影 (${spec.expCh}→${spec.outCh})`,
    operationId: 'deep-micro-unary', detailKey: `${dKey}_project`,
    shape: [spec.outCh, spec.outSpatial, spec.outSpatial], dataRole: 'conv', opRole: 'conv',
    inputs: [{ dataId: curDataId, portId: 'in' }],
    description: `线性瓶颈降维（无激活）：1×1 卷积 + BN 将高维 ${spec.expCh} 通道压缩回紧凑 ${spec.outCh} 维，避免 ReLU/Hardswish 在低维流形截断信息损失。`,
    codeLabel: `Bneck ${spec.idx} · 1×1 Linear Projection`,
    codeSource: convBnReluCode('project', spec.expCh, spec.outCh, 1, 1, 0, dwShape, outShape, { omitAct: true }),
  }
  nodes.push(project)

  const previewIds: string[] = [dw.dataId]
  if (spec.residual) {
    const shortcut: MicroNodeSpec = {
      opId: `${tag}-shortcut`, dataId: `${tag}-shortcut-feat`, dataLabel: `Bneck ${spec.idx} 捷径 x`,
      opLabel: `Bneck ${spec.idx} · Identity 捷径`,
      operationId: 'deep-micro-unary', detailKey: upstreamDetailKey,
      shape: [spec.outCh, spec.outSpatial, spec.outSpatial], dataRole: 'shortcut', opRole: 'op',
      inputs: [{ dataId: upstreamDataId, portId: 'in' }],
      description: `在低维紧凑端（${spec.outCh}×${spec.outSpatial}×${spec.outSpatial}）直接传递恒等输入 x，降低高维张量跨层驻留的显存代价。`,
      codeLabel: `Bneck ${spec.idx} · Identity Shortcut`,
      codeSource: `shortcut = x  # 紧凑低维跳跃连接 ${outShape}`,
    }
    const add: MicroNodeSpec = {
      opId: `${tag}-add`, dataId: `${tag}-out-feat`, dataLabel: `Bneck ${spec.idx} 倒残差输出`,
      opLabel: `Bneck ${spec.idx} · Residual Add`,
      operationId: 'deep-micro-merge-2', detailKey: `${dKey}_out`,
      shape: [spec.outCh, spec.outSpatial, spec.outSpatial], dataRole: 'merge', opRole: 'add',
      inputs: [{ dataId: project.dataId, portId: 'a' }, { dataId: shortcut.dataId, portId: 'b' }],
      description: `将线性降维投影输出与紧凑恒等捷径 x 逐元素相加（Inverted Residual Add），直通下一倒残差瓶颈块。`,
      formula: { label: '倒残差加合', latex: 'y = x + \\mathrm{Project}(\\mathrm{SE}(\\mathrm{DWConv}(\\mathrm{Expand}(x))))' },
      codeLabel: `Bneck ${spec.idx} · Residual Add`,
      codeSource: `out = fx + shortcut  # ${outShape}`,
    }
    nodes.push(shortcut, add)
    previewIds.push(add.dataId)
  }

  const tags = [
    `${spec.k}×${spec.k}`,
    spec.seHidden ? 'SE' : '无SE',
    spec.residual ? 'Res' : 's=2/升道',
  ].join('·')

  const stage = stageFromMicroSpecs(
    `mb-bneck-${spec.idx}`,
    `Bneck ${spec.idx} · ${spec.inCh}→${spec.outCh} (${tags})`,
    `${spec.noExpand ? '' : `1×1 升维至 ${spec.expCh} → `}${spec.k}×${spec.k} 深度卷积${spec.seHidden ? ' → SE 注意力' : ''} → 1×1 线性降维${spec.residual ? ' ∥ 捷径相加' : ''}，输出 ${spec.outCh}×${spec.outSpatial}×${spec.outSpatial}。`,
    spec.defaultCollapsed,
    spec.defaultCollapsed ? '#4f46e5' : '#0f766e',
    upstreamDataId,
    nodes,
    previewIds,
  )
  return { specs: nodes, stage }
}

let prevData = stemNode.dataId
let prevDetail = 'stem'
const bneckStages = BNECKS.map(spec => {
  const built = buildBneckStage(spec, prevData, prevDetail)
  prevData = built.specs[built.specs.length - 1].dataId
  prevDetail = `bneck${spec.idx}_out`
  return built
})

const lastConvNode: MicroNodeSpec = {
  opId: 'mb-last-conv', dataId: 'mb-last-conv-feat', dataLabel: '末层 1×1 投影 (960×7×7)',
  opLabel: '末层 1×1 Conv · 160→960', operationId: 'deep-micro-unary', detailKey: 'last_conv',
  shape: [960, 7, 7], dataRole: 'conv', opRole: 'conv',
  inputs: [{ dataId: prevData, portId: 'in' }],
  description: '末层 1×1 逐点卷积（stride=1, padding=0）+ BN + Hardswish 将通道数由 160 迅速扩增至 960（7×7），汇聚为送入全局池化与分类头前的高维语义空间；Grad-CAM 在此层求空间梯度。',
  codeLabel: 'Final 1×1 Projection (160→960 + Hardswish)',
  codeSource: convBnReluCode('last_conv', 160, 960, 1, 1, 0, '(1, 160, 7, 7)', '(1, 960, 7, 7)', { act: 'nn.Hardswish(inplace=True)' }),
}

export const mobilenetV3Algorithm = buildDeepModelAlgorithm({
  spec: mobilenetSpec,
  description: '完整 MobileNetV3-Large 架构（Stem + 全部 15 个 InvertedResidual 倒残差块 + 末层 1×1 投影 + 1280 扩展分类头），完整区分 3×3/5×5 深度卷积、SE 注意力、Hardswish 与残差捷径。',
  microSpecs: [stemNode, ...bneckStages.flatMap(b => b.specs), lastConvNode],
  stages: bneckStages.map(b => b.stage),
  globalFeatureLabel: '全局特征 (avgpool · 960)',
  globalDim: 960,
  globalPoolNode: {
    id: 'global-pool',
    operationId: 'deep-global-pool',
    label: '全局平均池化 · AdaptiveAvgPool2d(1×1)',
    presentationOverrides: {
      description: '对末层 1×1 投影输出的 960×7×7 特征图执行全局平均池化并展平为 960 维语义向量，极大减轻轻量网络末端参数量。',
      formulas: [{ label: '全局平均池化', latex: 'z_c = \\frac{1}{7\\times 7}\\sum_{i=1}^{7}\\sum_{j=1}^{7} A_{c,i,j}' }],
      codeTemplates: [{
        label: 'AdaptiveAvgPool2d((1, 1)) + Flatten',
        language: 'python',
        source: `avgpool = nn.AdaptiveAvgPool2d((1, 1))
pooled = avgpool(x)             # (1, 960, 7, 7) -> (1, 960, 1, 1)
feat = torch.flatten(pooled, 1) # -> (1, 960)`,
      }],
    },
  },
  classifyHeadNode: {
    id: 'classify-head',
    operationId: 'deep-classify-head',
    label: 'Classifier (960→1280→1000) · Softmax & Grad-CAM',
    presentationOverrides: {
      description: gradCamClassifyDescription(
        'MobileNetV3 分类头由 Linear(960, 1280) + Hardswish + Dropout(0.2) + Linear(1280, 1000) 构成，先利用极少乘加的高维 1×1 全连接扩展表征能力，再经 Softmax 输出 ImageNet-1K 概率。',
        '末层 1×1 投影（features.16，7×7×960）',
      ),
      formulas: [
        { label: 'Softmax 概率', latex: 'p_i = \\frac{e^{z_i}}{\\sum_{j=1}^{1000} e^{z_j}}' },
        { label: 'Grad-CAM (features.16)', latex: 'L^c = \\mathrm{ReLU}\\Big(\\sum_k \\alpha_k^c A^k\\Big),\\quad \\alpha_k^c = \\frac{1}{49}\\sum_{i=1}^{7}\\sum_{j=1}^{7}\\frac{\\partial y^c}{\\partial A_{ij}^k}' },
      ],
      codeTemplates: [{
        label: 'Hardswish Head (960→1280→1000) + Softmax + Grad-CAM',
        language: 'python',
        source: `classifier = nn.Sequential(
    nn.Linear(960, 1280),
    nn.Hardswish(inplace=True),
    nn.Dropout(p=0.2, inplace=True),
    nn.Linear(1280, 1000),
)
logits = classifier(feat)       # (1, 960) -> (1, 1000)
probs, indices = logits[0].softmax(dim=0).topk(topK)

# 以 targetClassIndex（默认首选类）对末层 1×1 投影特征图求 Grad-CAM
target = indices[0] if targetClassIndex < 0 else targetClassIndex
grads = torch.autograd.grad(logits[0, target], feat_last)[0]
weights = grads.mean(dim=(2, 3), keepdim=True)
cam = torch.relu((weights * feat_last).sum(dim=1))`,
      }],
    },
  },
})
