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
  { path: '/about', name: 'about', component: () => import('../pages/AboutPage.vue'), meta: { title: '关于' } },
  { path: '/:pathMatch(.*)*', name: 'not-found', component: () => import('../pages/NotFoundPage.vue') },
]

export const experimentRoutes = routes.filter((route) => route.meta?.experiment)

export function createWorkbenchRouter(history: RouterHistory = createWebHistory()) {
  return createRouter({ history, routes })
}
