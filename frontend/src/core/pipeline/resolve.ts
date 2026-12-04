import type { DataSchema } from '../schema/data'
import type { ExecutionSpec } from '../schema/execution'
import type { Algorithm, DataNode, OperationDefinition, OperationNode, ParameterSpec, Stage, StageStep } from '../schema/pipeline'
import type { ExplainerConfig, RendererDefinition } from '../schema/presentation'
import type { ConstraintSpec, Sample, SampleContract, SampleMetadata } from '../schema/sample'

export interface PipelineRegistry {
  renderers: readonly RendererDefinition[]
  explainers: readonly string[]
  implementations: readonly ExecutionSpec[]
  operation: (id: string, version?: string) => OperationDefinition | undefined
  controls?: readonly string[]
}

export interface ResolvedOperation {
  node: OperationNode
  definition: OperationDefinition
  implementation: ExecutionSpec
  parameters: Readonly<Record<string, unknown>>
  inputs: Map<string, DataNode>
  outputs: Map<string, DataNode>
}

type Location = string

function invalid(at: Location, reason: string): never {
  throw new Error(at + '：' + reason)
}

function indexById<T extends { id: string }>(items: readonly T[], at: Location) {
  const indexed = new Map<string, T>()
  for (const item of items) {
    if (!item.id || indexed.has(item.id)) invalid(at + '/' + item.id, 'ID 为空或重复')
    indexed.set(item.id, item)
  }
  return indexed
}

function lookup<K extends string, T>(map: ReadonlyMap<K, T>, id: K, at: Location): T {
  const value = map.get(id)
  if (!value) invalid(at + '/' + id, '引用不存在')
  return value
}

export function compatible(from: DataSchema, to: DataSchema) {
  return from.type === to.type
    && (!to.dtype || from.dtype === to.dtype)
    && (!to.layout || from.layout === to.layout)
    && (!to.shape || (from.shape?.length === to.shape.length
      && to.shape.every((size, index) => typeof size === 'string' || size === from.shape?.[index])))
}

export function acceptsParameter(parameter: ParameterSpec, value: unknown) {
  const rules = parameter.constraints
  if (parameter.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return false
    if (rules?.integer && !Number.isInteger(value)) return false
    if (typeof rules?.min === 'number' && value < rules.min) return false
    if (typeof rules?.max === 'number' && value > rules.max) return false
  }
  if (parameter.type === 'boolean' && typeof value !== 'boolean') return false
  if (parameter.type === 'string' && typeof value !== 'string') return false
  return !Array.isArray(rules?.choices) || rules.choices.includes(value)
}

function parameterDefaults(specs: readonly ParameterSpec[], overrides: Readonly<Record<string, unknown>>, at: Location) {
  const parameters = indexById(specs, at)
  for (const id of Object.keys(overrides)) lookup(parameters, id, at)
  return Object.fromEntries(specs.map(spec => {
    const value = Object.hasOwn(overrides, spec.id) ? overrides[spec.id] : spec.default
    if (!acceptsParameter(spec, spec.default) || !acceptsParameter(spec, value)) {
      invalid(at + '/' + spec.id, '参数默认值或覆盖值不合法')
    }
    return [spec.id, value]
  }))
}

export function matchesConstraints(constraints: readonly ConstraintSpec[], values: Readonly<Record<string, unknown>>) {
  return constraints.every(constraint => {
    if (constraint.type !== 'less-than') return false
    const { lower, upper } = constraint.arguments ?? {}
    if (typeof lower !== 'string' || typeof upper !== 'string') return false
    const minimum = values[lower]
    const maximum = values[upper]
    return typeof minimum === 'number' && typeof maximum === 'number' && minimum < maximum
  })
}

function compileSequence(operations: ReadonlyMap<string, ResolvedOperation>) {
  const producers = new Map<string, ResolvedOperation>()
  for (const operation of operations.values()) {
    for (const output of operation.outputs.values()) producers.set(output.id, operation)
  }
  const visiting = new Set<string>()
  const visited = new Set<string>()
  const sequence: ResolvedOperation[] = []
  function visit(operation: ResolvedOperation) {
    const id = operation.node.id
    if (visiting.has(id)) invalid('pipeline/' + id, '循环依赖')
    if (visited.has(id)) return
    visiting.add(id)
    for (const input of operation.inputs.values()) {
      const producer = producers.get(input.id)
      if (producer) visit(producer)
    }
    visiting.delete(id)
    visited.add(id)
    sequence.push(operation)
  }
  for (const id of [...operations.keys()].sort()) visit(operations.get(id)!)
  return sequence
}

export function resolveDefinition(algorithm: Algorithm, registry: PipelineRegistry) {
  const graph = algorithm.pipeline
  const data = indexById(graph.dataNodes, 'dataNodes')
  const nodes = indexById(graph.operationNodes, 'operationNodes')
  const operations = new Map<string, ResolvedOperation>()
  const parameters = indexById(algorithm.parameters ?? [], 'algorithm/parameters')
  const renderers = indexById(registry.renderers, 'renderers')
  const inputIds = new Set(graph.inputNodeIds)
  const boundInputs = new Set<string>()
  const produced = new Set<string>()
  const steps: StageStep[] = []

  if (!algorithm.id || !algorithm.version || !graph.id) invalid('pipeline', '缺少 ID 或版本')
  function checkControl(parameter: ParameterSpec, at: string) {
    if (parameter.control && registry.controls && !registry.controls.includes(parameter.control.controlId)) {
      invalid(at + '/parameters/' + parameter.id, '参数控件未注册')
    }
  }
  parameterDefaults(algorithm.parameters ?? [], {}, 'algorithm/parameters')
  for (const parameter of parameters.values()) checkControl(parameter, 'algorithm')
  indexById(graph.edges, 'edges')
  for (const id of [...graph.inputNodeIds, ...graph.outputNodeIds]) lookup(data, id, 'pipeline')
  if (inputIds.size !== graph.inputNodeIds.length || new Set(graph.outputNodeIds).size !== graph.outputNodeIds.length) {
    invalid('pipeline', '输入或输出节点重复')
  }
  for (const [name, id] of Object.entries(algorithm.sampleBindings)) {
    const input = algorithm.sampleContract.inputs.find(item => item.name === name)
    const node = inputIds.has(id) && data.get(id)
    if (!input || !node || boundInputs.has(id) || !compatible(input.schema, node.schema)) {
      invalid('sampleBindings/' + name, '素材绑定不合法：' + id)
    }
    boundInputs.add(id)
  }
  for (const input of algorithm.sampleContract.inputs) {
    if (input.required && !Object.hasOwn(algorithm.sampleBindings, input.name)) {
      invalid('sampleBindings/' + input.name, '缺少必需素材绑定')
    }
  }
  for (const id of inputIds) {
    if (!boundInputs.has(id)) invalid('sampleBindings/' + id, '输入节点没有素材来源')
  }

  for (const node of nodes.values()) {
    const at = 'operationNodes/' + node.id
    if (data.has(node.id)) invalid(at, '节点 ID 重复')
    const definition = registry.operation(node.operationId, node.operationVersion)
    if (!definition) invalid(at + '/' + node.operationId, '操作定义未注册')
    for (const parameter of definition.parameters ?? []) checkControl(parameter, at)
    indexById(definition.inputs, at + '/inputs')
    indexById(definition.outputs, at + '/outputs')
    const implementation = definition.implementations.find(spec => registry.implementations.some(candidate =>
      candidate.executorId === spec.executorId && candidate.implementationId === spec.implementationId && candidate.version === spec.version))
    if (!implementation) invalid(at + '/implementation', '执行实现不可用')
    const effective = parameterDefaults(definition.parameters ?? [], node.parameterOverrides ?? {}, at + '/parameters')
    if (!matchesConstraints(definition.constraints ?? [], effective)) invalid(at + '/parameters', '参数关系不合法')
    operations.set(node.id, { node, definition, implementation, parameters: effective, inputs: new Map(), outputs: new Map() })
  }

  for (const { id, from, to } of graph.edges) {
    const at = 'edges/' + id
    const fromData = data.get(from.nodeId)
    const toData = data.get(to.nodeId)
    const fromOp = operations.get(from.nodeId)
    const toOp = operations.get(to.nodeId)
    if (fromData && toOp && !from.portId) {
      const port = toOp.definition.inputs.find(item => item.id === to.portId)
      if (!port) invalid(at + '/target/' + to.nodeId + '/' + to.portId, '输入端口不存在')
      if (!compatible(fromData.schema, port.schema)) invalid(at + '/' + port.id, '输入端口数据类型不兼容')
      if (toOp.inputs.has(port.id)) invalid(at + '/' + port.id, '输入端口已连接')
      toOp.inputs.set(port.id, fromData)
    } else if (fromOp && toData && !to.portId) {
      const port = fromOp.definition.outputs.find(item => item.id === from.portId)
      if (!port) invalid(at + '/source/' + from.nodeId + '/' + from.portId, '输出端口不存在')
      if (!compatible(port.schema, toData.schema)) invalid(at + '/' + port.id, '输出端口数据类型不兼容')
      if (fromOp.outputs.has(port.id)) invalid(at + '/' + port.id, '输出端口已绑定数据节点')
      if (produced.has(toData.id) || inputIds.has(toData.id)) invalid(at + '/' + toData.id, '数据节点已有来源')
      produced.add(toData.id)
      fromOp.outputs.set(port.id, toData)
    } else {
      invalid(at + '/' + from.nodeId + ' → ' + to.nodeId, '端点不存在或连线方向不合法')
    }
  }
  const sequence = compileSequence(operations)
  for (const [id, operation] of operations) {
    for (const port of operation.definition.inputs) {
      const input = operation.inputs.get(port.id)
      if (port.required !== false && (!input || (!inputIds.has(input.id) && !produced.has(input.id)))) {
        invalid(id + '/inputs/' + port.id, '缺少必需输入')
      }
    }
    for (const port of operation.definition.outputs) {
      if (port.required !== false && !operation.outputs.has(port.id)) invalid(id + '/outputs/' + port.id, '缺少必需输出绑定')
    }
  }
  for (const id of graph.outputNodeIds) {
    if (!produced.has(id)) invalid('pipeline/outputs/' + id, '输出节点没有计算来源')
  }
  for (const node of data.values()) {
    const at = 'dataNodes/' + node.id
    const choices = new Set<string>()
    for (const config of node.renderers) {
      const renderer = lookup(renderers, config.rendererId, at)
      if (choices.has(renderer.id)) invalid(at + '/' + renderer.id, '渲染器重复')
      choices.add(renderer.id)
      const targets = Object.values(config.bindings ?? {})
      if (targets.length === 0) targets.push(node.id)
      for (const id of targets) {
        const bound = lookup(data, id, at + '/rendererBindings')
        if (!renderer.supportedSchemas.some(schema => compatible(bound.schema, schema))) {
          invalid(at + '/rendererBindings/' + id, '渲染器不支持数据类型')
        }
      }
    }
    if (node.defaultRenderer && !choices.has(node.defaultRenderer)) invalid(at + '/defaultRenderer', '默认渲染器不存在')
  }

  function checkExplainer(config: ExplainerConfig, at: Location, operation?: ResolvedOperation) {
    if (!registry.explainers.includes(config.explainerId)) invalid(at + '/' + config.explainerId, '讲解器不存在')
    for (const id of Object.values(config.bindings.inputs ?? {}).concat(Object.values(config.bindings.outputs ?? {}))) {
      lookup(data, id, at + '/bindings')
    }
    for (const id of Object.values(config.bindings.parameters ?? {})) {
      if (!parameters.has(id) && !operation?.definition.parameters?.some(parameter => parameter.id === id)) {
        invalid(at + '/parameters/' + id, '参数绑定不存在')
      }
    }
  }

  const stages = new Set<string>()
  function readStage(stage: Stage) {
    const at = 'stages/' + stage.id
    if (!stage.id || stages.has(stage.id)) invalid(at, '阶段 ID 为空或重复')
    stages.add(stage.id)
    for (const id of [...stage.dataNodeIds, ...stage.inputNodeIds, ...stage.outputNodeIds]) lookup(data, id, at)
    for (const id of stage.operationNodeIds) lookup(operations, id, at)
    for (const step of stage.steps) {
      const stepAt = at + '/' + step.id
      const operation = step.operationNodeId ? lookup(operations, step.operationNodeId, stepAt) : undefined
      for (const id of step.dataNodeIds ?? []) lookup(data, id, stepAt)
      if (step.explainer) checkExplainer(step.explainer, stepAt, operation)
      steps.push(step)
    }
    for (const child of stage.children) readStage(child)
  }
  for (const operation of operations.values()) {
    const explainers = operation.node.presentationOverrides?.explainers ?? operation.definition.presentation.explainers ?? []
    for (const config of explainers) checkExplainer(config, 'operations/' + operation.node.id, operation)
  }
  for (const stage of graph.stages) readStage(stage)
  indexById(steps, 'steps')

  return { algorithm, data, operations, steps, sequence }
}

export type ResolvedPipeline = ReturnType<typeof resolveDefinition>

function matchingResources<T extends SampleMetadata>(sample: T, input: SampleContract['inputs'][number]): T['resources'] {
  return sample.resources.filter(resource => (resource.role ?? resource.id) === input.name
    && resource.type === input.schema.type && (!resource.schema || compatible(resource.schema, input.schema)))
}

export function checkSample(
  contract: SampleContract, sample: SampleMetadata,
  validators?: Readonly<Record<string, (sample: SampleMetadata, constraint: ConstraintSpec) => boolean | string>>,
) {
  const errors: string[] = []
  if (new Set(sample.resources.map(resource => resource.id)).size !== sample.resources.length) {
    errors.push('sample/' + sample.id + '：素材资源 ID 重复')
  }
  for (const input of contract.inputs) {
    const count = matchingResources(sample, input).length
    if (count < (input.minCount ?? (input.required ? 1 : 0)) || count > (input.maxCount ?? Infinity)) {
      errors.push('sample/' + sample.id + '/' + input.name + '：素材类型或数量不匹配')
    }
  }
  if (validators) {
    for (const constraint of contract.constraints) {
      const outcome = Object.hasOwn(validators, constraint.type) && validators[constraint.type](sample, constraint)
      if (outcome !== true) {
        const reason = typeof outcome === 'string' ? outcome : '素材约束不满足'
        errors.push('sample/' + sample.id + '/' + constraint.type + '：' + reason)
      }
    }
  }
  return errors
}

export function bindSample(
  algorithm: Algorithm, sample: Sample,
  validators?: Readonly<Record<string, (sample: SampleMetadata, constraint: ConstraintSpec) => boolean | string>>,
) {
  const errors = checkSample(algorithm.sampleContract, sample, validators)
  if (errors.length) throw new Error(errors.join('；'))
  const bindings = new Map<string, Sample['resources'][number]>()
  for (const input of algorithm.sampleContract.inputs) {
    const matches = matchingResources(sample, input)
    const node = algorithm.sampleBindings[input.name]
    if (!node || matches.length === 0) continue
    if (matches.length > 1) invalid('sampleBindings/' + input.name, '请为每个输入节点指定独立的素材角色')
    bindings.set(node, matches[0])
  }
  return bindings
}
