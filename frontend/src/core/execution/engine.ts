import type { DataStore } from '../data/store'
import { bindSample, compatible } from '../compatibility/sample-validator'
import type { ResolvedPipeline } from '../pipeline/resolve'
import type { RuntimeRegistry } from '../registry/registry'
import type { ParameterSnapshot } from '../parameters/parameter-store'
import type { DataRef } from '../schema/data'
import type { ExecutionRun } from '../schema/execution'
import type { RunInput, RuntimeValue } from './contracts'
import { resultKey } from './resultCache'
import type { RunTracking } from './runJournal'

export interface StepState {
  identities: Map<string, string>
  initialized?: boolean
  prior?: ExecutionRun
  inherited?: boolean
}


interface ExecutionContext {
  registry: RuntimeRegistry
  store: DataStore
  plan: ResolvedPipeline
  input: RunInput
  run: ExecutionRun
  signal: AbortSignal
  tracking?: RunTracking
  state?: StepState
  operationId?: string
}

export function startRun(
  id: string, plan: ResolvedPipeline, input: RunInput, snapshot: ParameterSnapshot, executor: { id: string; label: string },
): ExecutionRun {
  return {
    id, algorithmId: plan.algorithm.id, algorithmVersion: plan.algorithm.version,
    sampleId: input.sample.id, sampleName: input.sample.name, ...snapshot,
    inputBindings: {}, dataInstances: {}, operationStates: Object.fromEntries(plan.sequence.map(({ node }) =>
      [node.id, { status: 'pending' }])),
    executorId: executor.id, executorLabel: executor.label, status: 'running', createdAt: Date.now(),
  }
}

export async function executePipeline({ registry, store, plan, input, run, signal, tracking, state, operationId }: ExecutionContext): Promise<ExecutionRun> {
  let releaseInput: (() => void) | undefined
  let activeOperation: string | undefined
  try {
    signal.throwIfAborted()
    releaseInput = store.hold(input.owner)
    const available = new Map([...bindSample(plan.algorithm, input.sample, registry.sampleConstraints)]
      .map(([id, resource]) => [id, resource.dataRef]))
    run.inputBindings = Object.fromEntries(available)
    const identities = state?.identities ?? new Map<string, string>()
    if (!state?.initialized) {
      const initialIds = tracking ? await tracking.begin(input, store) : {}
      for (const [id, identity] of Object.entries(initialIds)) identities.set(id, identity)
      if (state?.inherited && tracking) {
        for (const operation of plan.sequence) {
          const outputs = [...operation.outputs].filter(([, node]) => run.dataInstances[node.id] && identities.has(node.id))
          if (!outputs.length && run.operationStates[operation.node.id].status !== 'succeeded') continue
          signal.throwIfAborted()
          await tracking.startStep(operation.node.id, operation.node.label ?? operation.definition.label, [...operation.outputs.values()])
          await tracking.saveStep(operation.outputs,
            Object.fromEntries(outputs.map(([port, node]) => [port, store.read(run.dataInstances[node.id].dataRef)])),
            Object.fromEntries(outputs.map(([port, node]) => [port, identities.get(node.id)!])), true, undefined, signal)
        }
      }
      if (state) state.initialized = true
    }
    for (const entry of Object.values(run.dataInstances)) available.set(entry.nodeId, entry.dataRef)

    function publish(nodeId: string, value: RuntimeValue, identity?: string) {
      const ref = store.put(run.id, value)
      available.set(nodeId, ref)
      if (identity) identities.set(nodeId, identity)
      run.dataInstances[nodeId] = {
        id: ref.id, nodeId, runId: run.id, schema: value.schema, dataRef: ref, metadata: value.metadata ?? {},
      }
      return ref
    }

    const producers = new Map(plan.sequence.flatMap(operation => [...operation.outputs.values()].map(node => [node.id, operation] as const)))
    async function restore(nodeId: string): Promise<DataRef | undefined> {
      if (available.has(nodeId)) return available.get(nodeId)
      const producer = producers.get(nodeId)
      if (!producer) return
      signal.throwIfAborted()
      const old = state?.prior
      if (old?.operationStates[producer.node.id]?.status === 'succeeded') {
        const ids: Record<string, string> = Object.create(null)
        const values: Record<string, RuntimeValue> = Object.create(null)
        for (const [port, node] of producer.outputs) {
          const instance = old.dataInstances[node.id]
          if (!instance) continue
          const { dispose: _dispose, ...data } = store.read(instance.dataRef)
          values[port] = data
          if (identities.has(node.id)) ids[port] = identities.get(node.id)!
          publish(node.id, data, ids[port])
        }
        run.operationStates[producer.node.id] = { status: 'succeeded' }
        if (tracking && Object.keys(ids).length === Object.keys(values).length) {
          await tracking.startStep(producer.node.id, producer.node.label ?? producer.definition.label, [...producer.outputs.values()])
          await tracking.saveStep(producer.outputs, values, ids, true, undefined, signal)
        }
        return available.get(nodeId)
      }
      if (!tracking) return
      for (const port of producer.definition.inputs) {
        const upstream = producer.inputs.get(port.id)
        if (upstream && !await restore(upstream.id) && port.required !== false) return
      }
      const impl = registry.implementation(producer.implementation)
      if (!impl) return
      const key = lookupKey(producer, impl)
      if (!key) return
      const cached = await tracking.readCache(key, producer.outputs)
      if (!cached) return
      try {
        signal.throwIfAborted()
      } catch (cause) {
        for (const value of Object.values(cached.outputs)) value.dispose?.()
        throw cause
      }
      for (const [port, node] of producer.outputs) publish(node.id, cached.outputs[port], cached.ids[port])
      run.operationStates[producer.node.id] = { status: 'succeeded' }
      await tracking.startStep(producer.node.id, producer.node.label ?? producer.definition.label, [...producer.outputs.values()])
      await tracking.saveStep(producer.outputs, cached.outputs, cached.ids, true, undefined, signal)
      return available.get(nodeId)
    }

    function lookupKey(operation: ResolvedPipeline['sequence'][number], implementation: NonNullable<ReturnType<RuntimeRegistry['implementation']>>) {
      const inputIds: Record<string, string> = Object.create(null)
      for (const [port, node] of operation.inputs) {
        if (!available.has(node.id)) continue
        const identity = identities.get(node.id)
        if (!identity) return
        inputIds[port] = identity
      }
      return resultKey(operation, implementation, run.executorId, inputIds, run.operationParameters[operation.node.id])
    }

    const sequence = operationId
      ? plan.sequence.filter(operation => operation.node.id === operationId)
      : plan.sequence.filter(operation => run.operationStates[operation.node.id].status !== 'succeeded')
    if (operationId && !sequence.length) throw new Error('未找到选中的操作')
    for (const operation of sequence) {
      signal.throwIfAborted()
      const id = operation.node.id
      const inputs = new Map<string, DataRef>()
      const missing = []
      for (const port of operation.definition.inputs) {
        const node = operation.inputs.get(port.id)
        const ref = node && (available.get(node.id) ?? (operationId ? await restore(node.id) : undefined))
        if (ref) inputs.set(port.id, ref)
        else if (port.required !== false) {
          const producer = node && producers.get(node.id)
          missing.push(producer?.node.label ?? producer?.definition.label ?? node?.label ?? port.id)
        }
      }
      if (missing.length && operationId) {
        run.error = '请先运行：' + [...new Set(missing)].join('、')
        run.status = 'partial'
        return run
      }
      activeOperation = id
      run.operationStates[id] = { status: 'running' }
      if (tracking) {
        await tracking.startStep(id, operation.node.label ?? operation.definition.label, [...operation.outputs.values()])
        signal.throwIfAborted()
      }
      if (missing.length) throw new Error('操作 ' + id + ' 缺少输入：' + missing.join('、'))
      const implementation = registry.implementation(operation.implementation)
      if (!implementation) throw new Error('操作 ' + id + ' 的执行实现不可用')
      const params = run.operationParameters[id]
      const cacheKey = tracking ? lookupKey(operation, implementation) : undefined
      const hit = cacheKey && tracking ? await tracking.readCache(cacheKey, operation.outputs) : undefined
      if (!hit) signal.throwIfAborted()
      const returned = hit?.outputs ?? await implementation.invoke({
        inputs: Object.fromEntries(inputs), outputs: operation.outputs,
        parameters: params, read: store.read, signal,
      })

      const borrowed = new Set([...inputs.values()].map(store.read))
      const unowned = new Set(Object.values(returned).filter(output => !borrowed.has(output)))
      try {
        signal.throwIfAborted()
        const declared = new Set(operation.definition.outputs.map(port => port.id))
        if (Object.keys(returned).some(port => !declared.has(port))) {
          throw new Error('操作 ' + id + ' 返回未声明的输出端口')
        }
        const accepted = new Map<string, RuntimeValue>()
        const used = new Set<RuntimeValue>()
        for (const [portId, node] of operation.outputs) {
          const output = Object.hasOwn(returned, portId) ? returned[portId] : undefined
          if (!output) {
            const port = operation.definition.outputs.find(item => item.id === portId)
            if (port?.required !== false || plan.algorithm.pipeline.outputNodeIds.includes(node.id)) {
              throw new Error('操作 ' + id + ' 缺少输出端口 ' + portId)
            }
            continue
          }
          if (!compatible(output.schema, node.schema) || !unowned.has(output) || used.has(output)) {
            throw new Error('操作 ' + id + ' 的输出端口 ' + portId + ' 数据类型或资源所有权无效')
          }
          accepted.set(portId, output)
          used.add(output)
        }
        const artifactIds: Record<string, string> = Object.create(null)
        for (const [portId, node] of operation.outputs) {
          const output = accepted.get(portId)
          if (!output) continue
          const artifactId = tracking ? hit?.ids[portId] ?? crypto.randomUUID() : undefined
          publish(node.id, output, artifactId)
          unowned.delete(output)
          if (artifactId) artifactIds[portId] = artifactId
        }
        if (tracking) await tracking.saveStep(operation.outputs, Object.fromEntries(accepted), artifactIds, !!hit, cacheKey, signal)
      } finally {
        for (const output of unowned) output.dispose?.()
      }
      run.operationStates[id] = { status: 'succeeded' }
      activeOperation = undefined
    }

    run.error = undefined
    run.status = Object.values(run.operationStates).every(operation => operation.status === 'succeeded') ? 'succeeded' : 'partial'
  } catch (cause) {
    run.status = signal.aborted ? 'cancelled' : 'failed'
    if (run.status === 'failed') {
      const error = cause instanceof Error ? cause.message : '无法处理当前素材，请重试'
      const label = activeOperation && plan.operations.get(activeOperation)?.definition.label
      run.error = label ? label + '：' + error : error
      if (activeOperation) run.operationStates[activeOperation] = { status: 'failed', message: error }
    } else if (activeOperation) {
      run.operationStates[activeOperation] = { status: 'cancelled' }
    }
    store.release(run.id)
    run.dataInstances = {}
  } finally {
    releaseInput?.()
    run.finishedAt = Date.now()
  }
  return run
}
