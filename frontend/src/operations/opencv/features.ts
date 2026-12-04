import type { DataSchema } from '../../core/schema/data'
import type { OperationDefinition, ParameterSpec, Port } from '../../core/schema/pipeline'
import { openCvSpec } from '../../executors/opencv/spec'
import { angle, cornerOverlay, gray, rgba } from './schemas'
import { frequencySchema, pointsSchema, responseSchema } from './teaching'

export const orbKeypointsSchema = {
  type: 'keypoints', shape: ['N', 4], dtype: 'float32', layout: 'xy-size-angle',
} as const

export const descriptorSchema = {
  type: 'descriptor', shape: ['N', 32], dtype: 'uint8', layout: 'orb',
} as const

export const featureSamplesSchema = {
  type: 'matrix', shape: ['N', 3], dtype: 'float32', layout: 'rgb',
} as const
export const kmeansLabelsSchema = {
  type: 'matrix', shape: ['N', 1], dtype: 'int32', layout: 'cluster-labels',
} as const
export const clusterCentersSchema = {
  type: 'matrix', shape: ['K', 3], dtype: 'float32', layout: 'cluster-centers',
} as const
export const bowCentersSchema = {
  type: 'matrix', shape: ['K', 32], dtype: 'float32', layout: 'visual-words',
} as const
export const bowHistogramSchema = {
  type: 'series', shape: ['K'], dtype: 'float32', layout: 'bow-histogram',
} as const
export const bowAssignmentsSchema = {
  type: 'matrix', shape: ['N', 1], dtype: 'int32', layout: 'visual-word-assignments',
} as const
export const vectorSchema = {
  type: 'series', shape: ['N'], dtype: 'float32',
} as const

const version = '1.0.0'
const port = (id: string, schema: DataSchema = gray): Port => ({ id, name: id, schema })
const number = (id: string, label: string, value: number, min: number, max: number, step = 1, integer = true): ParameterSpec<number> => ({
  id, label, type: 'number', default: value,
  constraints: { min, max, step, integer }, control: { controlId: 'number' }, updatePolicy: 'manual',
})

export const harrisParameters = {
  k: number('k', 'Harris 系数 k', 0.04, 0.01, 0.1, 0.01, false),
  quality: number('quality', '质量阈值', 0.05, 0.01, 0.2, 0.01, false),
  minDistance: number('minDistance', '最小间距', 5, 1, 20),
  maxCorners: number('maxCorners', '最多角点', 100, 10, 500),
}
export const orbParameters = {
  nfeatures: number('nfeatures', '特征点数', 500, 50, 1000),
  scaleFactor: number('scaleFactor', '尺度因子', 1.2, 1.1, 2, 0.1, false),
  nlevels: number('nlevels', '金字塔层数', 8, 1, 8),
  edgeThreshold: number('edgeThreshold', '边缘阈值', 31, 10, 50),
  fastThreshold: number('fastThreshold', 'FAST 阈值', 20, 5, 50),
}
export const pixelStride = number('stride', '采样步长', 8, 1, 32)
export const kmeansK = number('k', '聚类数 K', 4, 2, 8)
export const bowK = number('k', '视觉词数 K', 8, 2, 16)

export const featureOperations: readonly OperationDefinition[] = [
  {
    id: 'harris-response', version, label: 'Harris 响应',
    inputs: [port('input')], outputs: [port('response', responseSchema)], parameters: [harrisParameters.k],
    implementations: [openCvSpec('harris-response')],
    presentation: {
      description: '输入是灰度图。用横向和纵向梯度构造局部结构矩阵，Harris 系数 k 调节对角点响应的抑制程度。响应图保留每个像素的实际分数。',
      formulas: [{ label: 'Harris 响应', latex: 'R=\\det(M)-k\\operatorname{tr}(M)^2,\\quad k={k}' }],
      codeTemplates: [{ label: 'Harris 响应', language: 'javascript', source: 'cv.cornerHarris(gray, response, 2, 3, {k})' }],
    },
  },
  {
    id: 'harris-select', version, label: '选择 Harris 角点',
    inputs: [port('input')],
    outputs: [port('points', pointsSchema)],
    parameters: [harrisParameters.k, harrisParameters.quality, harrisParameters.minDistance, harrisParameters.maxCorners],
    implementations: [openCvSpec('harris-select')],
    presentation: {
      description: '在 Harris 响应上按质量阈值和最小间距选出关键点，最多保留指定数量。坐标来自本次实际输入。',
      formulas: [{ label: '候选筛选', latex: '\\operatorname{score}(p)\\ge q\\cdot\\max\\operatorname{score},\\quad \\|p_i-p_j\\|\\ge d' }],
      codeTemplates: [{ label: '选择角点', language: 'javascript',
        source: 'cv.goodFeaturesToTrack(gray, points, {maxCorners}, {quality}, {minDistance}, mask, 3, true, {k})' }],
    },
  },
  {
    id: 'orb-detect', version, label: 'ORB 关键点与描述子',
    inputs: [port('input')],
    outputs: [port('keypoints', orbKeypointsSchema), port('descriptors', descriptorSchema)],
    parameters: Object.values(orbParameters),
    implementations: [openCvSpec('orb-detect')],
    presentation: {
      description: '输入是灰度图。ORB 在多个尺度上检测带方向的关键点，并为每个关键点生成 32 字节的二进制描述子。零关键点时描述子矩阵为空。',
      formulas: [{ label: '描述子长度', latex: '1\\ \\text{descriptor}=32\\ \\text{bytes}=256\\ \\text{bits}' }],
      codeTemplates: [{ label: 'ORB', language: 'javascript',
        source: 'const orb = new cv.ORB({nfeatures}, {scaleFactor}, {nlevels}, {edgeThreshold}, 0, 2, cv.ORB_HARRIS_SCORE, 31, {fastThreshold})\norb.detectAndCompute(gray, mask, keypoints, descriptors)' }],
    },
  },
  {
    id: 'orb-mark', version, label: '标记 ORB 关键点',
    inputs: [port('input'), port('keypoints', orbKeypointsSchema)], outputs: [port('image', cornerOverlay)],
    implementations: [openCvSpec('orb-mark')],
    presentation: {
      description: '把关键点坐标、尺寸和方向画回灰度底图。圆圈半径由关键点尺寸决定，短线表示方向。',
      formulas: [{ label: '关键点', latex: 'p_i=(x_i,y_i,s_i,\\theta_i)' }],
      codeTemplates: [{ label: '标记关键点', language: 'javascript', source: 'cv.circle(marked, point, radius, color)\ncv.line(marked, point, end, color)' }],
    },
  },
  {
    id: 'pixel-features', version, label: '采样像素特征',
    inputs: [port('input', rgba)], outputs: [port('features', featureSamplesSchema)], parameters: [pixelStride],
    implementations: [openCvSpec('pixel-features')],
    presentation: {
      description: '按步长采样原图像素，把每个像素的 R、G、B 三个分量组成一行特征。步长越大，参与聚类的样本越少。',
      formulas: [{ label: '像素特征', latex: 'x_i=(R_i,G_i,B_i)' }],
      codeTemplates: [{ label: '采样', language: 'javascript', source: '// 按 stride 遍历 RGBA 像素\nfeatures.push_back(cv.matFromArray(1, 3, cv.CV_32F, [r, g, b]))' }],
    },
  },
  {
    id: 'kmeans', version, label: 'K-Means 聚类',
    inputs: [port('input', featureSamplesSchema)],
    outputs: [port('labels', kmeansLabelsSchema), port('centers', clusterCentersSchema)],
    parameters: [kmeansK], implementations: [openCvSpec('kmeans')],
    presentation: {
      description: '输入是特征样本。K-Means 反复分配样本到最近的 K 个中心并更新中心，输出每个样本的标签和最终中心。',
      formulas: [{ label: '目标', latex: '\\min_{C}\\sum_i\\|x_i-c_{l_i}\\|^2,\\quad K={k}' }],
      codeTemplates: [{ label: 'K-Means', language: 'javascript',
        source: 'cv.kmeans(features, {k}, labels, criteria, 3, cv.KMEANS_PP_CENTERS, centers)' }],
    },
  },
  {
    id: 'quantize-colors', version, label: '按中心量化颜色',
    inputs: [port('input', rgba), port('centers', clusterCentersSchema)], outputs: [port('image', rgba)],
    implementations: [openCvSpec('quantize-colors')],
    presentation: {
      description: '为每个像素找到最近的聚类中心，并把像素颜色替换为该中心的 RGB。聚类本身已由 K-Means 完成，这一步只负责生成可对照的量化图。',
      formulas: [{ label: '最近中心', latex: 'J(p)=c_{i},\\quad i=\\arg\\min_j\\|I(p)-c_j\\|^2' }],
      codeTemplates: [{ label: '量化为中心颜色', language: 'javascript', source: '// 对每个像素计算到各中心的距离并取最近中心' }],
    },
  },
  {
    id: 'bow-dictionary', version, label: '构建视觉词典',
    inputs: [port('input', descriptorSchema)], outputs: [port('centers', bowCentersSchema)], parameters: [bowK],
    implementations: [openCvSpec('bow-dictionary')],
    presentation: {
      description: '把 ORB 描述子转换为浮点向量，再用 K-Means 得到 K 个视觉词中心。每个中心与描述子等长。这里对二值描述子使用欧氏距离，是教学简化。',
      formulas: [{ label: '视觉词典', latex: 'C=\\{c_1,\\ldots,c_K\\},\\quad K={k}' }],
      codeTemplates: [{ label: '构建词典', language: 'javascript',
        source: 'descriptors.convertTo(floatDescriptors, cv.CV_32F)\ncv.kmeans(floatDescriptors, {k}, labels, criteria, 3, cv.KMEANS_PP_CENTERS, centers)' }],
    },
  },
  {
    id: 'bow-histogram', version, label: '统计视觉词频',
    inputs: [port('input', descriptorSchema), port('centers', bowCentersSchema)],
    outputs: [port('histogram', bowHistogramSchema), port('assignments', bowAssignmentsSchema)],
    implementations: [openCvSpec('bow-histogram')],
    presentation: {
      description: '把每个描述子分配给最近的视觉词中心。分配表每行对应一个描述子，值为从 0 开始的词编号。直方图总和等于描述子数量。',
      formulas: [{ label: '词频', latex: 'h(k)=\\#\\{i\\mid \\operatorname{nearest}(d_i)=c_k\\}' }],
      codeTemplates: [{ label: '词频统计', language: 'javascript', source: 'matcher.match(descriptors, centers, matches)\n// 保存每个 match.queryIdx 对应的 match.trainIdx，并累计词频' }],
    },
  },
  {
    id: 'angle-histogram', version, label: '梯度方向直方图',
    inputs: [port('input', angle)], outputs: [port('histogram', frequencySchema)],
    implementations: [openCvSpec('angle-histogram')],
    presentation: {
      description: '把梯度方向按 256 个区间统计，角度范围 0–360°。直方图总和等于像素数。',
      formulas: [{ label: '方向频数', latex: 'h(k)=\\#\\{p\\mid \\theta(p)\\in[360k/256,360(k+1)/256)\\}' }],
      codeTemplates: [{ label: '方向直方图', language: 'javascript', source: 'cv.calcHist(angles, [0], mask, histogram, [256], [0, 360])' }],
    },
  },
  {
    id: 'normalize-vector', version, label: '直方图归一化',
    inputs: [port('input', vectorSchema)], outputs: [port('normalized', vectorSchema)],
    implementations: [openCvSpec('normalize-vector')],
    presentation: {
      description: '把非负频数向量除以总频数，得到总和为 1 的直方图。全零向量保持为零。',
      formulas: [{ label: 'L1 归一化', latex: '\\hat h_i=h_i/\\sum_j h_j' }],
      codeTemplates: [{ label: '归一化', language: 'javascript', source: 'cv.normalize(histogram, normalized, 1, 0, cv.NORM_L1, cv.CV_32F)' }],
    },
  },
  {
    id: 'feature-fusion', version, label: '特征拼接',
    inputs: [port('left', vectorSchema), port('right', vectorSchema)], outputs: [port('fused', vectorSchema)],
    implementations: [openCvSpec('feature-fusion')],
    presentation: {
      description: '把两个列向量转成行向量后横向拼接。结果保留左侧向量的全部值，再依次接上右侧向量。',
      formulas: [{ label: '拼接', latex: 'f=[f_{\\mathrm{left}};\\ f_{\\mathrm{right}}]' }],
      codeTemplates: [{ label: '特征融合', language: 'javascript', source: 'cv.transpose(left, leftRow)\ncv.transpose(right, rightRow)\ncv.hconcat(leftRow, rightRow, fused)' }],
    },
  },
]
