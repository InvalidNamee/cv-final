import type { DataStore } from '../data/store'
import type { ParameterSnapshot } from '../pipeline/parameters'
import type { RuntimeRegistry } from '../pipeline/registry'
import type { ResolvedPipeline } from '../pipeline/resolve'
import type { ExecutionRun } from '../schema/execution'
import type { RunInput } from './contracts'
import { executePipeline, startRun } from './engine'
import type { RunJournal } from './runJournal'

export function createRunManager(
  registry: RuntimeRegistry, store: DataStore, executorId: string, onChange: (run?: ExecutionRun) => void, journal?: RunJournal,
) {
  const executor = registry.executors.get(executorId)
  if (!executor) throw new Error('executors/' + executorId + '：执行环境未注册')
  let current: { run: ExecutionRun; controller: AbortController; settled: boolean } | undefined

  function clear() {
    const previous = current
    current = undefined
    if (previous) {
      if (!previous.settled) previous.controller.abort()
      else store.release(previous.run.id)
    }
    onChange()
  }

  async function start(plan: ResolvedPipeline, input: RunInput, snapshot: ParameterSnapshot) {
    clear()
    const id = store.createOwner(journal ? 'run:' + crypto.randomUUID() : 'run')
    const controller = new AbortController()
    const run = startRun(id, plan, input, snapshot, executor!)
    const thisRun = { run, controller, settled: false }
    current = thisRun
    onChange({ ...run })
    const tracking = journal?.track(run, plan)
    const outcome = await executePipeline({ registry, store, plan, input, run, signal: controller.signal, tracking })
    if (tracking) await tracking.finish(outcome, controller.signal)
    thisRun.settled = true
    if (controller.signal.aborted && outcome.status === 'succeeded') {
      outcome.status = 'cancelled'
      outcome.dataInstances = {}
    }
    if (current === thisRun) onChange({ ...outcome })
    else store.release(id)
    return outcome
  }

  return { start, clear }
}
