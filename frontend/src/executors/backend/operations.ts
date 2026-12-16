import type { ExecutorRegistration } from '../../core/execution/contracts'
import { classificationOperations } from '../../operations/backend/classification'
import { detectionOperations } from '../../operations/backend/detection'
import { segmentationOperations } from '../../operations/backend/segmentation'
import { matchingOperations } from '../../operations/backend/matching'
import { PYTHON_BACKEND } from './spec'

const operations = [...matchingOperations, ...classificationOperations, ...detectionOperations, ...segmentationOperations]
export const backendOperations = operations.map(operation => operation.definition)
export const pythonBackendExecutor: ExecutorRegistration = {
  id: PYTHON_BACKEND.id,
  label: PYTHON_BACKEND.label,
  implementations: operations.map(operation => operation.implementation),
}
