export const PYTHON_BACKEND = { id: 'python-backend', label: '本地后端', version: '1.0.0' } as const

export function backendSpec(implementationId: string) {
  return { executorId: PYTHON_BACKEND.id, implementationId, version: PYTHON_BACKEND.version }
}
