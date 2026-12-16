import type { Algorithm, Edge, NodeVisualRole, OperationNode, OperationVisualRole, ParameterSpec, Stage } from '../../core/schema/pipeline'
import { PYTHON_BACKEND } from '../../executors/backend/spec'
import {
  DEEP_MODEL_SPECS,
  globalFeaturePort,
  globalPoolInputPort,
  predictionPort,
  preprocessingPort,
  stagePorts,
  targetClassControl,
  topKControl,
} from '../../operations/backend/classification'
import { rgba } from '../../operations/opencv/schemas'
import { artifactNode, artifactView as view, classicImageContract, input, output } from '../shared/classicImage'
import { featureDataNode, inferMicroRoles } from './shared'

interface InceptionSpec {
  id: string
  inCh: number
  b1: number
  b2Red: number
  b2Out: number
  b3Red: number
  b3Out: number
  b4Out: number
  spatial: number
  defaultExpanded?: boolean
  auxNote?: string
}

const INCEPTION_BLOCKS: readonly InceptionSpec[] = [
  { id: '3a', inCh: 192, b1: 64, b2Red: 96, b2Out: 128, b3Red: 16, b3Out: 32, b4Out: 32, spatial: 28, defaultExpanded: true },
  { id: '3b', inCh: 256, b1: 128, b2Red: 128, b2Out: 192, b3Red: 32, b3Out: 96, b4Out: 64, spatial: 28 },
  { id: '4a', inCh: 480, b1: 192, b2Red: 96, b2Out: 208, b3Red: 16, b3Out: 48, b4Out: 64, spatial: 14, auxNote: '训练期在此块输出后接有辅助分类器 aux1（AvgPool 5×5 + 1×1 Conv + FC，权重 0.3）缓解梯度消失，推理期裁除。' },
  { id: '4b', inCh: 512, b1: 160, b2Red: 112, b2Out: 224, b3Red: 24, b3Out: 64, b4Out: 64, spatial: 14 },
  { id: '4c', inCh: 512, b1: 128, b2Red: 128, b2Out: 256, b3Red: 24, b3Out: 64, b4Out: 64, spatial: 14 },
  { id: '4d', inCh: 512, b1: 112, b2Red: 144, b2Out: 288, b3Red: 32, b3Out: 64, b4Out: 64, spatial: 14, auxNote: '训练期在此块输出后接有辅助分类器 aux2（权重 0.3）强化中深层梯度回传，推理期裁除。' },
  { id: '4e', inCh: 528, b1: 256, b2Red: 160, b2Out: 320, b3Red: 32, b3Out: 128, b4Out: 128, spatial: 14 },
  { id: '5a', inCh: 832, b1: 256, b2Red: 160, b2Out: 320, b3Red: 32, b3Out: 128, b4Out: 128, spatial: 7 },
  { id: '5b', inCh: 832, b1: 384, b2Red: 192, b2Out: 384, b3Red: 48, b3Out: 128, b4Out: 128, spatial: 7, defaultExpanded: true },
]

const googlenetSpec = DEEP_MODEL_SPECS.find(spec => spec.id === 'googlenet')!

function convBlockCode(varName: string, inCh: number, outCh: number, k: number, s: number, p: number, inShape: string, outShape: string) {
  return `${varName} = nn.Sequential(
    nn.Conv2d(${inCh}, ${outCh}, kernel_size=${k}, stride=${s}, padding=${p}, bias=False),
    nn.BatchNorm2d(${outCh}, eps=0.001),
    nn.ReLU(inplace=True),
)
out = ${varName}(x)  # ${inShape} -> ${outShape}`
}

interface NodeSpec {
  opId: string
  dataId: string
  dataLabel: string
  opLabel: string
  operationId: string
  detailKey: string
  shape: readonly [number, number, number]
  dataRole?: NodeVisualRole
  opRole?: OperationVisualRole
  inputs: readonly { dataId: string; portId: string }[]
  description: string
  codeLabel: string
  codeSource: string
  formula?: { label: string; latex: string }
}

const stemSpecs: readonly NodeSpec[] = [
  {
    opId: 'stem-conv1', dataId: 'stem-conv1-feat', dataLabel: 'Conv1 特征 (64×112×112)',
    opLabel: 'Conv1 · 7×7 (stride=2)', operationId: 'deep-micro-from-preprocess', detailKey: 'stem_conv1',
    shape: [64, 112, 112], dataRole: 'conv', opRole: 'conv',
    inputs: [{ dataId: preprocessingPort.id, portId: preprocessingPort.id }],
    description: '使用 7×7 大卷积核、步长 stride=2、填充 padding=3 对 3×224×224 输入提取浅层边缘与纹理，并将通道由 3 扩至 64、空间尺寸减半为 112×112。',
    codeLabel: 'Stem Conv1 (7×7 + BN + ReLU)',
    codeSource: convBlockCode('conv1', 3, 64, 7, 2, 3, '(1, 3, 224, 224)', '(1, 64, 112, 112)'),
  },
  {
    opId: 'stem-maxpool1', dataId: 'stem-maxpool1-feat', dataLabel: 'MaxPool1 特征 (64×56×56)',
    opLabel: 'MaxPool1 · 3×3 (stride=2)', operationId: 'deep-micro-unary', detailKey: 'stem_maxpool1',
    shape: [64, 56, 56], dataRole: 'pool', opRole: 'pool',
    inputs: [{ dataId: 'stem-conv1-feat', portId: 'in' }],
    description: '执行 3×3 窗口、步长 stride=2 最大池化（ceil_mode=True），在保持 64 通道不变下将空间分辨率从 112×112 压缩至 56×56，提升局部平移不变性。',
    codeLabel: 'Stem MaxPool1 (3×3, s=2)',
    codeSource: 'maxpool1 = nn.MaxPool2d(kernel_size=3, stride=2, ceil_mode=True)\nout = maxpool1(x)  # (1, 64, 112, 112) -> (1, 64, 56, 56)',
  },
  {
    opId: 'stem-conv2', dataId: 'stem-conv2-feat', dataLabel: 'Conv2 特征 (64×56×56)',
    opLabel: 'Conv2 · 1×1 通道变换', operationId: 'deep-micro-unary', detailKey: 'stem_conv2',
    shape: [64, 56, 56], dataRole: 'conv', opRole: 'conv',
    inputs: [{ dataId: 'stem-maxpool1-feat', portId: 'in' }],
    description: '1×1 卷积（stride=1, padding=0）在 56×56 位置上执行跨通道线性组合与 ReLU 非线性增强，为紧随其后的 3×3 卷积准备通道表示。',
    codeLabel: 'Stem Conv2 (1×1 + BN + ReLU)',
    codeSource: convBlockCode('conv2', 64, 64, 1, 1, 0, '(1, 64, 56, 56)', '(1, 64, 56, 56)'),
  },
  {
    opId: 'stem-conv3', dataId: 'stem-conv3-feat', dataLabel: 'Conv3 特征 (192×56×56)',
    opLabel: 'Conv3 · 3×3 (64→192)', operationId: 'deep-micro-unary', detailKey: 'stem_conv3',
    shape: [192, 56, 56], dataRole: 'conv', opRole: 'conv',
    inputs: [{ dataId: 'stem-conv2-feat', portId: 'in' }],
    description: '使用 3×3 卷积（stride=1, padding=1）组合局部结构，将通道数由 64 扩展至 192（空间尺寸保持 56×56）。',
    codeLabel: 'Stem Conv3 (3×3 + BN + ReLU)',
    codeSource: convBlockCode('conv3', 64, 192, 3, 1, 1, '(1, 64, 56, 56)', '(1, 192, 56, 56)'),
  },
  {
    opId: 'stem-maxpool2', dataId: 'stem-maxpool2-feat', dataLabel: 'MaxPool2 特征 (192×28×28)',
    opLabel: 'MaxPool2 · 3×3 (stride=2)', operationId: 'deep-micro-unary', detailKey: 'stem_maxpool2',
    shape: [192, 28, 28], dataRole: 'pool', opRole: 'pool',
    inputs: [{ dataId: 'stem-conv3-feat', portId: 'in' }],
    description: '再次执行 3×3 步长 2 最大池化，将特征图降至 28×28×192，正式送入 9 级 Inception 并行主干。',
    codeLabel: 'Stem MaxPool2 (3×3, s=2)',
    codeSource: 'maxpool2 = nn.MaxPool2d(kernel_size=3, stride=2, ceil_mode=True)\nout = maxpool2(x)  # (1, 192, 56, 56) -> (1, 192, 28, 28)',
  },
]

function buildInceptionNodes(spec: InceptionSpec, upstreamDataId: string): NodeSpec[] {
  const { id, inCh, b1, b2Red, b2Out, b3Red, b3Out, b4Out, spatial, auxNote } = spec
  const outCh = b1 + b2Out + b3Out + b4Out
  const hw = `${spatial}×${spatial}`
  const p = (op: string) => `inc-${id}-${op}`
  const d = (op: string) => `inc-${id}-${op}-feat`

  return [
    {
      opId: p('b1'), dataId: d('b1'), dataLabel: `${id} 分支 1 (${b1}×${hw})`,
      opLabel: `${id} · 分支 1 · 1×1 (${inCh}→${b1})`, operationId: 'deep-micro-unary', detailKey: `${id}_b1`,
      shape: [b1, spatial, spatial], dataRole: 'conv', opRole: 'conv',
      inputs: [{ dataId: upstreamDataId, portId: 'in' }],
      description: `分支 1：直接通过 1×1 卷积（stride=1, padding=0）将 ${inCh} 通道压缩/重映射为 ${b1} 通道（${hw}），保留最细粒度像素点感受野。`,
      codeLabel: `Inception ${id} · Branch 1 (1×1 Conv)`,
      codeSource: convBlockCode('branch1', inCh, b1, 1, 1, 0, `(1, ${inCh}, ${spatial}, ${spatial})`, `(1, ${b1}, ${spatial}, ${spatial})`),
    },
    {
      opId: p('b2-red'), dataId: d('b2-red'), dataLabel: `${id} 分支 2 瓶颈 (${b2Red}×${hw})`,
      opLabel: `${id} · 分支 2 瓶颈 · 1×1 (${inCh}→${b2Red})`, operationId: 'deep-micro-unary', detailKey: `${id}_b2_reduce`,
      shape: [b2Red, spatial, spatial], dataRole: 'conv', opRole: 'conv',
      inputs: [{ dataId: upstreamDataId, portId: 'in' }],
      description: `分支 2（1×1 Bottleneck 降维）：在 3×3 卷积之前先以 1×1 卷积将通道从 ${inCh} 降维至 ${b2Red}（${hw}），大幅减少后续空间卷积参数与乘加计算量。`,
      codeLabel: `Inception ${id} · Branch 2 Reduce (1×1 Bottleneck)`,
      codeSource: convBlockCode('branch2_reduce', inCh, b2Red, 1, 1, 0, `(1, ${inCh}, ${spatial}, ${spatial})`, `(1, ${b2Red}, ${spatial}, ${spatial})`),
    },
    {
      opId: p('b2-conv'), dataId: d('b2-conv'), dataLabel: `${id} 分支 2 (${b2Out}×${hw})`,
      opLabel: `${id} · 分支 2 · 3×3 (${b2Red}→${b2Out})`, operationId: 'deep-micro-unary', detailKey: `${id}_b2_conv`,
      shape: [b2Out, spatial, spatial], dataRole: 'conv', opRole: 'conv',
      inputs: [{ dataId: d('b2-red'), portId: 'in' }],
      description: `分支 2（3×3 卷积）：在 ${b2Red} 通道瓶颈特征上执行 3×3 卷积（stride=1, padding=1），输出 ${b2Out}×${hw} 中尺度局部结构响应。`,
      codeLabel: `Inception ${id} · Branch 2 Conv (3×3)`,
      codeSource: convBlockCode('branch2_conv', b2Red, b2Out, 3, 1, 1, `(1, ${b2Red}, ${spatial}, ${spatial})`, `(1, ${b2Out}, ${spatial}, ${spatial})`),
    },
    {
      opId: p('b3-red'), dataId: d('b3-red'), dataLabel: `${id} 分支 3 瓶颈 (${b3Red}×${hw})`,
      opLabel: `${id} · 分支 3 瓶颈 · 1×1 (${inCh}→${b3Red})`, operationId: 'deep-micro-unary', detailKey: `${id}_b3_reduce`,
      shape: [b3Red, spatial, spatial], dataRole: 'conv', opRole: 'conv',
      inputs: [{ dataId: upstreamDataId, portId: 'in' }],
      description: `分支 3（1×1 Bottleneck 极限降维）：将 ${inCh} 输入通道强烈压缩至 ${b3Red} 通道（${hw}），避免大感受野分支引发参数爆炸。`,
      codeLabel: `Inception ${id} · Branch 3 Reduce (1×1 Bottleneck)`,
      codeSource: convBlockCode('branch3_reduce', inCh, b3Red, 1, 1, 0, `(1, ${inCh}, ${spatial}, ${spatial})`, `(1, ${b3Red}, ${spatial}, ${spatial})`),
    },
    {
      opId: p('b3-conv'), dataId: d('b3-conv'), dataLabel: `${id} 分支 3 (${b3Out}×${hw})`,
      opLabel: `${id} · 分支 3 · 3×3 替代 5×5 (${b3Red}→${b3Out})`, operationId: 'deep-micro-unary', detailKey: `${id}_b3_conv`,
      shape: [b3Out, spatial, spatial], dataRole: 'conv', opRole: 'conv',
      inputs: [{ dataId: d('b3-red'), portId: 'in' }],
      description: `分支 3（大尺度分支）：原论文设计为 5×5 卷积（padding=2）；torchvision 官方 Caffe 移植权重中以 kernel_size=3, padding=1 的卷积实现，将 ${b3Red} 通道扩增至 ${b3Out}×${hw}。`,
      codeLabel: `Inception ${id} · Branch 3 Conv (3×3, 权重替代论文 5×5)`,
      codeSource: convBlockCode('branch3_conv', b3Red, b3Out, 3, 1, 1, `(1, ${b3Red}, ${spatial}, ${spatial})`, `(1, ${b3Out}, ${spatial}, ${spatial})`),
    },
    {
      opId: p('b4-pool'), dataId: d('b4-pool'), dataLabel: `${id} 分支 4 池化 (${inCh}×${hw})`,
      opLabel: `${id} · 分支 4 · 3×3 MaxPool`, operationId: 'deep-micro-unary', detailKey: `${id}_b4_pool`,
      shape: [inCh, spatial, spatial], dataRole: 'pool', opRole: 'pool',
      inputs: [{ dataId: upstreamDataId, portId: 'in' }],
      description: `分支 4（3×3 同尺度最大池化）：设置 stride=1, padding=1, ceil_mode=True，保持 ${inCh}×${hw} 尺寸不变，突显各空间邻域最显著特征。`,
      codeLabel: `Inception ${id} · Branch 4 MaxPool (3×3, s=1)`,
      codeSource: `branch4_pool = nn.MaxPool2d(kernel_size=3, stride=1, padding=1, ceil_mode=True)\nout = branch4_pool(x)  # (1, ${inCh}, ${spatial}, ${spatial}) -> (1, ${inCh}, ${spatial}, ${spatial})`,
    },
    {
      opId: p('b4-proj'), dataId: d('b4-proj'), dataLabel: `${id} 分支 4 投影 (${b4Out}×${hw})`,
      opLabel: `${id} · 分支 4 投影 · 1×1 (${inCh}→${b4Out})`, operationId: 'deep-micro-unary', detailKey: `${id}_b4_proj`,
      shape: [b4Out, spatial, spatial], dataRole: 'conv', opRole: 'conv',
      inputs: [{ dataId: d('b4-pool'), portId: 'in' }],
      description: `分支 4（1×1 池化后投影）：对池化输出施加 1×1 卷积，把通道由 ${inCh} 降至 ${b4Out}（${hw}），控制池化分支在最终拼接中的通道占比。`,
      codeLabel: `Inception ${id} · Branch 4 Projection (1×1)`,
      codeSource: convBlockCode('branch4_proj', inCh, b4Out, 1, 1, 0, `(1, ${inCh}, ${spatial}, ${spatial})`, `(1, ${b4Out}, ${spatial}, ${spatial})`),
    },
    {
      opId: p('concat'), dataId: d('concat'), dataLabel: `${id} Concat (${outCh}×${hw})`,
      opLabel: `${id} · Concat 通道拼接 (${outCh})`, operationId: 'deep-micro-merge-4', detailKey: `${id}_concat`,
      shape: [outCh, spatial, spatial], dataRole: 'concat', opRole: 'concat',
      inputs: [
        { dataId: d('b1'), portId: 'b1' },
        { dataId: d('b2-conv'), portId: 'b2' },
        { dataId: d('b3-conv'), portId: 'b3' },
        { dataId: d('b4-proj'), portId: 'b4' },
      ],
      description: `沿通道维度（dim=1）拼接 4 条不同感受野分支：${b1} + ${b2Out} + ${b3Out} + ${b4Out} = ${outCh} 通道（${hw}）。${auxNote ? ' ' + auxNote : ''}`,
      codeLabel: `Inception ${id} · Channel Concat`,
      codeSource: `out = torch.cat([b1, b2, b3, b4], dim=1)\n# 通道数拼接: ${b1} + ${b2Out} + ${b3Out} + ${b4Out} = ${outCh}，形状 (1, ${outCh}, ${spatial}, ${spatial})`,
      formula: { label: '通道拼接维度', latex: `C_{\\mathrm{out}} = ${b1} + ${b2Out} + ${b3Out} + ${b4Out} = ${outCh}` },
    },
  ]
}

const poolBetweenSpecs: readonly NodeSpec[] = [
  {
    opId: 'maxpool3', dataId: 'maxpool3-feat', dataLabel: 'MaxPool3 特征 (480×14×14)',
    opLabel: 'MaxPool3 · 3×3 (28→14)', operationId: 'deep-micro-unary', detailKey: 'maxpool3',
    shape: [480, 14, 14], dataRole: 'pool', opRole: 'pool',
    inputs: [{ dataId: 'inc-3b-concat-feat', portId: 'in' }],
    description: 'Inception 3b 输出 480×28×28 后执行 3×3、步长 stride=2 最大池化，下采样至 480×14×14 进入 Stage 4。',
    codeLabel: 'Stage 3->4 MaxPool3 (3×3, s=2)',
    codeSource: 'maxpool3 = nn.MaxPool2d(kernel_size=3, stride=2, ceil_mode=True)\nout = maxpool3(x)  # (1, 480, 28, 28) -> (1, 480, 14, 14)',
  },
  {
    opId: 'maxpool4', dataId: 'maxpool4-feat', dataLabel: 'MaxPool4 特征 (832×7×7)',
    opLabel: 'MaxPool4 · 2×2 (14→7)', operationId: 'deep-micro-unary', detailKey: 'maxpool4',
    shape: [832, 7, 7], dataRole: 'pool', opRole: 'pool',
    inputs: [{ dataId: 'inc-4e-concat-feat', portId: 'in' }],
    description: 'Inception 4e 输出 832×14×14 后执行 2×2、步长 stride=2 最大池化（ceil_mode=True），下采样至 832×7×7 进入 Stage 5。',
    codeLabel: 'Stage 4->5 MaxPool4 (2×2, s=2)',
    codeSource: 'maxpool4 = nn.MaxPool2d(kernel_size=2, stride=2, ceil_mode=True)\nout = maxpool4(x)  # (1, 832, 14, 14) -> (1, 832, 7, 7)',
  },
]

const inceptionById = new Map<string, NodeSpec[]>()
let upstream = 'stem-maxpool2-feat'
for (const block of INCEPTION_BLOCKS) {
  if (block.id === '4a') upstream = 'maxpool3-feat'
  if (block.id === '5a') upstream = 'maxpool4-feat'
  const nodes = buildInceptionNodes(block, upstream)
  inceptionById.set(block.id, nodes)
  upstream = nodes[nodes.length - 1].dataId
}

const allMicroSpecs: readonly NodeSpec[] = [
  ...stemSpecs,
  ...inceptionById.get('3a')!,
  ...inceptionById.get('3b')!,
  poolBetweenSpecs[0],
  ...inceptionById.get('4a')!,
  ...inceptionById.get('4b')!,
  ...inceptionById.get('4c')!,
  ...inceptionById.get('4d')!,
  ...inceptionById.get('4e')!,
  poolBetweenSpecs[1],
  ...inceptionById.get('5a')!,
  ...inceptionById.get('5b')!,
]

function stageForInception(block: InceptionSpec, nodes: readonly NodeSpec[]): Stage {
  const inputNodeId = nodes[0].inputs[0].dataId
  const outputNodeId = nodes[nodes.length - 1].dataId
  const b1 = nodes[0].dataId
  const b2 = nodes[2].dataId
  const b3 = nodes[4].dataId
  return {
    id: `inception-${block.id}`,
    name: `Inception ${block.id} (${block.spatial}×${block.spatial})`,
    description: `4 路并行感受野分支（${block.b1} / ${block.b2Red}→${block.b2Out} / ${block.b3Red}→${block.b3Out} / Pool→${block.b4Out}）并按通道拼接为 ${block.b1 + block.b2Out + block.b3Out + block.b4Out} 通道。${block.auxNote ? ' ' + block.auxNote : ''}`,
    collapsible: true,
    defaultCollapsed: !block.defaultExpanded,
    color: block.defaultExpanded ? '#0f766e' : '#4f46e5',
    inputNodeIds: [inputNodeId],
    outputNodeIds: [outputNodeId],
    dataNodeIds: nodes.map(n => n.dataId),
    previewNodeIds: [b1, b2, b3, outputNodeId],
    operationNodeIds: nodes.map(n => n.opId),
    children: [],
    steps: nodes.map(n => ({
      id: n.opId,
      label: n.opLabel,
      operationNodeId: n.opId,
      dataNodeIds: [n.dataId],
    })),
  }
}

const stemStage: Stage = {
  id: 'stem',
  name: 'Stem 浅层主干 (224→28)',
  description: '通过 7×7 步长 2 卷积、两次 3×3 最大池化与 1×1/3×3 卷积快速提取浅层特征，将输入从 3×224×224 压缩至 192×28×28。',
  collapsible: true,
  defaultCollapsed: false,
  color: '#2563eb',
  inputNodeIds: [preprocessingPort.id],
  outputNodeIds: ['stem-maxpool2-feat'],
  dataNodeIds: stemSpecs.map(n => n.dataId),
  previewNodeIds: ['stem-conv1-feat', 'stem-conv3-feat', 'stem-maxpool2-feat'],
  operationNodeIds: stemSpecs.map(n => n.opId),
  children: [],
  steps: stemSpecs.map(n => ({
    id: n.opId,
    label: n.opLabel,
    operationNodeId: n.opId,
    dataNodeIds: [n.dataId],
  })),
}

const googlenetParameters: readonly ParameterSpec[] = [topKControl, targetClassControl]

export const googlenetAlgorithm: Algorithm = {
  id: googlenetSpec.id,
  name: googlenetSpec.name,
  description: 'Inception v1 完整 22 层架构（Stem 浅层提取 + 9 个并行多尺度 Inception 块 + 全局平均池化分类头）。',
  version: '2.0.0',
  executorId: PYTHON_BACKEND.id,
  tags: ['classification', googlenetSpec.group],
  sampleContract: classicImageContract,
  sampleBindings: { image: 'original' },
  defaultSampleIds: [],
  parameters: googlenetParameters,
  parameterBindings: Object.fromEntries(
    googlenetParameters.map(param => [param.id, [{ operationNodeId: 'preprocess-224', parameterId: param.id }]]),
  ),
  pipeline: {
    id: 'googlenet-pipeline',
    inputNodeIds: ['original'],
    outputNodeIds: [predictionPort.id],
    dataNodes: [
      { ...artifactNode('original', '输入图像', rgba, [view('image', { image: 'original' })]), visual: { shape: [3, 224, 224], role: 'input' } },
      {
        ...artifactNode(preprocessingPort.id, preprocessingPort.name, preprocessingPort.schema, [
          view('classification-preprocessing', { data: preprocessingPort.id }),
          view('backend-image', { image: preprocessingPort.id }, { pngField: 'cropImageBase64' }),
        ]),
        visual: { shape: [3, 224, 224], role: 'preprocess' },
      },
      ...allMicroSpecs.map(spec => featureDataNode(spec.dataId, spec.dataLabel, {
        shape: spec.shape,
        role: inferMicroRoles(spec).dataRole,
      })),
      {
        ...artifactNode(globalFeaturePort.id, '全局特征 (avgpool · 1024)', globalFeaturePort.schema, [
          view('classification-global', { data: globalFeaturePort.id }),
        ]),
        visual: { shape: [1024, 1, 1], role: 'fc' },
      },
      {
        ...artifactNode(predictionPort.id, predictionPort.name, predictionPort.schema, [
          view('classification-predictions', { data: predictionPort.id }),
        ]),
        visual: { shape: [1000, 1, 1], role: 'softmax' },
      },
    ],
    operationNodes: [
      {
        id: 'preprocess-224',
        operationId: 'deep-preprocess-224',
        visualRole: 'op',
        parameterOverrides: { modelId: 'googlenet', includeFeatureMaps: true, includeGradCam: true },
        editableParameters: [],
        presentationOverrides: {
          description: '短边缩放到 256 后中心裁剪为 224×224 RGB 张量，并按 ImageNet 通道均值 [0.485, 0.456, 0.406] 与标准差 [0.229, 0.224, 0.225] 归一化（实际权重随模型设置 transform_input=True 对照规范化）。',
          formulas: [{ label: '逐通道归一化', latex: 'x_c^{\\mathrm{norm}}=(x_c-\\mu_c)/\\sigma_c' }],
          codeTemplates: [{
            label: '输入尺寸调整与归一化',
            language: 'python',
            source: `transform = transforms.Compose([
    transforms.Resize(256),
    transforms.CenterCrop(224),
    transforms.ToTensor(),
    transforms.Normalize(mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225]),
])
x = transform(image).unsqueeze(0)  # -> (1, 3, 224, 224)`,
          }],
        },
      },
      ...allMicroSpecs.map((spec): OperationNode => ({
        id: spec.opId,
        operationId: spec.operationId,
        label: spec.opLabel,
        visualRole: inferMicroRoles(spec).opRole,
        parameterOverrides: { detailKey: spec.detailKey },
        editableParameters: [],
        presentationOverrides: {
          description: spec.description,
          ...(spec.formula ? { formulas: [spec.formula] } : {}),
          codeTemplates: [{ label: spec.codeLabel, language: 'python', source: spec.codeSource }],
        },
      })),
      {
        id: 'global-pool',
        operationId: 'deep-global-pool',
        label: '全局平均池化 · avgpool',
        visualRole: 'fc',
        presentationOverrides: {
          description: '对 Inception 5b 输出的 7×7×1024 特征图执行自适应全局平均池化（AdaptiveAvgPool2d((1, 1))）并展平为 1024 维全局语义向量，以无参平均替代传统多层全连接，大幅削减参数量并减轻过拟合。',
          formulas: [{ label: '全局平均池化', latex: 'z_c = \\frac{1}{7\\times 7}\\sum_{i=1}^{7}\\sum_{j=1}^{7} A_{c,i,j}' }],
          codeTemplates: [{
            label: 'AdaptiveAvgPool2d + Flatten',
            language: 'python',
            source: `avgpool = nn.AdaptiveAvgPool2d((1, 1))
pooled = avgpool(x)             # (1, 1024, 7, 7) -> (1, 1024, 1, 1)
feat = torch.flatten(pooled, 1) # -> (1, 1024)`,
          }],
        },
      },
      {
        id: 'classify-head',
        operationId: 'deep-classify-head',
        label: 'Linear(1024→1000) · Softmax & Grad-CAM',
        visualRole: 'softmax',
        presentationOverrides: {
          description: [
            '分类头与 Softmax：经推理期关闭的 Dropout(p=0.2)（原论文训练期为 0.4）与 Linear(1024, 1000) 输出 ImageNet-1K 类别 logit，并由 Softmax 转为概率分布。',
            '候选类别数（topK）：控制预测排行仅展示概率最高的前 K（1–10）个候选类别，便于对比首选类与易混淆近邻类，不改变网络前向计算。',
            'Grad-CAM 与目标类别（targetClassIndex）：Grad-CAM 将目标类别 logit 对末层 inception5b（7×7×1024）特征图求梯度并做空间平均得到通道权重，加权求和经 ReLU 叠加回原图，高亮模型做出该判断所依赖的图像区域；targetClassIndex 决定对哪一类求梯度（−1 默认解释 Top-1 首选类，也可输入 0–999 类别号或直接点击输出列表中的候选行，与首选类热力图并排对比）。',
          ].join('\n'),
          formulas: [
            { label: 'Softmax 概率', latex: 'p_i = \\frac{e^{z_i}}{\\sum_{j=1}^{1000} e^{z_j}}' },
            { label: 'Grad-CAM (inception5b)', latex: 'L^c = \\mathrm{ReLU}\\Big(\\sum_k \\alpha_k^c A^k\\Big),\\quad \\alpha_k^c = \\frac{1}{49}\\sum_{i=1}^{7}\\sum_{j=1}^{7}\\frac{\\partial y^c}{\\partial A_{ij}^k}' },
          ],
          codeTemplates: [{
            label: 'Dropout + Linear(1024, 1000) + Softmax + Grad-CAM',
            language: 'python',
            source: `dropout = nn.Dropout(p=0.2)     # eval() 模式下直通
fc = nn.Linear(1024, 1000)
logits = fc(dropout(feat))      # (1, 1024) -> (1, 1000)
probs, indices = logits[0].softmax(dim=0).topk(topK)

# 以 targetClassIndex（默认首选类）对 inception5b 特征图求 Grad-CAM
target = indices[0] if targetClassIndex < 0 else targetClassIndex
grads = torch.autograd.grad(logits[0, target], feat_5b)[0]
weights = grads.mean(dim=(2, 3), keepdim=True)
cam = torch.relu((weights * feat_5b).sum(dim=1))`,
          }],
        },
      },
    ],
    edges: [
      input('original', 'preprocess-224', 'image'),
      output('preprocess-224', preprocessingPort.id),
      ...allMicroSpecs.flatMap(spec => [
        ...spec.inputs.map(conn => input(conn.dataId, spec.opId, conn.portId)),
        output(spec.opId, spec.dataId, 'out'),
      ]),
      input('inc-5b-concat-feat', 'global-pool', globalPoolInputPort.id),
      output('global-pool', globalFeaturePort.id),
      input(globalFeaturePort.id, 'classify-head', globalFeaturePort.id),
      output('classify-head', predictionPort.id),
    ],
    stages: [
      stemStage,
      ...INCEPTION_BLOCKS.map(block => stageForInception(block, inceptionById.get(block.id)!)),
    ],
  },
}
