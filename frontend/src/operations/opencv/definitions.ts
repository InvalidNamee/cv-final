import type { DataSchema } from '../../core/schema/data'
import type { OperationDefinition, ParameterSpec, Port } from '../../core/schema/pipeline'
import type { OperationPresentation } from '../../core/schema/presentation'
import { openCvSpec } from '../../executors/opencv/spec'

export const rgba = { type: 'image', shape: ['H', 'W', 4], dtype: 'uint8', layout: 'RGBA' } as const
export const gray = { type: 'image', shape: ['H', 'W'], dtype: 'uint8', layout: 'gray' } as const
export const binary = { ...gray, layout: 'binary' } as const
export const gradient = { type: 'gradient', shape: ['H', 'W'], dtype: 'float32', layout: 'scalar' } as const
export const angle = { ...gradient, layout: 'angle', metadata: { unit: '°' } } as const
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
    id: 'sobel', version, implementations: implementation('sobel'), label: 'Sobel 梯度', inputs: [port('input')], outputs: ['gradient-x', 'gradient-y', 'magnitude', 'angle'].map(id => port(id, id === 'angle' ? angle : gradient)),
    presentation: {
      description: '横向和纵向梯度描述亮度变化。梯度方向指向亮度上升最快的一侧，通常垂直于边缘。',
      formulas: [{ label: '幅值和方向', latex: 'M = \\sqrt{G_x^2 + G_y^2},\\quad \\theta = \\operatorname{atan2}(G_y,G_x)' }],
      codeTemplates: code('计算梯度', [
        'cv.Sobel(smooth, gx, cv.CV_32F, 1, 0)',
        'cv.Sobel(smooth, gy, cv.CV_32F, 0, 1)',
        'cv.cartToPolar(gx, gy, magnitude, angle, true)',
      ].join('\n')),
    },
  },
  {
    id: 'canny', version, implementations: implementation('canny'), label: 'Canny', inputs: [port('input')], outputs: [port('edges', binary)],
    parameters: [
      ...edgeThresholds,
      { id: 'aperture', label: 'Sobel 核', type: 'number', default: 3, constraints: { choices: [3, 5, 7] } },
      { id: 'l2', label: 'L2 梯度', type: 'boolean', default: true },
    ],
    constraints: edgeThresholdOrder,
    presentation: {
      description: '在平滑图上执行边缘细化、阈值分类和连接，输出二值边缘图。',
      codeTemplates: code('Canny 调用', 'cv.Canny(smooth, edges, {low}, {high}, {aperture}, {l2})'),
    },
  },
]
