import { createRouter, createWebHistory, type RouteLocationNormalized, type RouterHistory, type RouteRecordRaw } from 'vue-router'
import { basicCategory } from '../categories/basic'
import { classificationCategory } from '../categories/classification'
import { detectionCategory } from '../categories/detection'
import { segmentationCategory } from '../categories/segmentation'
import { featureCategory } from '../categories/feature'

declare module 'vue-router' {
  interface RouteMeta {
    title?: string
    section?: string
    // 实验模块：首页卡片和关于页从这里读取摘要与方法
    experiment?: { summary: string; methods: { name: string; call: string; purpose: string }[] }
  }
}

function guardRouteParam(paramKey: string, validIds: readonly string[]) {
  return (to: RouteLocationNormalized) => {
    const raw = to.params[paramKey]
    const id = Array.isArray(raw) ? raw[0] : raw
    if (typeof id === 'string' && validIds.includes(id)) return true
    return {
      name: 'not-found',
      params: { pathMatch: to.path.slice(1).split('/') },
      query: to.query,
      hash: to.hash,
    }
  }
}

function guardAlgorithm(validIds: readonly string[]) {
  return guardRouteParam('algorithmId', validIds)
}

const TRACKING_ITEMS = ['yunet', 'haar', 'bytetrack', 'sort', 'demo'] as const

export const routes: RouteRecordRaw[] = [
  { path: '/', name: 'home', component: () => import('../pages/HomePage.vue'), meta: { title: '首页' } },
  {
    path: '/experiments/basic',
    name: 'basic',
    redirect: { name: 'basic-algorithm', params: { algorithmId: basicCategory.algorithmIds[0] } },
    meta: {
      title: '基础图像处理',
      experiment: {
        summary: '在同一工作台运行基础图像处理实验，查看颜色、滤波、增强、边缘与统计的真实产物。',
        methods: [
          { name: '颜色空间转换', call: 'cv.cvtColor', purpose: '在灰度、RGB 和 HSV 之间转换' },
          { name: '中值滤波', call: 'cv.medianBlur', purpose: '用邻域中值抑制噪声' },
          { name: '边缘与导数响应', call: 'cv.filter2D', purpose: '应用 Roberts、Prewitt、Sobel、Laplacian 或 Kirsch 核' },
          { name: '高斯平滑', call: 'cv.getGaussianKernel / cv.filter2D', purpose: '查看邻域卷积及平滑结果' },
          { name: '直方图均衡化', call: 'cv.calcHist / cv.LUT', purpose: '逐步追踪累计分布和灰度映射' },
          { name: '预设核卷积', call: 'cv.filter2D', purpose: '查看邻域权重与逐项乘加' },
          { name: 'Canny 边缘检测', call: 'cv.Sobel / cv.Canny1', purpose: '追踪梯度、细化和滞后连接' },
          { name: '积分图', call: 'cv.integral', purpose: '支持矩形区域快速求和' },
          { name: '灰度归一化', call: 'cv.normalize', purpose: '根据最小和最大灰度拉伸显示范围' },
          { name: '几何归一化', call: 'cv.warpAffine', purpose: '观察旋转与重采样' },
          { name: '对比度调整', call: 'cv.convertScaleAbs', purpose: '查看不同增益下的灰度变化' },
          { name: 'Gabor 增强', call: 'cv.filter2D', purpose: '观察给定方向的纹理响应' },
          { name: 'LoG/DoG', call: 'cv.GaussianBlur / cv.Laplacian', purpose: '比较不同尺度的边缘响应' },
          { name: '连通域分析', call: 'cv.connectedComponents', purpose: '标记并统计八连通区域' },
        ],
      },
    },
  },
  {
    path: '/experiments/basic/:algorithmId',
    name: 'basic-algorithm',
    component: () => import('../pages/BasicPage.vue'),
    meta: { section: 'basic' },
    beforeEnter: guardAlgorithm(basicCategory.algorithmIds),
  },
  {
    path: '/experiments/features',
    name: 'features',
    redirect: { name: 'features-algorithm', params: { algorithmId: featureCategory.algorithmIds[0] } },
    meta: {
      title: '特征提取与匹配',
      experiment: {
        summary: '在同一工作台运行特征提取与匹配实验，查看局部特征、描述子、纹理响应以及双图匹配与拼接。',
        methods: [
          { name: 'Harris 角点', call: 'cv.cornerHarris', purpose: '按角点响应选择关键点' },
          { name: 'FAST 角点', call: 'cv.FastFeatureDetector', purpose: '对照圆周比较与非极大值抑制' },
          { name: 'SIFT 特征', call: 'cv.SIFT', purpose: '构建 DoG 尺度空间与 128 维梯度描述子' },
          { name: 'ORB 特征', call: 'cv.ORB', purpose: '提取关键点和二进制描述子' },
          { name: 'Gabor 滤波器组', call: 'cv.filter2D', purpose: '查看多方向纹理响应' },
          { name: 'K-Means 聚类', call: 'cv.kmeans', purpose: '把特征样本归入 K 个中心' },
          { name: '视觉词袋', call: 'cv.kmeans / cv.BFMatcher', purpose: '聚类局部描述子并查看视觉词频' },
          { name: '特征融合', call: 'cv.Sobel / cv.cartToPolar', purpose: '对照灰度与梯度分布的拼接特征' },
          { name: '特征点匹配', call: 'cv.BFMatcher / cv.findHomography', purpose: '用 SIFT 或 ORB 匹配两张图像并检查内点' },
          { name: '图像拼接', call: 'cv.warpPerspective', purpose: '投影并融合两个重叠视角' },
        ],
      },
    },
  },
  {
    path: '/experiments/features/:algorithmId',
    name: 'features-algorithm',
    component: () => import('../pages/FeaturePage.vue'),
    meta: { section: 'features' },
    beforeEnter: guardAlgorithm(featureCategory.algorithmIds),
  },
  {
    path: '/experiments/classification',
    name: 'classification',
    redirect: { name: 'classification-algorithm', params: { algorithmId: classificationCategory.algorithmIds[0] } },
    meta: {
      title: '图像分类',
      experiment: {
        summary: '对照传统分类、经典 CNN 与现代网络的预测、特征图和归因结果。',
        methods: [
          { name: '视觉词袋 + SVM', call: 'SIFT / MiniBatchKMeans / LinearSVC', purpose: '按视觉词频分类' },
          { name: 'HOG + SVM', call: 'cv.HOGDescriptor / SVC', purpose: '按梯度方向分布分类' },
          { name: 'LBP 与颜色 + 决策树', call: 'cv.calcHist / DecisionTreeClassifier', purpose: '按颜色和纹理分布分类并查看决策路径' },
          { name: 'AlexNet', call: 'torchvision.models.alexnet', purpose: '查看五层卷积的空间响应' },
          { name: 'VGG-16', call: 'torchvision.models.vgg16', purpose: '查看卷积块对空间与通道的变换' },
          { name: 'GoogLeNet', call: 'torchvision.models.googlenet', purpose: '查看 Inception 多尺度特征' },
          { name: 'ResNet-18', call: 'torchvision.models.resnet18', purpose: '查看残差块的阶段输出' },
          { name: 'MobileNetV3-Large', call: 'torchvision.models.mobilenet_v3_large', purpose: '查看轻量 CNN 的阶段输出' },
          { name: 'ViT-B/16', call: 'torchvision.models.vit_b_16', purpose: '查看图块特征与 CLS 归因' },
        ],
      },
    },
  },
  {
    path: '/experiments/classification/:algorithmId',
    name: 'classification-algorithm',
    component: () => import('../pages/ClassificationPage.vue'),
    meta: { section: 'classification' },
    beforeEnter: guardAlgorithm(classificationCategory.algorithmIds),
  },
  {
    path: '/experiments/segmentation',
    name: 'segmentation',
    redirect: { name: 'segmentation-algorithm', params: { algorithmId: segmentationCategory.algorithmIds[0] } },
    meta: {
      title: '图像分割',
      experiment: {
        summary: '在同一素材上比较阈值、分水岭、颜色聚类与两种语义分割模型的区域、掩码和耗时。',
        methods: [
          { name: '阈值分割', call: 'cv.threshold / cv.adaptiveThreshold', purpose: '按灰度或局部阈值分出前景' },
          { name: '分水岭分割', call: 'cv.distanceTransform / cv.watershed', purpose: '用种子与未知带划分粘连区域' },
          { name: '颜色 K-Means', call: 'cv.kmeans', purpose: '按颜色聚类像素并重着色' },
          { name: 'DeepLabV3 (ResNet-50)', call: 'torchvision.models.segmentation.deeplabv3_resnet50', purpose: 'ASPP 多尺度语义分割' },
          { name: 'LRASPP (MobileNetV3-Large)', call: 'torchvision.models.segmentation.lraspp_mobilenet_v3_large', purpose: '轻量高低层融合语义分割' },
        ],
      },
    },
  },
  {
    path: '/experiments/segmentation/:algorithmId',
    name: 'segmentation-algorithm',
    component: () => import('../pages/SegmentationPage.vue'),
    meta: { section: 'segmentation' },
    beforeEnter: guardAlgorithm(segmentationCategory.algorithmIds),
  },
  {
    path: '/experiments/detection',
    name: 'detection',
    redirect: { name: 'detection-algorithm', params: { algorithmId: detectionCategory.algorithmIds[0] } },
    meta: {
      title: '目标检测',
      experiment: {
        summary: '在同一素材上比较多尺度滑窗、候选区域、两阶段与单阶段检测的框、分数和耗时。',
        methods: [
          { name: '滑窗 HOG + SVM', call: 'cv.HOGDescriptor / cv.dnn.NMSBoxes', purpose: '多尺度滑窗定位行人' },
          { name: '选择性搜索', call: 'cv.ximgproc.segmentation', purpose: '图分割与层次合并生成候选框' },
          { name: 'Faster R-CNN (ResNet-50 FPN V2)', call: 'torchvision.models.detection.fasterrcnn_resnet50_fpn_v2', purpose: '两阶段检测：提议、对齐、分类与回归' },
          { name: 'YOLOv8n', call: 'ultralytics.YOLO', purpose: '单阶段三尺度端到端检测' },
        ],
      },
    },
  },
  {
    path: '/experiments/detection/:algorithmId',
    name: 'detection-algorithm',
    component: () => import('../pages/DetectionPage.vue'),
    meta: { section: 'detection' },
    beforeEnter: guardAlgorithm(detectionCategory.algorithmIds),
  },
  {
    path: '/experiments/tracking',
    name: 'tracking',
    redirect: { name: 'tracking-item', params: { itemId: 'yunet' } },
    meta: {
      title: '实时人脸追踪',
      section: 'tracking',
      experiment: {
        summary: '通过本地摄像头实时流、上传视频或内置短视频样例，演示人脸检测与多目标跨帧追踪。',
        methods: [
          { name: 'YuNet 人脸检测', call: 'cv.FaceDetectorYN', purpose: '轻量单阶段检测人脸框、置信度与 5 个面部关键点' },
          { name: 'Viola-Jones Haar 级联', call: 'cv.CascadeClassifier', purpose: '经典 Haar-like 级联分类器人脸检测对照' },
          { name: 'ByteTrack 多目标追踪', call: 'cv.KalmanFilter / linear_sum_assignment', purpose: 'Kalman 预测结合高低分双阶段 IoU 匹配稳住 Track ID' },
          { name: 'SORT 多目标追踪', call: 'cv.KalmanFilter / linear_sum_assignment', purpose: 'Kalman 预测结合高分单阶段 IoU 匹配对照' },
        ],
      },
    },
  },
  {
    path: '/experiments/tracking/:itemId(yunet|haar|bytetrack|sort|demo)',
    name: 'tracking-item',
    component: () => import('../pages/TrackingPage.vue'),
    props: route => ({ item: String(route.params.itemId) }),
    meta: { section: 'tracking' },
    beforeEnter: guardRouteParam('itemId', TRACKING_ITEMS),
  },
  { path: '/about', name: 'about', component: () => import('../pages/AboutPage.vue'), meta: { title: '关于' } },
  { path: '/:pathMatch(.*)*', name: 'not-found', component: () => import('../pages/NotFoundPage.vue') },
]

export const experimentRoutes = routes.filter((route) => route.meta?.experiment)

export function createWorkbenchRouter(history: RouterHistory = createWebHistory()) {
  return createRouter({ history, routes })
}
