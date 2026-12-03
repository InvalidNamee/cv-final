import type { DataSchema } from '../../core/schema/data'
import type { OperationDefinition, ParameterSpec, Port } from '../../core/schema/pipeline'
import { openCvSpec } from '../../executors/opencv/spec'

export const kernelSchema = { type: 'kernel', shape: ['K', 'K'], dtype: 'float32', layout: 'weights' } as const
export const responseSchema = { type: 'gradient', shape: ['H', 'W'], dtype: 'float32', layout: 'signed-response' } as const
export const componentSchema = { type: 'labels', shape: ['H', 'W'], dtype: 'int32', layout: 'components' } as const
export const pointsSchema = { type: 'keypoints', shape: ['N', 2], dtype: 'int32', layout: 'xy' } as const
export const frequencySchema = { type: 'series', shape: [256], dtype: 'float32', layout: 'frequency' } as const
export const countSchema = { ...frequencySchema, dtype: 'float64', layout: 'cumulative-count' } as const
export const ratioSchema = { ...countSchema, layout: 'cumulative-ratio' } as const
export const scaledSchema = { ...countSchema, layout: 'scaled-gray' } as const
export const lookupSchema = { ...frequencySchema, dtype: 'uint8', layout: 'lookup-gray' } as const

export const kernels = {
  均值核: [[1 / 9, 1 / 9, 1 / 9], [1 / 9, 1 / 9, 1 / 9], [1 / 9, 1 / 9, 1 / 9]],
  锐化核: [[0, -1, 0], [-1, 5, -1], [0, -1, 0]],
} as const
export type KernelPreset = keyof typeof kernels
export const gaussianSize = { id: 'kernel', label: '平滑核', type: 'number', default: 5,
  constraints: { choices: [3, 5, 7] }, control: { controlId: 'number' } } as const
export const fastThreshold = { id: 'threshold', label: '角点阈值', type: 'number', default: 20,
  constraints: { integer: true, min: 1, max: 100 }, control: { controlId: 'number' } } as const

const port = (id: string, schema: DataSchema): Port => ({ id, name: id, schema })

export function teachingOperations(gray: DataSchema, overlay: DataSchema): readonly OperationDefinition[] {
  function operation(id: string, label: string, inputs: Port[], outputs: Port[], description: string, latex: string,
    source: string, parameters?: readonly ParameterSpec[]): OperationDefinition {
    return { id, label, inputs, outputs, version: '1.0.0', implementations: [openCvSpec(id)], parameters,
      presentation: { description, formulas: [{ label, latex }], codeTemplates: [{ label, language: 'javascript', source }] } }
  }
  return [
    operation('gaussian-kernel', '生成高斯核', [], [port('weights', kernelSchema)],
      '对单位脉冲调用高斯滤波，得到本次使用的离散权重。权重关于中心对称，和为 1。标准差 σ 由库按核尺寸自动确定。公式说明高斯权重的形状，矩阵给出实际离散系数。',
      'G(u,v)\\propto e^{-(u^2+v^2)/(2\\sigma^2)},\\quad \\sum_{u,v}G(u,v)=1',
      'cv.GaussianBlur(impulse, weights, size, 0, 0, cv.BORDER_CONSTANT)', [gaussianSize]),
    operation('preset-kernel', '选择预设核', [], [port('weights', kernelSchema)],
      '均值核为邻域分配相同权重。锐化核给中心正权重、给四邻域负权重，突出局部亮度差异。展开权重矩阵查看实际系数。',
      'K_{\\mathrm{mean}}(u,v)=1/9,\\quad\\sum_{u,v}K(u,v)=1',
      'cv.matFromArray(3, 3, cv.CV_32F, coefficients)', [{ id: 'kernel', label: '卷积核', type: 'string', default: '均值核',
        constraints: { choices: Object.keys(kernels) }, control: { controlId: 'number' } }]),
    operation('apply-kernel', '卷积乘加', [port('input', gray), port('weights', kernelSchema)], [port('response', responseSchema)],
      '窗口内的像素与核权重逐项相乘，累加成有符号的浮点响应。越过边界的坐标按 REFLECT_101 反射。选中像素可查看每个乘积和来源。',
      'S(x,y)=\\sum_{u,v}K(u,v)I(x+u,y+v)',
      'cv.filter2D(gray, response, cv.CV_32F, weights)'),
    operation('quantize-image', '转换为 8 位图像', [port('response', responseSchema)], [port('image', gray)],
      '浮点响应取整后限制在 0–255，可用同一坐标对照负值、正常范围和超上限的情况。',
      'J=\\operatorname{sat}_{[0,255]}(\\operatorname{round}(S))',
      'response.convertTo(image, cv.CV_8U)'),
    operation('gray-frequency', '统计灰度频数', [port('input', gray)], [port('frequency', frequencySchema)],
      '以 0–255 为灰度索引，每个像素只进入一个桶。频数为 0 的级别仍保留。',
      'h(k)=\\#\\{p\\mid I(p)=k\\}',
      'cv.calcHist(images, [0], mask, frequency, [256], [0, 256])'),
    operation('gray-cumulative', '累计计数和比例', [port('frequency', frequencySchema)],
      [port('count', countSchema), port('ratio', ratioSchema)],
      '把 0 到当前灰度的桶逐级累计。总像素数等于最后一项累计计数。将累计计数除以总数得到比例。',
      'C(k)=\\sum_{j=0}^{k}h(j),\\quad F(k)=C(k)/C(255)',
      'cv.integral(frequency, integral, cv.CV_64F)'),
    operation('gray-scale', '缩放累计分布', [port('ratio', ratioSchema)], [port('scaled', scaledSchema)],
      '减去首个非零累计比例，再把剩余范围缩放到 0–255。常量输入采用恒等映射以保留原灰度。',
      'T(k)=255\\frac{F(k)-F_{\\min}}{1-F_{\\min}}',
      'ratio.convertTo(scaled, cv.CV_64F, alpha, beta)'),
    operation('gray-quantize', '量化灰度映射', [port('scaled', scaledSchema)], [port('lookup', lookupSchema)],
      '把浮点映射取整并限制在 0–255。一些不同的输入灰度可能得到同一整数输出。',
      'L(k)=\\operatorname{sat}_{[0,255]}(\\operatorname{round}(T(k)))',
      'scaled.convertTo(lookup, cv.CV_8U)'),
    operation('gray-apply-lookup', '查表生成均衡图', [port('input', gray), port('lookup', lookupSchema)], [port('equalized', gray)],
      '每个像素以原灰度为索引查取整数映射。原图位置不变，灰度改为表中的值。',
      'J(x,y)=L(I(x,y))',
      'cv.LUT(gray, lookup, equalized)'),
    operation('fast-candidates', 'FAST 圆周判定', [port('input', gray)], [port('points', pointsSchema)],
      '沿候选像素周围 16 个点比较灰度。连续 9 点都更亮或都更暗且超过阈值，便形成候选。',
      'I(q)>I(p)+t\\quad\\text{或}\\quad I(q)<I(p)-t,\\quad t={threshold}',
      'detector.setNonmaxSuppression(false)\ndetector.detect(gray, candidates, mask)', [fastThreshold]),
    operation('fast-suppress', '抑制相邻候选', [port('input', gray), port('candidates', pointsSchema)], [port('points', pointsSchema)],
      '比较抑制前后的坐标，查看局部筛选保留的位置。候选强度的库内部比较用轮廓与相邻点讲解。',
      '\\mathcal{K}_{\\mathrm{保留}}\\subseteq\\mathcal{K}_{\\mathrm{候选}}',
      'detector.setNonmaxSuppression(true)\ndetector.detect(gray, kept, mask)', [fastThreshold]),
    operation('fast-mark', '标记保留角点', [port('input', gray), port('points', pointsSchema)], [port('corners', overlay)],
      '用坐标把保留的关键点画回灰度底图。零角点时，结果图仍显示原灰度底图。',
      'p_i=(x_i,y_i)',
      'cv.circle(marked, new cv.Point(x, y), 3, color)'),
  ]
}
