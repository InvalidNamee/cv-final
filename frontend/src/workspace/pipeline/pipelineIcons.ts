import type { DataNode } from '../../core/schema/pipeline'

export type PipelineIcon = 'conv' | 'hist' | 'curve' | 'points' | 'grid' | 'labels' | 'image' | 'data'
export type OperationIcon =
  | 'gray'
  | 'blur'
  | 'gradient'
  | 'threshold'
  | 'corner'
  | 'texture'
  | 'histogram'
  | 'normalize'
  | 'geometry'
  | 'fusion'
  | 'op'

export const pipelineIconPaths: Readonly<Record<PipelineIcon, string>> = {
  conv: 'M4 4h16v16H4z M4 9h16 M4 15h16 M9 4v16 M15 4v16 M9 9h6v6H9z',
  hist: 'M3 20h18 M5 20V12h3v8 M11 20V5h3v15 M17 20V9h3v11',
  curve: 'M3 3v17h18 M5 16l5-7 4 3 6-8',
  points: 'M3 3v18h18 M7 14h.01 M11 8h.01 M17 13h.01 M19 5h.01 M10 18h.01',
  grid: 'M3 4h18v16H3z M3 9h18 M3 14h18 M9 4v16 M15 4v16',
  labels: 'M4 4h16v16H4z M4 9h16 M10 4v16 M13 13h4 M13 17h4 M6 13h1 M6 17h1',
  image: 'M3 4h18v16H3z M3 16l6-6 5 5 3-3 4 4 M15 8h.01',
  data: 'M12 3l9 5v9l-9 5-9-5V8z M3 8l9 5 9-5 M12 13v9',
}

export const operationIconPaths: Readonly<Record<OperationIcon, string>> = {
  gray: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z M12 4v16',
  blur: 'M12 4.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15z M8 12h8 M12 8v8',
  gradient: 'M4 17l5-9 5 6 6-8 M4 20h16',
  threshold: 'M4 18h5V7h6v11h5',
  corner: 'M5 17V7h10 M15 7h4 M5 17v2 M15 7a2 2 0 1 0 0 .01',
  texture: 'M4 7l16 3 M4 12l16 3 M4 17l16 3',
  histogram: 'M4 19h16 M6 19v-6h3v6 M11 19V7h3v12 M16 19v-9h3v9',
  normalize: 'M5 16c3-8 11-8 14 0 M5 20h14 M12 4v5',
  geometry: 'M6 5h12v14H6z M9 9h6v6H9z',
  fusion: 'M4 7h6l4 5-4 5H4 M14 12h6',
  op: 'M6 6h12v12H6z M9 12h6 M12 9v6',
}

export function pipelineIcon(node: DataNode): PipelineIcon {
  const { type, layout = '' } = node.schema
  const override = node.renderers.map(renderer => renderer.options?.summaryIcon)
    .find(value => typeof value === 'string' && Object.hasOwn(pipelineIconPaths, value))
  if (override) return override as PipelineIcon
  if (type === 'kernel' || layout === 'weights' || layout === 'signed-response') return 'conv'
  if (type === 'series' && ['frequency', 'bow-histogram'].includes(layout)) return 'hist'
  if (type === 'classification-traditional-hist') return 'hist'
  if (type === 'classification-predictions' || type === 'classification-traditional-decision') return 'curve'
  if (type === 'classification-global-feature' || type === 'matching-summary' || type === 'classification-preprocess') return 'grid'
  if (type === 'classification-feature-map' || type === 'classification-gradcam') return 'image'
  if (type === 'series' && /cumulative|ratio|lookup|scaled|mapping/.test(layout)) return 'curve'
  if (type === 'keypoints') return 'points'
  if (type === 'labels' || /label|assign|components/.test(layout)) return 'labels'
  if (type === 'descriptor' || type === 'matrix' || type === 'series') return 'grid'
  if (type === 'image' || type === 'gradient') return 'image'
  return 'data'
}

export function operationIcon(id: string, stage = '', label = ''): OperationIcon {
  const text = `${id} ${stage} ${label}`.toLowerCase()
  if (/concat|fusion|merge|blend|拼接|融合|合并/.test(text)) return 'fusion'
  if (/gabor|texture|energy|lbp|gradcam|cam|纹理|归因/.test(text)) return 'texture'
  if (/harris|fast|orb|sift|corner|keypoint|descriptor|match|ransac|角点|特征点|描述子|关键点|匹配|单应/.test(text)) return 'corner'
  if (/threshold|suppress|hysteresis|binary|nms|canny|tree|classify|head|decision|滞后|阈值|抑制|决策|分类/.test(text)) return 'threshold'
  if (/sobel|grad|deriv|log|dog|laplac|conv|kernel|hog|stage|backbone|block|inception|encoder|梯度|导数|卷积|阶段|编码/.test(text)) return 'gradient'
  if (/hist|equal|vocab|kmeans|cluster|assign|component|bow|hsv|pool|直方图|聚类|连通|词袋|汇聚|池化/.test(text)) return 'histogram'
  if (/blur|gauss|median|smooth|integral|滤波|平滑|积分/.test(text)) return 'blur'
  if (/normal|contrast|gamma|gain|stretch|preprocess|resize|crop|归一|对比度|缩放|裁剪|预处理/.test(text)) return 'normalize'
  if (/gray|color|rgb|hsv|lab|channel|灰度|颜色|通道/.test(text)) return 'gray'
  if (/resize|geom|crop|warp|stitch|透视|几何/.test(text)) return 'geometry'
  return 'op'
}
