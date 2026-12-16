export const OFFLINE_MESSAGE = '无法连接本地后端，请启动服务后重试。'

export async function localRequest(path: string, options: RequestInit = {}) {
  let response: Response
  try {
    response = await fetch(path, options)
  } catch (error) {
    if (options.signal?.aborted || (error && typeof error === 'object' && 'name' in error && error.name === 'AbortError')) throw error
    throw new Error(OFFLINE_MESSAGE)
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    if (typeof body?.detail === 'string') throw new Error(body.detail)
    throw new Error(response.status >= 500 && response.status !== 503 ? OFFLINE_MESSAGE : `请求失败（${response.status}）`)
  }
  return response
}

export async function localJson<T>(path: string, options?: RequestInit): Promise<T> {
  return (await localRequest(path, options)).json()
}

export function pngUrl(encoded: string) {
  return `data:image/png;base64,${encoded}`
}
