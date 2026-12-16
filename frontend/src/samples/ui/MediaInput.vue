<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import Button from 'primevue/button'
import FileUpload, { type FileUploadSelectEvent } from 'primevue/fileupload'
import Message from 'primevue/message'
import { categorySamples, type Sample } from '../definitions/samples'

export interface MediaSelection {
  blob: Blob
  label: string
  metadata?: Readonly<Record<string, unknown>>
}

const props = defineProps<{ playerTarget?: string; categoryId?: string; demoSampleIds?: readonly string[]; demoSamples?: readonly Sample[]; preferredSampleIds?: readonly string[]; selectedLabel?: string; selectionReset?: number; retainSelection?: boolean }>()
const samples = computed(() => {
  const preferred = new Set(props.preferredSampleIds)
  const available = props.demoSamples ?? categorySamples(props.categoryId, props.demoSampleIds)
  return [...available.filter(sample => preferred.has(sample.id)), ...available.filter(sample => !preferred.has(sample.id))]
})
const emit = defineEmits<{ select: [selection: MediaSelection | null] }>()

const IMAGE_TYPES = ['image/jpeg', 'image/png']

const error = ref('')
const video = ref<{ url: string; name: string; asset?: string } | null>(null)
const player = ref<HTMLVideoElement>()
const frameReady = ref(false)
const frameHint = ref('')
const currentTime = ref(0)
const currentName = ref('')
const uploader = ref<{ clear: () => void }>()
const preview = ref<string>()
const failedDemos = ref<Set<string>>(new Set())
let revision = 0

function clearPreview() {
  if (preview.value) URL.revokeObjectURL(preview.value)
  preview.value = undefined
}

function closeVideo() {
  if (video.value) URL.revokeObjectURL(video.value.url)
  video.value = null
  frameReady.value = false
  currentTime.value = 0
}

watch(() => props.selectionReset, () => {
  revision++
  closeVideo()
  clearPreview()
  currentName.value = ''
  error.value = ''
})

function beginSelection() {
  closeVideo()
  clearPreview()
  error.value = ''
  currentName.value = ''
  if (!props.retainSelection) emit('select', null)
  return ++revision
}

async function open(blob: Blob, name: string, current: number, asset?: string) {
  if (current !== revision) return
  if (IMAGE_TYPES.includes(blob.type)) {
    try {
      const bitmap = await createImageBitmap(blob)
      const { width, height } = bitmap
      bitmap.close()
      if (current !== revision) return
      currentName.value = name
      preview.value = URL.createObjectURL(blob)
      emit('select', { blob, label: name, metadata: { ...(asset ? { source: 'asset', asset } : { source: 'local-file' }), width, height } })
    } catch {
      if (current === revision) error.value = `无法读取图像「${name}」，请选择有效的 JPEG 或 PNG 文件`
    }
  } else if (blob.type === 'video/mp4') {
    video.value = { url: URL.createObjectURL(blob), name, asset }
    currentName.value = name
    frameHint.value = '视频加载中'
  } else {
    error.value = `不支持「${name}」，请选择 JPEG、PNG 图像或 MP4 视频`
  }
}

function openFile(event: FileUploadSelectEvent) {
  const file = event.files[0] as (File & { objectURL?: string }) | undefined
  if (!file) return
  if (file.objectURL) URL.revokeObjectURL(file.objectURL)
  uploader.value?.clear()
  void open(file, file.name, beginSelection())
}

async function openSample(sample: Sample) {
  const current = beginSelection()
  try {
    const response = await fetch(sample.url)
    if (!response.ok) throw new Error()
    await open(await response.blob(), sample.name, current, sample.id)
  } catch {
    if (current === revision) error.value = `无法加载${sample.name}`
  }
}

// 只有暂停、定位完成且当前画面已解码时才允许取帧
function updateFrameReady() {
  const element = player.value
  if (!element) return
  const loaded = element.readyState >= 2 && !element.seeking
  frameReady.value = loaded && element.paused
  frameHint.value = !loaded ? '画面加载中' : element.paused ? '可选取当前画面' : '暂停后可选取画面'
  currentTime.value = element.currentTime
}

function videoFailed(event: Event) {
  if (event.target !== player.value || !video.value) return
  revision++
  currentName.value = ''
  error.value = `浏览器无法播放视频「${video.value?.name}」，请选择 H.264 编码的 MP4 文件`
  closeVideo()
}

async function captureFrame() {
  const element = player.value
  if (!element || !video.value || !frameReady.value) return
  const current = ++revision
  const { name, asset } = video.value
  const time = element.currentTime
  const canvas = document.createElement('canvas')
  canvas.width = element.videoWidth
  canvas.height = element.videoHeight
  error.value = ''
  try {
    const context = canvas.getContext('2d')
    if (!context) throw new Error()
    context.drawImage(element, 0, 0)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (current !== revision) return
    if (!blob) throw new Error()
    clearPreview()
    preview.value = URL.createObjectURL(blob)
    emit('select', { blob, label: `${name} · ${time.toFixed(2)} s`, metadata: { source: 'video-frame', sourceName: name, time, asset, width: canvas.width, height: canvas.height } })
  } catch {
    if (current === revision) error.value = '无法截取当前画面，请重试'
  }
}

defineExpose({ openSample, hasVideo: computed(() => !!video.value) })

onBeforeUnmount(() => {
  revision++
  closeVideo()
  clearPreview()
})
</script>

<template>
  <div class="media">
    <FileUpload ref="uploader" mode="basic" choose-label="打开文件" :auto="false" custom-upload
      :pt="{ input: { accept: 'image/jpeg,image/png,video/mp4' } }" @select="openFile">
      <template #filelabel>
        <span class="file-state" :class="{ placeholder: !(currentName || selectedLabel) }">{{ currentName || selectedLabel || '未选择文件' }}</span>
      </template>
    </FileUpload>
    <div v-if="preview" class="chosen-preview">
      <img :src="preview" :alt="currentName" />
      <p class="small">{{ currentName }}</p>
    </div>
    <div v-if="samples.length || !demoSampleIds" class="sample-row">
      <h2 class="section-title">示例</h2>
      <div class="samples">
        <button v-for="sample in samples" :key="sample.url" type="button" class="sample-card"
          :aria-label="sample.name" :disabled="failedDemos.has(sample.id)" @click="openSample(sample)">
          <img v-if="!failedDemos.has(sample.id)" :src="sample.type === 'video' ? sample.poster : sample.url" :alt="sample.name"
            loading="lazy" @error="failedDemos = new Set([...failedDemos, sample.id])" />
          <span v-else class="preview-error">预览不可用</span>
          <span class="sample-title">{{ sample.name }} <small>示例 · {{ sample.type === 'video' ? '视频' : '图片' }}</small></span>
          <span class="small muted">{{ sample.purpose }}</span>
        </button>
      </div>
      <p v-if="!samples.length" class="small muted">当前分类暂无示例</p>
    </div>
    <Message v-if="error" severity="error" size="small" role="alert">{{ error }}</Message>
    <Teleport :to="playerTarget" :disabled="!playerTarget" defer>
      <div v-if="video" class="video panel">
        <video
          :key="video.url"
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
          @timeupdate="updateFrameReady"
          @error="videoFailed"
        />
        <div class="frame-tools">
          <p class="muted small">{{ video.name }}</p>
          <p class="time numeric" aria-live="polite">{{ currentTime.toFixed(2) }} s</p>
          <p class="hint small" :class="{ ready: frameReady }">{{ frameHint }}</p>
          <Button label="选取当前画面" :disabled="!frameReady" @click="captureFrame" />
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.media { display: grid; gap: var(--space-3); }
.file-state { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
.file-state.placeholder { color: var(--color-muted); font-weight: 400; }
.media :deep(.p-fileupload-basic) { flex-wrap: nowrap; min-width: 0; }
.sample-row { display: grid; gap: var(--space-2); }
.samples { display: grid; grid-template-columns: repeat(auto-fill, minmax(145px, 1fr)); gap: var(--space-2); }
.sample-card { display: grid; gap: .4rem; text-align: left; padding: .6rem; border: 1px solid var(--color-line); border-radius: var(--radius-sm); background: var(--color-panel); color: inherit; font: inherit; cursor: pointer; min-width: 0; }
.sample-card:hover, .sample-card:focus-visible { border-color: var(--color-primary); }
.sample-card:disabled { opacity: .65; cursor: default; }
.sample-card img, .preview-error { width: 100%; height: 85px; object-fit: contain; background: var(--color-stage); border-radius: 4px; }
.sample-title { font-weight: 600; }
.sample-title small { display: block; font-weight: 400; color: var(--color-muted); }
.chosen-preview img { width: 100%; max-height: 180px; object-fit: contain; background: var(--color-stage); }

.video { display: flex; gap: var(--space-4); padding: var(--space-3); align-items: stretch; }
video {
  display: block;
  width: auto;
  max-width: min(100%, 420px);
  height: min(24dvh, 220px);
  aspect-ratio: 16 / 9;
  object-fit: contain;
  border-radius: var(--radius-sm);
  background: var(--color-text);
}
.frame-tools { display: flex; flex-direction: column; justify-content: center; align-items: flex-start; gap: var(--space-2); min-width: 0; }
.time { font-size: 1.5rem; font-weight: 600; line-height: 1.2; }
.hint { color: var(--color-muted); }
.hint.ready { color: var(--color-primary-hover); font-weight: 600; }
@media (max-width: 640px) { .video { flex-direction: column; } video { max-width: 100%; height: auto; width: 100%; } }
</style>
