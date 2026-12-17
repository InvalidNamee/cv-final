<script setup lang="ts">
import { ref, watch } from 'vue'
import type { DataStore } from '../../core/data/store'
import type { DataRef } from '../../core/schema/data'
import type { RendererConfig } from '../../core/schema/presentation'
import { renderImagePreview } from '../../executors/opencv/operations'
import { useArtifactSelection } from '../shared/artifactSelection'
import { pixelFromImage } from '../shared/artifactValues'

const props = defineProps<{
  label: string
  empty?: string
  provenance?: string
  config: RendererConfig
  bindings: Readonly<Record<string, DataRef | undefined>>
  store: DataStore
  compact?: boolean
  ready?: boolean
  parameters?: Readonly<Record<string, unknown>>
}>()
const selection = useArtifactSelection()
const dimensions = ref<{ width: number; height: number }>()
const emit = defineEmits<{ dimensions: [size: { width: number; height: number }] }>()
function selectPixel(event: MouseEvent) {
  if (props.compact) return
  const pixel = pixelFromImage(event, event.currentTarget as HTMLImageElement)
  if (pixel) selection.pixel = pixel
}
function imageLoaded(event: Event) {
  const image = event.currentTarget as HTMLImageElement
  if (image.naturalWidth && image.naturalHeight) {
    const size = { width: image.naturalWidth, height: image.naturalHeight }
    dimensions.value = size
    emit('dimensions', size)
  }
}
function imageFailed(event: Event) {
  if ((event.currentTarget as HTMLImageElement).getAttribute('src') !== url.value) return
  url.value = undefined
  dimensions.value = undefined
  error.value = '无法显示节点预览'
}
const url = ref<string>()
const error = ref('')
const skipped = ref('')
watch([() => props.bindings.image, () => props.config], ([source, config], _, onCleanup) => {
  let current = true
  onCleanup(() => { current = false })
  url.value = undefined
  dimensions.value = undefined
  error.value = ''
  skipped.value = ''
  const options = config.options
  if (!source) return
  const raw = props.store.read(source).value
  if (raw && typeof raw === 'object' && 'skipped' in raw && (raw as { skipped?: boolean }).skipped) {
    skipped.value = '已跳过'
    return
  }
  if (raw && typeof raw === 'object' && 'kind' in raw && (raw as { kind?: unknown }).kind === 'image-url') {
    const staticUrl = (raw as { url?: unknown }).url
    if (typeof staticUrl === 'string' && staticUrl.length > 0) {
      url.value = staticUrl
    }
    return
  }
  if (typeof options?.pngField === 'string') {
    const fieldVal = raw && typeof raw === 'object' ? (raw as Record<string, unknown>)[options.pngField] : undefined
    if (typeof fieldVal !== 'string' || fieldVal.length === 0) return
  }
  const variant = config.rendererId + ':' + JSON.stringify(options ?? {})
  void Promise.resolve().then(() => {
    if (current) return props.store.preview(source, variant, data => renderImagePreview(data, options))
  }).then(preview => {
    if (current) url.value = preview?.locator
  }).catch(() => {
    if (current) error.value = '无法显示节点预览'
  })
}, { immediate: true })
</script>

<template>
  <figure class="preview" :class="{ 'preview--compact': compact }">
    <figcaption v-if="!compact">{{ label }} <small v-if="url && provenance" class="muted">{{ provenance }}</small></figcaption>
    <div class="preview-image">
      <img v-if="url" :src="url" :alt="label" @load="imageLoaded" @error="imageFailed" @click="selectPixel" />
      <span v-else class="muted small">{{ error || skipped || empty || '运行后查看' }}</span>
      <svg v-if="!compact && dimensions?.width && dimensions.height && selection.pixel"
        class="pixel-marker" :viewBox="'0 0 ' + dimensions.width + ' ' + dimensions.height" aria-hidden="true">
        <rect :x="selection.pixel.x - Math.floor((selection.window ?? 1) / 2)"
          :y="selection.pixel.y - Math.floor((selection.window ?? 1) / 2)"
          :width="selection.window ?? 1" :height="selection.window ?? 1" vector-effect="non-scaling-stroke" />
      </svg>
    </div>
    <p v-if="!compact && (config.note || config.unit)" class="muted small">{{ config.note }}<span v-if="config.unit"> 单位 {{ config.unit }}</span></p>
  </figure>
</template>

<style scoped>
.preview { display: grid; gap: var(--space-2); min-width: 0; }
.preview--compact { display: block; width: 100%; height: 100%; margin: 0; }
figcaption { font-weight: 600; }
figcaption small { font-weight: 400; }
.preview-image {
  position: relative;
  display: grid;
  place-items: center;
  height: var(--preview-height, clamp(160px, 30dvh, 320px));
  background: var(--color-stage);
  border-radius: var(--radius-sm);
  overflow: hidden;
}
.preview--compact .preview-image {
  height: 100%;
  width: 100%;
  min-height: 0;
  background: transparent;
  border-radius: 0;
}
.preview--compact img { object-fit: cover; }
img { display: block; width: 100%; height: 100%; min-height: 0; object-fit: contain; }
.pixel-marker { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.pixel-marker rect { fill: none; stroke: #b44d27; stroke-width: 2px; }
</style>
