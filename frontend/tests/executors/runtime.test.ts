import { expect, test, vi } from 'vitest'
import { loadOpenCv } from '../../src/executors/opencv/runtime'

test('加载失败后可重试，并正确等待 thenable 运行时', async () => {
  const failed = loadOpenCv()
  const failingScript = document.head.querySelector<HTMLScriptElement>('script[src*="opencv.js"]')!
  const rejection = expect(failed).rejects.toThrow('无法加载 OpenCV.js')
  failingScript.dispatchEvent(new Event('error'))
  await rejection
  expect(failingScript.isConnected).toBe(false)

  const loaded = loadOpenCv()
  const script = document.head.querySelector<HTMLScriptElement>('script[src*="opencv.js"]')!
  const ready = { Canny: vi.fn() }
  vi.stubGlobal('cv', { then: (onReady: (cv: typeof ready) => void) => onReady(ready) })
  try {
    script.dispatchEvent(new Event('load'))
    await expect(loaded).resolves.toEqual({ cv: ready })
    expect(loadOpenCv()).toBe(loaded)
  } finally {
    vi.unstubAllGlobals()
    script.remove()
  }
})
