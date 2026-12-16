import { mount } from '@vue/test-utils'
import { expect, test } from 'vitest'
import { routes } from '../../src/app/router'
import BasicPage from '../../src/pages/BasicPage.vue'
import FeaturePage from '../../src/pages/FeaturePage.vue'
import TraditionalPage from '../../src/pages/TraditionalPage.vue'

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
  expect(feature.text()).toContain('denseSIFT、SURF、Haar-like 和 Fisher Vector')
  expect(feature.text()).not.toContain('HOG')
  expect(feature.text()).toContain('传统学习与降维')
})

test('导航注册两个新实验分区', () => {
  expect(routes.filter(route => route.meta?.title).map(route => route.meta?.title)).toEqual([
    '首页', '基础图像处理', '特征提取与匹配', '图像分类', '图像分割', '目标检测', '关于',
  ])
})

test('传统学习占位页不进入主导航且不提供运行控件', () => {
  const route = routes.find(item => item.name === 'traditional')
  expect(route?.meta?.title).toBeUndefined()
  const wrapper = mount(TraditionalPage, {
    global: { stubs: { RouterLink: { template: '<a><slot /></a>' } } },
  })
  expect(wrapper.text()).toContain('暂未实现')
  expect(wrapper.text()).toContain('SVM')
  expect(wrapper.text()).not.toContain('运行全部')
  expect(wrapper.findAll('button')).toHaveLength(0)
})
