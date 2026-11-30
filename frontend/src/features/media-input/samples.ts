export const SAMPLES = [
  { id: 'canny-shapes', name: '示例图像', url: '/samples/canny-shapes.png' },
  { id: 'moving-shapes', name: '示例视频', url: '/samples/moving-shapes.mp4' },
]

export type Sample = (typeof SAMPLES)[number]
