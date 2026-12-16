import type { DataSchema } from '../../core/schema/data'
import type { OperationDefinition, ParameterSpec, Port } from '../../core/schema/pipeline'
import { openCvSpec } from '../../executors/opencv/spec'
import { binary, cornerOverlay, gray, rgba } from './schemas'
import { componentSchema, kernelSchema, responseSchema } from './teaching'

export const edgeKernelChoices = ['Roberts', 'Prewitt', 'Sobel', 'Laplacian', 'Kirsch', 'LoG'] as const
export type EdgeKernelName = (typeof edgeKernelChoices)[number]
export const edgeKernels: Readonly<Record<Exclude<EdgeKernelName, 'LoG'>, readonly (readonly number[])[]>> = {
  Roberts: [[1, 0], [0, -1]],
  Prewitt: [[-1, 0, 1], [-1, 0, 1], [-1, 0, 1]],
  Sobel: [[-1, 0, 1], [-2, 0, 2], [-1, 0, 1]],
  Laplacian: [[0, 1, 0], [1, -4, 1], [0, 1, 0]],
  Kirsch: [[5, 5, 5], [-3, 0, -3], [-3, -3, -3]],
}
const edgeKernel: ParameterSpec<string> = {
  id: 'kernel', label: '边缘核', type: 'string', default: 'Sobel',
  constraints: { choices: edgeKernelChoices }, control: { controlId: 'select' }, updatePolicy: 'manual',
}
const scaleMode: ParameterSpec<string> = {
  id: 'mode', label: '尺度运算', type: 'string', default: 'LoG',
  constraints: { choices: ['LoG', 'DoG'] }, control: { controlId: 'number' }, updatePolicy: 'manual',
}
const scaleSize = (id: string, label: string, value: number): ParameterSpec<number> => ({
  id, label, type: 'number', default: value,
  constraints: { choices: [3, 5, 7] }, control: { controlId: 'number' }, updatePolicy: 'manual',
})
export const gaborDirections = [0, 45, 90, 135] as const
const gaborTheta: ParameterSpec<number> = {
  id: 'theta', label: '方向', type: 'number', default: 0,
  constraints: { min: 0, max: 180, step: 15 }, control: { controlId: 'number' }, updatePolicy: 'manual',
}
const gaborSize: ParameterSpec<number> = {
  id: 'kernel', label: '核大小', type: 'number', default: 9,
  constraints: { choices: [7, 9, 11] }, control: { controlId: 'number' }, updatePolicy: 'manual',
}
const gaborSigma: ParameterSpec<number> = {
  id: 'sigma', label: '标准差 σ', type: 'number', default: 2,
  constraints: { min: 0.5, max: 5, step: 0.5 }, control: { controlId: 'number' }, updatePolicy: 'manual',
}
const gaborLambda: ParameterSpec<number> = {
  id: 'lambda', label: '波长 λ', type: 'number', default: 5,
  constraints: { min: 2, max: 12, step: 1 }, control: { controlId: 'number' }, updatePolicy: 'manual',
}
const gaborGamma: ParameterSpec<number> = {
  id: 'gamma', label: '纵横比 γ', type: 'number', default: 0.5,
  constraints: { min: 0.1, max: 1, step: 0.1 }, control: { controlId: 'number' }, updatePolicy: 'manual',
}
const binaryThreshold: ParameterSpec<number> = {
  id: 'threshold', label: '二值阈值', type: 'number', default: 127,
  constraints: { integer: true, min: 0, max: 255 }, control: { controlId: 'number' }, updatePolicy: 'manual',
}

export const hueSchema = { ...gray, layout: 'hue' } as const
export const saturationSchema = { ...gray, layout: 'saturation' } as const
export const valueSchema = { ...gray, layout: 'value' } as const
export const statsSchema = { type: 'matrix', shape: [1, 2], dtype: 'float32', layout: 'min-max' } as const
export const transformSchema = { type: 'matrix', shape: [2, 3], dtype: 'float64', layout: 'affine' } as const
export const integralSchema = { type: 'image', shape: ['H+1', 'W+1'], dtype: 'int32', layout: 'integral' } as const
export const componentStatsSchema = { type: 'matrix', shape: ['N', 5], dtype: 'int32', layout: 'components' } as const

const version = '1.0.0'
const port = (id: string, schema: DataSchema = gray): Port => ({ id, name: id, schema })

const angleParameter: ParameterSpec<number> = {
  id: 'angle', label: '旋转角度', type: 'number', default: 0,
  constraints: { min: -45, max: 45, step: 1 }, control: { controlId: 'number' }, updatePolicy: 'manual',
}
const scaleParameter: ParameterSpec<number> = {
  id: 'scale', label: '缩放比例', type: 'number', default: 1,
  constraints: { min: 0.5, max: 1.5, step: 0.1 }, control: { controlId: 'number' }, updatePolicy: 'manual',
}
const medianSize: ParameterSpec<number> = {
  id: 'kernel', label: '邻域大小', type: 'number', default: 3,
  constraints: { choices: [3, 5, 7] }, control: { controlId: 'number' }, updatePolicy: 'manual',
}
const contrastGain: ParameterSpec<number> = {
  id: 'gain', label: '增益', type: 'number', default: 1.5,
  constraints: { min: 0.5, max: 3, step: 0.1 }, control: { controlId: 'number' }, updatePolicy: 'manual',
}

export const basicOperations: readonly OperationDefinition[] = [
  {
    id: 'display-response', version, label: '响应绝对值显示',
    inputs: [port('response', responseSchema)], outputs: [port('image')],
    implementations: [openCvSpec('display-response')],
    presentation: {
      description: '保留原始有符号响应，显示图将响应取绝对值、取整并饱和到 0–255。',
      formulas: [{ label: '显示转换', latex: 'J=\\operatorname{sat}_{[0,255]}(\\operatorname{round}(|R|))' }],
      codeTemplates: [{ label: '绝对值显示', language: 'javascript', source: 'cv.convertScaleAbs(response, image)' }],
    },
  },
  {
    id: 'color-space', version, label: '颜色空间转换',
    inputs: [port('input', rgba)],
    outputs: [port('gray'), port('hue', hueSchema), port('saturation', saturationSchema), port('value', valueSchema)],
    implementations: [openCvSpec('color-space')],
    presentation: {
      description: '输入是彩色原图。先去掉 alpha 通道得到 RGB，再按亮度权重得到灰度，或转换成 HSV。H 表示色相，S 表示饱和度，V 表示明度；三个通道分别查看。',
      formulas: [
        { label: '灰度亮度', latex: 'Y = 0.299R + 0.587G + 0.114B' },
        { label: 'HSV 分量', latex: 'H\\in[0,179],\\quad S,V\\in[0,255]' },
      ],
      codeTemplates: [{ label: '颜色空间转换', language: 'javascript',
        source: 'cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB)\ncv.cvtColor(rgb, gray, cv.COLOR_RGB2GRAY)\ncv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV)\ncv.split(hsv, channels)' }],
    },
  },
  {
    id: 'gray-normalize', version, label: '灰度归一化',
    inputs: [port('input')],
    outputs: [port('image'), port('stats', statsSchema)],
    implementations: [openCvSpec('gray-normalize')],
    presentation: {
      description: '输入是灰度图。先找出本次实际最小值和最大值，再把原范围线性拉伸到 0–255。常量图的灰度保持不变。',
      formulas: [{ label: '最小最大拉伸', latex: 'J(x,y)=255\\frac{I(x,y)-I_{\\min}}{I_{\\max}-I_{\\min}}\\quad(I_{\\max}>I_{\\min})' }],
      codeTemplates: [{ label: '归一化', language: 'javascript',
        source: 'cv.minMaxLoc(gray, minMax)\ngray.convertTo(image, cv.CV_8U, alpha, beta)' }],
    },
  },
  {
    id: 'median-filter', version: '1.0.1', label: '中值滤波',
    inputs: [port('input')], outputs: [port('image')], parameters: [medianSize],
    implementations: [openCvSpec('median-filter')],
    presentation: {
      description: '输入是灰度图。以每个像素为中心取 k×k 邻域，把窗口内灰度排序后取中间值。孤立亮点或暗点通常不会成为中值，因此比均值滤波更能保留边缘。',
      formulas: [{ label: '邻域中值', latex: 'J(x,y)=\\operatorname{median}\\{I(x+u,y+v)\\mid |u|,|v|\\le k/2\\}' }],
      codeTemplates: [{ label: '中值滤波', language: 'javascript', source: 'cv.medianBlur(gray, image, {kernel})' }],
    },
  },
  {
    id: 'contrast-adjust', version, label: '对比度调整',
    inputs: [port('input')], outputs: [port('image')], parameters: [contrastGain],
    implementations: [openCvSpec('contrast-adjust')],
    presentation: {
      description: '输入是灰度图。每个像素乘以增益 g，再截断到 0–255。g 大于 1 会拉开明暗差，亮部可能饱和为白色；g 小于 1 会压缩对比度。',
      formulas: [{ label: '增益与饱和', latex: 'J(x,y)=\\operatorname{sat}_{[0,255]}(g\\cdot I(x,y)),\\quad g={gain}' }],
      codeTemplates: [{ label: '对比度调整', language: 'javascript', source: 'cv.convertScaleAbs(gray, image, {gain}, 0)' }],
    },
  },
  {
    id: 'edge-kernel', version, label: '生成边缘核',
    inputs: [], outputs: [{ id: 'weights', name: 'weights', schema: kernelSchema }], parameters: [edgeKernel],
    implementations: [openCvSpec('edge-kernel')],
    presentation: {
      description: '按所选算子生成实际卷积核。Roberts、Prewitt、Sobel、Laplacian 和 Kirsch 使用固定系数；LoG 先生成脉冲响应，再经高斯平滑和拉普拉斯得到 5×5 核。',
      formulas: [{ label: '边缘响应', latex: 'S(x,y)=\\sum_{u,v}K(u,v)\\,I(x+u,y+v)' }],
      codeTemplates: [{ label: '边缘核', language: 'javascript',
        source: '// 固定核：weights.data32F.set(coefficients)\n// LoG：cv.Laplacian(cv.GaussianBlur(impulse), weights, cv.CV_32F)' }],
    },
  },
  {
    id: 'log-dog', version, label: 'LoG 与 DoG',
    inputs: [port('input')],
    outputs: [port('first'), port('second'), port('response', responseSchema), port('image')],
    parameters: [scaleMode, scaleSize('size1', '第一尺度', 3), scaleSize('size2', '第二尺度', 7)],
    implementations: [openCvSpec('log-dog')],
    presentation: {
      description: 'LoG 对一次高斯平滑结果做拉普拉斯，突出亮暗变化；DoG 用两次不同尺度的高斯平滑相减，近似尺度空间中的带通响应。响应图保留正负号，显示图取绝对值。',
      formulas: [
        { label: '高斯拉普拉斯', latex: '\\operatorname{LoG}(I)=\\nabla^2(G_{\\sigma}*I)' },
        { label: '高斯差分', latex: '\\operatorname{DoG}(I)=G_{\\sigma_1}*I-G_{\\sigma_2}*I' },
      ],
      codeTemplates: [{ label: 'LoG 与 DoG', language: 'javascript',
        source: 'cv.GaussianBlur(gray, first, size1, 0)\ncv.Laplacian(first, response, cv.CV_32F)\ncv.subtract(blur1, blur2, response)\ncv.convertScaleAbs(response, image)' }],
    },
  },
  {
    id: 'gabor-kernel', version, label: '生成 Gabor 核',
    inputs: [], outputs: [{ id: 'weights', name: 'weights', schema: kernelSchema }],
    parameters: [gaborTheta, gaborSize, gaborSigma, gaborLambda, gaborGamma],
    implementations: [openCvSpec('gabor-kernel')],
    presentation: {
      description: '浏览器 OpenCV.js 未提供 Gabor 核函数，本步按公式生成实际核系数：核大小 kernel 决定邻域范围，x′ 沿方向 θ（theta）展开，λ（lambda）控制条纹周期，σ（sigma）控制包络宽度，γ（gamma）控制横纵比。后续滤波仍调用 OpenCV 的 filter2D。',
      formulas: [{ label: 'Gabor 核', latex: 'g(x,y)=\\exp\\!\\left(-\\frac{x\'^2+\\gamma^2y\'^2}{2\\sigma^2}\\right)\\cos\\!\\left(\\frac{2\\pi x\'}{\\lambda}\\right),\\quad x\'=x\\cos\\theta+y\\sin\\theta' }],
      codeTemplates: [{ label: '核生成与滤波', language: 'javascript',
        source: '// 按公式填充 weights.data32F\ncv.filter2D(gray, response, cv.CV_32F, weights)' }],
    },
  },
  {
    id: 'gabor-energy', version, label: '组合方向能量',
    inputs: ['response-0', 'response-1', 'response-2', 'response-3'].map(id => port(id, responseSchema)),
    outputs: [port('energy', responseSchema)],
    implementations: [openCvSpec('gabor-energy')],
    presentation: {
      description: '把四个方向的 Gabor 响应分别平方后相加，得到方向能量。强纹理在对应方向上产生更大的响应。',
      formulas: [{ label: '方向能量', latex: 'E(x,y)=\\sum_{i=0}^{3}R_i(x,y)^2' }],
      codeTemplates: [{ label: '能量组合', language: 'javascript',
        source: 'cv.multiply(r0, r0, square0)\ncv.add(square0, square1, energy)\ncv.add(energy, square2, energy)\ncv.add(energy, square3, energy)' }],
    },
  },
  {
    id: 'integral-image', version, label: '计算积分图',
    inputs: [port('input')], outputs: [port('integral', integralSchema)],
    implementations: [openCvSpec('integral-image')],
    presentation: {
      description: '积分图每个位置保存原图左上角到该位置的灰度总和。第一行和第一列为零，因此任意矩形区域的和可由四个角的值相减得到。',
      formulas: [{ label: '积分图', latex: 'S(x,y)=\\sum_{i<x,\\,j<y}I(i,j)' },
        { label: '矩形和', latex: '\\sum_{\\text{rect}}I=S(x_2,y_2)-S(x_1,y_2)-S(x_2,y_1)+S(x_1,y_1)' }],
      codeTemplates: [{ label: '积分图', language: 'javascript', source: 'cv.integral(gray, integral, cv.CV_32S)' }],
    },
  },
  {
    id: 'threshold-image', version, label: '二值化',
    inputs: [port('input')], outputs: [port('binary', binary)], parameters: [binaryThreshold],
    implementations: [openCvSpec('threshold-image')],
    presentation: {
      description: '输入是灰度图。灰度大于阈值的像素变成白色 255，其余变成黑色 0。连通域分析读取这张二值图。',
      formulas: [{ label: '固定阈值', latex: 'B(x,y)=\\begin{cases}255 & I(x,y)>t\\\\0 & I(x,y)\\le t\\end{cases},\\quad t={threshold}' }],
      codeTemplates: [{ label: '二值化', language: 'javascript', source: 'cv.threshold(gray, binary, {threshold}, 255, cv.THRESH_BINARY)' }],
    },
  },
  {
    id: 'connected-components', version, label: '连通域分析',
    inputs: [port('binary', binary)],
    outputs: [port('labels', componentSchema), port('stats', componentStatsSchema), port('colored', cornerOverlay)],
    implementations: [openCvSpec('connected-components')],
    presentation: {
      description: '输入是二值图。按八连通把相邻的前景像素并成区域，给每个区域一个整数标签，并统计外接框、面积和中心。彩色图按标签着色，便于对照区域。',
      formulas: [{ label: '八连通标记', latex: '\\operatorname{label}(p)=\\operatorname{label}(q)\\quad\\text{若 }p,q\\text{ 在 8 邻域内相连}' }],
      codeTemplates: [{ label: '连通域', language: 'javascript',
        source: 'cv.connectedComponentsWithStats(binary, labels, stats, centroids, 8, cv.CV_32S)\ncv.applyColorMap(scaledLabels, colored, cv.COLORMAP_JET)' }],
    },
  },
  {
    id: 'geometric-normalize', version, label: '几何归一化',
    inputs: [port('input', rgba)],
    outputs: [port('image', rgba), port('matrix', transformSchema)],
    parameters: [angleParameter, scaleParameter],
    implementations: [openCvSpec('geometric-normalize')],
    presentation: {
      description: '输入是彩色原图。以图像中心构造旋转和缩放矩阵，再按反射边界重采样到原尺寸。矩阵的前两行给出实际仿射参数。',
      formulas: [{ label: '仿射变换', latex: '\\begin{bmatrix}u\\\\v\\end{bmatrix}=s\\begin{bmatrix}\\cos\\theta&-\\sin\\theta\\\\\\sin\\theta&\\cos\\theta\\end{bmatrix}\\begin{bmatrix}x-c_x\\\\y-c_y\\end{bmatrix}+\\begin{bmatrix}c_x\\\\c_y\\end{bmatrix}' }],
      codeTemplates: [{ label: '旋转与缩放', language: 'javascript',
        source: 'const matrix = cv.getRotationMatrix2D(center, {angle}, {scale})\ncv.warpAffine(rgba, image, matrix, size, cv.INTER_LINEAR, cv.BORDER_REFLECT_101)' }],
    },
  },
]
