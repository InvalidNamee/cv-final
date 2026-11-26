export type Algorithm = 'gaussian' | 'contrast' | 'convolution' | 'harris' | 'canny'
export type Matrix = number[][]

export interface ProcessResult {
  imageBase64: string
  algorithm: Algorithm
  params: Record<string, unknown> & { matrix?: Matrix }
  backend: string
}

export const ALGORITHMS: Record<Algorithm, { name: string; call: string; purpose: string; description: string; keys: string[] }> = {
  gaussian: { name: '高斯平滑', call: 'GaussianBlur', purpose: '平滑图像、抑制噪声', description: '核越大，参与加权平均的邻域越宽，图像越平滑。', keys: ['kernelSize'] },
  contrast: { name: '对比度调整', call: 'convertScaleAbs', purpose: '增强低对比度图像', description: '像素值乘以增益后截断到 0–255，增益过大时亮部会饱和。', keys: ['gain'] },
  convolution: { name: '预设核卷积', call: 'filter2D', purpose: '用 3×3 核锐化或均值滤波', description: '用所选 3×3 核对图像滤波：锐化核突出细节，均值核平滑图像。', keys: ['kernel'] },
  harris: { name: 'Harris 角点', call: 'goodFeaturesToTrack', purpose: '检测角点特征', description: '按 Harris 响应选取角点并以红点标出。质量阈值越高，保留的角点越少。', keys: ['qualityLevel'] },
  canny: { name: 'Canny 边缘', call: 'Canny', purpose: '提取图像边缘', description: '高于高阈值的像素为强边缘；介于两阈值之间且与强边缘相连的像素保留为弱边缘。低阈值须小于高阈值。', keys: ['low', 'high'] },
}
export const KERNELS: Record<string, { name: string; matrix: Matrix }> = {
  sharpen: { name: '锐化', matrix: [[0, -1, 0], [-1, 5, -1], [0, -1, 0]] },
  mean: { name: '均值', matrix: [[1 / 9, 1 / 9, 1 / 9], [1 / 9, 1 / 9, 1 / 9], [1 / 9, 1 / 9, 1 / 9]] },
}
export const PARAM_LABELS: Record<string, string> = {
  kernelSize: '核大小', gain: '增益', kernel: '预设核', qualityLevel: '质量阈值', low: '低阈值', high: '高阈值',
}

// 结果信息中的参数取值以界面名称展示
export function formatParam(key: string, value: unknown) {
  if (key === 'kernel' && typeof value === 'string') return KERNELS[value]?.name ?? value
  if (key === 'kernelSize') return `${value} × ${value}`
  return String(value)
}
