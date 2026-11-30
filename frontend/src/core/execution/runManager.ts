import type { DataStore } from '../data/store'
import type { ParameterSnapshot } from '../pipeline/parameters'
import type { RuntimeRegistry } from '../pipeline/registry'
import type { ResolvedPipeline } from '../pipeline/resolve'
import type { ExecutionRun } from '../schema/execution'
import type { RunInput } from './contracts'
import { executePipeline, startRun } from './engine'

export function createRunManager(
  registry: RuntimeRegistry, store: DataStore, executorId: string, onChange: (run?: ExecutionRun) => void,
) {
  const executor = registry.executors.get(executorId)
  if (!executor) throw new Error('executors/' + executorId + '：执行环境未注册')
  let current: { run: ExecutionRun; controller: AbortController } | undefined

  function clear() {
    const previous = current
    current = undefined
    if (previous) {
      if (previous.run.status === 'running') previous.controller.abort()
      else store.release(previous.run.id)
    }
    onChange()
  }

  async function start(plan: ResolvedPipeline, input: RunInput, snapshot: ParameterSnapshot) {
    clear()
    const id = store.createOwner('run')
    const controller = new AbortController()
    const run = startRun(id, plan, input, snapshot, executor!)
    const thisRun = { run, controller }
    current = thisRun
    onChange({ ...run })
    const outcome = await executePipeline({ registry, store, plan, input, run, signal: controller.signal })
    if (current === thisRun) onChange({ ...outcome })
    else store.release(id)
    return outcome
  }

  return { start, clear }
}
