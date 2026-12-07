import type { Mat } from '@techstark/opencv-js'
import type { Component } from 'vue'
import { pipelineRegistrations } from '../../src/app/pipelineRegistry'
import { createDataStore } from '../../src/core/data/store'
import { createRunManager } from '../../src/core/execution/runManager'
import { createParameterStore } from '../../src/core/parameters/parameter-store'
import { createPipelineRegistry } from '../../src/core/registry/registry'
import type { DataSchema } from '../../src/core/schema/data'
import type { Algorithm, DataNode, Edge } from '../../src/core/schema/pipeline'
import type { OpenCv } from '../../src/executors/opencv/runtime'
import { matrix } from '../../src/renderers/shared/artifactValues'

export interface OperationInput {
  schema: DataSchema
  mat: Mat
}

export async function runOperationWithInputs(cv: OpenCv, operationId: string, inputs: Record<string, OperationInput>,
  overrides: Record<string, unknown> = {}) {
  const operation = pipelineRegistrations.operations.find(item => item.id === operationId)
  if (!operation) throw new Error('未找到算子 ' + operationId)
  const inputNodes: DataNode[] = Object.entries(inputs).map(([id, { schema }]) => ({
    id: 'in-' + id, label: id, schema, renderers: [],
  }))
  const outputNodes: DataNode[] = operation.outputs.map(port => ({
    id: 'out-' + port.id, label: port.id, schema: port.schema, renderers: [],
  }))
  const edges: Edge[] = [
    ...Object.keys(inputs).map(id => ({
      id: 'in-' + id + ':op', from: { nodeId: 'in-' + id }, to: { nodeId: 'op', portId: id },
    })),
    ...operation.outputs.map((port, index) => ({
      id: 'op:' + port.id, from: { nodeId: 'op', portId: port.id }, to: { nodeId: outputNodes[index].id },
    })),
  ]
  const algorithm: Algorithm = {
    id: 'test-' + operationId, name: operation.label, version: '1.0.0', description: '', tags: [],
    sampleContract: {
      inputs: Object.entries(inputs).map(([name, { schema }]) => ({ name, schema, required: true })),
      constraints: [],
    },
    sampleBindings: Object.fromEntries(Object.keys(inputs).map(id => [id, 'in-' + id])), defaultSampleIds: [],
    pipeline: {
      id: 'test-' + operationId + '-pipeline', inputNodeIds: inputNodes.map(node => node.id),
      outputNodeIds: outputNodes.map(node => node.id),
      dataNodes: [...inputNodes, ...outputNodes],
      operationNodes: [{ id: 'op', operationId, parameterOverrides: overrides }],
      edges, stages: [],
    },
  }
  const registry = createPipelineRegistry<Component>({ ...pipelineRegistrations, algorithms: [algorithm] })
  const plan = registry.resolve(algorithm.id, 'opencv-wasm')
  const store = createDataStore()
  const owner = store.createOwner('test')
  const resources = Object.entries(inputs).map(([name, { schema, mat }]) => {
    const dataRef = store.put(owner, { value: mat, schema })
    return { id: name, role: name, type: schema.type, schema, dataRef, metadata: {} }
  })
  const sample = { id: 'test-sample', name: 'test', tags: [], relations: [], metadata: {}, resources }
  const manager = createRunManager(registry, store, 'opencv-wasm', () => {})
  const parameters = createParameterStore(plan)
  const run = await manager.start(plan, { owner, sample }, parameters.snapshot())
  if (run.status !== 'succeeded') {
    manager.clear()
    store.release(owner)
    throw new Error(run.error)
  }
  return {
    run,
    parameters,
    read: (port: string) => store.read(run.dataInstances['out-' + port].dataRef),
    node: (port: string) => matrix(store.read(run.dataInstances['out-' + port].dataRef))!,
    close() {
      manager.clear()
      store.release(owner)
    },
  }
}

export async function runOperation(cv: OpenCv, operationId: string, inputSchema: DataSchema, input: Mat,
  overrides: Record<string, unknown> = {}) {
  const operation = pipelineRegistrations.operations.find(item => item.id === operationId)
  if (!operation) throw new Error('未找到算子 ' + operationId)
  const inputNode: DataNode = { id: 'input', label: '输入', schema: inputSchema, renderers: [] }
  const outputNodes: DataNode[] = operation.outputs.map(port => ({
    id: 'out-' + port.id, label: port.id, schema: port.schema, renderers: [],
  }))
  const edges: Edge[] = [
    ...(operation.inputs[0] ? [{ id: 'input:op', from: { nodeId: 'input' }, to: { nodeId: 'op', portId: operation.inputs[0].id } }] : []),
    ...operation.outputs.map((port, index) => ({
      id: 'op:' + port.id, from: { nodeId: 'op', portId: port.id }, to: { nodeId: outputNodes[index].id },
    })),
  ]
  const algorithm: Algorithm = {
    id: 'test-' + operationId, name: operation.label, version: '1.0.0', description: '', tags: [],
    sampleContract: { inputs: [{ name: 'image', schema: inputSchema, required: true }], constraints: [] },
    sampleBindings: { image: 'input' }, defaultSampleIds: [],
    pipeline: {
      id: 'test-' + operationId + '-pipeline', inputNodeIds: ['input'],
      outputNodeIds: outputNodes.map(node => node.id),
      dataNodes: [inputNode, ...outputNodes],
      operationNodes: [{ id: 'op', operationId, parameterOverrides: overrides }],
      edges, stages: [],
    },
  }
  const registry = createPipelineRegistry<Component>({ ...pipelineRegistrations, algorithms: [algorithm] })
  const plan = registry.resolve(algorithm.id, 'opencv-wasm')
  const store = createDataStore()
  const owner = store.createOwner('test')
  const dataRef = store.put(owner, { value: input, schema: inputSchema })
  const sample = {
    id: 'test-sample', name: 'test', tags: [], relations: [], metadata: {},
    resources: [{ id: 'image', role: 'image', type: inputSchema.type, schema: inputSchema, dataRef, metadata: {} }],
  }
  const manager = createRunManager(registry, store, 'opencv-wasm', () => {})
  const parameters = createParameterStore(plan)
  const run = await manager.start(plan, { owner, sample }, parameters.snapshot())
  if (run.status !== 'succeeded') {
    manager.clear()
    store.release(owner)
    throw new Error(run.error)
  }
  return {
    run,
    parameters,
    read: (port: string) => store.read(run.dataInstances['out-' + port].dataRef),
    node: (port: string) => matrix(store.read(run.dataInstances['out-' + port].dataRef))!,
    close() {
      manager.clear()
      store.release(owner)
    },
  }
}
