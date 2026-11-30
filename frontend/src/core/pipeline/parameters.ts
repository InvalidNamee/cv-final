import type { ParameterSpec } from '../schema/pipeline'
import { acceptsParameter, matchesConstraints, type ResolvedPipeline } from './resolve'

export interface ParameterField {
  operationId?: string
  operationLabel?: string
  spec: ParameterSpec
}

export interface ParameterSnapshot {
  parameters: Readonly<Record<string, unknown>>
  operationParameters: Readonly<Record<string, Readonly<Record<string, unknown>>>>
}

export function createParameterStore(plan: ResolvedPipeline) {
  const globals = new Map((plan.algorithm.parameters ?? []).map(spec => [spec.id, spec]))
  const overrides = new Map<string, unknown>()
  const operationEdits = new Map<string, Map<string, unknown>>()
  const bindings = new Map<string, Map<string, string>>()
  const globalDefaults = new Map<string, unknown>()
  const fields: ParameterField[] = [...globals.values()].filter(spec => spec.control).map(spec => ({ spec }))

  for (const [id, targets] of Object.entries(plan.algorithm.parameterBindings ?? {})) {
    if (!globals.has(id) || targets.length === 0) throw new Error('parameterBindings/' + id + '：缺少算法参数或目标')
    for (const { operationNodeId, parameterId } of targets) {
      const operation = plan.operations.get(operationNodeId)
      const spec = operation?.definition.parameters?.find(parameter => parameter.id === parameterId)
      if (!spec) throw new Error('parameterBindings/' + id + '：找不到 ' + operationNodeId + '/' + parameterId)
      const target = bindings.get(operationNodeId) ?? new Map()
      if (target.has(parameterId)) throw new Error('parameterBindings/' + id + '：目标参数重复绑定')
      target.set(parameterId, id)
      bindings.set(operationNodeId, target)
    }
    const [target] = targets
    const configured = plan.operations.get(target.operationNodeId)?.node.parameterOverrides
    if (targets.length === 1 && configured && Object.hasOwn(configured, target.parameterId)) {
      globalDefaults.set(id, configured[target.parameterId])
    }
  }

  for (const operation of plan.operations.values()) {
    for (const spec of operation.definition.parameters ?? []) {
      const editable = operation.node.editableParameters
      if (spec.control && (!editable || editable.includes(spec.id)) && !bindings.get(operation.node.id)?.has(spec.id)) {
        fields.push({ spec, operationId: operation.node.id, operationLabel: operation.node.label ?? operation.definition.label })
      }
    }
  }

  function value(id: string, operationId?: string): unknown {
    if (!operationId) {
      if (overrides.has(id)) return overrides.get(id)
      return globalDefaults.has(id) ? globalDefaults.get(id) : globals.get(id)?.default
    }
    const local = operationEdits.get(operationId)
    if (local?.has(id)) return local.get(id)
    const operation = plan.operations.get(operationId)
    const binding = bindings.get(operationId)?.get(id)
    if (binding && (overrides.has(binding) || !Object.hasOwn(operation?.node.parameterOverrides ?? {}, id))) {
      return value(binding)
    }
    return operation?.parameters[id]
  }

  function set(id: string, next: unknown, operationId?: string) {
    if (!operationId) {
      if (!globals.has(id)) throw new Error('parameters/' + id + '：参数不存在')
      overrides.set(id, next)
      return
    }
    if (!plan.operations.get(operationId)?.definition.parameters?.some(parameter => parameter.id === id)) {
      throw new Error('parameters/' + operationId + '/' + id + '：参数不存在')
    }
    if (bindings.get(operationId)?.has(id)) throw new Error('parameters/' + operationId + '/' + id + '：请更新绑定的算法级参数')
    const edits = operationEdits.get(operationId) ?? new Map()
    edits.set(id, next)
    operationEdits.set(operationId, edits)
  }

  function values(operationId?: string) {
    const ids = operationId ? Object.keys(plan.operations.get(operationId)?.parameters ?? {}) : [...globals.keys()]
    return Object.fromEntries(ids.map(id => [id, value(id, operationId)]))
  }

  function snapshot(): ParameterSnapshot {
    const parameters = values()
    for (const spec of globals.values()) {
      if (!acceptsParameter(spec, parameters[spec.id])) throw new Error('parameters/' + spec.id + '：参数值不合法')
    }
    const operationParameters = Object.fromEntries([...plan.operations].map(([id, operation]) => {
      const current = values(id)
      for (const spec of operation.definition.parameters ?? []) {
        if (!acceptsParameter(spec, current[spec.id])) throw new Error('parameters/' + id + '/' + spec.id + '：参数值不合法')
      }
      if (!matchesConstraints(operation.definition.constraints ?? [], current)) {
        throw new Error('parameters/' + id + '：参数关系不合法')
      }
      return [id, Object.freeze(structuredClone(current))]
    }))
    return { parameters: Object.freeze(structuredClone(parameters)), operationParameters: Object.freeze(operationParameters) }
  }

  return { fields, value, set, values, snapshot }
}

export function formatTemplate(source: string, parameters: Readonly<Record<string, unknown>>) {
  return source.replace(/\{(\w+)\}/g, (token, id: string) => String(parameters[id] ?? token))
}
