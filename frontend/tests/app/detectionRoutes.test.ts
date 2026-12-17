import { expect, test, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createMemoryHistory } from 'vue-router'
import { createWorkbenchRouter, experimentRoutes, routes } from '../../src/app/router'
import { detectionCategory } from '../../src/categories/detection'

test('目标检测默认进入滑窗 HOG，深链接与历史导航保持一致', async () => {
  const router = createWorkbenchRouter(createMemoryHistory())
  await router.push('/experiments/detection')
  expect(router.currentRoute.value.name).toBe('detection-algorithm')
  expect(router.currentRoute.value.params.algorithmId).toBe('sliding_window_hog')

  await router.push('/experiments/detection/yolov8n')
  expect(router.currentRoute.value.params.algorithmId).toBe('yolov8n')
  await router.push('/experiments/detection/selective_search')
  expect(router.currentRoute.value.params.algorithmId).toBe('selective_search')

  router.back()
  await vi.waitFor(() => expect(router.currentRoute.value.params.algorithmId).toBe('yolov8n'))
  router.forward()
  await vi.waitFor(() => expect(router.currentRoute.value.params.algorithmId).toBe('selective_search'))
})

test('未知检测算法跳转未找到页面', async () => {
  const router = createWorkbenchRouter(createMemoryHistory())
  await router.push('/experiments/detection/not-a-method')
  await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('not-found'))
})

test('主导航、首页卡片与关于页方法表使用同一目标检测分区', () => {
  const detection = experimentRoutes.find(route => route.name === 'detection')!
  expect(detection.meta?.title).toBe('目标检测')
  expect(detection.meta?.experiment?.methods.map(method => method.name)).toEqual([
    '滑窗 HOG + SVM', '选择性搜索', 'Faster R-CNN (ResNet-50 FPN V2)', 'YOLOv8n',
  ])
  expect(detectionCategory.groups.map(group => group.name)).toEqual(['传统检测方法', '深度检测模型'])
  expect(routes.filter(route => route.meta?.title).map(route => route.meta?.title)).toEqual([
    '首页', '基础图像处理', '特征提取与匹配', '图像分类', '图像分割', '目标检测', '实时人脸追踪', '关于',
  ])
  expect(routes.find(route => route.name === 'detection-algorithm')?.meta?.section).toBe('detection')
  expect(routes.find(route => route.name === 'detection')?.redirect).toEqual({
    name: 'detection-algorithm', params: { algorithmId: 'sliding_window_hog' },
  })
})
