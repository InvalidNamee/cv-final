import type { DataStore } from '../data/store'
import { bindSample, compatible, type ResolvedPipeline } from '../pipeline/resolve'
import type { RuntimeRegistry } from '../pipeline/registry'
import type { ParameterSnapshot } from '../pipeline/parameters'
import type { DataRef } from '../schema/data'
import type { ExecutionRun } from '../schema/execution'
import type { RunInput, RuntimeValue } from './contracts'
import { resultKey } from './resultCache'
import type { RunTracking } from './runJournal'

interface ExecutionContext {
  registry: RuntimeRegistry
  store: DataStore
  plan: ResolvedPipeline
  input: RunInput
  run: ExecutionRun
  signal: AbortSignal
  tracking?: RunTracking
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

export async function executePipeline({ registry, store, plan, input, run, signal, tracking }: ExecutionContext): Promise<ExecutionRun> {
  let releaseInput: (() => void) | undefined
  let activeOperation: string | undefined
  try {
    signal.throwIfAborted()
    releaseInput = store.hold(input.owner)
    const available = new Map([...bindSample(plan.algorithm, input.sample, registry.sampleConstraints)]
      .map(([id, resource]) => [id, resource.dataRef]))
    run.inputBindings = Object.fromEntries(available)
    const initialIds = tracking ? await tracking.begin(input, store) : {}
    const identities = new Map(Object.entries(initialIds))

    for (const operation of plan.sequence) {
      signal.throwIfAborted()
      const id = operation.node.id
      activeOperation = id
      run.operationStates[id] = { status: 'running' }
      if (tracking) {
        await tracking.startStep(id, operation.node.label ?? operation.definition.label, [...operation.outputs.values()])
        signal.throwIfAborted()
      }
      const implementation = registry.implementation(operation.implementation)
      if (!implementation) throw new Error('操作 ' + id + ' 的执行实现不可用')

      const inputs = new Map<string, DataRef>()
      for (const port of operation.definition.inputs) {
        const node = operation.inputs.get(port.id)
        const ref = node && available.get(node.id)
        if (ref) inputs.set(port.id, ref)
        else if (port.required !== false) throw new Error('操作 ' + id + ' 缺少输入端口 ' + port.id)
      }
      const params = run.operationParameters[id]
      const inputIds = Object.fromEntries([...operation.inputs].filter(([, node]) => available.has(node.id))
        .map(([port, node]) => [port, identities.get(node.id)]))
      const cacheKey = tracking && Object.values(inputIds).every(value => value !== undefined)
        ? resultKey(operation, implementation, run.executorId, inputIds as Record<string, string>, params) : undefined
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
          const dataRef = store.put(run.id, output)
          unowned.delete(output)
          available.set(node.id, dataRef)
          if (tracking) {
            const artifactId = hit?.ids[portId] ?? crypto.randomUUID()
            artifactIds[portId] = artifactId
            identities.set(node.id, artifactId)
          }
          run.dataInstances[node.id] = {
            id: dataRef.id, nodeId: node.id, runId: run.id,
            schema: output.schema, dataRef, metadata: output.metadata ?? {},
          }
        }
        if (tracking) await tracking.saveStep(operation.outputs, Object.fromEntries(accepted), artifactIds, !!hit, cacheKey, signal)
      } finally {
        for (const output of unowned) output.dispose?.()
      }
      run.operationStates[id] = { status: 'succeeded' }
      activeOperation = undefined
    }

    run.status = 'succeeded'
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
