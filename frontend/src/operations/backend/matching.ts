import type { MatchingMode, MatchingParams, SiftKeypoint, SiftParams } from '../../api/matching'
import type { DataSchema } from '../../core/schema/data'
import type { ParameterSpec } from '../../core/schema/pipeline'
import { fetchCachedMatch, fetchCachedSift, getCachedMatch, getCachedSift } from '../../executors/backend/cache'
import { rgba } from '../opencv/schemas'
import { backendOperation, encodedImage, imageInput, png, port } from './operation'

export const matchingSummary: DataSchema = { type: 'matching-summary' }
export const siftArtifactSchema: DataSchema = { type: 'sift-artifact' }

export interface MatchStatistics {
  imageBase64: string
  keypointsA: number
  keypointsB: number
  rawMatchCount: number
  goodMatchCount: number
  inlierCount: number
  inlierRatio: number
  homography: number[][]
  timingMs: Record<string, number>
  stitchedSize?: { width: number; height: number }
}

export interface SiftArtifactData {
  kind: 'scale-space' | 'keypoints' | 'descriptors'
  imageBase64: string
  gaussianPyramidImageBase64?: string
  dogPyramidImageBase64?: string
  keypointsRichImageBase64?: string
  keypointCount?: number
  keypoints?: SiftKeypoint[]
  descriptorShape?: [number, number]
  descriptorsPreview?: {
    mean: number
    std: number
    l2NormMean: number
    heatmapImageBase64: string
    rows: number[][]
  }
  sigma?: number
  nOctaveLayers?: number
  timingMs?: Record<string, number>
}

export const matchingControls: ParameterSpec[] = [
  {
    id: 'detector',
    label: '描述子',
    description: '选择局部特征提取算子：sift 提取 128 维浮点描述子（具备尺度与旋转不变性），orb 提取 256 位二进制描述子（速度更快）。',
    type: 'string',
    default: 'sift',
    constraints: { choices: ['sift', 'orb'] },
    control: { controlId: 'select' },
  },
  {
    id: 'ratioThreshold',
    label: 'Lowe 比率阈值',
    description: '控制最近邻与次近邻距离比 d1 < r·d2：阈值越小筛选越严格，可剔除重复纹理引起的模糊误匹配。',
    type: 'number',
    default: 0.75,
    constraints: { min: 0.5, max: 0.95, step: 0.01 },
    control: { controlId: 'number' },
  },
  {
    id: 'ransacThreshold',
    label: 'RANSAC 重投影阈值',
    description: '判定匹配点对是否符合单应性变换 H 的最大重投影像素误差（px），越大越宽松，越小几何约束越严格。',
    type: 'number',
    default: 4,
    constraints: { min: 1, max: 10, step: 0.5 },
    control: { controlId: 'number' },
  },
  {
    id: 'maxMatches',
    label: '最多显示匹配数',
    description: '限制匹配对照画布最多绘制的连线条数（10–200），仅影响可视化密度，不改变 RANSAC 矩阵估计结果。',
    type: 'number',
    default: 60,
    constraints: { integer: true, min: 10, max: 200 },
    control: { controlId: 'number' },
  },
]

export const blendControl: ParameterSpec = {
  id: 'blendMode',
  label: '融合方式',
  description: '重叠区域像素合成方式：feather 使用距离变换边缘渐入渐出弱化接缝；average 在重叠区均匀平均混合。',
  type: 'string',
  default: 'feather',
  constraints: { choices: ['feather', 'average'] },
  control: { controlId: 'select' },
}

export const siftControls: ParameterSpec[] = [
  {
    id: 'nfeatures',
    label: '最多保留关键点数',
    description: '按极值响应强度降序截取最多保留的关键点数量（50–1000），决定后续 128 维描述子矩阵行数 N。',
    type: 'number',
    default: 200,
    constraints: { integer: true, min: 50, max: 1000, step: 10 },
    control: { controlId: 'number' },
  },
  {
    id: 'nOctaveLayers',
    label: '每组八度层数',
    description: 'SIFT 尺度金字塔每个八度内的采样层数 S（2–5）；总计生成 S+3 层高斯模糊图与 S+2 层 DoG 差分响应图。',
    type: 'number',
    default: 3,
    constraints: { integer: true, min: 2, max: 5, step: 1 },
    control: { controlId: 'number' },
  },
  {
    id: 'contrastThreshold',
    label: '对比度阈值',
    description: 'DoG 极值响应绝对值下限（0.01–0.12），调高可过滤平坦区域低对比度噪点，仅保留显著特征点。',
    type: 'number',
    default: 0.04,
    constraints: { min: 0.01, max: 0.12, step: 0.01 },
    control: { controlId: 'number' },
  },
  {
    id: 'edgeThreshold',
    label: '边缘响应比阈值',
    description: 'Hessian 主曲率比阈值 r（3–20），用于抑制强边缘上的不稳定极值点；阈值越大允许保留越多的边缘候选。',
    type: 'number',
    default: 10,
    constraints: { min: 3, max: 20, step: 1 },
    control: { controlId: 'number' },
  },
  {
    id: 'sigma',
    label: '初始高斯标准差 σ',
    description: '第 0 组初始图像的高斯平滑核标准差 σ（0.8–2.4），控制局部细节平滑尺度与主方向直方图高斯窗半径。',
    type: 'number',
    default: 1.6,
    constraints: { min: 0.8, max: 2.4, step: 0.1 },
    control: { controlId: 'number' },
  },
]

const modeParam: ParameterSpec = {
  id: 'mode',
  label: '模式',
  type: 'string',
  default: 'match',
  constraints: { choices: ['match', 'stitch'] },
}

const hiddenBlendParam: ParameterSpec = {
  id: 'blendMode',
  label: '融合方式',
  type: 'string',
  default: 'feather',
  constraints: { choices: ['feather', 'average'] },
}

export const keypointsAPort = port('keypoints-a', '图 A 关键点', encodedImage)
export const keypointsBPort = port('keypoints-b', '图 B 关键点', encodedImage)
export const rawMatchesPort = port('raw-matches', '粗匹配连线', encodedImage)
export const inliersPort = port('inliers', 'RANSAC 内外点与单应性矩阵', matchingSummary)
export const warpedBPort = port('warped-b', '图 B 透视变换', encodedImage)
export const panoramaPort = port('panorama', '融合全景', encodedImage)

export const siftGrayPort = port('sift-gray', '单通道灰度图', encodedImage)
export const siftScaleSpacePort = port('sift-scale-space', '高斯与 DoG 尺度空间', siftArtifactSchema)
export const siftKeypointsPort = port('sift-keypoints', 'SIFT 极值关键点与主方向', siftArtifactSchema)
export const siftDescriptorsPort = port('sift-descriptors', '128 维梯度描述子矩阵', siftArtifactSchema)

function sessionKeyOf(metadata?: Readonly<Record<string, unknown>>): string {
  const key = metadata?.sessionKey
  if (typeof key !== 'string' || !key) throw new Error('缺少匹配会话缓存，请重新运行')
  return key
}

export const matchingOperations = [
  backendOperation({
    id: 'sift-grayscale',
    label: 'BGR → 单通道灰度化',
    inputs: [port('image', '输入图像', rgba)],
    outputs: [siftGrayPort],
    parameters: siftControls,
    presentation: {
      description: [
        '灰度预处理：SIFT 依赖图像亮度空间的高斯滤波与梯度差分，首先将输入 BGR 彩色图像按亮度加权转为单通道 8 位灰度图。',
        '右侧控制参数（nfeatures、nOctaveLayers、contrastThreshold、edgeThreshold、sigma）均在此阶段锁定运行快照并传给后续尺度空间构造与极值筛选。',
      ].join('\n'),
      formulas: [{ label: '亮度灰度转换', latex: 'I = 0.299R + 0.587G + 0.114B' }],
      codeTemplates: [{
        label: 'cv.cvtColor (BGR → GRAY)',
        language: 'python',
        source: `gray = cv.cvtColor(image, cv.COLOR_BGR2GRAY)
detector = cv.SIFT_create(
    nfeatures={nfeatures},
    nOctaveLayers={nOctaveLayers},
    contrastThreshold={contrastThreshold},
    edgeThreshold={edgeThreshold},
    sigma={sigma},
)`,
      }],
    },
  }, async call => {
    const params: SiftParams = {
      nfeatures: Number(call.parameters.nfeatures),
      nOctaveLayers: Number(call.parameters.nOctaveLayers),
      contrastThreshold: Number(call.parameters.contrastThreshold),
      edgeThreshold: Number(call.parameters.edgeThreshold),
      sigma: Number(call.parameters.sigma),
    }
    const { key, result } = await fetchCachedSift(imageInput(call, 'image'), params, call.signal)
    return {
      [siftGrayPort.id]: {
        schema: encodedImage,
        value: png(result.grayImageBase64),
        metadata: { backend: result.backend, sessionKey: key },
      },
    }
  }),

  backendOperation({
    id: 'sift-scale-space',
    label: '高斯金字塔与 DoG 差分空间',
    inputs: [siftGrayPort],
    outputs: [siftScaleSpacePort],
    presentation: {
      description: [
        '多尺度高斯卷积：以初始高斯标准差 sigma 为起点，在每个八度内按公比 2^(1/nOctaveLayers) 递增计算 nOctaveLayers + 3 层高斯模糊图像。',
        '高斯差分（DoG）：相邻两层高斯模糊图逐像素相减得到 nOctaveLayers + 2 层 DoG 响应图，用以近似尺度归一化的高斯拉普拉斯算子并寻找跨尺度局部极值。',
      ].join('\n'),
      formulas: [{ label: '高斯差分响应', latex: 'D(x,y,\\sigma) = L(x,y,k\\sigma) - L(x,y,\\sigma),\\quad k = 2^{1/S}' }],
      codeTemplates: [{
        label: 'Gaussian Pyramid + Difference of Gaussians',
        language: 'python',
        source: `scales = [sigma * (2 ** (i / n_octave_layers)) for i in range(n_octave_layers + 3)]
blurred = [cv.GaussianBlur(gray, (0, 0), sigmaX=s) for s in scales]
dog_maps = [blurred[i + 1].astype(np.float32) - blurred[i].astype(np.float32)
            for i in range(len(blurred) - 1)]`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[siftGrayPort.id])
    const result = getCachedSift(sessionKeyOf(source.metadata))
    const value: SiftArtifactData = {
      kind: 'scale-space',
      imageBase64: result.dogPyramidImageBase64,
      gaussianPyramidImageBase64: result.gaussianPyramidImageBase64,
      dogPyramidImageBase64: result.dogPyramidImageBase64,
      sigma: result.params.sigma,
      nOctaveLayers: result.params.nOctaveLayers,
    }
    return {
      [siftScaleSpacePort.id]: { schema: siftArtifactSchema, value, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'sift-keypoints',
    label: '3D 极值筛选与主方向分配',
    inputs: [siftScaleSpacePort],
    outputs: [siftKeypointsPort],
    presentation: {
      description: [
        '3D 非极大值与稳定性过滤：在当前层 8 邻域及上下相邻尺度各 9 邻域共 26 个像素内搜寻 DoG 极值，泰勒二阶拟合精修亚像素坐标后，用对比度阈值 contrastThreshold 剔除低响应点、用边缘响应比阈值 edgeThreshold 抑制强边缘响应。',
        '主方向分配：统计关键点尺度邻域 36 个方向分区的梯度直方图，取峰值作为主方向（圆半径表示特征尺度、射线表示主方向），最终按响应值保留最多 nfeatures 个关键点。',
      ].join('\n'),
      formulas: [{ label: 'Hessian 边缘响应判据', latex: '\\frac{\\mathrm{Tr}(H)^2}{\\mathrm{Det}(H)} < \\frac{(r + 1)^2}{r},\\quad r = \\text{edgeThreshold}' }],
      codeTemplates: [{
        label: 'cv.SIFT_create().detect + Draw Rich Keypoints',
        language: 'python',
        source: `sift = cv.SIFT_create(
    nfeatures=nfeatures,
    nOctaveLayers=n_octave_layers,
    contrastThreshold=contrast_threshold,
    edgeThreshold=edge_threshold,
    sigma=sigma,
)
keypoints = sift.detect(gray, None)
vis = cv.drawKeypoints(image, keypoints, None, flags=cv.DRAW_MATCHES_FLAGS_DRAW_RICH_KEYPOINTS)`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[siftScaleSpacePort.id])
    const result = getCachedSift(sessionKeyOf(source.metadata))
    const value: SiftArtifactData = {
      kind: 'keypoints',
      imageBase64: result.keypointsRichImageBase64,
      keypointsRichImageBase64: result.keypointsRichImageBase64,
      keypointCount: result.keypointCount,
      keypoints: result.keypoints,
    }
    return {
      [siftKeypointsPort.id]: { schema: siftArtifactSchema, value, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'sift-descriptors',
    label: '128 维梯度方向描述子与主输出',
    inputs: [siftKeypointsPort],
    outputs: [siftDescriptorsPort],
    presentation: {
      description: [
        '4×4×8 局部梯度描述子：将关键点邻域旋转至主方向以获得旋转不变性，划分为 4×4 个子网格并在每个子网格内统计 8 个方向的梯度幅值直方图，拼接形成 N×128 维描述向量。',
        'L2 归一化与截断：对 128 维向量先做单位 L2 归一化、以 0.2 阈值截断强照明突变后再二次归一化，使描述子对光照变化具备稳健不变性；主输出内同步堆叠关键点尺度图与均值/范数统计。',
      ].join('\n'),
      formulas: [{ label: '128 维描述子维度', latex: 'd = 4 \\times 4 \\text{ 子区域} \\times 8 \\text{ 梯度方向} = 128' }],
      codeTemplates: [{
        label: 'Compute & L2-Normalize 128-D Descriptors',
        language: 'python',
        source: `keypoints, descriptors = sift.detectAndCompute(gray, None)  # descriptors: (N, 128) float32
# 每个关键点对应 4x4 网格 × 8 方向（共 128 维），且经过 L2 截断归一化
l2_norms = np.linalg.norm(descriptors, axis=1)  # 约 512 (uint8 量化缩放后)`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[siftKeypointsPort.id])
    const result = getCachedSift(sessionKeyOf(source.metadata))
    const value: SiftArtifactData = {
      kind: 'descriptors',
      imageBase64: result.descriptorsPreview.heatmapImageBase64,
      keypointsRichImageBase64: result.keypointsRichImageBase64,
      keypointCount: result.keypointCount,
      keypoints: result.keypoints,
      descriptorShape: result.descriptorShape,
      descriptorsPreview: result.descriptorsPreview,
      timingMs: result.timingMs,
    }
    return {
      [siftDescriptorsPort.id]: { schema: siftArtifactSchema, value, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'match-detect-keypoints',
    label: '关键点与描述子提取',
    inputs: [port('imageA', '图像 A', rgba), port('imageB', '图像 B', rgba)],
    outputs: [keypointsAPort, keypointsBPort],
    parameters: [modeParam, ...matchingControls, hiddenBlendParam],
    presentation: {
      description: [
        '双图局部特征检测：分别对图像 A 和图像 B 转为单通道灰度图并提取关键点位置、尺度、主方向及特征描述子矩阵。',
        '描述子（detector）切换算法：选用 sift 时通过 DoG 尺度空间与 4×4×8 梯度直方图构建 128 维浮点描述子，配套欧氏距离（NORM_L2）；选用 orb 时通过 FAST 关键点与 BRIEF 旋转二进制编码构建 256 位描述子，配套汉明距离（NORM_HAMMING）。',
      ].join('\n'),
      codeTemplates: [{
        label: 'OpenCV SIFT / ORB 关键点检测',
        language: 'python',
        source: `if detector == "sift":
    extractor = cv.SIFT_create(nfeatures=2500)
    norm_type = cv.NORM_L2
else:
    extractor = cv.ORB_create(nfeatures=2500)
    norm_type = cv.NORM_HAMMING

kpA, descA = extractor.detectAndCompute(grayA, None)
kpB, descB = extractor.detectAndCompute(grayB, None)`,
      }],
    },
  }, async call => {
    const mode = call.parameters.mode === 'stitch' ? 'stitch' : 'match'
    const params: MatchingParams = {
      detector: call.parameters.detector === 'orb' ? 'orb' : 'sift',
      ratioThreshold: Number(call.parameters.ratioThreshold),
      ransacThreshold: Number(call.parameters.ransacThreshold),
      maxMatches: Number(call.parameters.maxMatches),
      ...(mode === 'stitch' ? { blendMode: call.parameters.blendMode === 'average' ? 'average' : 'feather' } : {}),
    }
    const { key, result } = await fetchCachedMatch(
      mode as MatchingMode,
      imageInput(call, 'imageA'),
      imageInput(call, 'imageB'),
      params,
      call.signal,
    )
    const metadata = { backend: result.backend, sessionKey: key }
    return {
      'keypoints-a': { schema: encodedImage, value: png(result.keypointsA.imageBase64), metadata },
      'keypoints-b': { schema: encodedImage, value: png(result.keypointsB.imageBase64), metadata },
    }
  }),

  backendOperation({
    id: 'match-ratio-filter',
    label: 'BFMatcher 与 Lowe 比率检验',
    inputs: [keypointsAPort, keypointsBPort],
    outputs: [rawMatchesPort],
    presentation: {
      description: [
        'k 近邻粗匹配：通过暴力匹配器 BFMatcher 在给定距离度量下为图像 A 每个描述子寻找图像 B 中距离最近（d1）与次近（d2）的两个候选。',
        'Lowe 比率阈值（ratioThreshold）：仅保留满足 d1 < ratioThreshold · d2 的唯一性强匹配（默认 0.75），比率越小过滤越严格，能有效剔除重复纹理或背景模糊匹配。',
      ].join('\n'),
      formulas: [{ label: 'Lowe 比率检验', latex: 'd_1 < r \\cdot d_2' }],
      codeTemplates: [{
        label: 'BFMatcher + Lowe Ratio',
        language: 'python',
        source: `matcher = cv.BFMatcher(norm_type)
knn_pairs = matcher.knnMatch(descA, descB, k=2)
good_matches = [
    best for best, second in knn_pairs
    if best.distance < ratio_threshold * second.distance
]`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[keypointsAPort.id])
    const key = sessionKeyOf(source.metadata)
    const result = getCachedMatch(key)
    return {
      'raw-matches': { schema: encodedImage, value: png(result.rawMatchesImageBase64), metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'match-ransac-homography',
    label: 'RANSAC 单应性估计',
    inputs: [rawMatchesPort],
    outputs: [inliersPort],
    presentation: {
      description: [
        'RANSAC 几何估计：每次随机抽取 4 对不共线候选点用直接线性变换求解 3×3 齐次单应性矩阵 H（图 B 坐标系映射到图 A 坐标系）。',
        'RANSAC 重投影阈值（ransacThreshold）：重投影误差小于该像素阈值的匹配被标记为绿色内点（inliers），超出则剔除为灰色外点；最多显示匹配数（maxMatches）仅限制渲染对照画布上的连线数量，不改变矩阵拟合本身。',
      ].join('\n'),
      formulas: [{ label: '单应性映射', latex: '\\mathbf{x}_A \\sim H\\,\\mathbf{x}_B' }],
      codeTemplates: [{
        label: 'cv.findHomography (RANSAC)',
        language: 'python',
        source: `pts_b = np.float32([kpB[m.trainIdx].pt for m in good_matches])
pts_a = np.float32([kpA[m.queryIdx].pt for m in good_matches])
H, mask = cv.findHomography(pts_b, pts_a, cv.RANSAC, ransacReprojThreshold=ransac_threshold)
inliers = [m for m, keep in zip(good_matches, mask.ravel()) if keep]`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[rawMatchesPort.id])
    const key = sessionKeyOf(source.metadata)
    const result = getCachedMatch(key)
    const stats: MatchStatistics = {
      imageBase64: result.inliersImageBase64,
      keypointsA: result.keypointsA.count,
      keypointsB: result.keypointsB.count,
      rawMatchCount: result.rawMatchCount,
      goodMatchCount: result.goodMatchCount,
      inlierCount: result.inlierCount,
      inlierRatio: result.inlierRatio,
      homography: result.homography,
      timingMs: result.timingMs,
      stitchedSize: result.stitchedSize,
    }
    return {
      inliers: { schema: matchingSummary, value: stats, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'stitch-perspective-warp',
    label: '透视变换投影',
    inputs: [port('imageA', '图像 A', rgba), port('imageB', '图像 B', rgba), inliersPort],
    outputs: [warpedBPort],
    presentation: {
      description: [
        '全景坐标系计算：依据 3×3 单应性矩阵 H 透视变换图像 B 四个角点，联合图像 A 边界求取外接矩形与平移补偿矩阵 T，防止负坐标裁切并在分配内存前校验 4096 像素画布安全上限。',
        '透视投影：以复合变换矩阵 T·H 对图像 B 执行双线性重采样，输出对齐到统一全景画布中的中间图。',
      ].join('\n'),
      formulas: [{ label: '角点外接画布对齐', latex: 'M_B = T \\cdot H,\\quad T = \\begin{bmatrix} 1 & 0 & -x_{\\min} \\\\ 0 & 1 & -y_{\\min} \\\\ 0 & 0 & 1 \\end{bmatrix}' }],
      codeTemplates: [{
        label: 'cv.perspectiveTransform + cv.warpPerspective',
        language: 'python',
        source: `projected = cv.perspectiveTransform(corners_b[None], H)[0]
canvas_min = np.floor(np.minimum(corners_a.min(axis=0), projected.min(axis=0)))
tx, ty = -canvas_min
translation = np.float64([[1, 0, tx], [0, 1, ty], [0, 0, 1]])
warped_b = cv.warpPerspective(imageB, translation @ H, canvas_size)`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[inliersPort.id])
    const key = sessionKeyOf(source.metadata)
    const result = getCachedMatch(key)
    if (!result.warpedBImageBase64) throw new Error('当前结果未包含透视变换图')
    return {
      'warped-b': { schema: encodedImage, value: png(result.warpedBImageBase64), metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'stitch-overlap-blend',
    label: '重叠区加权融合',
    inputs: [port('imageA', '图像 A', rgba), warpedBPort],
    outputs: [panoramaPort],
    presentation: {
      description: [
        '掩膜与权重场构建：分别计算图像 A 与透视投影后的图像 B 在全景画布上的有效像素二值掩膜。',
        '融合方式（blendMode）：feather 通过 cv.distanceTransform 计算像素距各图有效边界的距离作为渐变权重，平滑弱化接缝亮暗突变；average 则对重叠区域给予均等权重做直接平均合成。',
      ].join('\n'),
      formulas: [{ label: '线性加权合成', latex: 'P(x,y) = \\frac{w_A(x,y) I_A(x,y) + w_B(x,y) I_B(x,y)}{w_A(x,y) + w_B(x,y)}' }],
      codeTemplates: [{
        label: 'cv.distanceTransform + cv.blendLinear',
        language: 'python',
        source: `if blend_mode == "feather":
    weights = [cv.distanceTransform(cv.copyMakeBorder(m, 1, 1, 1, 1, cv.BORDER_CONSTANT), cv.DIST_L2, 3)[1:-1, 1:-1] for m in masks]
else:
    weights = [m.astype(np.float32) for m in masks]
panorama = cv.blendLinear(warped_a, warped_b, weights[0], weights[1])`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[warpedBPort.id])
    const key = sessionKeyOf(source.metadata)
    const result = getCachedMatch(key)
    if (!result.stitchedImageBase64) throw new Error('当前结果未包含全景拼接图')
    return {
      panorama: { schema: encodedImage, value: png(result.stitchedImageBase64), metadata: source.metadata },
    }
  }),
]
