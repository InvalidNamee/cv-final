import type { DataSchema } from '../../core/schema/data'
import type { DataNode, Edge } from '../../core/schema/pipeline'
import type { RendererConfig } from '../../core/schema/presentation'
import { rgba } from '../../operations/opencv/definitions'

export const classicImageContract = {
  inputs: [{ name: 'image', schema: rgba, required: true, minCount: 1, maxCount: 1 }],
  constraints: [{ type: 'image-limits', arguments: { maxBytes: 10 * 1024 * 1024, maxDimension: 4096 } }],
}

export const input = (data: string, op: string, portId = 'input'): Edge => ({ id: data + ':' + op, from: { nodeId: data }, to: { nodeId: op, portId } })
export const output = (op: string, data: string, portId = data): Edge => ({ id: op + ':' + data, from: { nodeId: op, portId }, to: { nodeId: data } })

export function imageNode(id: string, label: string, schema: DataSchema, note?: string, unit?: string, options?: Readonly<Record<string, unknown>>): DataNode {
  return {
    id, label, schema, defaultRenderer: 'image',
    renderers: [{ rendererId: 'image', bindings: { image: id }, source: 'actual', note, unit, options },
      artifactView('pixel-grid', { data: id }), artifactView('pixel-row', { data: id })],
  }
}

export function artifactView(rendererId: string, bindings: Record<string, string>, options?: RendererConfig['options'],
  source: RendererConfig['source'] = 'actual'): RendererConfig {
  return { rendererId, bindings, options, source }
}

export function artifactNode(id: string, label: string, schema: DataSchema, renderers: RendererConfig[]): DataNode {
  return { id, label, schema, defaultRenderer: renderers[0]?.rendererId, renderers }
}
