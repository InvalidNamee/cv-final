import { flushPromises } from '@vue/test-utils'
import { expect, test, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import { createWorkbenchRouter, experimentRoutes, routes } from '../../src/app/router'
import { segmentationCategory } from '../../src/categories/segmentation'

test('图像分割默认进入 threshold，深链接与历史导航一致', async () => {
  const router = createWorkbenchRouter(createMemoryHistory())
  await router.push('/experiments/segmentation')
  expect(router.currentRoute.value.name).toBe('segmentation-algorithm')
  expect(router.currentRoute.value.params.algorithmId).toBe('threshold')

  await router.push('/experiments/segmentation/deeplabv3_resnet50')
  expect(router.currentRoute.value.params.algorithmId).toBe('deeplabv3_resnet50')
  await router.push('/experiments/segmentation/color_kmeans')
  router.back()
  await vi.waitFor(() => expect(router.currentRoute.value.params.algorithmId).toBe('deeplabv3_resnet50'))
  router.forward()
  await vi.waitFor(() => expect(router.currentRoute.value.params.algorithmId).toBe('color_kmeans'))
})

test('未知分割算法跳转未找到页面', async () => {
  const router = createWorkbenchRouter(createMemoryHistory())
  await router.push('/experiments/segmentation/not-a-method')
  await flushPromises()
  await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('not-found'))
})

test('导航、首页卡片与关于页使用同一图像分割分区', () => {
  const segmentation = experimentRoutes.find(route => route.name === 'segmentation')!
  expect(segmentation.meta?.title).toBe('图像分割')
  expect(segmentation.meta?.experiment?.methods.map(method => method.name)).toEqual([
    '阈值分割', '分水岭分割', '颜色 K-Means', 'DeepLabV3 (ResNet-50)', 'LRASPP (MobileNetV3-Large)',
  ])
  expect(segmentationCategory.groups.map(group => group.name)).toEqual(['传统分割方法', '语义分割模型'])
  expect(routes.filter(route => route.meta?.title).map(route => route.meta?.title)).toEqual([
    '首页', '基础图像处理', '特征提取与匹配', '图像分类', '图像分割', '目标检测', '实时人脸追踪', '关于',
  ])
  expect(routes.find(route => route.name === 'segmentation-algorithm')?.meta?.section).toBe('segmentation')
})
