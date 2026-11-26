<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import Button from 'primevue/button'
import Message from 'primevue/message'
import Tag from 'primevue/tag'
import MediaInput, { type MediaSelection } from '../media-input/MediaInput.vue'
import { SAMPLES } from '../media-input/samples'
import CvPipeline from '../../shared/CvPipeline.vue'
import AlgorithmControls from './AlgorithmControls.vue'
import KernelMatrix from './KernelMatrix.vue'
import { ALGORITHMS, PARAM_LABELS, formatParam, type Algorithm, type ProcessResult } from './algorithms'
import { submitImage } from './processApi'

const media = ref<InstanceType<typeof MediaInput>>()
const input = ref<(MediaSelection & { url: string }) | null>(null)
const algorithm = ref<Algorithm>('gaussian')
const params = reactive({
  kernelSize: 5, gain: 1.5, kernel: 'sharpen', qualityLevel: 0.01, low: 50 as number | null, high: 150 as number | null,
})
const result = ref<ProcessResult | null>(null)
const error = ref('')
const running = ref(false)
let requestId = 0

const requestParams = computed(() =>
  JSON.stringify(Object.fromEntries(ALGORITHMS[algorithm.value].keys.map((key) => [key, params[key as keyof typeof params]]))),
)
const resultParams = computed(() =>
  Object.entries(result.value?.params ?? {})
    .filter(([key]) => key !== 'matrix')
    .map(([key, value]) => ({ key, label: PARAM_LABELS[key] ?? key, value: formatParam(key, value) })),
)
const showCompare = computed(() => !!input.value || !!media.value?.hasVideo)

function selectInput(selection: MediaSelection | null) {
  if (input.value) URL.revokeObjectURL(input.value.url)
  input.value = selection && { ...selection, url: URL.createObjectURL(selection.blob) }
}

watch([input, algorithm, requestParams], () => {
  requestId++
  result.value = null
  error.value = ''
  running.value = false
})

async function run() {
  if (!input.value || running.value) return
  const id = ++requestId
  result.value = null
  error.value = ''
  running.value = true

  const message = '处理失败，请确认后端已启动后重试'
  try {
    const data = await submitImage(input.value.blob, algorithm.value, requestParams.value)
    if (id !== requestId) return
    result.value = data
  } catch (failure) {
    if (id === requestId) error.value = failure instanceof Error ? failure.message : message
  } finally {
    if (id === requestId) running.value = false
  }
}

onBeforeUnmount(() => {
  requestId++
  selectInput(null)
})
</script>

<template>
  <main class="workbench">
    <header class="head">
      <h1 class="page-title">经典实验</h1>
      <p class="current small">
        <span class="muted">当前输入</span>
        <strong>{{ input?.label ?? '未选择' }}</strong>
      </p>
    </header>

    <div class="workspace">
      <aside class="rail panel" aria-label="实验设置">
        <div class="rail-body">
          <section class="step" aria-labelledby="media-title">
            <h2 id="media-title" class="step-title"><span class="step-no">1</span>素材</h2>
            <MediaInput ref="media" player-target="#classic-player" @select="selectInput" />
          </section>
          <AlgorithmControls v-model:algorithm="algorithm" :params="params" />
        </div>
        <footer class="rail-foot">
          <Message v-if="error" severity="error" size="small" role="alert">{{ error }}</Message>
          <Button class="run" :label="running ? '处理中…' : '运行'" :loading="running"
            :disabled="!input || running" fluid @click="run" />
          <p v-if="!input" class="muted small">选择图像或视频画面后可运行</p>
        </footer>
      </aside>

      <div class="stage">
        <div id="classic-player" />
        <section v-if="showCompare" class="compare" aria-label="输入与处理结果">
          <figure class="original panel">
            <figcaption>
              <span>原输入</span>
              <Tag v-if="input" :value="input.label" severity="secondary" />
            </figcaption>
            <div class="frame">
              <img v-if="input" :src="input.url" alt="原输入">
              <p v-else class="muted">暂停视频后点击「选取当前画面」</p>
            </div>
            <div class="info" />
          </figure>
          <figure class="result panel">
            <figcaption>
              <span>处理结果</span>
              <template v-if="result">
                <Tag :value="ALGORITHMS[result.algorithm].name" />
                <Tag :value="`后端 ${result.backend.toUpperCase()}`" severity="secondary" />
              </template>
            </figcaption>
            <div class="frame">
              <img v-if="result" :src="`data:image/png;base64,${result.imageBase64}`" alt="处理结果">
              <p v-else class="muted">{{ running ? '处理中…' : '运行后显示结果' }}</p>
            </div>
            <div class="info">
              <template v-if="result">
                <dl class="params small">
                  <div v-for="item in resultParams" :key="item.key">
                    <dt>{{ item.label }}</dt>
                    <dd class="numeric">{{ item.value }}</dd>
                  </div>
                </dl>
                <KernelMatrix v-if="result.params.matrix" class="result-matrix" :matrix="result.params.matrix" label="实际使用的矩阵" />
              </template>
            </div>
          </figure>
        </section>
        <section v-else class="empty panel" aria-label="尚未选择素材">
          <div class="empty-art"><CvPipeline /></div>
          <h2 class="section-title">选择素材</h2>
          <p class="muted">打开本地图像或 MP4 视频，或使用内置样例。</p>
          <div class="empty-actions">
            <Button v-for="sample in SAMPLES" :key="sample.url" :label="`打开${sample.name}`"
              severity="secondary" outlined @click="media?.openSample(sample)" />
          </div>
        </section>
      </div>
    </div>
  </main>
</template>

<style scoped>
.workbench {
  --head-height: 3.25rem;
  max-width: 1680px;
  margin: 0 auto;
  padding: 0 var(--space-5) var(--space-4);
}
.head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-4); height: var(--head-height); }
.current { display: flex; gap: var(--space-2); min-width: 0; }
.current strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.workspace {
  display: grid;
  grid-template-columns: 320px minmax(0, 1fr);
  gap: var(--space-4);
  height: calc(100dvh - var(--nav-height) - var(--head-height) - var(--space-4));
  min-height: 560px;
}

.rail { display: flex; flex-direction: column; min-height: 0; overflow: hidden; }
.rail-body { flex: 1; min-height: 0; overflow-y: auto; display: grid; align-content: start; gap: var(--space-5); padding: var(--space-4); }
.rail-foot { display: grid; gap: var(--space-2); padding: var(--space-3) var(--space-4); border-top: 1px solid var(--color-line); }
.step { display: grid; gap: var(--space-2); }
:deep(.step-title) { display: flex; align-items: center; gap: var(--space-2); font-size: var(--text-section); font-weight: 650; }
:deep(.step-no) {
  display: grid; place-items: center;
  width: 1.375rem; height: 1.375rem; border-radius: 50%;
  background: var(--color-primary-soft); color: var(--color-primary-hover);
  font-size: var(--text-small); font-variant-numeric: tabular-nums;
}

.stage { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; min-height: 0; }
#classic-player:empty { display: none; }

.compare {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-template-rows: auto minmax(0, 1fr) auto;
  column-gap: var(--space-4);
}
.compare figure {
  grid-row: span 3;
  display: grid;
  grid-template-rows: subgrid;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-3);
}
figcaption { display: flex; align-items: center; gap: var(--space-2); min-width: 0; font-weight: 650; }
figcaption :deep(.p-tag) { min-width: 0; font-weight: 500; }
figcaption :deep(.p-tag-label) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.frame {
  display: grid;
  place-items: center;
  min-height: 0;
  border-radius: var(--radius-sm);
  background: var(--color-stage);
  overflow: hidden;
}
.frame img { display: block; max-width: 100%; max-height: 100%; object-fit: contain; }
.frame p { padding: var(--space-4); text-align: center; }
.info { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--space-4); min-height: 0; }
.params { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); margin: 0; }
.params div { display: flex; gap: var(--space-2); }
.params dt { color: var(--color-muted); }
.params dd { margin: 0; font-weight: 600; }

.empty { flex: 1; display: grid; grid-template-columns: min(460px, 100%); place-content: center; justify-items: center; gap: var(--space-3); padding: var(--space-6); text-align: center; }
.empty-art { width: min(460px, 100%); margin-bottom: var(--space-3); }
.empty-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--space-3); }

@media (max-width: 900px) {
  .head { height: auto; padding: var(--space-3) 0; flex-wrap: wrap; }
  .workspace { grid-template-columns: 1fr; height: auto; min-height: 0; }
  .rail { overflow: visible; }
  .rail-body { overflow: visible; }
  .compare { grid-template-columns: 1fr; grid-template-rows: none; row-gap: var(--space-4); }
  .compare figure { grid-row: auto; grid-template-rows: auto 260px auto; }
}
</style>
