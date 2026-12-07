import { restoreArtifact } from '../data/artifacts'
import type { ExperimentDatabase } from '../data/experimentDatabase'
import type { DataStore } from '../data/store'
import type { ParameterSnapshot } from '../parameters/parameter-store'
import { compatible } from '../compatibility/sample-validator'
import type { ResolvedPipeline } from '../pipeline/resolve'
import type { RunInput } from './contracts'
import { startRun } from './engine'
import type { ArtifactCodec, SavedRun } from './runJournal'

export async function restoreRun(
  plan: ResolvedPipeline, input: RunInput, snapshot: ParameterSnapshot, saved: SavedRun,
  database: ExperimentDatabase, codec: ArtifactCodec, store: DataStore,
  inputArtifacts: Readonly<Record<string, string>>, signal: AbortSignal,
) {
  const owner = store.createOwner('restored-run')
  const run = startRun(owner, plan, input, snapshot, { id: saved.executorId, label: saved.executorLabel })
  const identities = new Map<string, string>()
  const available = new Map<string, number>()
  run.inputBindings = Object.fromEntries(input.sample.resources.map(resource =>
    [plan.algorithm.sampleBindings[resource.role ?? resource.id], resource.dataRef]).filter(([id]) => id !== undefined))
  for (const id of Object.keys(run.inputBindings)) {
    if (!saved.inputArtifacts[id] || saved.inputArtifacts[id] === inputArtifacts[id]) available.set(id, -1)
  }
  const steps = new Map(saved.steps.map((step, index) => [step.operationId, { step, index }]))
  const recordedOutputs = new Set(saved.steps.flatMap(step => Object.keys(step.artifacts)))
  const release = () => store.release(owner)
  signal.addEventListener('abort', release, { once: true })
  try {
    for (const operation of plan.sequence) {
      signal.throwIfAborted()
      const recorded = steps.get(operation.node.id)
      if (!recorded) continue
      const { step, index } = recorded
      const dependenciesValid = operation.definition.inputs.every(port => {
        const node = operation.inputs.get(port.id)
        if (!node) return port.required === false
        const producedAt = available.get(node.id)
        return producedAt !== undefined ? producedAt < index : port.required === false && !recordedOutputs.has(node.id)
      })
      if (!dependenciesValid) continue
      if (step.status === 'failed') run.operationStates[operation.node.id] = { status: 'failed', message: step.error ?? '' }
      if (step.status === 'cancelled') run.operationStates[operation.node.id] = { status: 'cancelled' }
      if (step.status !== 'succeeded') continue
      for (const node of operation.outputs.values()) {
        const artifact = step.artifacts[node.id]
        if (!artifact) continue
        try {
          const ref = await restoreArtifact(database, store, owner, artifact, async data => {
            signal.throwIfAborted()
            if (!compatible(data.schema, node.schema)) throw new Error('历史产物类型不兼容')
            return codec.decode(data)
          })
          signal.throwIfAborted()
          const { schema, metadata } = store.read(ref)
          if (!compatible(schema, node.schema)) continue
          run.dataInstances[node.id] = { id: ref.id, nodeId: node.id, runId: owner, schema, dataRef: ref, metadata: metadata ?? {} }
          identities.set(node.id, artifact)
          available.set(node.id, index)
        } catch {
          signal.throwIfAborted()
        }
      }
      const complete = [...operation.outputs].every(([portId, node]) => available.has(node.id)
        || (!step.artifacts[node.id] && operation.definition.outputs.find(port => port.id === portId)?.required === false
          && !plan.algorithm.pipeline.outputNodeIds.includes(node.id)))
      if (complete) run.operationStates[operation.node.id] = { status: 'succeeded' }
    }
    signal.throwIfAborted()
    run.createdAt = saved.createdAt
    run.finishedAt = saved.finishedAt
    run.status = saved.status === 'succeeded' && Object.values(run.operationStates).every(state => state.status === 'succeeded')
      ? 'succeeded' : 'partial'
    return { run, identities }
  } catch (cause) {
    release()
    throw cause
  } finally {
    signal.removeEventListener('abort', release)
  }
}
