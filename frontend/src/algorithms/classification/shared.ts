import type {
  Algorithm,
  DataNode,
  DataVisualHint,
  Edge,
  NodeVisualRole,
  OperationNode,
  OperationVisualRole,
  ParameterSpec,
  Stage,
} from '../../core/schema/pipeline'
import { PYTHON_BACKEND } from '../../executors/backend/spec'
import {
  globalFeaturePort,
  globalPoolInputPort,
  predictionPort,
  preprocessingPort,
  stagePorts,
  targetClassControl,
  topKControl,
  type DeepModelSpec,
} from '../../operations/backend/classification'
import { rgba } from '../../operations/opencv/schemas'
import { artifactNode, artifactView as view, classicImageContract, input, output } from '../shared/classicImage'

export const deepReadableParameters: readonly ParameterSpec[] = [topKControl, targetClassControl]

export const featureSchema = stagePorts[0].schema

export interface MicroNodeSpec {
  opId: string
  dataId: string
  dataLabel: string
  opLabel: string
  operationId: string
  detailKey: string
  shape?: readonly [number, number, number]
  dataRole?: NodeVisualRole
  opRole?: OperationVisualRole
  inputs: readonly { dataId: string; portId: string }[]
  description: string
  codeLabel: string
  codeSource: string
  formula?: { label: string; latex: string }
}

export function inferMicroRoles(spec: Pick<MicroNodeSpec, 'operationId' | 'opLabel' | 'dataRole' | 'opRole'>): {
  dataRole: NodeVisualRole
  opRole: OperationVisualRole
} {
  const opRole: OperationVisualRole = spec.opRole ?? (
    spec.operationId === 'deep-micro-merge-2' ? 'add'
      : spec.operationId === 'deep-micro-merge-4' ? 'concat'
        : /Pool|池化/i.test(spec.opLabel) ? 'pool'
          : /SE|MSA|注意力/i.test(spec.opLabel) ? 'attention'
            : 'conv'
  )
  const dataRole: NodeVisualRole = spec.dataRole ?? (
    opRole === 'add' ? 'merge'
      : opRole === 'concat' ? 'concat'
        : opRole === 'pool' ? 'pool'
          : opRole === 'attention' ? 'attention'
            : /Shortcut|捷径/i.test(spec.opLabel) ? 'shortcut'
              : /LayerNorm|LN\d/i.test(spec.opLabel) ? 'norm'
                : 'conv'
  )
  return { dataRole, opRole }
}

export function featureDataNode(id: string, name: string, visual?: DataVisualHint): DataNode {
  return {
    ...artifactNode(id, name, featureSchema, [
      view('classification-features', { data: id }),
      view('backend-image', { image: id }, { pngField: 'meanMapBase64' }),
    ]),
    ...(visual ? { visual } : {}),
  }
}

export function convReluCode(varName: string, inCh: number, outCh: number, k: number, s: number, p: number, inShape: string, outShape: string) {
  return `${varName} = nn.Sequential(
    nn.Conv2d(${inCh}, ${outCh}, kernel_size=${k}, stride=${s}, padding=${p}),
    nn.ReLU(inplace=True),
)
out = ${varName}(x)  # ${inShape} -> ${outShape}`
}

export function convBnReluCode(
  varName: string,
  inCh: number,
  outCh: number,
  k: number,
  s: number,
  p: number,
  inShape: string,
  outShape: string,
  opts?: { groups?: number; act?: string; omitAct?: boolean },
) {
  const groupsArg = opts?.groups && opts.groups > 1 ? `, groups=${opts.groups}` : ''
  const actLine = opts?.omitAct ? '' : `\n    ${opts?.act ?? 'nn.ReLU(inplace=True)'},`
  return `${varName} = nn.Sequential(
    nn.Conv2d(${inCh}, ${outCh}, kernel_size=${k}, stride=${s}, padding=${p}${groupsArg}, bias=False),
    nn.BatchNorm2d(${outCh}),${actLine}
)
out = ${varName}(x)  # ${inShape} -> ${outShape}`
}

export function deepPreprocessNode(modelId: string, extraNote = ''): OperationNode {
  const suffix = extraNote ? `\n${extraNote}` : ''
  return {
    id: 'preprocess-224',
    operationId: 'deep-preprocess-224',
    parameterOverrides: { modelId, includeFeatureMaps: true, includeGradCam: true },
    editableParameters: [],
    presentationOverrides: {
      description: [
        '输入尺寸调整与归一化：短边缩放到 256 后中心裁剪为 224×224 RGB 张量，像素缩至 [0, 1] 后按 ImageNet 通道均值 [0.485, 0.456, 0.406] 与标准差 [0.229, 0.224, 0.225] 逐通道标准化。' + suffix,
        '实验默认开启全架构特征图采集与 Grad-CAM 类别归因（单次推理同步返回）；候选类别数（topK）与 Grad-CAM 目标类别（targetClassIndex）参数快照在此随图像一并传给后端。',
      ].join('\n'),
      formulas: [{ label: '逐通道归一化', latex: 'x_c^{\\mathrm{norm}}=(x_c-\\mu_c)/\\sigma_c' }],
      codeTemplates: [{
        label: 'Resize(256) + CenterCrop(224) + Normalize',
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
  }
}

export function gradCamClassifyDescription(headSummary: string, targetLayerNote: string): string {
  return [
    `分类头与 Softmax：${headSummary}`,
    '候选类别数（topK）：控制预测排行仅展示概率最高的前 K（1–10）个候选类别，便于对比首选类与易混淆近邻类，不改变网络前向计算。',
    `Grad-CAM 与目标类别（targetClassIndex）：对${targetLayerNote}反传目标类别 logit 梯度并空间平均得到通道权重，加权求和经 ReLU 叠加回原图；targetClassIndex 为 −1 时默认解释 Top-1 首选类，也可输入 0–999 类别号或点击预测候选行并排对比不同类别关注区域。`,
  ].join('\n')
}

export function stageFromMicroSpecs(
  id: string,
  name: string,
  description: string,
  defaultCollapsed: boolean,
  color: string,
  inputNodeId: string,
  specs: readonly MicroNodeSpec[],
  previewNodeIds?: readonly string[],
): Stage {
  return {
    id,
    name,
    description,
    collapsible: true,
    defaultCollapsed,
    color,
    inputNodeIds: [inputNodeId],
    outputNodeIds: [specs[specs.length - 1].dataId],
    dataNodeIds: specs.map(s => s.dataId),
    previewNodeIds: previewNodeIds ? [...previewNodeIds] : [specs[specs.length - 1].dataId],
    operationNodeIds: specs.map(s => s.opId),
    children: [],
    steps: specs.map(s => ({
      id: s.opId,
      label: s.opLabel,
      operationNodeId: s.opId,
      dataNodeIds: [s.dataId],
    })),
  }
}

export function buildDeepModelAlgorithm(config: {
  spec: DeepModelSpec
  description?: string
  microSpecs: readonly MicroNodeSpec[]
  stages: readonly Stage[]
  preprocessNote?: string
  globalFeatureLabel?: string
  globalDim?: number
  globalPoolNode: OperationNode
  classifyHeadNode: OperationNode
}): Algorithm {
  const { spec, description, microSpecs, stages, preprocessNote, globalFeatureLabel, globalPoolNode, classifyHeadNode } = config
  const finalDataId = microSpecs[microSpecs.length - 1].dataId
  return {
    id: spec.id,
    name: spec.name,
    description: description ?? spec.description,
    version: spec.id === 'vit_b_16' ? '2.1.0' : '2.0.0',
    executorId: PYTHON_BACKEND.id,
    tags: ['classification', spec.group],
    sampleContract: classicImageContract,
    sampleBindings: { image: 'original' },
    defaultSampleIds: [],
    parameters: deepReadableParameters,
    parameterBindings: Object.fromEntries(
      deepReadableParameters.map(param => [param.id, [{ operationNodeId: 'preprocess-224', parameterId: param.id }]]),
    ),
    pipeline: {
      id: `${spec.id}-pipeline`,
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
        ...microSpecs.map(s => featureDataNode(s.dataId, s.dataLabel, {
          shape: s.shape,
          role: inferMicroRoles(s).dataRole,
        })),
        {
          ...artifactNode(globalFeaturePort.id, globalFeatureLabel ?? `全局特征 (${spec.globalLayer})`, globalFeaturePort.schema, [
            view('classification-global', { data: globalFeaturePort.id }),
          ]),
          visual: { shape: [config.globalDim ?? 1024, 1, 1], role: 'fc' },
        },
        {
          ...artifactNode(predictionPort.id, predictionPort.name, predictionPort.schema, [
            view('classification-predictions', { data: predictionPort.id }),
          ]),
          visual: { shape: [1000, 1, 1], role: 'softmax' },
        },
      ],
      operationNodes: [
        { ...deepPreprocessNode(spec.id, preprocessNote), visualRole: 'op' },
        ...microSpecs.map((s): OperationNode => ({
          id: s.opId,
          operationId: s.operationId,
          label: s.opLabel,
          visualRole: inferMicroRoles(s).opRole,
          parameterOverrides: { detailKey: s.detailKey },
          editableParameters: [],
          presentationOverrides: {
            description: s.description,
            ...(s.formula ? { formulas: [s.formula] } : {}),
            codeTemplates: [{ label: s.codeLabel, language: 'python', source: s.codeSource }],
          },
        })),
        { ...globalPoolNode, visualRole: 'fc' },
        { ...classifyHeadNode, visualRole: 'softmax' },
      ],
      edges: [
        input('original', 'preprocess-224', 'image'),
        output('preprocess-224', preprocessingPort.id),
        ...microSpecs.flatMap(s => [
          ...s.inputs.map(conn => input(conn.dataId, s.opId, conn.portId)),
          output(s.opId, s.dataId, 'out'),
        ]),
        input(finalDataId, 'global-pool', globalPoolInputPort.id),
        output('global-pool', globalFeaturePort.id),
        input(globalFeaturePort.id, 'classify-head', globalFeaturePort.id),
        output('classify-head', predictionPort.id),
      ],
      stages: [...stages],
    },
  }
}
