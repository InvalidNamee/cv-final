export const SAMPLES: readonly Sample[] = [
  { id: 'canny-shapes', name: '经典人像（Astronaut）', url: '/samples/canny-shapes.png', type: 'image', purpose: '边缘、卷积与颜色空间' },
  { id: 'moving-shapes', name: '实景行人短片', url: '/samples/moving-shapes.mp4', type: 'video', poster: '/samples/moving-shapes-poster.png', purpose: '暂停并选取静态画面' },
  { id: 'shapes-low-contrast', name: '低对比度月面（Moon）', url: '/samples/shapes-low-contrast.png', type: 'image', purpose: '灰度归一化与直方图均衡化' },
  { id: 'feature-texture', name: '建筑立面纹理（Chapel）', url: '/samples/feature-texture.png', type: 'image', purpose: '角点、ORB/SIFT、Gabor 与词袋' },
  { id: 'basic-detail', name: '经典摄影师（Cameraman）', url: '/samples/basic-detail.png', type: 'image', purpose: '滤波、细节、尺度响应与积分图' },
  { id: 'classic-coins', name: '经典古币（Coins）', url: '/samples/classic-coins.png', type: 'image', purpose: '阈值分割与连通区域' },
]

export type Sample = { id: string; name: string; url: string; purpose: string } &
  ({ type: 'image' } | { type: 'video'; poster: string })

export const CATEGORY_DEMO_IDS: Readonly<Record<string, readonly string[]>> = {
  'basic-image-processing': ['canny-shapes', 'moving-shapes', 'shapes-low-contrast', 'basic-detail', 'feature-texture', 'classic-coins'],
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
