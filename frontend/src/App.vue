<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import MediaInput, { type MediaSelection } from './MediaInput.vue'

type Algorithm = 'gaussian' | 'contrast' | 'convolution' | 'harris' | 'canny'
type Matrix = number[][]

interface ProcessResult {
  imageBase64: string
  algorithm: Algorithm
  params: Record<string, unknown> & { matrix?: Matrix }
  backend: string
}

// 与 backend/algorithms.py 的标识、默认值和说明保持一致
const ALGORITHMS: Record<Algorithm, { name: string; description: string; keys: string[] }> = {
  gaussian: { name: '高斯平滑', description: 'GaussianBlur：核越大，作用邻域越宽，图像越平滑。', keys: ['kernelSize'] },
  contrast: { name: '对比度调整', description: 'convertScaleAbs：像素按增益放大并截断到 0–255，高亮处可能饱和。', keys: ['gain'] },
  convolution: { name: '预设核卷积', description: 'filter2D：用固定的 3×3 核滤波。', keys: ['kernel'] },
  harris: { name: 'Harris 角点', description: 'goodFeaturesToTrack（Harris 响应）：质量阈值越高，保留的角点越少，检测点以红点标出。', keys: ['qualityLevel'] },
  canny: { name: 'Canny 边缘', description: 'Canny：高阈值确定强边缘，低阈值保留与强边缘相连的弱边缘，须 low < high。', keys: ['low', 'high'] },
}
const KERNELS: Record<string, { name: string; matrix: Matrix }> = {
  sharpen: { name: '锐化', matrix: [[0, -1, 0], [-1, 5, -1], [0, -1, 0]] },
  mean: { name: '均值', matrix: [[1 / 9, 1 / 9, 1 / 9], [1 / 9, 1 / 9, 1 / 9], [1 / 9, 1 / 9, 1 / 9]] },
}
const PARAM_LABELS: Record<string, string> = {
  kernelSize: '核大小', gain: '增益', kernel: '预设核', qualityLevel: '质量阈值', low: '低阈值', high: '高阈值',
}

const status = ref('正在检查后端连接…')
const input = ref<(MediaSelection & { url: string }) | null>(null)
const algorithm = ref<Algorithm>('gaussian')
const params = reactive<Record<string, number | string>>({
  kernelSize: 5, gain: 1.5, kernel: 'sharpen', qualityLevel: 0.01, low: 50, high: 150,
})
const result = ref<ProcessResult | null>(null)
const error = ref('')
const running = ref(false)
let requestId = 0

const requestParams = computed(() =>
  JSON.stringify(Object.fromEntries(ALGORITHMS[algorithm.value].keys.map((key) => [key, params[key]]))),
)
const resultParams = computed(() =>
  Object.entries(result.value?.params ?? {}).filter(([key]) => key !== 'matrix'),
)

const formatCell = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(3))

function selectInput(selection: MediaSelection | null) {
  if (input.value) URL.revokeObjectURL(input.value.url)
  input.value = selection && { ...selection, url: URL.createObjectURL(selection.blob) }
}

// 输入、方法或参数一变，旧结果和仍在进行的请求都作废
watch([input, algorithm, requestParams], () => {
  requestId++
  result.value = null
  error.value = ''
  running.value = false
})

async function run() {
  if (!input.value) return
  const id = ++requestId
  const form = new FormData()
  form.append('image', input.value.blob, 'input.png')
  form.append('algorithm', algorithm.value)
  form.append('params', requestParams.value)
  result.value = null
  error.value = ''
  running.value = true

  let message = '处理失败，请确认后端已启动后重试'
  try {
    const response = await fetch('/api/process', { method: 'POST', body: form })
    const data = await response.json()
    if (id !== requestId) return
    if (response.ok) {
      result.value = data
      return
    }
    if (typeof data?.detail === 'string') message = data.detail
  } catch {
    // 网络错误或非 JSON 响应使用统一提示
  } finally {
    if (id === requestId) running.value = false
  }
  if (id === requestId) error.value = message
}

onMounted(async () => {
  try {
    const response = await fetch('/api/health', {
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    })
    const healthy = response.ok && (await response.json())?.status === 'ok'
    status.value = healthy ? '后端已连接' : '无法连接后端'
  } catch {
    status.value = '无法连接后端'
  }
})

onBeforeUnmount(() => selectInput(null))
</script>

<template>
  <main>
    <header>
      <h1>计算机视觉实验平台</h1>
      <p role="status">{{ status }}</p>
    </header>

    <MediaInput @select="selectInput" />

    <section class="settings">
      <h2>算法与参数</h2>
      <label>
        方法
        <select v-model="algorithm" name="algorithm">
          <option v-for="(item, key) in ALGORITHMS" :key="key" :value="key">{{ item.name }}</option>
        </select>
      </label>
      <p class="hint">{{ ALGORITHMS[algorithm].description }}</p>

      <label v-if="algorithm === 'gaussian'">
        核大小
        <select v-model.number="params.kernelSize" name="kernelSize">
          <option v-for="size in [3, 5, 7, 9]" :key="size" :value="size">{{ size }} × {{ size }}</option>
        </select>
      </label>
      <label v-else-if="algorithm === 'contrast'">
        增益 {{ params.gain }}
        <input v-model.number="params.gain" name="gain" type="range" min="1" max="3" step="0.1">
      </label>
      <template v-else-if="algorithm === 'convolution'">
        <label>
          预设核
          <select v-model="params.kernel" name="kernel">
            <option v-for="(item, key) in KERNELS" :key="key" :value="key">{{ item.name }}</option>
          </select>
        </label>
        <table class="matrix preset-matrix">
          <tr v-for="(row, index) in KERNELS[params.kernel].matrix" :key="index">
            <td v-for="(value, column) in row" :key="column">{{ formatCell(value) }}</td>
          </tr>
        </table>
      </template>
      <label v-else-if="algorithm === 'harris'">
        质量阈值 {{ params.qualityLevel }}
        <input v-model.number="params.qualityLevel" name="qualityLevel" type="range" min="0.01" max="0.2" step="0.01">
      </label>
      <template v-else>
        <label>低阈值 <input v-model.number="params.low" name="low" type="number" min="0" max="255" step="1"></label>
        <label>高阈值 <input v-model.number="params.high" name="high" type="number" min="0" max="255" step="1"></label>
      </template>

      <button type="button" class="run" :disabled="!input || running" @click="run">
        {{ running ? '处理中…' : '运行' }}
      </button>
      <span v-if="!input" class="hint">请先选择图像或视频画面</span>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
    </section>

    <section class="compare">
      <figure class="original">
        <figcaption>原输入{{ input ? `：${input.label}` : '' }}</figcaption>
        <img v-if="input" :src="input.url" alt="原输入">
        <p v-else class="hint">尚未选择</p>
      </figure>
      <figure class="result">
        <figcaption>处理结果</figcaption>
        <template v-if="result">
          <img :src="`data:image/png;base64,${result.imageBase64}`" alt="处理结果">
          <p class="meta">
            {{ ALGORITHMS[result.algorithm].name }} · 后端 {{ result.backend.toUpperCase() }}
            <span v-for="[key, value] in resultParams" :key="key"> · {{ PARAM_LABELS[key] ?? key }} {{ value }}</span>
          </p>
          <table v-if="result.params.matrix" class="matrix result-matrix">
            <tr v-for="(row, index) in result.params.matrix" :key="index">
              <td v-for="(value, column) in row" :key="column">{{ formatCell(value) }}</td>
            </tr>
          </table>
        </template>
        <p v-else class="hint">{{ running ? '处理中…' : '运行后在此显示结果' }}</p>
      </figure>
    </section>
  </main>
</template>

<style scoped>
main { max-width: 1200px; margin: 0 auto; padding: 0 1rem 2rem; font-family: system-ui, sans-serif; }
.settings { display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: center; }
.settings h2, .settings .hint, .settings .error { flex-basis: 100%; margin: 0.25rem 0; }
.settings h2 { margin-top: 1rem; }
.hint { color: #666; }
.error { color: #b00020; }
.matrix { border-collapse: collapse; font-family: monospace; }
.matrix td { border: 1px solid #ccc; padding: 0.2rem 0.5rem; text-align: right; }
.compare { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 1rem; margin-top: 1rem; }
figure { margin: 0; }
figure img { max-width: 100%; border: 1px solid #ddd; }
</style>
