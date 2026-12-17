<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { routeLocationKey, routerKey } from 'vue-router'
import 'katex/dist/katex.min.css'
import '../workspace/workbench.css'
import Button from 'primevue/button'
import Drawer from 'primevue/drawer'
import InputNumber from 'primevue/inputnumber'
import SelectButton from 'primevue/selectbutton'
import Slider from 'primevue/slider'
import ToggleSwitch from 'primevue/toggleswitch'
import Toolbar from 'primevue/toolbar'
import {
  Camera,
  PanelLeftOpen,
  Pause,
  Play,
  RotateCcw,
  Upload,
} from 'lucide-vue-next'
import {
  trackingModels,
  trackingSamples,
  type DetectorId,
  type TrackerId,
  type TrackingCatalog,
  type TrackingParams,
  type TrackingSample,
} from '../api/tracking'
import TrackingArchitecture from '../workspace/tracking/TrackingArchitecture.vue'
import TrackingDemoStage, { type DemoSourceMode, type DemoStageState } from '../workspace/tracking/TrackingDemoStage.vue'
import TrackingSidebar, { type TrackingArchId, type TrackingNavItem } from '../workspace/tracking/TrackingSidebar.vue'
import { controlOwner, controlOwnerForArch, TRACKING_PARAM_DOCS } from '../workspace/tracking/trackingExplanation'
import { architectureProjection } from '../workspace/tracking/trackingPipeline'

const props = defineProps<{
  item?: TrackingNavItem
}>()

const VALID_ITEMS = new Set<TrackingNavItem>(['yunet', 'haar', 'bytetrack', 'sort', 'demo'])

const ARCH_META: Record<TrackingArchId, { title: string; summary: string; input: string; output: string }> = {
  yunet: {
    title: 'YuNet',
    summary: '轻量单阶段 Anchor-Free 人脸检测网络（ConvStem + Depthwise 骨干 + Tiny FPN + 解耦头），输出人脸框、置信度与 5 个面部关键点。',
    input: 'BGR 视频帧（≤640 px）',
    output: '人脸候选框 + 置信度 + 5 关键点',
  },
  haar: {
    title: 'Viola-Jones Haar',
    summary: '灰度直方图均衡化、积分图 O(1) 矩形求和功能结合多尺度滑窗与 AdaBoost 级联早退的经典人脸检测对照（无关键点）。',
    input: '灰度均衡帧（≤640 px）',
    output: '人脸候选框 + 权重映射分数',
  },
  bytetrack: {
    title: 'ByteTrack',
    summary: '8 维 Kalman 匀速运动预测结合高低分双阶段 IoU 匈牙利关联，利用低分检测框在短时遮挡帧中稳住既有 Track ID。',
    input: '人脸检测框 + 上一帧轨迹',
    output: '稳定轨迹（活跃 / 丢失缓冲）',
  },
  sort: {
    title: 'SORT',
    summary: '8 维 Kalman 匀速运动预测结合高分单阶段 IoU 匈牙利关联，低分候选直接舍弃，适合与 ByteTrack 对照 ID 稳定性。',
    input: '高分人脸检测框 + 上一帧轨迹',
    output: '轨迹（仅高分匹配）',
  },
}

const SOURCE_OPTIONS: { label: string; value: DemoSourceMode }[] = [
  { label: '内置短视频', value: 'sample' },
  { label: '上传视频', value: 'upload' },
  { label: '本地摄像头', value: 'camera' },
]

const SAMPLE_TITLES: Record<string, string> = {
  'single_face_real.mp4': '单人实拍转头',
  'multi_face_real.mp4': '多人实拍互动',
}

const router = inject(routerKey, null)
const route = inject(routeLocationKey, null)

const localItem = ref<TrackingNavItem>(props.item ?? 'yunet')
watch(() => props.item, next => {
  if (next && VALID_ITEMS.has(next)) localItem.value = next
})

const activeItem = computed<TrackingNavItem>(() => {
  const param = route?.params?.itemId
  const raw = Array.isArray(param) ? param[0] : param
  if (typeof raw === 'string' && VALID_ITEMS.has(raw as TrackingNavItem)) {
    return raw as TrackingNavItem
  }
  return props.item && VALID_ITEMS.has(props.item) ? props.item : localItem.value
})

const isDemo = computed(() => activeItem.value === 'demo')
const activeArch = computed<TrackingArchId>(() =>
  activeItem.value === 'demo' ? 'yunet' : activeItem.value,
)

const params = reactive<TrackingParams>({
  detector: 'yunet',
  tracker: 'bytetrack',
  scoreThreshold: 0.6,
  lowScoreThreshold: 0.2,
  iouThreshold: 0.3,
  maxAge: 20,
  detectInterval: 1,
})

const viewOptions = reactive({
  showLandmarks: true,
  showTrails: true,
  trailLength: 24,
})

const catalog = shallowRef<TrackingCatalog>()
const samples = shallowRef<TrackingSample[]>([])
const loadingAssets = ref(true)
const catalogError = ref<string | null>(null)

const leftOpen = ref(true)
const controlsOpen = ref(true)
const mobileSidebarOpen = ref(false)
const narrow = ref(false)
const selected = ref('decode')

watch(activeArch, next => {
  if (next === 'yunet') selected.value = 'decode'
  else if (next === 'haar') selected.value = 'merge'
  else selected.value = 'manage'
}, { immediate: true })

const demoRef = ref<InstanceType<typeof TrackingDemoStage> | null>(null)
const demoState = ref<DemoStageState>({
  sourceMode: 'sample',
  selectedSample: '',
  uploadedFilename: '',
  cameraActive: false,
  cameraPaused: false,
  isPlaying: false,
  hasPlayableVideo: false,
})

const detectorOptions = computed(() => {
  const detectors = catalog.value?.detectors
  if (!detectors?.length) {
    return [
      { label: 'YuNet', value: 'yunet' as DetectorId },
      { label: 'Haar', value: 'haar' as DetectorId },
    ]
  }
  return detectors.map(item => ({
    label: item.id === 'yunet' ? 'YuNet' : 'Haar',
    value: item.id,
  }))
})

const trackerOptions = computed(() => {
  const trackers = catalog.value?.trackers
  if (!trackers?.length) {
    return [
      { label: 'ByteTrack', value: 'bytetrack' as TrackerId },
      { label: 'SORT', value: 'sort' as TrackerId },
    ]
  }
  return trackers.map(item => ({
    label: item.id === 'bytetrack' ? 'ByteTrack' : 'SORT',
    value: item.id,
  }))
})

const sampleOptions = computed(() =>
  samples.value.map(item => ({
    label: item.title ?? SAMPLE_TITLES[item.filename] ?? item.filename,
    value: item.filename,
  })),
)

const yunetUnavailable = computed(() => {
  const yunet = catalog.value?.detectors.find(item => item.id === 'yunet')
  return params.detector === 'yunet' && yunet !== undefined && !yunet.weightReady
})

const bypass = computed(() => params.detectInterval > 1)
const projection = computed(() => architectureProjection(activeArch.value, bypass.value))
const currentMeta = computed(() => ARCH_META[activeArch.value])

const values = computed(() => ({
  ...params,
  ...viewOptions,
  floorScore: params.tracker === 'bytetrack'
    ? Math.min(params.scoreThreshold, params.lowScoreThreshold)
    : params.scoreThreshold,
}))

const showLowScoreParam = computed(() =>
  activeItem.value === 'bytetrack' || (isDemo.value && params.tracker === 'bytetrack'),
)
const showTrackingParams = computed(() =>
  activeItem.value === 'bytetrack' || activeItem.value === 'sort' || isDemo.value,
)

function control(key: string) {
  const id = isDemo.value ? controlOwner[key] : controlOwnerForArch(activeArch.value, key)
  const op = id ? projection.value.graph.find(o => o.id === id) : undefined
  const owner = projection.value.producers[selected.value] ?? selected.value
  return {
    'data-operation': id,
    'data-control': key,
    class: {
      'is-selected': !isDemo.value && Boolean(id) && (owner === id || (selected.value === 'frame' && id === 'sample')),
    },
    style: op?.color ? { '--op-accent': op.color } : undefined,
    title: TRACKING_PARAM_DOCS.find(doc => doc.key === key)?.description,
  }
}

function navigateItem(nextItem: TrackingNavItem) {
  mobileSidebarOpen.value = false
  if (nextItem === 'demo') {
    if (activeItem.value === 'yunet' || activeItem.value === 'haar') {
      params.detector = activeItem.value
    } else if (activeItem.value === 'bytetrack' || activeItem.value === 'sort') {
      params.tracker = activeItem.value
    }
  }
  localItem.value = nextItem
  if (router) {
    void router.push({ name: 'tracking-item', params: { itemId: nextItem } })
  }
}

let narrowQuery: MediaQueryList | undefined
let lifecycleAbortController: AbortController | null = null

const onNarrowChange = (event: MediaQueryListEvent) => {
  narrow.value = event.matches
  if (!event.matches) mobileSidebarOpen.value = false
}

onMounted(async () => {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    narrowQuery = window.matchMedia('(max-width: 980px)')
    narrow.value = narrowQuery.matches
    narrowQuery.addEventListener?.('change', onNarrowChange)
  }

  lifecycleAbortController = new AbortController()
  const signal = lifecycleAbortController.signal
  loadingAssets.value = true
  try {
    const [modelCatalog, sampleList] = await Promise.all([
      trackingModels(signal),
      trackingSamples(signal),
    ])
    if (signal.aborted) return
    catalog.value = modelCatalog
    samples.value = sampleList
  } catch (error) {
    if (!signal.aborted) {
      catalogError.value = error instanceof Error ? error.message : '加载追踪模型与示例失败。'
    }
  } finally {
    loadingAssets.value = false
  }
})

onBeforeUnmount(() => {
  narrowQuery?.removeEventListener?.('change', onNarrowChange)
  lifecycleAbortController?.abort()
})
</script>

<template>
  <main class="page pipeline-workspace page-tracking">
    <div
      class="workspace-layout"
      :class="{ 'library-collapsed': !leftOpen, 'inspector-collapsed': !controlsOpen }"
    >
      <Toolbar class="work-toolbar" aria-label="追踪实验工具栏">
        <template #start>
          <Button
            v-if="narrow"
            label="导航"
            size="small"
            outlined
            aria-label="打开追踪模块导航"
            @click="mobileSidebarOpen = true"
          >
            <template #icon><PanelLeftOpen :size="15" aria-hidden="true" /></template>
          </Button>

          <template v-if="!isDemo">
            <span class="tracking-summary-pill">{{ currentMeta.title }}</span>
            <Button
              label="前往实时演示"
              size="small"
              @click="navigateItem('demo')"
            >
              <template #icon><Play :size="14" aria-hidden="true" /></template>
            </Button>
          </template>

          <template v-else>
            <SelectButton
              :model-value="demoState.sourceMode"
              :options="SOURCE_OPTIONS"
              option-label="label"
              option-value="value"
              :allow-empty="false"
              aria-label="输入源模式"
              @update:model-value="v => { if (v) void demoRef?.switchSourceMode(v) }"
            />

            <SelectButton
              v-if="demoState.sourceMode === 'sample' && sampleOptions.length"
              :model-value="demoState.selectedSample"
              :options="sampleOptions"
              option-label="label"
              option-value="value"
              :allow-empty="false"
              aria-label="选择内置示例视频"
              @update:model-value="v => { if (v) void demoRef?.selectSample(v) }"
            />

            <template v-if="demoState.sourceMode === 'upload'">
              <Button
                label="选择视频文件"
                severity="secondary"
                outlined
                size="small"
                @click="demoRef?.triggerFileUpload()"
              >
                <template #icon><Upload :size="15" aria-hidden="true" /></template>
              </Button>
              <span v-if="demoState.uploadedFilename" class="tracking-file-name">
                {{ demoState.uploadedFilename }}
              </span>
            </template>

            <Button
              v-if="demoState.sourceMode !== 'camera'"
              :label="demoState.isPlaying ? '暂停追踪' : '开始追踪'"
              :disabled="!demoState.hasPlayableVideo || yunetUnavailable"
              size="small"
              @click="void demoRef?.togglePlayPause()"
            >
              <template #icon>
                <Pause v-if="demoState.isPlaying" :size="15" aria-hidden="true" />
                <Play v-else :size="15" aria-hidden="true" />
              </template>
            </Button>

            <Button
              v-else-if="!demoState.cameraActive"
              label="开启摄像头"
              :disabled="yunetUnavailable"
              size="small"
              @click="void demoRef?.startCamera()"
            >
              <template #icon><Camera :size="15" aria-hidden="true" /></template>
            </Button>

            <template v-else>
              <Button
                :label="demoState.cameraPaused ? '继续追踪' : '暂停画面'"
                :disabled="demoState.cameraPaused && yunetUnavailable"
                size="small"
                @click="demoRef?.toggleCameraPause()"
              >
                <template #icon>
                  <Play v-if="demoState.cameraPaused" :size="15" aria-hidden="true" />
                  <Pause v-else :size="15" aria-hidden="true" />
                </template>
              </Button>
              <Button
                label="停止摄像头"
                severity="danger"
                outlined
                size="small"
                @click="void demoRef?.stopCamera()"
              >
                <template #icon><Camera :size="15" aria-hidden="true" /></template>
              </Button>
            </template>

            <Button
              label="重置轨迹"
              severity="secondary"
              outlined
              size="small"
              @click="void demoRef?.resetActiveSession()"
            >
              <template #icon><RotateCcw :size="15" aria-hidden="true" /></template>
            </Button>
          </template>
        </template>

        <template #end>
          <Button
            size="small"
            text
            :label="controlsOpen ? '收起参数' : '展开参数'"
            aria-controls="tracking-params"
            :aria-expanded="controlsOpen"
            @click="controlsOpen = !controlsOpen"
          />
          <span class="muted small">{{ isDemo ? '本地后端 CPU' : '示例演算' }}</span>
        </template>
      </Toolbar>

      <TrackingSidebar
        v-if="!narrow"
        v-model:open="leftOpen"
        :active-item="activeItem"
        @select-item="navigateItem"
      />

      <div class="tracking-center-output">
        <div v-if="catalogError" class="tracking-banner tracking-banner--error" role="alert">
          {{ catalogError }}
        </div>

        <template v-if="!isDemo">
          <header class="algo-header">
            <h1 class="page-title">{{ currentMeta.title }}</h1>
            <p class="algo-summary">{{ currentMeta.summary }}</p>
            <div class="algo-io-row">
              <div class="io-badge-group">
                <span class="io-pill io-pill--in"><span class="io-pill-kind">输入</span>{{ currentMeta.input }}</span>
                <span class="io-pill io-pill--out"><span class="io-pill-kind">输出</span>{{ currentMeta.output }}</span>
              </div>
            </div>
          </header>

          <TrackingArchitecture
            v-model="selected"
            :arch="activeArch"
            :projection="projection"
            :values="values"
          />
        </template>

        <TrackingDemoStage
          v-else
          ref="demoRef"
          :params="params"
          :view-options="viewOptions"
          :catalog="catalog"
          :samples="samples"
          :loading-assets="loadingAssets"
          @state-change="demoState = $event"
          @switch-to-haar="params.detector = 'haar'"
        />
      </div>

      <aside
        v-show="controlsOpen"
        id="tracking-params"
        class="panel tracking-controls-card"
        aria-label="检测与追踪参数面板"
      >
        <div v-if="isDemo" class="tracking-panel-section">
          <h2 class="wb-detail-heading">模型配置</h2>
          <div class="tracking-field" v-bind="control('detector')">
            <span class="tracking-field-label">人脸检测器</span>
            <SelectButton
              :model-value="params.detector"
              :options="detectorOptions"
              option-label="label"
              option-value="value"
              :allow-empty="false"
              aria-label="人脸检测器"
              @update:model-value="v => { if (v) params.detector = v }"
            />
          </div>
          <div class="tracking-field" v-bind="control('tracker')">
            <span class="tracking-field-label">多目标追踪器</span>
            <SelectButton
              :model-value="params.tracker"
              :options="trackerOptions"
              option-label="label"
              option-value="value"
              :allow-empty="false"
              aria-label="多目标追踪器"
              @update:model-value="v => { if (v) params.tracker = v }"
            />
          </div>
        </div>

        <div class="tracking-panel-section">
          <h2 class="wb-detail-heading">算法参数</h2>

          <div class="tracking-param-row" v-bind="control('scoreThreshold')">
            <div class="tracking-param-head">
              <label for="tracking-score">高分置信度阈值</label>
              <InputNumber
                input-id="tracking-score"
                v-model="params.scoreThreshold"
                :min="0.3"
                :max="0.9"
                :step="0.05"
                :min-fraction-digits="2"
                :max-fraction-digits="2"
                size="small"
                class="tracking-number-input"
              />
            </div>
            <Slider v-model="params.scoreThreshold" aria-label="scoreThreshold" :min="0.3" :max="0.9" :step="0.05" />
          </div>

          <div v-if="showLowScoreParam" class="tracking-param-row" v-bind="control('lowScoreThreshold')">
            <div class="tracking-param-head">
              <label for="tracking-low-score">低分恢复阈值</label>
              <InputNumber
                input-id="tracking-low-score"
                v-model="params.lowScoreThreshold"
                :min="0.1"
                :max="0.5"
                :step="0.05"
                :min-fraction-digits="2"
                :max-fraction-digits="2"
                size="small"
                class="tracking-number-input"
              />
            </div>
            <Slider v-model="params.lowScoreThreshold" aria-label="lowScoreThreshold" :min="0.1" :max="0.5" :step="0.05" />
          </div>

          <template v-if="showTrackingParams">
            <div class="tracking-param-row" v-bind="control('iouThreshold')">
              <div class="tracking-param-head">
                <label for="tracking-iou">IoU 匹配阈值</label>
                <InputNumber
                  input-id="tracking-iou"
                  v-model="params.iouThreshold"
                  :min="0.1"
                  :max="0.7"
                  :step="0.05"
                  :min-fraction-digits="2"
                  :max-fraction-digits="2"
                  size="small"
                  class="tracking-number-input"
                />
              </div>
              <Slider v-model="params.iouThreshold" aria-label="iouThreshold" :min="0.1" :max="0.7" :step="0.05" />
            </div>

            <div class="tracking-param-row" v-bind="control('maxAge')">
              <div class="tracking-param-head">
                <label for="tracking-max-age">丢失保留帧数</label>
                <InputNumber
                  input-id="tracking-max-age"
                  v-model="params.maxAge"
                  :min="5"
                  :max="60"
                  :step="1"
                  size="small"
                  class="tracking-number-input"
                />
              </div>
              <Slider v-model="params.maxAge" aria-label="maxAge" :min="5" :max="60" :step="1" />
            </div>

            <div class="tracking-param-row" v-bind="control('detectInterval')">
              <div class="tracking-param-head">
                <label for="tracking-interval">检测间隔帧数</label>
                <InputNumber
                  input-id="tracking-interval"
                  v-model="params.detectInterval"
                  :min="1"
                  :max="5"
                  :step="1"
                  size="small"
                  class="tracking-number-input"
                />
              </div>
              <Slider v-model="params.detectInterval" aria-label="detectInterval" :min="1" :max="5" :step="1" />
            </div>
          </template>

          <div v-if="isDemo" class="tracking-param-row" v-bind="control('trailLength')">
            <div class="tracking-param-head">
              <label for="tracking-trail">轨迹尾迹长度</label>
              <InputNumber
                input-id="tracking-trail"
                v-model="viewOptions.trailLength"
                :min="5"
                :max="60"
                :step="1"
                size="small"
                class="tracking-number-input"
              />
            </div>
            <Slider v-model="viewOptions.trailLength" aria-label="trailLength" :min="5" :max="60" :step="1" />
          </div>
        </div>

        <div v-if="isDemo" class="tracking-panel-section">
          <h2 class="wb-detail-heading">叠加层显示</h2>
          <label class="tracking-toggle-row" v-bind="control('showLandmarks')">
            <span>显示 5 点关键点</span>
            <ToggleSwitch
              v-model="viewOptions.showLandmarks"
              :disabled="params.detector === 'haar'"
              aria-label="显示 5 点关键点"
            />
          </label>
          <p v-if="params.detector === 'haar'" class="tracking-hint">
            Haar 检测器仅输出人脸包围框，不含 5 点面部关键点。
          </p>
          <label class="tracking-toggle-row" v-bind="control('showTrails')">
            <span>显示历史中心轨迹</span>
            <ToggleSwitch
              v-model="viewOptions.showTrails"
              aria-label="显示历史中心轨迹"
            />
          </label>
        </div>
      </aside>
    </div>

    <Drawer
      v-if="narrow"
      :visible="mobileSidebarOpen"
      header="架构与演示"
      :pt="{ root: { 'aria-label': '实时追踪导航' } }"
      position="left"
      @update:visible="visible => { mobileSidebarOpen = visible }"
    >
      <TrackingSidebar
        :open="true"
        in-drawer
        :active-item="activeItem"
        @select-item="navigateItem"
      />
    </Drawer>
  </main>
</template>

<style scoped>
.pipeline-workspace {
  width: 100%;
  min-width: 0;
  max-width: 1800px;
  margin: 0 auto;
  padding: var(--space-3) var(--space-4);
}

.workspace-layout {
  display: grid;
  grid-template-columns: var(--library, var(--wb-library-width, 216px)) minmax(0, 1fr) var(--inspector, 286px);
  grid-template-rows: auto minmax(0, 1fr);
  grid-template-areas:
    "toolbar toolbar toolbar"
    "library output inspector";
  column-gap: var(--space-3);
  row-gap: var(--space-3);
  align-items: start;
  transition: grid-template-columns var(--wb-sidebar-transition, 220ms cubic-bezier(0.22, 1, 0.36, 1));
}

.library-collapsed {
  --library: var(--wb-rail-width, 44px);
}

.inspector-collapsed {
  grid-template-columns: var(--library, var(--wb-library-width, 216px)) minmax(0, 1fr);
  grid-template-areas:
    "toolbar toolbar"
    "library output";
}

.work-toolbar {
  grid-area: toolbar;
  padding: var(--space-2);
}

.work-toolbar :deep(.p-toolbar-start),
.work-toolbar :deep(.p-toolbar-end) {
  flex-wrap: wrap;
  gap: var(--space-2);
}

.tracking-center-output {
  grid-area: output;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
}

.tracking-summary-pill {
  padding: 4px 10px;
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--color-primary-hover);
  background: var(--color-primary-soft);
  border-radius: var(--radius-sm);
  white-space: nowrap;
}

.tracking-file-name {
  font-size: 0.8125rem;
  color: var(--color-muted);
  max-width: 200px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tracking-banner--error {
  padding: 10px 14px;
  border-radius: var(--radius-md);
  font-size: 0.875rem;
  background: var(--wb-err-bg, #fee2e2);
  border: 1px solid var(--wb-err-border, #fca5a5);
  color: var(--wb-err-text, #991b1b);
}

.tracking-controls-card {
  grid-area: inspector;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-3);
  min-width: 0;
  max-width: 100%;
  max-height: 78dvh;
  overflow: auto;
  scrollbar-gutter: stable;
  position: sticky;
  top: calc(var(--nav-height) + 1rem);
}

.tracking-panel-section {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.tracking-panel-section + .tracking-panel-section {
  padding-top: var(--space-2);
  border-top: 1px solid var(--color-line);
}

.tracking-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.tracking-field-label {
  font-size: 0.8125rem;
  color: var(--color-muted);
}

.tracking-param-row {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.tracking-param-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 0.8125rem;
}

.tracking-number-input :deep(input) {
  width: 72px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.tracking-toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.84rem;
  cursor: pointer;
}

.tracking-hint {
  margin: 0;
  font-size: 0.75rem;
  color: var(--color-muted);
}

[data-operation] {
  padding: 6px 10px 8px;
  border-left: 3px solid var(--op-accent);
  border-radius: 4px;
  transition: background-color 140ms ease;
}

[data-operation].is-selected {
  background: color-mix(in srgb, var(--op-accent) 9%, transparent);
}

@media (max-width: 980px) {
  .workspace-layout,
  .workspace-layout.inspector-collapsed,
  .workspace-layout.library-collapsed {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto;
    grid-template-areas:
      "toolbar"
      "output"
      "inspector";
  }

  .tracking-controls-card {
    position: static;
    max-height: none;
    overflow: visible;
  }

  .work-toolbar :deep(.p-togglebutton) {
    padding-inline: 5px;
  }

  .work-toolbar :deep(.p-togglebutton-content) {
    padding-inline: 4px;
  }
}

@media (max-width: 800px) {
  .pipeline-workspace {
    padding-inline: var(--space-2);
  }
}

@media (prefers-reduced-motion: reduce) {
  .workspace-layout,
  [data-operation] {
    transition: none;
  }
}

:global(html[data-reduced-motion]) .workspace-layout,
:global(html[data-reduced-motion]) [data-operation] {
  transition: none;
}
</style>
