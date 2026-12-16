<script setup lang="ts">
import { ref, watch } from 'vue'
import { pngUrl } from '../../api/local'
import type { ProbePoint, ThresholdSourceArtifact } from '../../api/segmentation'

const props = defineProps<{ source: Pick<ThresholdSourceArtifact, 'offsetC' | 'pixelDataBase64'>; preview: string; label: string }>()
const pixels = ref<HTMLImageElement>()
const point = ref<ProbePoint>()
const canvas = document.createElement('canvas')
canvas.width = canvas.height = 1
watch(() => props.source, () => { point.value = undefined })

function inspect(x: number, y: number) {
  const image = pixels.value
  if (!image?.naturalWidth) return
  x = Math.max(0, Math.min(image.naturalWidth - 1, Math.floor(x)))
  y = Math.max(0, Math.min(image.naturalHeight - 1, Math.floor(y)))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return
  ctx.drawImage(image, x, y, 1, 1, 0, 0, 1, 1)
  const [gray, mean, mask] = ctx.getImageData(0, 0, 1, 1).data
  point.value = { x, y, gray, threshold: mean - (props.source.offsetC ?? 0), foreground: mask > 0 }
}

function select(event: MouseEvent) {
  const image = pixels.value
  if (!image) return
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  if (!event.detail && !event.clientX && !event.clientY) return inspect(0, 0)
  inspect((event.clientX - rect.left) * image.naturalWidth / rect.width,
    (event.clientY - rect.top) * image.naturalHeight / rect.height)
}

function move(dx: number, dy: number) {
  inspect((point.value?.x ?? 0) + dx, (point.value?.y ?? 0) + dy)
}
</script>

<template>
  <figure class="wb-figure">
    <img ref="pixels" hidden alt="" :src="pngUrl(source.pixelDataBase64!)" />
    <button type="button" class="probe" :aria-label="label + '，点选像素或使用方向键'" @click="select"
      @keydown.left.prevent="move(-1, 0)" @keydown.right.prevent="move(1, 0)"
      @keydown.up.prevent="move(0, -1)" @keydown.down.prevent="move(0, 1)">
      <img :src="pngUrl(preview)" :alt="label" />
      <span v-if="point && pixels" class="target" :style="{
        left: (point.x + 0.5) / pixels.naturalWidth * 100 + '%',
        top: (point.y + 0.5) / pixels.naturalHeight * 100 + '%',
      }" />
    </button>
    <figcaption aria-live="polite">
      {{ label }} ·
      <template v-if="point">({{ point.x }}, {{ point.y }}) 灰度 {{ point.gray }} · 阈值 {{ point.threshold }} · {{ point.foreground ? '前景' : '背景' }}</template>
      <template v-else>点选像素，方向键微调</template>
    </figcaption>
  </figure>
</template>

<style scoped>
img[hidden] { display: none; }
.probe { display: block; position: relative; width: fit-content; padding: 0; border: 0; background: transparent; cursor: crosshair; max-width: 100%; margin: auto; }
.probe img { display: block; width: auto; max-width: 100%; height: auto; }
.target { position: absolute; transform: translate(-50%, -50%); width: 10px; height: 10px; border-radius: 50%; border: 2px solid white; box-shadow: 0 0 0 1px black; pointer-events: none; }
</style>
