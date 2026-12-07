import type { DataStore } from '../data/store'
import type { ParameterSnapshot } from '../parameters/parameter-store'
import type { RuntimeRegistry } from '../registry/registry'
import type { ResolvedPipeline } from '../pipeline/resolve'
import type { ExecutionRun } from '../schema/execution'
import type { RunInput } from './contracts'
import { executePipeline, startRun, type StepState } from './engine'
import type { RunJournal, RunTracking } from './runJournal'
import { ClearedExperiment } from '../data/experimentCache'

interface ManagedRun {
  run: ExecutionRun
  plan: ResolvedPipeline
  input: RunInput
  snapshot: ParameterSnapshot
  controller: AbortController
  state: StepState
  tracking?: RunTracking
  settled: boolean
  restored?: boolean
}

export function stepOrder(plan: ResolvedPipeline, start: string) {
  const nodes = new Set<string>()
  return plan.sequence.filter(operation => {
    if (operation.node.id !== start && ![...operation.inputs.values()].some(data => nodes.has(data.id))) return false
    for (const data of operation.outputs.values()) nodes.add(data.id)
    return true
  }).map(operation => operation.node.id)
}

export function createRunManager(
  registry: RuntimeRegistry, store: DataStore, executorId: string, onChange: (run?: ExecutionRun) => void, journal?: RunJournal,
) {
  const executor = registry.executors.get(executorId)
  if (!executor) throw new Error('executors/' + executorId + '：执行环境未注册')
  let current: ManagedRun | undefined

  function release(entry: ManagedRun) {
    entry.tracking?.close()
    store.release(entry.run.id)
  }

  function clear() {
    const previous = current
    current = undefined
    if (previous) {
      if (!previous.settled) previous.controller.abort()
      else release(previous)
    }
    onChange()
  }

  function adopt(plan: ResolvedPipeline, input: RunInput, snapshot: ParameterSnapshot, run: ExecutionRun, identities: Map<string, string>) {
    clear()
    current = { run, plan, input, snapshot, controller: new AbortController(), state: { identities }, settled: true, restored: true }
    onChange(run)
  }

  async function start(plan: ResolvedPipeline, input: RunInput, snapshot: ParameterSnapshot, operationId?: string) {
    const previous = current
    const matches = previous?.settled && previous.plan === plan && previous.input === input
      && JSON.stringify(previous.snapshot) === JSON.stringify(snapshot)
    let entry: ManagedRun
    if (matches && !previous.restored && previous.run.status === 'partial') {
      entry = previous
      entry.settled = false
      if (operationId && entry.run.operationStates[operationId]?.status === 'succeeded') {
        for (const dependent of stepOrder(plan, operationId)) {
          entry.run.operationStates[dependent] = { status: 'pending' }
          for (const node of plan.operations.get(dependent)!.outputs.values()) {
            delete entry.run.dataInstances[node.id]
            entry.state.identities.delete(node.id)
          }
        }
      }
    } else {
      const prior = operationId && matches && (previous.restored || previous.run.status === 'succeeded') ? previous : undefined
      const releasePrior = prior && store.hold(prior.run.id)
      clear()
      const id = store.createOwner(journal ? 'run:' + crypto.randomUUID() : 'run')
      if (releasePrior) store.put(id, { schema: { type: 'owner-lease' }, value: undefined, dispose: releasePrior })
      const run = startRun(id, plan, input, snapshot, executor!)
      entry = { run, plan, input, snapshot, controller: new AbortController(), settled: false,
        state: { identities: new Map(prior?.state.identities), prior: prior?.run },
        tracking: journal?.track(run, plan) }
      if (prior?.restored && operationId) {
        const invalidated = new Set(stepOrder(plan, operationId))
        entry.state.prior = undefined
        entry.state.inherited = true
        for (const operation of plan.sequence) {
          if (invalidated.has(operation.node.id)) continue
          for (const node of operation.outputs.values()) {
            const output = prior.run.dataInstances[node.id]
            if (!output) continue
            const { dispose: _dispose, ...data } = store.read(output.dataRef)
            const ref = store.put(id, data)
            run.dataInstances[node.id] = { ...output, id: ref.id, runId: id, dataRef: ref }
          }
          if (prior.run.operationStates[operation.node.id].status === 'succeeded') {
            run.operationStates[operation.node.id] = { status: 'succeeded' }
          }
        }
      }
      current = entry
    }
    const { run, controller, tracking, state } = entry
    run.status = 'running'
    run.finishedAt = undefined
    run.error = undefined
    onChange({ ...run })
    const outcome = await executePipeline({ registry, store, plan, input, run, signal: controller.signal, tracking, state, operationId })
    if (tracking) {
      try {
        if (outcome.status === 'partial' && !controller.signal.aborted) await tracking.checkpoint(outcome, controller.signal)
        if (outcome.status !== 'partial' || controller.signal.aborted) await tracking.finish(outcome, controller.signal)
      } catch (error) {
        if (!(error instanceof ClearedExperiment)) throw error
        controller.abort()
        outcome.status = 'cancelled'
        outcome.dataInstances = {}
      }
    }
    entry.settled = true
    if (controller.signal.aborted && (outcome.status === 'succeeded' || outcome.status === 'partial')) {
      outcome.status = 'cancelled'
      outcome.dataInstances = {}
    }
    if (current === entry) {
      if (outcome.status === 'failed' || outcome.status === 'cancelled') release(entry)
      onChange({ ...outcome })
    } else release(entry)
    return outcome
  }

  return { start, clear, adopt }
}
