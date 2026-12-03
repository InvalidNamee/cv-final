import type { DataSchema } from '../../core/schema/data'
import type { OperationDefinition, ParameterSpec, Port } from '../../core/schema/pipeline'
import type { OperationPresentation } from '../../core/schema/presentation'
import { openCvSpec } from '../../executors/opencv/spec'
import { componentSchema, gaussianSize, kernelSchema, responseSchema, teachingOperations } from './teaching'

export const rgba = { type: 'image', shape: ['H', 'W', 4], dtype: 'uint8', layout: 'RGBA' } as const
export const gray = { type: 'image', shape: ['H', 'W'], dtype: 'uint8', layout: 'gray' } as const
export const cornerOverlay = { type: 'image', shape: ['H', 'W', 3], dtype: 'uint8', layout: 'RGB' } as const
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
      description: '输入是彩色原图。R、G、B 分别表示红、绿、蓝分量，按亮度权重相加得到每个像素的 8 位灰度 Y。绿色权重最高。输出的灰度图保留明暗结构，不同颜色的区域也可能得到相近的灰度。',
      formulas: [{ label: '灰度亮度', latex: 'Y = 0.299R + 0.587G + 0.114B' }],
      codeTemplates: code('灰度转换', 'cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY)'),
    },
  },
  {
    id: 'gaussian', version, implementations: implementation('gaussian'), label: '高斯平滑', inputs: [port('input')],
    outputs: [port('smooth'), { ...port('weights', kernelSchema), required: false }, { ...port('response', responseSchema), required: false }],
    parameters: [gaussianSize],
    presentation: {
      description: '输入是灰度图 I。以每个像素为中心取 k×k 邻域，u、v 是邻域偏移。归一化权重 G 的总和为 1，中心附近权重更高。OpenCV 按核大小自动确定标准差 σ。核越大，平滑图中的细碎噪声越弱，细纹理与边缘也会变软。',
      formulas: [
        { label: '核大小和高斯权重', latex: 'k = {kernel},\\quad G(u,v) \\propto \\exp\\!\\left(-\\frac{u^2+v^2}{2\\sigma^2}\\right),\\quad \\sum_{u,v}G(u,v)=1' },
        { label: '邻域加权平均', latex: 'J(x,y)=\\sum_{u,v}G(u,v)\\,I(x+u,y+v)' },
      ],
      codeTemplates: code('高斯平滑', 'cv.GaussianBlur(gray, smooth, new cv.Size({kernel}, {kernel}), 0)'),
    },
  },
  {
    id: 'sobel', version: '2.0.0', implementations: implementation('sobel'), label: 'Sobel 梯度',
    inputs: [port('input')], outputs: ['gradient-x', 'gradient-y'].map(id => port(id, signedGradient)),
    presentation: {
      description: '输入是平滑图 I。横向核 Kx 比较左右灰度，纵向核 Ky 比较上下灰度。窗口内按核加权求和，得到带正负号的 Gx、Gy。正负表示亮度沿坐标轴增大或减小。预览取绝对值，后续计算仍读取有符号梯度。',
      formulas: [
        { label: '横纵差分核', latex: 'K_x=\\begin{bmatrix}-1&0&1\\\\-2&0&2\\\\-1&0&1\\end{bmatrix},\\quad K_y=K_x^{\\mathsf{T}}' },
        { label: '局部差分响应', latex: 'G_d(x,y)=\\sum_{u,v=-1}^{1}K_d(v,u)\\,I(x+u,y+v),\\qquad d\\in\\{x,y\\}' },
      ],
      codeTemplates: code('计算梯度', 'cv.Sobel(smooth, gx, cv.CV_16S, 1, 0, 3, 1, 0, cv.BORDER_REPLICATE)\ncv.Sobel(smooth, gy, cv.CV_16S, 0, 1, 3, 1, 0, cv.BORDER_REPLICATE)'),
    },
  },
  {
    id: 'gradient-polar', version, implementations: implementation('gradient-polar'), label: '梯度幅值与方向',
    inputs: ['gradient-x', 'gradient-y'].map(id => port(id, signedGradient)),
    outputs: [port('magnitude', gradient), port('angle', angle), port('squared', squaredGradient)],
    presentation: {
      description: '输入是有符号的横纵梯度。幅值 M 衡量亮度变化的强度。方向 θ 由 atan2 确定象限，指向亮度上升最快的一侧，输出以度表示。方向图用深浅编码角度，平坦区域的方向无实际含义。平方幅值 S 保留强弱顺序，用于之后的边缘阈值比较。',
      formulas: [{ label: '平方幅值、幅值和方向', latex: 'S=G_x^2+G_y^2,\\quad M=\\sqrt{S},\\quad \\theta = \\operatorname{atan2}(G_y,G_x)\\frac{180}{\\pi}\\pmod{360^\\circ}' }],
      codeTemplates: code('幅值与方向', 'cv.cartToPolar(gx, gy, magnitude, angle, true)'),
    },
  },
  {
    id: 'nonmax', version, implementations: implementation('nonmax'), label: '非极大值抑制',
    inputs: [port('gradient-x', signedGradient), port('gradient-y', signedGradient), port('squared', squaredGradient)],
    outputs: [port('thinned', squaredGradient)],
    presentation: {
      description: '用横纵梯度确定比较方向 d，在该方向比较像素 p 的平方幅值 S 和两侧响应。保留局部峰值处的平方幅值，其他位置置零，宽轮廓因此变细。细化图用平方根将保存的平方幅值转换成幅值来显示。',
      formulas: [{ label: '沿梯度方向比较两侧的示意', latex: 'S(p) \\quad\\text{与}\\quad S(p-d),\\ S(p+d)\\quad\\text{比较}' }],
      codeTemplates: code('候选边缘', 'cv.Canny1(gx, gy, mask, 0, 0, true)'),
    },
  },
  {
    id: 'edge-threshold', version, implementations: implementation('edge-threshold'), label: '双阈值分类',
    inputs: [port('thinned', squaredGradient)], outputs: [port('classes', classifiedEdges)],
    parameters: edgeThresholds, constraints: edgeThresholdOrder,
    presentation: {
      description: '输入是细化后的平方幅值 S。低阈值 L 和高阈值 H 对应幅值，因此比较时也取平方。超过高阈值的是强边缘，超过低阈值但未超过高阈值的是弱候选，其他像素归为背景。分类图分别用白、灰、黑显示这三种状态。',
      formulas: [
        { label: '本步阈值', latex: 'L={low},\\qquad H={high}' },
        { label: '三类像素的比较条件', latex: 'C(S)=\\begin{cases}255 & S>H^2\\\\127 & L^2<S\\le H^2\\\\0 & S\\le L^2\\end{cases}' },
      ],
      codeTemplates: code('候选阈值', 'cv.threshold(thinned, candidates, {low} ** 2, 127, cv.THRESH_BINARY)\ncv.threshold(thinned, strong, {high} ** 2, 128, cv.THRESH_BINARY)'),
    },
  },
  {
    id: 'edge-hysteresis', version, implementations: implementation('edge-hysteresis'), label: '滞后连接',
    inputs: [port('classes', classifiedEdges)], outputs: [port('edges', binary), { ...port('labels', componentSchema), required: false }],
    presentation: {
      description: '输入是强弱边缘分类图。将水平、垂直或对角相邻的候选像素并到同一八连通分量。分量内有一个强边缘，就保留整条候选链。只有弱候选的分量会被去掉。最终二值边缘图中，白色像素表示保留的边缘。',
      formulas: [{ label: '八连通分量保留规则', latex: 'E(p)=255\\;\\Longleftrightarrow\\;\\exists\\,q\\in\\mathcal{C}_8(p): C(q)=255' }],
      codeTemplates: code('八连通分量', 'cv.connectedComponents(candidates, labels, 8, cv.CV_32S)'),
    },
  },
  ...teachingOperations(gray, cornerOverlay),
]
