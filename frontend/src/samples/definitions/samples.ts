export const SAMPLES: readonly Sample[] = [
  { id: 'canny-shapes', name: '示例图像', url: '/samples/canny-shapes.png', type: 'image', purpose: '边缘、卷积、颜色与连通区域' },
  { id: 'moving-shapes', name: '示例视频', url: '/samples/moving-shapes.mp4', type: 'video', poster: '/samples/moving-shapes-poster.png', purpose: '暂停并选取静态画面' },
  { id: 'shapes-low-contrast', name: '低对比度图像', url: '/samples/shapes-low-contrast.png', type: 'image', purpose: '灰度归一化与直方图均衡化' },
  { id: 'feature-texture', name: '纹理样例', url: '/samples/feature-texture.png', type: 'image', purpose: '角点、ORB、Gabor 与视觉词袋' },
  { id: 'basic-detail', name: '细节样例', url: '/samples/basic-detail.png', type: 'image', purpose: '滤波、尺度响应与积分图' },
]

export type Sample = { id: string; name: string; url: string; purpose: string } &
  ({ type: 'image' } | { type: 'video'; poster: string })

export const CATEGORY_DEMO_IDS: Readonly<Record<string, readonly string[]>> = {
  'basic-image-processing': ['canny-shapes', 'moving-shapes', 'shapes-low-contrast', 'basic-detail', 'feature-texture'],
  'feature-extraction': ['feature-texture', 'canny-shapes', 'moving-shapes'],
}

export function categorySamples(categoryId?: string, configured?: readonly string[]) {
  const ids = configured ?? (categoryId ? CATEGORY_DEMO_IDS[categoryId] ?? [] : undefined)
  if (!ids) return SAMPLES
  return ids.flatMap(id => {
    const match = SAMPLES.find(sample => sample.id === id)
    return match ? [match] : []
  })
}
