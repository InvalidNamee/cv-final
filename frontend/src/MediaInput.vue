<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'

export interface MediaSelection {
  blob: Blob
  label: string
}

const emit = defineEmits<{ select: [selection: MediaSelection | null] }>()

const IMAGE_TYPES = ['image/jpeg', 'image/png']
const SAMPLES = [
  { name: '示例图像（低对比度几何图形）', url: '/samples/shapes-low-contrast.png' },
  { name: '示例视频（移动的几何图形）', url: '/samples/moving-shapes.mp4' },
]

const error = ref('')
const video = ref<{ url: string; name: string } | null>(null)
const player = ref<HTMLVideoElement>()
const frameReady = ref(false)

function closeVideo() {
  if (video.value) URL.revokeObjectURL(video.value.url)
  video.value = null
  frameReady.value = false
}

async function open(blob: Blob, name: string) {
  closeVideo()
  error.value = ''
  emit('select', null)
  if (IMAGE_TYPES.includes(blob.type)) {
    try {
      // 先在浏览器解码一次，损坏的图像不会成为处理输入
      ;(await createImageBitmap(blob)).close()
      emit('select', { blob, label: name })
    } catch {
      error.value = `无法读取图像「${name}」，请选择有效的 JPEG 或 PNG 文件`
    }
  } else if (blob.type === 'video/mp4') {
    video.value = { url: URL.createObjectURL(blob), name }
  } else {
    error.value = `不支持「${name}」，请选择 JPEG、PNG 图像或 MP4 视频`
  }
}

function openFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) open(file, file.name)
}

async function openSample(sample: (typeof SAMPLES)[number]) {
  try {
    const response = await fetch(sample.url)
    if (!response.ok) throw new Error()
    await open(await response.blob(), sample.name)
  } catch {
    error.value = `无法加载${sample.name}`
  }
}

// 只有暂停、定位完成且当前画面已解码时才允许取帧
function updateFrameReady() {
  const element = player.value
  frameReady.value = !!element && element.paused && !element.seeking && element.readyState >= 2
}

function videoFailed() {
  error.value = `浏览器无法播放视频「${video.value?.name}」，请选择 H.264 编码的 MP4 文件`
  closeVideo()
}

async function captureFrame() {
  const element = player.value
  if (!element || !video.value || !frameReady.value) return
  const time = element.currentTime
  const canvas = document.createElement('canvas')
  canvas.width = element.videoWidth
  canvas.height = element.videoHeight
  canvas.getContext('2d')?.drawImage(element, 0, 0)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (blob) {
    emit('select', { blob, label: `${video.value.name} · ${time.toFixed(2)} s` })
  } else {
    error.value = '无法截取当前画面，请重试'
  }
}

onBeforeUnmount(closeVideo)
</script>

<template>
  <section class="media">
    <h2>选择素材</h2>
    <div class="controls">
      <label>
        本地文件（JPEG、PNG 或 H.264 MP4）
        <input type="file" accept="image/jpeg,image/png,video/mp4" @change="openFile">
      </label>
      <button v-for="sample in SAMPLES" :key="sample.url" type="button" @click="openSample(sample)">
        {{ sample.name }}
      </button>
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div v-if="video" class="video">
      <video
        ref="player"
        :src="video.url"
        controls
        muted
        preload="auto"
        @loadeddata="updateFrameReady"
        @play="updateFrameReady"
        @pause="updateFrameReady"
        @seeking="updateFrameReady"
        @seeked="updateFrameReady"
        @waiting="updateFrameReady"
        @canplay="updateFrameReady"
        @error="videoFailed"
      />
      <button type="button" :disabled="!frameReady" @click="captureFrame">选取当前画面</button>
      <small>播放并定位到目标时间，暂停后选取画面作为处理输入。</small>
    </div>
  </section>
</template>

<style scoped>
.controls, .video { display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: center; }
video { max-width: 100%; max-height: 360px; background: #000; }
.error { color: #b00020; }
</style>
