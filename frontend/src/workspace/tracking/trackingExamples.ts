export interface YunetCandidate {
  id: string
  box: [number, number, number, number]
  stride: number
  cls: number
  obj: number
  score: number
  nmsSuppressedBy: string | null
  note: string
  status: '保留输出' | 'NMS 抑制' | '低于阈值'
}

export function evaluateYunetExample(scoreThreshold: number) {
  const scales = [
    { level: 'C3 / P3', stride: 8, shape: '80 × 45 × 64', focus: '小人脸与密集局部细节' },
    { level: 'C4 / P4', stride: 16, shape: '40 × 23 × 64', focus: '中尺度正脸/微侧脸' },
    { level: 'C5 / P5', stride: 32, shape: '20 × 12 × 64', focus: '大尺度近景人脸' },
  ] as const

  const raw: Omit<YunetCandidate, 'status'>[] = [
    { id: 'C1', box: [120, 76, 112, 134], stride: 16, cls: 0.96, obj: 0.92, score: 0.94, nmsSuppressedBy: null, note: '主正脸高分候选' },
    { id: 'C2', box: [128, 82, 108, 130], stride: 16, cls: 0.84, obj: 0.74, score: 0.79, nmsSuppressedBy: 'C1', note: '与 C1 IoU = 0.78' },
    { id: 'C3', box: [402, 108, 88, 106], stride: 8, cls: 0.90, obj: 0.84, score: 0.87, nmsSuppressedBy: null, note: '右侧清晰人脸' },
    { id: 'C4', box: [274, 152, 64, 78], stride: 8, cls: 0.62, obj: 0.49, score: 0.55, nmsSuppressedBy: null, note: '半遮挡偏转人脸' },
  ]

  const c1Kept = raw[0].score >= scoreThreshold
  const candidates: YunetCandidate[] = raw.map(item => {
    let status: YunetCandidate['status']
    if (item.score < scoreThreshold) status = '低于阈值'
    else if (item.nmsSuppressedBy === 'C1' && c1Kept) status = 'NMS 抑制'
    else status = '保留输出'
    return { ...item, status }
  })

  return {
    imageSize: { width: 640, height: 360 },
    scales,
    candidates,
    keptCount: candidates.filter(c => c.status === '保留输出').length,
  }
}

export function evaluateHaarExample(scoreThreshold: number) {
  const grayPatch = [
    [24, 32, 198, 212],
    [28, 36, 204, 216],
    [42, 46, 192, 204],
    [46, 50, 186, 198],
  ]

  const integral = Array.from({ length: 5 }, () => Array(5).fill(0))
  for (let r = 1; r <= 4; r++) {
    for (let c = 1; c <= 4; c++) {
      integral[r][c] = grayPatch[r - 1][c - 1] + integral[r - 1][c] + integral[r][c - 1] - integral[r - 1][c - 1]
    }
  }

  // 右上 2×2 明亮人脸区域 [row 0..2, col 2..4]
  const ibr = integral[2][4]
  const itr = integral[0][4]
  const ibl = integral[2][2]
  const itl = integral[0][2]
  const rectSum = ibr - itr - ibl + itl

  const funnel = [
    { stage: '初始滑窗总数', remaining: 12480 },
    { stage: 'Stage 5 后', remaining: 1820 },
    { stage: 'Stage 12 后', remaining: 310 },
    { stage: 'Stage 19 后', remaining: 18 },
    { stage: 'Stage 25 通过', remaining: 4 },
  ]

  const rawClusters = [
    { id: 'G1', box: [126, 82, 118, 118] as [number, number, number, number], rawWeight: 6.4, neighbors: 9 },
    { id: 'G2', box: [404, 110, 92, 92] as [number, number, number, number], rawWeight: 2.8, neighbors: 6 },
    { id: 'G3', box: [270, 160, 58, 58] as [number, number, number, number], rawWeight: 0.8, neighbors: 5 },
  ]

  const clusters = rawClusters.map(item => {
    const score = Number(Math.min(0.98, 0.55 + 0.43 * (1 - Math.exp(-Math.max(0, item.rawWeight) / 6))).toFixed(2))
    return {
      ...item,
      score,
      kept: score >= scoreThreshold,
    }
  })

  return {
    grayPatch,
    integral,
    workedRect: { ibr, itr, ibl, itl, sum: rectSum },
    funnel,
    clusters,
    keptCount: clusters.filter(c => c.kept).length,
  }
}

export function boxIoU(a: readonly [number, number, number, number], b: readonly [number, number, number, number]) {
  const x1 = Math.max(a[0], b[0])
  const y1 = Math.max(a[1], b[1])
  const x2 = Math.min(a[0] + a[2], b[0] + b[2])
  const y2 = Math.min(a[1] + a[3], b[1] + b[3])
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1)
  const union = a[2] * a[3] + b[2] * b[3] - inter
  return union > 0 ? inter / union : 0
}

export interface TrackerEvalParams {
  scoreThreshold: number
  lowScoreThreshold: number
  iouThreshold: number
  maxAge: number
  detectInterval: number
}

export function evaluateTrackerExample(mode: 'bytetrack' | 'sort', params: TrackerEvalParams) {
  const tracks = [
    {
      trackId: 1,
      stateVec: '[176, 143, 112, 134, +4.0, +0.5, 0, 0]',
      predictedBox: [124, 77, 112, 134] as [number, number, number, number],
      timeSinceUpdate: 1,
      role: '左侧清晰人脸',
    },
    {
      trackId: 2,
      stateVec: '[446, 161, 88, 106, -3.5, +1.0, 0, 0]',
      predictedBox: [399, 109, 88, 106] as [number, number, number, number],
      timeSinceUpdate: 1,
      role: '右侧短时遮挡人脸',
    },
    {
      trackId: 3,
      stateVec: '[260, 150, 72, 84, +0.8, 0.0, 0, 0]',
      predictedBox: [224, 108, 72, 84] as [number, number, number, number],
      timeSinceUpdate: 19,
      role: '历史丢失缓冲目标',
    },
  ]

  const detections = [
    { id: 'D1', box: [126, 78, 112, 134] as [number, number, number, number], score: 0.94, note: '左侧正脸高分检出' },
    { id: 'D2', box: [401, 110, 88, 106] as [number, number, number, number], score: 0.32, note: '右侧遮挡低分检出' },
    { id: 'D3', box: [292, 212, 84, 98] as [number, number, number, number], score: 0.78, note: '新进入画面人脸' },
  ]

  const highDets = detections.filter(d => d.score >= params.scoreThreshold)
  const lowDets = mode === 'bytetrack'
    ? detections.filter(d => d.score >= params.lowScoreThreshold && d.score < params.scoreThreshold)
    : []

  const stage1Matrix = tracks.map(track => ({
    trackId: track.trackId,
    cells: highDets.map(det => {
      const iou = boxIoU(track.predictedBox, det.box)
      const matched = (track.trackId === 1 && det.id === 'D1' && iou >= params.iouThreshold)
      return {
        detId: det.id,
        iou: Number(iou.toFixed(2)),
        cost: Number((1 - iou).toFixed(2)),
        matched,
      }
    }),
  }))

  const t1MatchedD1 = stage1Matrix[0]?.cells.some(c => c.detId === 'D1' && c.matched) ?? false
  const t2MatchedHigh = stage1Matrix[1]?.cells.some(c => c.matched) ?? false
  const d3Matched = stage1Matrix.some(row => row.cells.some(c => c.detId === 'D3' && c.matched))

  const d2InLow = lowDets.find(d => d.id === 'D2')
  const rescueIoU = Number(boxIoU(tracks[1].predictedBox, detections[1].box).toFixed(2))
  const t2Rescued = mode === 'bytetrack' && !t2MatchedHigh && Boolean(d2InLow) && rescueIoU >= params.iouThreshold

  const managedTracks = [
    {
      trackId: 1,
      status: t1MatchedD1 ? '活跃 · 命中更新' : '丢失缓冲',
      detail: t1MatchedD1 ? '一阶段 D1 (0.94) 命中，Kalman 更新速度' : '高分阈值过高，未匹配 D1',
    },
    {
      trackId: 2,
      status: t2MatchedHigh ? '活跃 · 高分命中' : t2Rescued ? '活跃 · 二阶段挽救成功' : '丢失缓冲 (未挽救)',
      detail: mode === 'bytetrack'
        ? (t2Rescued
          ? `低分框 D2 (0.32 ∈ [${params.lowScoreThreshold.toFixed(2)}, ${params.scoreThreshold.toFixed(2)})) IoU=${rescueIoU} 挽救原 ID`
          : `D2 (0.32) 未进入或未达到 IoU=${params.iouThreshold.toFixed(2)}，保持 #2 缓冲等待`)
        : 'SORT 无低分补配阶段，D2 (0.32) 直接丢弃，#2 进入丢失缓冲',
    },
    {
      trackId: 3,
      status: 19 > params.maxAge ? '超时移除 (> maxAge)' : '保留缓冲',
      detail: 19 > params.maxAge
        ? `未更新 19 帧已超过上限 maxAge=${params.maxAge}，销毁轨迹`
        : `未更新 19 帧 ≤ maxAge=${params.maxAge}，继续按 Kalman 外推`,
    },
  ]

  if (highDets.some(d => d.id === 'D3') && !d3Matched) {
    managedTracks.push({
      trackId: 4,
      status: '新建 ID #4',
      detail: `未配对高分框 D3 (0.78 ≥ ${params.scoreThreshold.toFixed(2)}) 初始化新轨迹`,
    })
  }

  return {
    tracks,
    detections,
    highDets,
    lowDets,
    stage1Matrix,
    rescue: {
      applicable: mode === 'bytetrack',
      d2Eligible: Boolean(d2InLow),
      iou: rescueIoU,
      rescued: t2Rescued,
      reason: mode === 'sort'
        ? 'SORT 仅保留高分检测，低分框 D2 (0.32) 被过滤丢弃。'
        : t2Rescued
          ? `D2 (0.32) 命中未匹配活跃轨迹 #2（IoU = ${rescueIoU} ≥ ${params.iouThreshold.toFixed(2)}），成功延续 ID #2。`
          : `低分下限 ${params.lowScoreThreshold.toFixed(2)} 或 IoU 阈值 ${params.iouThreshold.toFixed(2)} 过滤了 D2 (0.32)，#2 未被挽救。`,
    },
    managedTracks,
    bypassConfigured: params.detectInterval > 1,
  }
}
