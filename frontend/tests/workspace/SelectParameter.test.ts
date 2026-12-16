import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import Select from 'primevue/select'
import { expect, test, vi } from 'vitest'
import type { ParameterSpec } from '../../src/core/schema/pipeline'
import { pipelineRegistrations } from '../../src/app/pipelineRegistry'
import SelectParameter from '../../src/controls/select/SelectParameter.vue'

const choices = ['Roberts', 'Prewitt', 'Sobel', 'Laplacian', 'Kirsch', 'LoG']
const spec: ParameterSpec = {
  id: 'kernel', label: '边缘核', type: 'string', default: 'Sobel',
  constraints: { choices }, control: { controlId: 'select' },
}

test('select 参数控件列出全部选项并回传实际选择', async () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    addListener: vi.fn(), removeListener: vi.fn(),
  }))
  const wrapper = mount(SelectParameter, {
    props: { inputId: 'kernel', spec, modelValue: 'Sobel' },
    global: { plugins: [PrimeVue], stubs: { teleport: true } },
  })
  const select = wrapper.getComponent(Select)
  expect(select.props('options')).toEqual(choices)
  expect(select.props('modelValue')).toBe('Sobel')
  select.vm.$emit('update:modelValue', 'Kirsch')
  expect(wrapper.emitted('update:modelValue')?.[0]).toEqual(['Kirsch'])
  expect(pipelineRegistrations.controls?.map(control => control.id)).toEqual(['boolean', 'number', 'select'])
})
