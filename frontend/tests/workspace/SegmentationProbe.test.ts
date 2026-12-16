import { mount } from '@vue/test-utils'
import { expect, test, vi } from 'vitest'
import ThresholdProbe from '../../src/renderers/segmentation/ThresholdProbe.vue'

test('缩放预览映射回原图边角，保留负阈值，方向键逐像素移动', async () => {
  const wrapper = mount(ThresholdProbe, { props: {
    label: '局部阈值图', preview: 'abc', source: { pixelDataBase64: 'abc', offsetC: 7 },
  } })
  const button = wrapper.get('button')
  Object.defineProperties(wrapper.get('img[hidden]').element, {
    naturalWidth: { value: 400 }, naturalHeight: { value: 200 },
  })
  vi.spyOn(button.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 200, 100))
  const drawImage = vi.fn()
  const ctx = { drawImage, getImageData: () => ({ data: [12, 3, 255, 255] }) }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
  try {
    await button.trigger('click', { clientX: 210, clientY: 120 })
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 399, 199, 1, 1, 0, 0, 1, 1)
    expect(wrapper.text()).toContain('灰度 12 · 阈值 -4 · 前景')
    await button.trigger('keydown', { key: 'ArrowLeft' })
    expect(wrapper.text()).toContain('(398, 199)')
    await button.trigger('click', { clientX: 10, clientY: 20 })
    expect(wrapper.text()).toContain('(0, 0)')
  } finally {
    vi.restoreAllMocks()
    wrapper.unmount()
  }
})
