import type { Algorithm, ProcessResult } from './algorithms'

export async function submitImage(image: Blob, algorithm: Algorithm, params: string): Promise<ProcessResult> {
  const fallback = '处理失败，请确认后端已启动后重试'
  const form = new FormData()
  form.append('image', image, 'input.png')
  form.append('algorithm', algorithm)
  form.append('params', params)
  const response = await fetch('/api/process', { method: 'POST', body: form }).catch(() => {
    throw new Error(fallback)
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) throw new Error(typeof data?.detail === 'string' ? data.detail : fallback)
  return data
}
