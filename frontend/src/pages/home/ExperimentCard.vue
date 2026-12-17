<script setup lang="ts">
import { ref } from 'vue'
import { ArrowUpRight } from 'lucide-vue-next'
import type { RouteRecordRaw } from 'vue-router'
import VisionScene from './VisionScene.vue'

const props = defineProps<{ entry: RouteRecordRaw }>()
const descriptions: Record<string, string> = {
  basic: '观察滤波、增强和边缘提取如何改变图像。',
  features: '在两幅图中找到相同的特征点。',
  classification: '判断一幅图像属于哪个类别。',
  segmentation: '逐个像素区分目标和背景。',
  detection: '找出画面中的目标，标出位置和类别。',
  tracking: '实时检测视频或摄像头中的人脸，跨帧维持 ID 与运动轨迹。',
}
const mode = String(props.entry.name)
const methods = props.entry.meta?.experiment?.methods ?? []
const examples = methods.filter(method => /^(Canny|高斯平滑|SIFT 特征|特征点匹配|ResNet-18|AlexNet|阈值分割|DeepLabV3|YOLOv8n|滑窗 HOG|YuNet|ByteTrack)/.test(method.name))
const hovered = ref(false)
const focused = ref(false)
</script>

<template>
  <RouterLink class="experiment panel" :to="entry.path" :aria-label="String(entry.meta?.title)"
    @pointerenter="hovered = $event.pointerType === 'mouse'" @pointerleave="hovered = false" @pointercancel="hovered = false"
    @focus="focused = $event.target.matches(':focus-visible')" @blur="focused = false">
    <VisionScene :mode="mode" :class="{ active: hovered || focused }" />
    <div class="detail">
      <h3>{{ entry.meta?.title }} <ArrowUpRight :size="17" aria-hidden="true" /></h3>
      <p class="muted">{{ descriptions[mode] ?? entry.meta?.experiment?.summary }}</p>
      <ul class="methods">
        <li v-for="method in (examples.length ? examples : methods).slice(0, 2)" :key="method.name">
          {{ method.name.split(' (')[0] }}
        </li>
      </ul>
    </div>
  </RouterLink>
</template>

<style scoped>
.experiment { display: flex; flex-direction: column; color: var(--color-text); text-decoration: none; overflow: hidden; transition: border-color .22s, box-shadow .22s; }
.detail { padding: 1rem; display: flex; flex-direction: column; gap: .55rem; flex: 1; }
h3 { display: flex; align-items: center; justify-content: space-between; font-size: 1.05rem; }
h3 svg { color: var(--color-primary); flex: none; }
p { font-size: .875rem; margin-bottom: .35rem; }
.methods { list-style: none; display: flex; flex-wrap: wrap; gap: .3rem; margin: auto 0 0; padding: 0; }
.methods li { background: var(--color-stage); color: var(--color-muted); padding: .13rem .4rem; border-radius: 4px; font-size: .74rem; }
.experiment:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 3px; }
@media (hover: hover) {
  .experiment:hover { border-color: var(--color-primary); box-shadow: var(--shadow-md); }
  .experiment:hover h3 { color: var(--color-primary); }
}
</style>
