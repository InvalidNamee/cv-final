import type { ExecutorRegistration } from '../execution/contracts'
import type { ExecutionSpec } from '../schema/execution'
import type { Algorithm, OperationDefinition } from '../schema/pipeline'
import type { RendererDefinition } from '../schema/presentation'
import type { Category, ConstraintSpec, SampleMetadata } from '../schema/sample'
import { checkSample } from '../compatibility/sample-validator'
import { resolveDefinition } from '../pipeline/resolve'

export interface RendererRegistration<View> {
  definition: RendererDefinition
  component: View
}

export interface RegistryConfig<View> {
  algorithms: readonly Algorithm[]
  categories?: readonly Category[]
  operations: readonly OperationDefinition[]
  executors: readonly ExecutorRegistration[]
  renderers?: readonly RendererRegistration<View>[]
  controls?: readonly { id: string; component: View }[]
  explainers?: readonly { id: string; component: View }[]
  sampleConstraints?: Readonly<Record<string, (sample: SampleMetadata, constraint: ConstraintSpec) => boolean | string>>
}

function index<T>(items: readonly T[], key: (item: T) => string, group: string) {
  const entries = new Map<string, T>()
  for (const item of items) {
    const id = key(item)
    if (entries.has(id)) throw new Error(group + '/' + id + '：重复注册')
    entries.set(id, item)
  }
  return entries
}

function versioned<T extends { id: string; version: string }>(items: readonly T[], group: string) {
  const entries = index(items, item => JSON.stringify([item.id, item.version]), group)
  return (id: string, version?: string) => version === undefined
    ? items.filter(item => item.id === id).reduce<T | undefined>((latest, item) =>
      !latest || item.version.localeCompare(latest.version, 'en', { numeric: true }) > 0 ? item : latest, undefined)
    : entries.get(JSON.stringify([id, version]))
}

const implementationKey = (spec: ExecutionSpec) => JSON.stringify([spec.executorId, spec.implementationId, spec.version])

export function createPipelineRegistry<View>(config: RegistryConfig<View>) {
  const algorithm = versioned(config.algorithms, 'algorithms')
  const operation = versioned(config.operations, 'operations')
  const categories = index(config.categories ?? [], item => item.id, 'categories')
  const executors = index(config.executors, item => item.id, 'executors')
  const renderers = index(config.renderers ?? [], item => item.definition.id, 'renderers')
  const controls = index(config.controls ?? [], item => item.id, 'controls')
  const explainers = index(config.explainers ?? [], item => item.id, 'explainers')
  const implementations = index(config.executors.flatMap(executor => executor.implementations.map(entry => {
    if (entry.spec.executorId !== executor.id) throw new Error('executors/' + executor.id + '：实现环境不匹配')
    return entry
  })), item => implementationKey(item.spec), 'implementations')

  function compatibleAlgorithms(sample: SampleMetadata, categoryId?: string) {
    const category = categoryId ? categories.get(categoryId) : undefined
    if (categoryId && !category) return []
    const ids = category?.algorithmIds ?? [...new Set(config.algorithms.map(item => item.id))]
    if (category && checkSample(category.sampleContract, sample, config.sampleConstraints).length) return []
    return ids.flatMap(id => {
      const entry = algorithm(id)
      return entry && !checkSample(entry.sampleContract, sample, config.sampleConstraints).length ? [entry] : []
    })
  }

  return {
    algorithm, operation, categories, executors, renderers, controls, explainers, compatibleAlgorithms,
    sampleConstraints: config.sampleConstraints,
    implementation: (spec: ExecutionSpec) => implementations.get(implementationKey(spec)),
    resolve(id: string, executorId: string, version?: string) {
      const definition = algorithm(id, version)
      if (!definition) throw new Error('algorithms/' + id + '：算法未注册')
      if (!executors.has(executorId)) throw new Error('executors/' + executorId + '：执行环境未注册')
      return resolveDefinition(definition, {
        renderers: [...renderers.values()].map(item => item.definition),
        explainers: [...explainers.keys()],
        controls: [...controls.keys()],
        implementations: [...implementations.values()].map(item => item.spec).filter(spec => spec.executorId === executorId),
        operation,
      })
    },
  }
}

export type RuntimeRegistry<View = unknown> = ReturnType<typeof createPipelineRegistry<View>>
