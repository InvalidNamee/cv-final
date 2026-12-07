<script setup lang="ts">
import { computed, type Component } from 'vue'
import type { DataStore } from '../../core/data/store'
import type { PipelineProjection, ProjectedStage } from '../../core/pipeline/projection'
import type { RuntimeRegistry } from '../../core/registry/registry'
import type { DataRef } from '../../core/schema/data'
import type { DataNode } from '../../core/schema/pipeline'
import PipelineDataView from '../inspector/PipelineDataView.vue'
import PipelineMiniPreview from './PipelineMiniPreview.vue'
import { buildMiniPreview, type MiniPreviewModel } from './miniPreview'
import { pipelineIcon } from './pipelineIcons'
import { buildStageSchematic } from './stageSchematic'

const props = defineProps<{
  stage: ProjectedStage
  projection: PipelineProjection
  registry: RuntimeRegistry<Component>
  store: DataStore
  refs: Readonly<Record<string, DataRef>>
}>()

const dataNodeMap = computed(() => {
  const map = new Map<string, DataNode>()
  for (const d of props.projection.inputs) map.set(d.id, d)
  for (const d of props.projection.outputs) map.set(d.id, d)
  for (const op of props.projection.graph) {
    for (const input of op.inputs) map.set(input.data.id, input.data)
    for (const output of op.outputs) map.set(output.data.id, output.data)
  }
  return map
})

function imageViewNode(node: DataNode): DataNode | undefined {
  const renderer = node.renderers.find(entry => entry.source === 'actual'
    && props.registry.renderers.get(entry.rendererId)?.definition.component === 'ImageRenderer')
  return renderer ? { ...node, defaultRenderer: renderer.rendererId, renderers: [renderer] } : undefined
}

const schematic = computed(() => buildStageSchematic(props.stage))

interface ReadyPreviewItem {
  id: string
  node: DataNode
  imageNode?: DataNode
  mini?: MiniPreviewModel
}

const readyItems = computed<ReadyPreviewItem[]>(() => {
  const items: ReadyPreviewItem[] = []
  for (const id of props.stage.previewNodeIds) {
    const ref = props.refs[id]
    const node = dataNodeMap.value.get(id)
    if (!ref || !node) continue
    try {
      const artifact = props.store.read(ref)
      const val = artifact.value
      if (val && typeof val === 'object' && 'rows' in val && val.rows === 0) continue
      const img = imageViewNode(node)
      if (img) {
        items.push({ id, node, imageNode: img })
        continue
      }
      const mini = buildMiniPreview(pipelineIcon(node), artifact)
      if (mini) items.push({ id, node, mini })
    } catch {
      // Safe fallback to schematic when artifact is unavailable or unloaded
    }
  }
  return items
})

const imageItems = computed(() => readyItems.value.filter((item): item is ReadyPreviewItem & { imageNode: DataNode } => !!item.imageNode))
const miniItem = computed(() => readyItems.value.find(item => !!item.mini))
</script>

<template>
  <div class="stage-thumb" :style="{ '--stage-accent': stage.color }">
    <div
      v-if="imageItems.length >= 2"
      class="thumb-mosaic"
      :class="{ 'is-two': imageItems.length === 2 }"
      data-stage-thumb="mosaic"
      aria-hidden="true">
      <div v-for="item in imageItems.slice(0, 4)" :key="item.id" class="mosaic-cell">
        <PipelineDataView compact :node="item.imageNode" :registry="registry" :store="store" :refs="refs" />
      </div>
    </div>

    <div
      v-else-if="imageItems.length === 1"
      class="thumb-single"
      data-stage-thumb="image"
      aria-hidden="true">
      <PipelineDataView compact :node="imageItems[0].imageNode" :registry="registry" :store="store" :refs="refs" />
    </div>

    <div
      v-else-if="miniItem?.mini"
      class="thumb-mini"
      data-stage-thumb="mini"
      aria-hidden="true">
      <PipelineMiniPreview :model="miniItem.mini" />
    </div>

    <svg
      v-else
      class="thumb-schematic"
      data-stage-thumb="schematic"
      :data-schematic-pattern="schematic.pattern"
      viewBox="0 0 100 68"
      aria-hidden="true">
      <path
        v-for="wire in schematic.edges"
        :key="wire.from + '-' + wire.to"
        :d="wire.path"
        class="schematic-wire" />
      <template v-for="glyph in schematic.nodes" :key="glyph.id">
        <circle
          v-if="glyph.kind === 'op'"
          :cx="glyph.x"
          :cy="glyph.y"
          :r="glyph.r"
          class="schematic-op" />
        <rect
          v-else
          :x="glyph.x - glyph.r"
          :y="glyph.y - glyph.r * 0.85"
          :width="glyph.r * 2"
          :height="glyph.r * 1.7"
          rx="1.2"
          class="schematic-data" />
      </template>
    </svg>
  </div>
</template>

<style scoped>
.stage-thumb {
  width: 100%;
  height: 76px;
  border-radius: 6px;
  overflow: hidden;
  background: color-mix(in srgb, var(--stage-accent) 4%, #f8fafc);
  border: 1px solid color-mix(in srgb, var(--stage-accent) 26%, #d6dee8);
}

.thumb-mosaic {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-template-rows: repeat(2, minmax(0, 1fr));
  gap: 1.5px;
  width: 100%;
  height: 100%;
  background: color-mix(in srgb, var(--stage-accent) 20%, #dbe3ee);
}

.thumb-mosaic.is-two {
  grid-template-rows: minmax(0, 1fr);
}

.mosaic-cell,
.thumb-single,
.thumb-mini {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: #ffffff;
}

.stage-thumb :deep(.data-view),
.stage-thumb :deep(figure) {
  display: block;
  width: 100%;
  height: 100%;
  margin: 0;
  padding: 0;
}

.stage-thumb :deep(figcaption),
.stage-thumb :deep(.preview p) {
  display: none;
}

.stage-thumb :deep(.preview-image) {
  display: block;
  width: 100%;
  height: 100%;
  min-height: 0;
  border: 0;
  background: transparent;
  border-radius: 0;
}

.stage-thumb :deep(.preview-image img) {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.thumb-schematic {
  display: block;
  width: 100%;
  height: 100%;
}

.schematic-wire {
  fill: none;
  stroke: color-mix(in srgb, var(--stage-accent) 55%, #64748b);
  stroke-width: 1.4;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.schematic-op {
  fill: color-mix(in srgb, var(--stage-accent) 22%, #ffffff);
  stroke: var(--stage-accent);
  stroke-width: 1.3;
}

.schematic-data {
  fill: #ffffff;
  stroke: color-mix(in srgb, var(--stage-accent) 68%, #475569);
  stroke-width: 1.1;
}
</style>
