import { mount } from '@vue/test-utils'
import { expect, test } from 'vitest'
import { routes } from '../../src/app/router'
import BasicPage from '../../src/pages/BasicPage.vue'
import FeaturePage from '../../src/pages/FeaturePage.vue'

const Workspace = {
  props: ['categoryId', 'algorithmId'],
  template: '<p class="workspace-stub">{{ categoryId }} / {{ algorithmId }}</p>',
}

test('基础与特征页面传入页面级分类和默认算法', () => {
  const basic = mount(BasicPage, { global: { stubs: { PipelineWorkspace: Workspace } } })
  expect(basic.get('.workspace-stub').text()).toBe('basic-image-processing / color-space')

  const feature = mount(FeaturePage, {
    global: { stubs: { PipelineWorkspace: Workspace, RouterLink: { template: '<a><slot /></a>' } } },
  })
  expect(feature.get('.workspace-stub').text()).toBe('feature-extraction / harris')
  expect(feature.find('.module-note').exists()).toBe(false)
})

test('导航注册六个实验分区', () => {
  expect(routes.filter(route => route.meta?.title).map(route => route.meta?.title)).toEqual([
    '首页', '基础图像处理', '特征提取与匹配', '图像分类', '图像分割', '目标检测', '实时人脸追踪', '关于',
  ])
})

test('已移除传统学习占位路由', () => {
  expect(routes.find(item => item.path === '/experiments/traditional' || item.name === 'traditional')).toBeUndefined()
})
