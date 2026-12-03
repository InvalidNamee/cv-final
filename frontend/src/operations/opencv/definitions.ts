import type { DataSchema } from '../../core/schema/data'
import type { OperationDefinition, ParameterSpec, Port } from '../../core/schema/pipeline'
import type { OperationPresentation } from '../../core/schema/presentation'
import { openCvSpec } from '../../executors/opencv/spec'

export const rgba = { type: 'image', shape: ['H', 'W', 4], dtype: 'uint8', layout: 'RGBA' } as const
export const gray = { type: 'image', shape: ['H', 'W'], dtype: 'uint8', layout: 'gray' } as const
export const binary = { ...gray, layout: 'binary' } as const
export const gradient = { type: 'gradient', shape: ['H', 'W'], dtype: 'float32', layout: 'scalar' } as const
export const angle = { ...gradient, layout: 'angle', metadata: { unit: '°' } } as const
export const signedGradient = { ...gradient, dtype: 'int16' } as const
export const squaredGradient = { ...gradient, layout: 'squared' } as const
export const classifiedEdges = { ...gray, layout: 'edge-class' } as const
const integer = { integer: true, min: 0, max: 255 }
export const edgeThresholdOrder = [{ type: 'less-than', arguments: { lower: 'low', upper: 'high' } }] as const
export const edgeThresholds = [
  { id: 'low', label: '低阈值', type: 'number', default: 50, constraints: integer, control: { controlId: 'number' }, updatePolicy: 'manual' },
  { id: 'high', label: '高阈值', type: 'number', default: 150, constraints: integer, control: { controlId: 'number' }, updatePolicy: 'manual' },
] as const satisfies readonly ParameterSpec<number>[]

const version = '1.0.0'
const implementation = (id: string) => [openCvSpec(id)]
const port = (id: string, schema: DataSchema = gray): Port => ({ id, name: id, schema })
const code = (label: string, source: string): NonNullable<OperationPresentation['codeTemplates']> =>
  [{ label, language: 'javascript', source }]

export const openCvOperations: readonly OperationDefinition[] = [
  {
    id: 'grayscale', version, implementations: implementation('grayscale'), label: '灰度化', inputs: [port('input', rgba)], outputs: [port('gray')],
    presentation: {
      description: '将颜色转换为亮度，让后续步骤只比较明暗变化。',
      formulas: [{ label: '灰度亮度', latex: 'Y = 0.299R + 0.587G + 0.114B' }],
      codeTemplates: code('灰度转换', 'cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY)'),
    },
  },
  {
    id: 'gaussian', version, implementations: implementation('gaussian'), label: '高斯平滑', inputs: [port('input')], outputs: [port('smooth')],
    parameters: [{ id: 'kernel', label: '平滑核', type: 'number', default: 5, constraints: { choices: [3, 5, 7] }, control: { controlId: 'number' } }],
    presentation: {
      description: '近处像素权重更高。平滑压低细碎噪声，让轮廓更容易分辨。',
      codeTemplates: code('高斯平滑', 'cv.GaussianBlur(gray, smooth, new cv.Size({kernel}, {kernel}), 0)'),
    },
  },
  {
    id: 'sobel', version: '2.0.0', implementations: implementation('sobel'), label: 'Sobel 梯度',
    inputs: [port('input')], outputs: ['gradient-x', 'gradient-y'].map(id => port(id, signedGradient)),
    presentation: {
      description: '计算水平和垂直方向上亮度的变化，保留梯度的正负号。',
      codeTemplates: code('计算梯度', 'cv.Sobel(smooth, gx, cv.CV_16S, 1, 0)\ncv.Sobel(smooth, gy, cv.CV_16S, 0, 1)'),
    },
  },
  {
    id: 'gradient-polar', version, implementations: implementation('gradient-polar'), label: '梯度幅值与方向',
    inputs: ['gradient-x', 'gradient-y'].map(id => port(id, signedGradient)),
    outputs: [port('magnitude', gradient), port('angle', angle), port('squared', squaredGradient)],
    presentation: {
      description: '幅值表示亮度变化的强度，方向指向亮度上升最快的一侧。',
      formulas: [{ label: '幅值和方向', latex: 'M = \\sqrt{G_x^2 + G_y^2},\\quad \\theta = \\operatorname{atan2}(G_y,G_x)' }],
      codeTemplates: code('幅值与方向', 'cv.cartToPolar(gx, gy, magnitude, angle, true)'),
    },
  },
  {
    id: 'nonmax', version, implementations: implementation('nonmax'), label: '非极大值抑制',
    inputs: [port('gradient-x', signedGradient), port('gradient-y', signedGradient), port('squared', squaredGradient)],
    outputs: [port('thinned', squaredGradient)],
    presentation: {
      description: '沿梯度方向保留非零局部峰值，将宽轮廓压细。',
      codeTemplates: code('候选边缘', 'cv.Canny1(gx, gy, mask, 0, 0, true)'),
    },
  },
  {
    id: 'edge-threshold', version, implementations: implementation('edge-threshold'), label: '双阈值分类',
    inputs: [port('thinned', squaredGradient)], outputs: [port('classes', classifiedEdges)],
    parameters: edgeThresholds, constraints: edgeThresholdOrder,
    presentation: {
      description: '白色为强边缘，灰色为弱边缘，黑色为背景。',
      codeTemplates: code('候选阈值', 'cv.threshold(thinned, candidates, {low} ** 2, 127, cv.THRESH_BINARY)\ncv.threshold(thinned, strong, {high} ** 2, 128, cv.THRESH_BINARY)'),
    },
  },
  {
    id: 'edge-hysteresis', version, implementations: implementation('edge-hysteresis'), label: '滞后连接',
    inputs: [port('classes', classifiedEdges)], outputs: [port('edges', binary)],
    presentation: {
      description: '保留含强边缘的八连通分量，去除孤立的弱边缘。',
      codeTemplates: code('八连通分量', 'cv.connectedComponents(candidates, labels, 8, cv.CV_32S)'),
    },
  },
]
