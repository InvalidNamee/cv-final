import { expect, test } from 'vitest'
import type { DataInstance, DataSchema } from '../../src/core/schema/data'
import type { ExecutionRun, TraceEvent } from '../../src/core/schema/execution'
import type { RendererDefinition } from '../../src/core/schema/presentation'
import type { Sample } from '../../src/core/schema/sample'

test('扩展契约可描述多素材关系、张量预览和追踪事件', () => {
  const schema: DataSchema = { type: 'tensor', dtype: 'float32', layout: 'CHW', shape: [3, 'H', 'W'] }
  const left = { id: 'left', storage: 'asset', locator: '/left.png' } as const
  const right = { id: 'right', storage: 'asset', locator: '/right.png' } as const
  const sample: Sample = {
    id: 'pair', name: '双图样例', tags: ['stereo'], metadata: {},
    resources: [
      { id: 'left', type: 'image', dataRef: left, metadata: {} },
      { id: 'right', type: 'image', dataRef: right, metadata: {} },
    ],
    relations: [{ type: 'stereo', resourceIds: ['left', 'right'] }],
  }
  const renderer: RendererDefinition = {
    id: 'tensor-preview', name: '张量预览', component: 'TensorPreview', supportedSchemas: [schema],
  }
  const instance: DataInstance = {
    id: 'run:tensor', nodeId: 'tensor', runId: 'run', schema,
    dataRef: { id: 'tensor', storage: 'remote', locator: '/results/tensor' }, metadata: {},
  }
  const event: TraceEvent = {
    runId: instance.runId, operationId: 'tensor-op', step: 1, timestamp: 2,
    type: 'output', dataRefs: { tensor: instance.dataRef },
  }
  const run: ExecutionRun = {
    id: 'run', algorithmId: 'stereo', algorithmVersion: '1', sampleId: sample.id, sampleName: sample.name,
    parameters: {}, operationParameters: {}, inputBindings: {}, executorId: 'remote', executorLabel: '远程执行', dataInstances: { tensor: instance },
    operationStates: { 'tensor-op': { status: 'succeeded' } }, status: 'succeeded', createdAt: 1, finishedAt: 2, trace: [event],
  }
  expect(sample.relations[0].resourceIds).toEqual(sample.resources.map(resource => resource.id))
  expect(renderer.supportedSchemas).toContain(instance.schema)
  expect(run.trace?.[0].dataRefs?.tensor).toBe(run.dataInstances.tensor.dataRef)
})
