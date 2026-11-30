import { mount, type VueWrapper } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import MotionPreference from '../../src/app/MotionPreference.vue'

const key = 'cv-reduce-motion'
let wrapper: VueWrapper
let system: EventTarget & { matches: boolean }

beforeEach(() => {
  localStorage.clear()
  system = Object.assign(new EventTarget(), { matches: false })
  vi.stubGlobal('matchMedia', (query: string) => query.includes('prefers-reduced-motion')
    ? system : Object.assign(new EventTarget(), { matches: false }))
})

afterEach(() => {
  wrapper?.unmount()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function mountSetting() {
  wrapper = mount(MotionPreference, { global: { plugins: [PrimeVue] } })
  return wrapper.get<HTMLInputElement>('[role="switch"]')
}

function systemChange(matches: boolean) {
  system.matches = matches
  system.dispatchEvent(Object.assign(new Event('change'), { matches }))
}

test('开启即时生效并持久化，关闭恢复系统默认', async () => {
  let control = mountSetting()
  await control.setValue(true)
  expect(document.documentElement.hasAttribute('data-reduced-motion')).toBe(true)
  expect(localStorage.getItem(key)).toBe('true')
  wrapper.unmount()
  control = mountSetting()
  expect(control.element.checked).toBe(true)
  await control.setValue(false)
  expect(document.documentElement.hasAttribute('data-reduced-motion')).toBe(false)
  expect(localStorage.getItem(key)).toBe('false')
})

test('系统优先，系统变化不改写用户偏好', async () => {
  system.matches = true
  localStorage.setItem(key, 'false')
  const control = mountSetting()
  expect(control.element.checked).toBe(true)
  expect(control.element.disabled).toBe(true)
  expect(wrapper.text()).toContain('系统已启用')
  systemChange(false)
  await wrapper.vm.$nextTick()
  expect(control.element.checked).toBe(false)
  expect(document.documentElement.hasAttribute('data-reduced-motion')).toBe(false)
  expect(localStorage.getItem(key)).toBe('false')
  await control.setValue(true)
  systemChange(true)
  systemChange(false)
  await wrapper.vm.$nextTick()
  expect(control.element.checked).toBe(true)
  expect(localStorage.getItem(key)).toBe('true')
})

test('存储不可用时仍可即时切换', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('unavailable') })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('unavailable') })
  const control = mountSetting()
  await control.setValue(true)
  expect(document.documentElement.hasAttribute('data-reduced-motion')).toBe(true)
})
