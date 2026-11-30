import type { Algorithm, Edge, OperationDefinition, Port } from '../../src/core/schema/pipeline'
import type { OperationImplementation } from '../../src/core/execution/contracts'
import type { Sample } from '../../src/core/schema/sample'
import { createPipelineRegistry } from '../../src/core/pipeline/registry'

export const scalar = { type: 'scalar', dtype: 'number' }
const version = '1.0.0'
const executorId = 'fixture'
export const scalarNode = (id: string) => ({ id, label: id, schema: scalar, renderers: [] })

function operation(id: string, inputs: string[], outputs: string[]): OperationDefinition {
  const port = (name: string): Port => ({ id: name, name, schema: scalar })
  return {
    id, version, label: id, inputs: inputs.map(port), outputs: outputs.map(port), presentation: {},
    implementations: [{ executorId, implementationId: id, version }],
  }
}
export const split = operation('split', ['source'], ['a', 'b'])
export const repeat = operation('repeat', ['value'], ['output'])
export const join = operation('join', ['left', 'right', 'other'], ['result'])
export const operations = [split, repeat, join]

export function edge(from: string, to: string, sourcePort?: string, targetPort?: string): Edge {
  return { id: from + ':' + to + ':' + (targetPort ?? sourcePort ?? ''),
    from: { nodeId: from, portId: sourcePort }, to: { nodeId: to, portId: targetPort } }
}
export const branching: Algorithm = {
  id: 'branching', version, name: '分支测试流程', description: '', tags: [], defaultSampleIds: [],
  sampleContract: { inputs: [{ name: 'value', schema: scalar, required: true }], constraints: [] },
  sampleBindings: { value: 'source' },
  pipeline: {
    id: 'branching-graph', inputNodeIds: ['source'], outputNodeIds: ['result'], stages: [],
    dataNodes: ['source', 'a', 'b', 'left', 'right', 'result'].map(scalarNode),
    operationNodes: [
      { id: 'a-join', operationId: 'join' },
      { id: 'c-right', operationId: 'repeat' },
      { id: 'd-left', operationId: 'repeat' },
      { id: 'z-split', operationId: 'split' },
    ],
    edges: [
      edge('source', 'z-split', undefined, 'source'), edge('z-split', 'a', 'a'), edge('z-split', 'b', 'b'),
      edge('a', 'd-left', undefined, 'value'), edge('a', 'c-right', undefined, 'value'),
      edge('d-left', 'left', 'output'), edge('c-right', 'right', 'output'),
      edge('left', 'a-join', undefined, 'left'), edge('right', 'a-join', undefined, 'right'),
      edge('b', 'a-join', undefined, 'other'), edge('a-join', 'result', 'result'),
    ],
  },
}

export const fixtureSample = (dataRef: Sample['resources'][number]['dataRef']): Sample => ({
  id: 'numbers', name: '数值素材', relations: [], tags: [], metadata: {},
  resources: [{ id: 'first-number', role: 'value', type: 'scalar', schema: scalar, dataRef, metadata: {} }],
})

export function fixtureRegistry(
  calls: Record<string, OperationImplementation['invoke']> = {},
  algorithm: Algorithm = branching,
  definitions: readonly OperationDefinition[] = operations,
  controls: readonly { id: string; component: string }[] = [],
) {
  return createPipelineRegistry({
    algorithms: [algorithm],
    operations: definitions, controls,
    executors: [{
      id: executorId, label: '测试执行器',
      implementations: definitions.map(definition => ({
        spec: definition.implementations[0],
        invoke: calls[definition.id] ?? (() => ({})),
      })),
    }],
  })
}
