export const SAMPLES = [
  { id: 'canny-shapes', name: '示例图像', url: '/samples/canny-shapes.png' },
  { id: 'moving-shapes', name: '示例视频', url: '/samples/moving-shapes.mp4' },
  { id: 'shapes-low-contrast', name: '低对比度图像', url: '/samples/shapes-low-contrast.png' },
]

export type Sample = (typeof SAMPLES)[number]
