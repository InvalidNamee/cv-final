<script lang="ts">
export type DemoSourceMode = 'sample' | 'upload' | 'camera'

export interface DemoStageState {
  sourceMode: DemoSourceMode
  selectedSample: string
  uploadedFilename: string
  cameraActive: boolean
  cameraPaused: boolean
  isPlaying: boolean
  hasPlayableVideo: boolean
}
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import Button from 'primevue/button'
import { AlertCircle, Camera, Video } from 'lucide-vue-next'
import {
  createTrackingSession,
  deleteTrackingSession,
  processTrackingFrame,
  resetTrackingSession,
  type TrackingCatalog,
  type TrackingFrameResult,
  type TrackingParams,
  type TrackingSample,
} from '../../api/tracking'
import { colorForTrack, drawTrackingOverlay } from './overlayDraw'

const MAX_SEND_EDGE = 640
const JPEG_QUALITY = 0.82
const ACCEPTED_VIDEO_EXTENSIONS = /\.(mp4|webm|mov)$/i

const props = defineProps<{
  params: TrackingParams
  viewOptions: { showLandmarks: boolean; showTrails: boolean; trailLength: number }
  catalog?: TrackingCatalog
  samples: TrackingSample[]
  loadingAssets: boolean
}>()

const emit = defineEmits<{
  'state-change': [state: DemoStageState]
  'switch-to-haar': []
}>()

const sourceMode = ref<DemoSourceMode>('sample')
const selectedSample = ref('')
const uploadedFilename = ref('')
const sessionId = ref<string | null>(null)
const videoSrc = ref<string | null>(null)
const cameraActive = ref(false)
const cameraPaused = ref(false)
const isPlaying = ref(false)
const errorMessage = ref<string | null>(null)
const latestResult = shallowRef<TrackingFrameResult>()
const frameSize = ref({ width: 640, height: 360 })
const displayFps = ref(0)

const videoRef = ref<HTMLVideoElement | null>(null)
const overlayCanvasRef = ref<HTMLCanvasElement | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)

let mediaStream: MediaStream | null = null
let uploadedObjectUrl: string | null = null
let offscreenCanvas: HTMLCanvasElement | null = null
let rafId: number | null = null
let frameAbortController: AbortController | null = null
let inFlight = false
let destroyed = false
let lastFpsStamp = 0
let fpsFrames = 0
let generation = 0

const activeSampleMeta = computed(() =>
  props.samples.find(item => item.filename === selectedSample.value),
)

const yunetDetectorInfo = computed(() =>
  props.catalog?.detectors.find(item => item.id === 'yunet'),
)

const yunetUnavailable = computed(() =>
  props.params.detector === 'yunet'
  && yunetDetectorInfo.value !== undefined
  && !yunetDetectorInfo.value.weightReady,
)

const activeTracks = computed(() => latestResult.value?.tracks ?? [])
const activeTrackCount = computed(() =>
  latestResult.value?.activeTrackCount
  ?? activeTracks.value.filter(item => item.state === 'active').length,
)
const lostTrackCount = computed(() =>
  activeTracks.value.filter(item => item.state === 'lost').length,
)
const totalAssignedIds = computed(() =>
  latestResult.value?.totalIds ?? 0,
)

const stageAspectStyle = computed(() => ({
  '--ratio': Math.max(1, frameSize.value.width) / Math.max(1, frameSize.value.height),
}))

const hasPlayableVideo = computed(() => sourceMode.value !== 'camera' && Boolean(videoSrc.value))

const currentState = reactive<DemoStageState>({
  sourceMode: 'sample',
  selectedSample: '',
  uploadedFilename: '',
  cameraActive: false,
  cameraPaused: false,
  isPlaying: false,
  hasPlayableVideo: false,
})

watch(
  [sourceMode, selectedSample, uploadedFilename, cameraActive, cameraPaused, isPlaying, hasPlayableVideo],
  () => {
    currentState.sourceMode = sourceMode.value
    currentState.selectedSample = selectedSample.value
    currentState.uploadedFilename = uploadedFilename.value
    currentState.cameraActive = cameraActive.value
    currentState.cameraPaused = cameraPaused.value
    currentState.isPlaying = isPlaying.value
    currentState.hasPlayableVideo = hasPlayableVideo.value
    emit('state-change', { ...currentState })
  },
  { immediate: true },
)

watch(
  () => props.samples,
  sampleList => {
    if (sampleList.length > 0 && sourceMode.value === 'sample' && !selectedSample.value) {
      selectedSample.value = sampleList[0].filename
      videoSrc.value = sampleList[0].url
    }
  },
  { immediate: true },
)

function stopStreamLoop() {
  if (rafId !== null) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
  frameAbortController?.abort()
  frameAbortController = null
  inFlight = false
}

function clearOverlay() {
  generation += 1
  frameAbortController?.abort()
  frameAbortController = null
  inFlight = false
  latestResult.value = undefined
  displayFps.value = 0
  fpsFrames = 0
  lastFpsStamp = 0
  const canvas = overlayCanvasRef.value
  const ctx = canvas?.getContext('2d')
  if (canvas && ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height)
  }
}

function redrawOverlay() {
  const canvas = overlayCanvasRef.value
  if (!canvas) return
  const width = Math.max(1, latestResult.value?.imageSize.width ?? frameSize.value.width)
  const height = Math.max(1, latestResult.value?.imageSize.height ?? frameSize.value.height)
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  drawTrackingOverlay(ctx, width, height, latestResult.value, {
    showLandmarks: props.params.detector === 'yunet' && props.viewOptions.showLandmarks,
    showTrails: props.viewOptions.showTrails,
    trailLength: props.viewOptions.trailLength,
  })
}

function stopCameraTracks() {
  if (mediaStream) {
    for (const track of mediaStream.getTracks()) {
      track.stop()
    }
    mediaStream = null
  }
  const video = videoRef.value
  if (video && 'srcObject' in video) {
    video.srcObject = null
  }
  cameraActive.value = false
  cameraPaused.value = false
}

function revokeUploadedUrl() {
  if (uploadedObjectUrl) {
    URL.revokeObjectURL(uploadedObjectUrl)
    uploadedObjectUrl = null
  }
  uploadedFilename.value = ''
}

async function ensureSession(): Promise<string | null> {
  if (sessionId.value) return sessionId.value
  try {
    const created = await createTrackingSession(props.params)
    if (destroyed) return null
    sessionId.value = created.sessionId
    return created.sessionId
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '创建追踪会话失败，请确认本地后端已启动。'
    return null
  }
}

async function resetActiveSession() {
  clearOverlay()
  const sid = sessionId.value
  if (!sid) return
  try {
    await resetTrackingSession(sid)
  } catch (error) {
    if (error instanceof Error && error.message.includes('不存在')) {
      sessionId.value = null
      await ensureSession()
    }
  }
}

function encodeCurrentFrame(): Promise<Blob | null> {
  const video = videoRef.value
  if (!video || video.readyState < 2) return Promise.resolve(null)
  const rawW = video.videoWidth || frameSize.value.width || 640
  const rawH = video.videoHeight || frameSize.value.height || 360
  if (rawW <= 0 || rawH <= 0) return Promise.resolve(null)
  const scale = Math.min(1, MAX_SEND_EDGE / Math.max(rawW, rawH))
  const targetW = Math.max(1, Math.round(rawW * scale))
  const targetH = Math.max(1, Math.round(rawH * scale))
  if (!offscreenCanvas) {
    offscreenCanvas = document.createElement('canvas')
  }
  if (offscreenCanvas.width !== targetW) offscreenCanvas.width = targetW
  if (offscreenCanvas.height !== targetH) offscreenCanvas.height = targetH
  const ctx = offscreenCanvas.getContext('2d')
  if (!ctx) return Promise.resolve(null)
  ctx.drawImage(video, 0, 0, targetW, targetH)
  return new Promise(resolve => {
    offscreenCanvas?.toBlob(blob => resolve(blob), 'image/jpeg', JPEG_QUALITY)
  })
}

async function processSingleFrame() {
  if (inFlight || destroyed || yunetUnavailable.value) return
  if (sourceMode.value === 'camera' && cameraPaused.value) return
  const video = videoRef.value
  if (!video || video.paused || video.ended || video.readyState < 2) return
  inFlight = true
  const controller = new AbortController()
  const epoch = generation
  frameAbortController = controller

  try {
    const sid = await ensureSession()
    if (!sid || controller.signal.aborted || destroyed || epoch !== generation) return
    const blob = await encodeCurrentFrame()
    if (!blob || controller.signal.aborted || destroyed || epoch !== generation) return
    const snapshot = { ...props.params }
    const result = await processTrackingFrame(sid, blob, snapshot, controller.signal)
    if (controller.signal.aborted || destroyed || epoch !== generation) return
    latestResult.value = result
    frameSize.value = { width: result.imageSize.width, height: result.imageSize.height }
    fpsFrames += 1
    const now = performance.now()
    if (lastFpsStamp === 0) {
      lastFpsStamp = now
    } else if (now - lastFpsStamp >= 500) {
      displayFps.value = (fpsFrames * 1000) / (now - lastFpsStamp)
      fpsFrames = 0
      lastFpsStamp = now
    }
    redrawOverlay()
  } catch (error) {
    if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
      return
    }
    if (error instanceof Error && error.message.includes('不存在')) {
      sessionId.value = null
      return
    }
    errorMessage.value = error instanceof Error ? error.message : '帧处理失败，请检查后端服务状态。'
    stopVideoPlayback()
  } finally {
    if (frameAbortController === controller) {
      frameAbortController = null
    }
    inFlight = false
  }
}

function scheduleNextTick() {
  if (destroyed) return
  const video = videoRef.value
  const active = sourceMode.value === 'camera'
    ? (cameraActive.value && !cameraPaused.value)
    : Boolean(video && !video.paused && !video.ended)
  if (!active) {
    rafId = null
    return
  }
  rafId = requestAnimationFrame(() => {
    void processSingleFrame()
    scheduleNextTick()
  })
}

function startStreamLoop() {
  if (rafId !== null) return
  scheduleNextTick()
}

function stopVideoPlayback() {
  stopStreamLoop()
  const video = videoRef.value
  if (video && !video.paused) {
    video.pause()
  }
  isPlaying.value = false
}

function safePlayVideo(video: HTMLVideoElement | null) {
  if (!video) return
  const result = video.play?.()
  if (result && typeof result.catch === 'function') {
    result.catch(() => {
      isPlaying.value = false
    })
  }
}

async function selectSample(filename: string) {
  const sample = props.samples.find(item => item.filename === filename)
  if (!sample) return
  stopStreamLoop()
  stopCameraTracks()
  revokeUploadedUrl()
  errorMessage.value = null
  sourceMode.value = 'sample'
  selectedSample.value = sample.filename
  videoSrc.value = sample.url
  await resetActiveSession()
  const video = videoRef.value
  if (video) {
    video.currentTime = 0
    isPlaying.value = false
  }
}

async function togglePlayPause() {
  if (yunetUnavailable.value) return
  const video = videoRef.value
  if (!video || !hasPlayableVideo.value) return
  errorMessage.value = null
  if (video.paused || video.ended) {
    if (video.ended) {
      await resetActiveSession()
      video.currentTime = 0
    }
    isPlaying.value = true
    safePlayVideo(video)
    startStreamLoop()
  } else {
    stopVideoPlayback()
  }
}

function triggerFileUpload() {
  fileInputRef.value?.click()
}

async function onFileSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return

  const validType = file.type.startsWith('video/') || ACCEPTED_VIDEO_EXTENSIONS.test(file.name)
  if (!validType) {
    errorMessage.value = '不支持的视频格式，请选择 MP4、WebM 或 MOV 文件。'
    return
  }

  stopVideoPlayback()
  stopCameraTracks()
  revokeUploadedUrl()
  errorMessage.value = null

  uploadedObjectUrl = URL.createObjectURL(file)
  uploadedFilename.value = file.name
  videoSrc.value = uploadedObjectUrl
  await resetActiveSession()
}

function formatCameraError(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
      return '摄像头权限被拒绝，请在浏览器地址栏允许访问摄像头后重试，或切换为内置短视频/上传视频。'
    }
    if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') {
      return '未检测到可用摄像头设备，请检查连接或切换为视频文件模式。'
    }
    if (error.name === 'NotReadableError' || error.name === 'TrackStartError') {
      return '摄像头正被其他应用占用，请关闭占用程序后重试。'
    }
  }
  return error instanceof Error ? `无法开启摄像头：${error.message}` : '无法开启摄像头，请检查设备权限。'
}

async function startCamera() {
  if (yunetUnavailable.value) return
  errorMessage.value = null
  if (!navigator.mediaDevices?.getUserMedia) {
    errorMessage.value = '当前浏览器不支持本地摄像头采集（mediaDevices 不可用），请使用现代浏览器或上传视频文件。'
    return
  }
  stopVideoPlayback()
  stopCameraTracks()
  videoSrc.value = null
  await resetActiveSession()

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 360 }, facingMode: 'user' },
      audio: false,
    })
    if (destroyed || sourceMode.value !== 'camera') {
      for (const track of stream.getTracks()) track.stop()
      return
    }
    mediaStream = stream
    cameraActive.value = true
    cameraPaused.value = false
    const video = videoRef.value
    if (video) {
      video.srcObject = stream
      safePlayVideo(video)
    }
    isPlaying.value = true
    startStreamLoop()
  } catch (error) {
    stopCameraTracks()
    errorMessage.value = formatCameraError(error)
  }
}

async function stopCamera() {
  stopVideoPlayback()
  stopCameraTracks()
  await resetActiveSession()
}

function toggleCameraPause() {
  if (!cameraActive.value) return
  const video = videoRef.value
  if (!cameraPaused.value) {
    cameraPaused.value = true
    stopStreamLoop()
    if (video && !video.paused) {
      video.pause()
    }
    isPlaying.value = false
    return
  }
  if (yunetUnavailable.value) return
  cameraPaused.value = false
  errorMessage.value = null
  isPlaying.value = true
  safePlayVideo(video)
  startStreamLoop()
}

async function switchSourceMode(nextMode: DemoSourceMode) {
  if (nextMode === sourceMode.value) return
  stopVideoPlayback()
  stopCameraTracks()
  errorMessage.value = null
  sourceMode.value = nextMode

  if (nextMode === 'sample') {
    revokeUploadedUrl()
    const target = selectedSample.value || props.samples[0]?.filename
    if (target) {
      await selectSample(target)
    } else {
      videoSrc.value = null
      await resetActiveSession()
    }
    return
  }

  if (nextMode === 'upload') {
    videoSrc.value = uploadedObjectUrl
    await resetActiveSession()
    return
  }

  revokeUploadedUrl()
  videoSrc.value = null
  await resetActiveSession()
}

function switchToHaar() {
  errorMessage.value = null
  emit('switch-to-haar')
}

function onVideoLoadedMetadata() {
  const video = videoRef.value
  if (!video) return
  if (video.videoWidth > 0 && video.videoHeight > 0) {
    frameSize.value = { width: video.videoWidth, height: video.videoHeight }
  }
  redrawOverlay()
}

function onVideoPlay() {
  if (sourceMode.value === 'camera' && cameraActive.value) {
    cameraPaused.value = false
  }
  isPlaying.value = true
  startStreamLoop()
}

function onVideoPause() {
  isPlaying.value = false
  stopStreamLoop()
}

function onVideoSeeked() {
  void resetActiveSession()
}

function onVideoEnded() {
  isPlaying.value = false
  stopStreamLoop()
  void resetActiveSession()
}

function onVideoError() {
  stopVideoPlayback()
  errorMessage.value = '视频加载或解码失败，请确认文件为浏览器支持的 H.264 MP4 / WebM 格式。'
}

watch(
  () => [props.params.detector, props.params.tracker],
  () => {
    void resetActiveSession()
  },
)

watch(
  () => [
    props.params.scoreThreshold,
    props.params.lowScoreThreshold,
    props.params.iouThreshold,
    props.params.maxAge,
    props.params.detectInterval,
  ],
  () => {
    // 参数热调保留会话与 ID，丢弃上一组参数的在途结果。
    clearOverlay()
  },
)

watch(
  () => [props.viewOptions.showLandmarks, props.viewOptions.showTrails, props.viewOptions.trailLength],
  () => {
    redrawOverlay()
  },
)

onMounted(() => {
  void ensureSession()
})

onBeforeUnmount(() => {
  destroyed = true
  stopStreamLoop()
  stopCameraTracks()
  revokeUploadedUrl()
  if (sessionId.value) {
    void deleteTrackingSession(sessionId.value, true).catch(() => {})
    sessionId.value = null
  }
})

defineExpose({
  selectSample,
  switchSourceMode,
  triggerFileUpload,
  togglePlayPause,
  startCamera,
  stopCamera,
  toggleCameraPause,
  resetActiveSession,
  yunetUnavailable,
})
</script>

<template>
  <div class="tracking-demo-root">
    <input
      ref="fileInputRef"
      type="file"
      accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
      class="tracking-file-input"
      aria-label="上传视频文件"
      @change="onFileSelected"
    >

    <div v-if="yunetUnavailable" class="tracking-banner tracking-banner--warn" role="alert">
      <div class="tracking-banner-body">
        <AlertCircle :size="18" />
        <div>
          <strong>YuNet 权重缺失，无法执行当前检测。</strong>
          <span>
            {{ yunetDetectorInfo?.prepareCommand ? `请先在 backend 目录执行 ${yunetDetectorInfo.prepareCommand} 准备离线模型，或直接切换为内建 Haar 检测器。` : '请先在 backend 目录执行 uv run python -m tracking.prepare_models 准备离线模型，或直接切换为内建 Haar 检测器。' }}
          </span>
        </div>
      </div>
      <Button label="切换为 Haar 检测器" size="small" severity="warn" @click="switchToHaar" />
    </div>

    <div v-if="errorMessage" class="tracking-banner tracking-banner--error" role="alert">
      <div class="tracking-banner-body">
        <AlertCircle :size="18" />
        <span>{{ errorMessage }}</span>
      </div>
      <Button
        v-if="sourceMode === 'camera'"
        label="切换为内置短视频"
        size="small"
        severity="secondary"
        outlined
        @click="void switchSourceMode('sample')"
      />
    </div>

    <section class="panel tracking-stage-card" aria-label="实时人脸追踪画面">
      <div class="tracking-metrics-strip">
        <div class="tracking-metric">
          <span class="tracking-metric-label">处理帧率</span>
          <strong class="tracking-metric-value">{{ displayFps.toFixed(1) }} FPS</strong>
        </div>
        <div class="tracking-metric">
          <span class="tracking-metric-label">当前目标</span>
          <strong class="tracking-metric-value">
            {{ activeTrackCount }} 活跃
            <small v-if="lostTrackCount > 0">· {{ lostTrackCount }} 缓冲</small>
          </strong>
        </div>
        <div class="tracking-metric">
          <span class="tracking-metric-label">累计轨迹 ID</span>
          <strong class="tracking-metric-value">{{ totalAssignedIds }}</strong>
        </div>
        <div class="tracking-metric">
          <span class="tracking-metric-label">单帧耗时</span>
          <strong class="tracking-metric-value">
            {{ latestResult ? `${latestResult.timingMs.totalMs.toFixed(1)} ms` : '—' }}
            <small v-if="latestResult">
              (检测 {{ latestResult.timingMs.detectMs.toFixed(1) }} / 追踪 {{ latestResult.timingMs.trackMs.toFixed(1) }})
            </small>
          </strong>
        </div>
        <div class="metric-status">
          <span
            class="tracking-mode-badge"
            :class="{
              'is-paused': cameraPaused,
              'is-predict': !cameraPaused && latestResult?.predictedOnly,
            }"
          >
            {{ cameraPaused ? '已暂停 · 定格最后一帧' : latestResult?.predictedOnly ? '跳帧预测' : latestResult ? '检测帧' : '等待输入' }}
          </span>
        </div>
      </div>

      <div class="tracking-viewport">
        <div class="tracking-media-box" :style="stageAspectStyle">
          <video
            ref="videoRef"
            :src="videoSrc || undefined"
            :controls="sourceMode !== 'camera' && hasPlayableVideo"
            class="tracking-video"
            muted
            playsinline
            @loadedmetadata="onVideoLoadedMetadata"
            @play="onVideoPlay"
            @pause="onVideoPause"
            @seeked="onVideoSeeked"
            @ended="onVideoEnded"
            @error="onVideoError"
          />
          <canvas ref="overlayCanvasRef" class="tracking-overlay" />

          <div
            v-if="sourceMode === 'upload' && !hasPlayableVideo"
            class="tracking-empty-state"
          >
            <Video :size="28" />
            <p>选择本地 MP4 / WebM / MOV 视频文件开始实时人脸检测与追踪</p>
            <Button label="选择视频文件" size="small" @click="triggerFileUpload" />
          </div>

          <div
            v-else-if="sourceMode === 'camera' && !cameraActive"
            class="tracking-empty-state"
          >
            <Camera :size="28" />
            <p>点击「开启摄像头」授权本地采集，画面仅在本地推理处理</p>
            <Button
              label="开启摄像头"
              size="small"
              :disabled="yunetUnavailable"
              @click="void startCamera()"
            />
          </div>
        </div>
      </div>

      <p v-if="sourceMode === 'sample' && activeSampleMeta" class="tracking-sample-caption">
        <span>{{ activeSampleMeta.description }}</span>
        <span>{{ activeSampleMeta.license }} · {{ activeSampleMeta.durationSec }}s</span>
      </p>
    </section>

    <section class="panel tracking-table-card" tabindex="-1" aria-label="实时轨迹明细">
      <div class="tracking-table-head">
        <h2 class="wb-detail-heading">实时轨迹明细</h2>
        <span v-if="latestResult" class="small muted">
          活跃 {{ latestResult.activeTrackCount }} · 丢失缓冲 {{ lostTrackCount }} · 累计 ID {{ totalAssignedIds }}
        </span>
      </div>
      <div v-if="activeTracks.length === 0" class="tracking-table-empty">
        {{ loadingAssets ? '正在初始化后端模型与示例…' : latestResult ? '本帧暂无追踪目标。' : '暂无追踪目标，播放视频或开启摄像头以查看实时轨迹明细。' }}
      </div>
      <div v-else class="tracking-table-wrap">
        <table class="tracking-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>状态</th>
              <th>置信度</th>
              <th>命中数</th>
              <th>生存帧</th>
              <th>边界框 [x, y, w, h]</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="track in activeTracks" :key="track.trackId">
              <td><strong :style="{ color: colorForTrack(track.trackId) }">#{{ track.trackId }}</strong></td>
              <td>
                <span
                  class="tracking-state-pill"
                  :class="track.state === 'active' ? 'is-active' : 'is-lost'"
                >
                  {{ track.state === 'active' ? '活跃' : '丢失缓冲' }}
                </span>
              </td>
              <td>{{ track.score.toFixed(2) }}</td>
              <td>{{ track.hits }}</td>
              <td>{{ track.age }}</td>
              <td><code>[{{ track.box.map(n => Math.round(n)).join(', ') }}]</code></td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>

<style scoped>
.tracking-demo-root {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
}

.tracking-file-input {
  display: none;
}

.tracking-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: 10px 14px;
  border-radius: var(--radius-md);
  font-size: 0.875rem;
}

.tracking-banner--warn {
  background: #fef3c7;
  border: 1px solid #f59e0b;
  color: #78350f;
}

.tracking-banner--error {
  background: var(--wb-err-bg, #fee2e2);
  border: 1px solid var(--wb-err-border, #fca5a5);
  color: var(--wb-err-text, #991b1b);
}

.tracking-banner-body {
  display: flex;
  align-items: center;
  gap: 8px;
}

.tracking-banner-body > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.tracking-stage-card,
.tracking-table-card {
  min-width: 0;
  max-width: 100%;
  padding: var(--space-3);
}

.tracking-stage-card {
  container-type: inline-size;
}

.tracking-metrics-strip {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr)) 1.5fr auto;
  align-items: center;
  gap: var(--space-3);
  padding-bottom: var(--space-2);
  margin-bottom: var(--space-2);
  border-bottom: 1px solid var(--color-line);
}

.tracking-metric {
  min-height: 48px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.tracking-metric-label {
  font-size: 0.72rem;
  color: var(--color-muted);
}

.tracking-metric-value {
  font-size: 0.9rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.tracking-metric-value small {
  display: block;
  font-weight: 400;
  color: var(--color-muted);
}

.metric-status {
  display: flex;
  justify-content: flex-end;
}

.tracking-mode-badge {
  display: inline-flex;
  align-items: center;
  padding: 4px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--color-line);
  background: var(--color-stage);
  color: var(--color-muted);
  font-size: 0.76rem;
  font-weight: 600;
  white-space: nowrap;
}

.tracking-mode-badge.is-predict {
  background: var(--wb-done-bg, #dcfce7);
  color: var(--wb-done-text, #166534);
  border-color: var(--wb-done-border, #86efac);
}

.tracking-mode-badge.is-paused {
  background: #fef3c7;
  color: #92400e;
  border-color: #f59e0b;
}

.tracking-viewport {
  display: flex;
  justify-content: center;
  align-items: center;
  background: var(--color-stage);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
  padding: var(--space-2);
}

.tracking-media-box {
  position: relative;
  width: 100%;
  aspect-ratio: var(--ratio);
  max-width: calc(clamp(360px, 68dvh, 920px) * var(--ratio));
  background: #0f172a;
  border-radius: var(--radius-sm);
  overflow: hidden;
}

.tracking-video,
.tracking-overlay {
  display: block;
  width: 100%;
  height: 100%;
}

.tracking-video {
  object-fit: contain;
}

.tracking-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.tracking-empty-state {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  padding: var(--space-4);
  text-align: center;
  color: #e2e8f0;
  background: rgba(15, 23, 42, 0.84);
}

.tracking-empty-state p {
  margin: 0;
  font-size: 0.875rem;
  max-width: 340px;
}

.tracking-sample-caption {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--space-2);
  margin: var(--space-2) 0 0;
  font-size: 0.8125rem;
  color: var(--color-muted);
}

.tracking-table-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
}

.tracking-table-empty {
  padding: var(--space-3) 0 var(--space-1);
  font-size: 0.875rem;
  color: var(--color-muted);
}

.tracking-table-wrap {
  overflow-x: auto;
  margin-top: var(--space-2);
}

.tracking-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.84rem;
  white-space: nowrap;
}

.tracking-table th,
.tracking-table td {
  padding: 8px 10px;
  text-align: left;
  border-bottom: 1px solid var(--color-line);
  font-variant-numeric: tabular-nums;
}

.tracking-table th {
  font-size: 0.75rem;
  color: var(--color-muted);
  font-weight: 600;
}

.tracking-state-pill {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 600;
}

.tracking-state-pill.is-active {
  color: #166534;
  background: #dcfce7;
}

.tracking-state-pill.is-lost {
  color: #92400e;
  background: #fef3c7;
}

@container (max-width: 700px) {
  .tracking-metrics-strip {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .tracking-metric:nth-child(4) {
    grid-column: span 2;
  }
}

@media (max-width: 980px) {
  .tracking-metric-value small {
    font-size: 0.7rem;
  }
  .tracking-metric {
    min-height: 54px;
  }
}
</style>
