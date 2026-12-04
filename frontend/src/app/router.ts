import { createRouter, createWebHistory, type RouterHistory, type RouteRecordRaw } from 'vue-router'
import { canny } from '../algorithms/edge-detection/canny'

declare module 'vue-router' {
  interface RouteMeta {
    title?: string
    // 实验模块：首页卡片和关于页从这里读取摘要与方法
    experiment?: { summary: string; methods: { name: string; call: string; purpose: string }[] }
  }
}

export const routes: RouteRecordRaw[] = [
  { path: '/', name: 'home', component: () => import('../pages/HomePage.vue'), meta: { title: '首页' } },
  {
    path: '/experiments/classic',
    name: 'classic',
    component: () => import('../pages/ClassicPage.vue'),
    meta: {
      title: '经典实验',
      experiment: {
        summary: '在浏览器内运行 Canny，逐步查看边缘检测原理。',
        methods: [{ name: canny.name, call: 'cv.Canny', purpose: '从图像或选定的视频帧提取边缘' }],
      },
    },
  },
  {
    path: '/experiments/basic',
    name: 'basic',
    component: () => import('../pages/BasicPage.vue'),
    meta: {
      title: '基础图像处理',
      experiment: {
        summary: '在同一工作台运行基础图像处理实验，查看颜色、滤波、增强、边缘与统计的真实产物。',
        methods: [
          { name: '颜色空间转换', call: 'cv.cvtColor', purpose: '在灰度、RGB 和 HSV 之间转换' },
          { name: '中值滤波', call: 'cv.medianBlur', purpose: '用邻域中值抑制噪声' },
          { name: '边缘与导数响应', call: 'cv.filter2D', purpose: '应用 Roberts、Prewitt、Sobel、Laplacian 或 Kirsch 核' },
          { name: '积分图', call: 'cv.integral', purpose: '支持矩形区域快速求和' },
        ],
      },
    },
  },
  {
    path: '/experiments/features',
    name: 'features',
    component: () => import('../pages/FeaturePage.vue'),
    meta: {
      title: '特征提取与表示',
      experiment: {
        summary: '在同一工作台运行特征提取与表示实验，查看关键点、描述子、纹理响应和词袋结果。',
        methods: [
          { name: 'Harris 角点', call: 'cv.cornerHarris', purpose: '按角点响应选择关键点' },
          { name: 'ORB 特征', call: 'cv.ORB', purpose: '提取关键点和二进制描述子' },
          { name: 'Gabor 滤波器组', call: 'cv.filter2D', purpose: '查看多方向纹理响应' },
          { name: 'K-Means 聚类', call: 'cv.kmeans', purpose: '把特征样本归入 K 个中心' },
        ],
      },
    },
  },
  { path: '/experiments/traditional', name: 'traditional', component: () => import('../pages/TraditionalPage.vue') },
  { path: '/about', name: 'about', component: () => import('../pages/AboutPage.vue'), meta: { title: '关于' } },
  { path: '/:pathMatch(.*)*', name: 'not-found', component: () => import('../pages/NotFoundPage.vue') },
]

export const experimentRoutes = routes.filter((route) => route.meta?.experiment)

export function createWorkbenchRouter(history: RouterHistory = createWebHistory()) {
  return createRouter({ history, routes })
}
