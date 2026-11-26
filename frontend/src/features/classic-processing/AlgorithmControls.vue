<script setup lang="ts">
import { ref } from 'vue'
import Listbox from 'primevue/listbox'
import Panel from 'primevue/panel'
import Select from 'primevue/select'
import InputNumber from 'primevue/inputnumber'
import Slider from 'primevue/slider'
import { ALGORITHMS, KERNELS, type Algorithm } from './algorithms'
import KernelMatrix from './KernelMatrix.vue'

const algorithm = defineModel<Algorithm>('algorithm', { required: true })
const { params } = defineProps<{
  params: { kernelSize: number; gain: number; kernel: string; qualityLevel: number; low: number | null; high: number | null }
}>()

const methods = Object.entries(ALGORITHMS).map(([value, entry]) => ({ value, ...entry }))
const sizes = [3, 5, 7, 9].map(value => ({ value, label: `${value} × ${value}` }))
const kernels = Object.entries(KERNELS).map(([value, entry]) => ({ value, label: entry.name }))

// 列表不允许取消选中：普通点击已选项不会改变取值；按住 Meta/Ctrl 或触屏点击会传回 null，
// 此时保持当前方法并重建列表，使选中状态与当前方法一致
const listKey = ref(0)
function selectMethod(value: Algorithm | null) {
  if (value) algorithm.value = value
  else listKey.value++
}
</script>

<template>
  <section class="step" aria-labelledby="method-title">
    <h2 id="method-title" class="step-title"><span class="step-no">2</span>方法</h2>
    <Listbox :key="listKey" :model-value="algorithm" meta-key-selection :options="methods" option-label="name" option-value="value"
      aria-labelledby="method-title" class="methods" @update:model-value="selectMethod"
      :dt="{ root: { borderColor: 'transparent', shadow: 'none', background: 'transparent' }, list: { padding: '0', gap: '.25rem' } }">
      <template #option="{ option }">
        <span class="method">
          <span>{{ option.name }}</span>
          <code class="numeric">{{ option.call }}</code>
        </span>
      </template>
    </Listbox>
  </section>

  <section class="step settings" aria-labelledby="params-title">
    <h2 id="params-title" class="step-title"><span class="step-no">3</span>参数</h2>
    <template v-if="algorithm === 'gaussian'">
      <label for="kernelSize">核大小</label>
      <Select v-model="params.kernelSize" input-id="kernelSize" :options="sizes" option-label="label" option-value="value" fluid />
    </template>
    <template v-else-if="algorithm === 'contrast'">
      <label id="gain-label" class="value-label">增益 <span class="numeric">{{ params.gain }}</span></label>
      <Slider v-model="params.gain" aria-labelledby="gain-label" :min="1" :max="3" :step="0.1" />
    </template>
    <template v-else-if="algorithm === 'convolution'">
      <label for="kernel">预设核</label>
      <Select v-model="params.kernel" input-id="kernel" :options="kernels" option-label="label" option-value="value" fluid />
      <KernelMatrix class="preset-matrix" :matrix="KERNELS[params.kernel].matrix" label="预设矩阵" />
    </template>
    <template v-else-if="algorithm === 'harris'">
      <label id="quality-label" class="value-label">质量阈值 <span class="numeric">{{ params.qualityLevel }}</span></label>
      <Slider v-model="params.qualityLevel" aria-labelledby="quality-label" :min="0.01" :max="0.2" :step="0.01" />
    </template>
    <div v-else class="thresholds">
      <div><label for="low">低阈值</label><InputNumber v-model="params.low" input-id="low" :use-grouping="false" fluid /></div>
      <div><label for="high">高阈值</label><InputNumber v-model="params.high" input-id="high" :use-grouping="false" fluid /></div>
    </div>
    <Panel header="算法说明" toggleable collapsed>
      <p><code class="numeric">cv2.{{ ALGORITHMS[algorithm].call }}</code></p>
      <p>{{ ALGORITHMS[algorithm].description }}</p>
    </Panel>
  </section>
</template>

<style scoped>
.step { display: grid; gap: var(--space-2); }
.methods { width: 100%; }
.methods :deep(.p-listbox-option) { border-radius: var(--radius-sm); }
.method { display: flex; justify-content: space-between; align-items: baseline; gap: var(--space-3); width: 100%; }
.method code { color: var(--color-muted); font-size: var(--text-small); }
.methods :deep(.p-listbox-option-selected) .method { font-weight: 600; }
.methods :deep(.p-listbox-option-selected) code { color: inherit; }
.settings label { font-size: var(--text-small); color: var(--color-muted); }
.value-label { display: flex; justify-content: space-between; }
.value-label .numeric { color: var(--color-text); font-weight: 600; }
.thresholds { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-2); }
.thresholds :deep(input) { min-width: 0; }
.settings :deep(.p-slider) { margin: var(--space-2) var(--space-2) var(--space-3); }
.settings :deep(.p-panel) { margin-top: var(--space-2); }
.settings :deep(.p-panel-content) p + p { margin-top: var(--space-1); }
.settings :deep(.p-panel-content) { font-size: var(--text-small); color: var(--color-muted); }
</style>
