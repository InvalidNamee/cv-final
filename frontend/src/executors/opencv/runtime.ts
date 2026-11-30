/// <reference types="vite/client" />
import scriptUrl from '@techstark/opencv-js/dist/opencv.js?url'

export type OpenCv = typeof import('@techstark/opencv-js')
type Runtime = OpenCv & { then?: (ready: (cv: OpenCv) => void) => void }
let loading: Promise<{ cv: OpenCv }> | undefined

export function loadOpenCv(): Promise<{ cv: OpenCv }> {
  if (loading) return loading
  const browser = window as Window & { cv?: Runtime }
  loading = new Promise<{ cv: OpenCv }>((resolve, reject) => {
    const script = document.createElement('script')
    const timer = window.setTimeout(fail, 20000)

    function fail() {
      window.clearTimeout(timer)
      script.remove()
      reject(new Error('无法加载 OpenCV.js，请重试'))
    }

    function ready(cv: OpenCv) {
      if (typeof cv.Canny !== 'function') {
        fail()
        return
      }
      window.clearTimeout(timer)
      // 该发行版的运行时本身是 thenable，用对象包装以避免 Promise 重复解析。
      resolve({ cv })
    }

    script.src = scriptUrl
    script.onerror = fail
    script.onload = () => {
      const runtime = browser.cv
      if (!runtime) fail()
      else if (typeof runtime.Canny === 'function') ready(runtime)
      else if (runtime.then) runtime.then(ready)
      else fail()
    }
    document.head.append(script)
  }).catch(error => {
    loading = undefined
    throw error
  })
  return loading
}
