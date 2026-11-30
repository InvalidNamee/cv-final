export const OPENCV_ENVIRONMENT = { id: 'opencv-wasm', label: '浏览器 CPU', version: '4.12.0-release.1' } as const

export function openCvSpec(implementationId: string) {
  return { executorId: OPENCV_ENVIRONMENT.id, implementationId, version: OPENCV_ENVIRONMENT.version }
}
