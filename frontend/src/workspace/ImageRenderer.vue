<script setup lang="ts">
import { ref, watch } from 'vue'
import type { DataStore } from '../core/data/store'
import type { DataRef } from '../core/schema/data'
import type { RendererConfig } from '../core/schema/presentation'
import { renderImagePreview } from '../executors/opencv/operations'

const props = defineProps<{
  label: string
  empty?: string
  provenance?: string
  config: RendererConfig
  bindings: Readonly<Record<string, DataRef | undefined>>
  store: DataStore
}>()
const url = ref<string>()
const error = ref('')
watch([() => props.bindings.image, () => props.config], ([source, config], _, onCleanup) => {
  let current = true
  onCleanup(() => { current = false })
  url.value = undefined
  error.value = ''
  const options = config.options
  if (!source) return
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
  <figure class="preview">
    <figcaption>{{ label }} <small v-if="url && provenance" class="muted">{{ provenance }}</small></figcaption>
    <div class="preview-image">
      <img v-if="url" :src="url" :alt="label" />
      <span v-else class="muted small">{{ error || empty || '运行后查看' }}</span>
    </div>
    <p v-if="config.note || config.unit" class="muted small">{{ config.note }}<span v-if="config.unit"> 单位 {{ config.unit }}</span></p>
  </figure>
</template>

<style scoped>
.preview { display: grid; gap: var(--space-2); min-width: 0; }
figcaption { font-weight: 600; }
figcaption small { font-weight: 400; }
.preview-image {
  display: grid;
  place-items: center;
  height: var(--preview-height, clamp(160px, 30dvh, 320px));
  background: var(--color-stage);
  border-radius: var(--radius-sm);
  overflow: hidden;
}
img { display: block; width: 100%; height: 100%; min-height: 0; object-fit: contain; }
</style>
