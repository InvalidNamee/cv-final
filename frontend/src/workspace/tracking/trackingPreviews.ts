import type { DataStore } from '../../core/data/store'
import type { PipelineProjection } from '../../core/pipeline/projection'
import type { DataRef } from '../../core/schema/data'
import type { DataNode } from '../../core/schema/pipeline'
import type { TrackingArchId } from './TrackingSidebar.vue'

export const TRACKING_PREVIEW_SIZE = { width: 320, height: 200 } as const

export const TRACKING_PREVIEW_NODES: Readonly<Record<TrackingArchId, readonly string[]>> = {
  yunet: ['frame', 'image', 'c3', 'c4', 'c5', 'pyramid', 'cls', 'obj', 'bbox', 'kps', 'detections'],
  haar: ['frame', 'image', 'luma', 'sums', 'windows', 'accepted', 'detections'],
  bytetrack: ['detections', 'history', 'predicted', 'first', 'matches', 'retained'],
  sort: ['detections', 'history', 'predicted', 'matches', 'retained'],
}

const PREVIEW_SETS: Readonly<Record<TrackingArchId, ReadonlySet<string>>> = {
  yunet: new Set(TRACKING_PREVIEW_NODES.yunet),
  haar: new Set(TRACKING_PREVIEW_NODES.haar),
  bytetrack: new Set(TRACKING_PREVIEW_NODES.bytetrack),
  sort: new Set(TRACKING_PREVIEW_NODES.sort),
}

export function trackingPreviewUrl(arch: TrackingArchId, nodeId: string): string | undefined {
  return PREVIEW_SETS[arch]?.has(nodeId)
    ? `/samples/tracking-previews/${arch}/${nodeId}.png`
    : undefined
}

function collectDataNodes(projection: PipelineProjection): Map<string, DataNode> {
  const nodes = new Map<string, DataNode>()
  for (const node of projection.inputs) nodes.set(node.id, node)
  for (const node of projection.outputs) nodes.set(node.id, node)
  for (const op of projection.graph) {
    for (const input of op.inputs) nodes.set(input.data.id, input.data)
    for (const output of op.outputs) nodes.set(output.data.id, output.data)
  }
  return nodes
}

export function populateTrackingPreviewStore(
  arch: TrackingArchId,
  projection: PipelineProjection,
  store: DataStore,
): { owner: string; refs: Record<string, DataRef> } {
  const owner = store.createOwner(`tracking-preview-${arch}`)
  const refs: Record<string, DataRef> = {}
  for (const [id, node] of collectDataNodes(projection).entries()) {
    const url = trackingPreviewUrl(arch, id)
    if (!url) continue
    refs[id] = store.put(
      owner,
      {
        value: { kind: 'image-url', url },
        schema: node.schema,
        metadata: { ...TRACKING_PREVIEW_SIZE },
      },
      url,
    )
  }
  return { owner, refs }
}
