import type { OperationPresentation } from '../../core/schema/presentation'

export interface ParamDoc {
  key: string
  label: string
  description: string
  onlyByteTrack?: boolean
}

export const TRACKING_PARAM_DOCS: readonly ParamDoc[] = [
  { key: 'detector', label: '人脸检测器', description: '选择每帧定位人脸的算法：YuNet 同时输出 5 个关键点且抗侧脸更强；Haar 级联基于传统积分图特征，可用于速度与效果对照。' },
  { key: 'tracker', label: '多目标追踪器', description: '选择跨帧关联策略：ByteTrack 对高/低分检测分两阶段匹配以稳住 ID；SORT 仅保留高分框做单阶段关联。' },
  { key: 'scoreThreshold', label: '检测置信度阈值', description: '大于或等于该阈值的检测框视为高可信目标，可参与第一阶段匹配并初始化新 Track ID（0.30–0.90）。' },
  { key: 'lowScoreThreshold', label: '低分关联阈值', description: '仅 ByteTrack 使用：介于该阈值与检测阈值之间的低分框参与第二阶段关联，在短时遮挡或模糊帧延续既有 ID（0.10–0.50）。', onlyByteTrack: true },
  { key: 'iouThreshold', label: 'IoU 关联阈值', description: 'Kalman 预测框与当帧检测框交并比下限；阈值越高匹配要求越严格，防止邻近人脸串号（0.10–0.70）。' },
  { key: 'maxAge', label: '丢失容忍帧数', description: '目标连续未命中检测的最大保留帧数；期间依靠 Kalman 预测维持框位置与 ID，超时后清理（5–60 帧）。' },
  { key: 'detectInterval', label: '检测跳帧间隔', description: '已有轨迹时每 N 帧执行一次人脸检测，中间帧直接采用 Kalman 滤波预测坐标，可直观观察算力节省与运动预测效果（1–5 帧）。' },
  { key: 'trailLength', label: '轨迹保留长度', description: '画面中保留的历史中心点连线长度，仅控制叠加绘制长度，不影响后端追踪计算（5–60 帧）。' },
  { key: 'showLandmarks', label: '显示 5 关键点', description: '开启后绘制 YuNet 检出的双眼、鼻尖与左右嘴角（Haar 检测器无关键点数据）。' },
  { key: 'showTrails', label: '显示运动轨迹', description: '开启后按目标 Track ID 绘制连续中心点轨迹折线。' },
]


export const controlOwner: Record<string, string> = {
  detector: 'sample', detectInterval: 'sample',
  tracker: 'match', scoreThreshold: 'match', iouThreshold: 'match',
  lowScoreThreshold: 'rescue', maxAge: 'manage',
  trailLength: 'overlay', showLandmarks: 'overlay', showTrails: 'overlay',
}

export function controlOwnerForArch(
  arch: 'yunet' | 'haar' | 'bytetrack' | 'sort',
  key: string,
): string | undefined {
  if (arch === 'yunet') return key === 'scoreThreshold' ? 'decode' : undefined
  if (arch === 'haar') return key === 'scoreThreshold' ? 'merge' : undefined
  if (key === 'detectInterval') return 'predict'
  if (key === 'scoreThreshold' || key === 'iouThreshold') return 'match'
  if (key === 'lowScoreThreshold') return arch === 'bytetrack' ? 'rescue' : undefined
  if (key === 'maxAge') return 'manage'
  return undefined
}

function explain(description: string, latex: string, source: string, language = 'python'): OperationPresentation {
  return {
    description,
    formulas: [{ label: '计算方法', latex }],
    codeTemplates: [{ label: '关键步骤示意', source, language }],
  }
}

export const explanations = {
  sample: explain('浏览器等比缩小视频帧，长边最多 640 px，编码 JPEG 后交给 CPU 解码为 BGR。没有历史轨迹时立即检测，已有轨迹时按帧序号决定是否只预测。',
    's=\\min(1,640/\\max(W,H))',
    'image = cv2.imdecode(buffer, cv2.IMREAD_COLOR)\npredicted_only = has_tracks and frame_index % {detectInterval} != 0'),
  backbone: explain('YuNet 的 ConvStem 先用步幅 2 的卷积提取局部边缘。逐点卷积混合通道，深度卷积在各通道独立扫描。池化逐级缩小空间尺寸，留下步幅 8、16、32 的三组 64 通道特征。',
    'C_s\\in\\mathbb R^{64\\times H_s\\times W_s},\\quad s\\in\\{8,16,32\\}',
    'x = conv_stem(image)\nc3 = stage8(x)\nc4 = stage16(c3)\nc5 = stage32(c4)'),
  fpn: explain('Tiny FPN 先将最粗尺度特征放大两倍，与中间尺度逐点相加，再向细尺度传递。浅层保留定位细节，深层提供更大范围的人脸轮廓。',
    'P_s=f_s(C_s+\\mathrm{Up}_2(P_{2s}))',
    'p5 = refine32(c5)\np4 = refine16(c4 + resize2x(p5))\np3 = refine8(c3 + resize2x(p4))'),
  heads: explain('三个尺度各输出四组预测，共 12 个 ONNX 输出。每个网格位置给出分类概率、目标分数、中心偏移与宽高编码，以及五个点的横纵偏移。三个尺度的同类结果在图中归为一组。',
    '1+1+4+5\\times2=16',
    'names = [f"{head}_{s}" for head in ("cls", "obj", "bbox", "kps")\n         for s in (8, 16, 32)]\noutputs = net.forward(names)'),
  decode: explain('FaceDetectorYN 合并分类与目标分数，用网格和步幅还原中心、宽高及关键点，筛掉低分候选，再以 NMS 去重。每行依次包含框、五对坐标和分数。ByteTrack 检测下限取高低阈值中较小者，SORT 使用高分阈值。',
    'q=\\sqrt{p_{cls}p_{obj}},\\quad x_c=(j+t_x)s,\\quad w=s e^{t_w}',
    'detector.setInputSize((width, height))\ndetector.setScoreThreshold({floorScore})\n_, rows = detector.detect(image)\n# NMS 0.3, top_k 100\nif rows is not None:\n    boxes, points, scores = rows[:, :4], rows[:, 4:14], rows[:, 14]'),
  gray: explain('Haar 只处理亮度。先将 BGR 转为单通道，再用累积分布拉开灰度层次，减少局部明暗差异对矩形特征的干扰。',
    'Y=0.114B+0.587G+0.299R',
    'gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)\ngray = cv2.equalizeHist(gray)'),
  integral: explain('级联内部通过积分图累计左上区域的亮度。矩形像素和只需四次取值，亮暗矩形之差构成人脸区域的局部特征。',
    'S=I_{br}-I_{tr}-I_{bl}+I_{tl}',
    'ii = cv2.integral(gray)\ns = ii[y2,x2] - ii[y1,x2] - ii[y2,x1] + ii[y1,x1]'),
  scan: explain('在不同分辨率下滑动窗口，从 28 px 起查找不同大小的人脸。相邻尺度相差 1.1 倍，尺度越密计算量越大。',
    'w_k\\approx 28\\cdot1.1^k',
    'scale = 1.1\nmin_size = (28, 28)'),
  cascade: explain('每级累加弱分类器的判断。窗口在任一级低于该级阈值就提前淘汰，只有通过全部级别的候选才参与合并。',
    '\\sum_i a_{ki}h_{ki}(x)\\geq b_k',
    'for stage in stages:\n    if stage.score(window) < stage.threshold:\n        break'),
  merge: explain('detectMultiScale3 内部合并邻近矩形，minNeighbors 设为 5。后端把级联权重压缩为追踪用分数，再按检测下限过滤。此分数未经概率校准，Haar 不产生关键点。',
    'q=0.55+0.43(1-e^{-\\max(0,w)/6})',
    'boxes, _, weights = cascade.detectMultiScale3(gray, scaleFactor=1.1,\n    minNeighbors=5, minSize=(28, 28), outputRejectLevels=True)\nfor weight in weights:\n    score = min(0.98, 0.55 + 0.43 * (1 - exp(-max(0, weight) / 6)))'),
  predict: explain('上一帧每条轨迹的中心、宽高及四个速度组成八维状态。Kalman 匀速模型先外推一帧并增加不确定性。预测框用于关联，跳帧时直接送往轨迹管理。',
    '\\hat x_t=F x_{t-1},\\quad P_t^-=FP_{t-1}F^T+Q',
    'x = F @ x\nP = F @ P @ F.T + Q\ntime_since_update += 1'),
  match: explain('将所有预测框与高分检测两两计算交并比，用匈牙利算法最小化总成本，分配后再剔除交并比不足的配对。SORT 在这里结束关联，ByteTrack 将余项送往补配。',
    '\\mathrm{IoU}(A,B)=\\frac{|A\\cap B|}{|A\\cup B|},\\quad C=1-\\mathrm{IoU}',
    'high = [d for d in detections if d.score >= {scoreThreshold}]\nrows, cols = linear_sum_assignment(1.0 - ious)\npairs = [(i, j) for i, j in zip(rows, cols) if ious[i,j] >= {iouThreshold}]'),
  rescue: explain('ByteTrack 仅用低分框补配刚刚活跃且首轮未配对的轨迹。使用相同的 IoU 分配和过滤规则，低分框只能延续已有 ID。下限达到高分阈值时低分区间为空。',
    '\\tau_l\\le q<\\tau_h,\\quad \\Delta t=1',
    'low = [d for d in detections if {lowScoreThreshold} <= d.score < {scoreThreshold}]\nrecent = [t for t in unmatched if t.time_since_update == 1]\nextra = associate(recent, low, {iouThreshold})'),
  manage: explain('命中时按观测修正预测，增加命中数并清零未更新时间。只有未配对的高分框创建 ID。未命中和纯预测帧保留预测位置，标记丢失缓冲，超过期限移除。',
    'x_t=\\hat x_t+K(z_t-H\\hat x_t),\\quad \\Delta t\\le A',
    'for track, detection in matches:\n    track.update(detection)\ntracks.extend(new_track(d) for d in unmatched_high)\ntracks = [t for t in tracks if t.time_since_update <= {maxAge}]'),
  overlay: explain('按响应图像尺寸将轨迹框映射到画布。颜色由 ID 决定，活跃与丢失缓冲使用文字区分。表格坐标以送检图像左上角为原点，宽高以像素计。暂停也能调整叠加显示。',
    'x\'=x W_{canvas}/W,\\quad y\'=y H_{canvas}/H',
    'const color = colorForTrack(track.trackId)\nif ({showTrails}) drawTrail(track.trail.slice(-{trailLength}), color)\nif ({showLandmarks} && track.landmarks) drawPoints(track.landmarks)', 'typescript'),
}
