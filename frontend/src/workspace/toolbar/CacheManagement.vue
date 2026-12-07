<script setup lang="ts">
import { onMounted, ref } from 'vue'
import Button from 'primevue/button'
import Message from 'primevue/message'
import type { ExperimentDatabase } from '../../core/data/experimentDatabase'
import { cacheInventory, clearExperimentCaches } from '../../core/data/experimentCache'

const props = defineProps<{ database: ExperimentDatabase; algorithms: readonly { id: string; name: string }[] }>()
const selected = ref<string[]>([])
const rows = ref<Awaited<ReturnType<typeof cacheInventory>>>([])
const busy = ref(false)
const error = ref('')
const notice = ref('')
async function refresh() {
  try { rows.value = await cacheInventory(props.database); error.value = '' }
  catch { error.value = '无法读取缓存，请重试' }
}
function amount(id: string) { return rows.value.find(row => row.algorithmId === id) }
const format = (bytes: number) => bytes < 1024 ? bytes + ' B' : (bytes / 1024 / 1024).toFixed(2) + ' MiB'
async function clear() {
  if (busy.value || !selected.value.length) return
  busy.value = true; error.value = ''; notice.value = ''
  try {
    await clearExperimentCaches(props.database, selected.value)
    selected.value = []
    await refresh()
    notice.value = '所选实验缓存已清理'
  } catch { error.value = '清理失败，缓存未清理，请重试' }
  finally { busy.value = false }
}
onMounted(refresh)
</script>

<template>
  <section class="cache-manager" aria-label="按实验管理缓存">
    <p class="small muted">同一实验在所有分类中共用清理范围。清理计算结果与恢复状态，保留素材和当前参数。</p>
    <p class="small muted">占用为可统计的计算产物大小，不包含浏览器额外开销。共享数据不一定全部释放。</p>
    <div class="cache-rows">
      <label v-for="algorithm in algorithms" :key="algorithm.id">
        <input v-model="selected" class="wb-checkbox" type="checkbox" :value="algorithm.id" :disabled="busy || !amount(algorithm.id)">
        <span>{{ algorithm.name }}</span>
        <span class="small muted">{{ amount(algorithm.id) ? `${amount(algorithm.id)!.entries} 项 · ${format(amount(algorithm.id)!.bytes)}` : '无缓存' }}</span>
      </label>
    </div>
    <Message v-if="error" severity="error" role="alert">{{ error }}</Message>
    <p v-if="notice" role="status">{{ notice }}</p>
    <div class="cache-actions">
      <Button label="清理所选实验" :disabled="!selected.length || busy" :loading="busy" @click="clear" />
      <Button label="取消选择" outlined :disabled="busy || !selected.length" @click="selected = []" />
      <Button label="刷新缓存列表" text :disabled="busy" @click="refresh" />
    </div>
  </section>
</template>

<style scoped>
.cache-manager { display: grid; gap: 1rem; }
.cache-rows { display: grid; gap: .5rem; max-height: 50dvh; overflow: auto; }
label { display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: .6rem; padding: .5rem; border-bottom: 1px solid var(--color-line); }
.cache-actions { display: flex; flex-wrap: wrap; gap: .5rem; }
</style>
