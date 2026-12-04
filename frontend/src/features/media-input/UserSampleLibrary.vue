<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import Button from 'primevue/button'
import type { ExperimentDatabase } from '../../core/data/experimentDatabase'
import { createUserSamples, type UserSample } from '../../core/data/userSamples'

const props = defineProps<{
  database: ExperimentDatabase
  categoryId?: string
  selectedId?: string
  compatible?: (sample: UserSample) => string | undefined
  refreshKey?: unknown
}>()
const emit = defineEmits<{ choose: [id: string] }>()
const items = ref<UserSample[]>([])
const page = ref(1)
const error = ref('')
const loading = ref(false)
const thumbnails = ref<Record<string, string>>({})
const failures = ref<Record<string, string>>({})
const pageSize = 12
const pages = computed(() => Math.max(1, Math.ceil(items.value.length / pageSize)))
const current = computed(() => items.value.slice((page.value - 1) * pageSize, page.value * pageSize))
let revision = 0
let listRevision = 0
let closed = false

function release() {
  for (const url of Object.values(thumbnails.value)) URL.revokeObjectURL(url)
  thumbnails.value = {}
}
async function refresh() {
  const request = ++listRevision
  loading.value = true
  error.value = ''
  try {
    const entries = await createUserSamples(props.database).list()
    if (closed || request !== listRevision) return
    items.value = entries
    page.value = 1
  } catch {
    if (!closed && request === listRevision) error.value = '无法读取已保存素材，请重试'
  } finally { if (!closed && request === listRevision) loading.value = false }
}
function reason(sample: UserSample) { return props.compatible?.(sample) ?? failures.value[sample.id] }
function source(sample: UserSample) {
  const meta = sample.resources[0]?.metadata
  if (meta?.source === 'video-frame') return `视频帧 · ${String(meta.sourceName ?? sample.name)} · ${Number(meta.time ?? 0).toFixed(2)} s`
  return meta?.source === 'local-file' ? '本地图片' : '来源未知'
}
watch(() => [props.database, props.categoryId, props.refreshKey], refresh, { immediate: true })
watch(current, async entries => {
  const request = ++revision
  release()
  failures.value = {}
  const library = createUserSamples(props.database)
  await Promise.all(entries.map(async sample => {
    try {
      const blob = await library.thumbnail(sample.id)
      if (closed || request !== revision) return
      thumbnails.value = { ...thumbnails.value, [sample.id]: URL.createObjectURL(blob) }
    } catch {
      if (!closed && request === revision) failures.value = { ...failures.value, [sample.id]: '预览不可用' }
    }
  }))
}, { immediate: true })
onBeforeUnmount(() => { closed = true; revision++; listRevision++; release() })
defineExpose({ refresh })
</script>

<template>
  <section class="user-library" aria-label="我的素材">
    <div class="library-heading"><h2 class="section-title">我的素材</h2><span class="small muted">全局共享 · 最近使用</span></div>
    <p v-if="loading" role="status" class="small muted">正在读取素材</p>
    <div v-else-if="error" role="alert"><p>{{ error }}</p><Button label="重试读取素材" text size="small" @click="refresh" /></div>
    <p v-else-if="!items.length" class="small muted">导入的图片和选定视频帧会显示在这里。</p>
    <div v-else class="user-cards">
      <button v-for="sample in current" :key="sample.id" type="button" class="user-card" :aria-label="sample.name"
        :aria-pressed="selectedId === sample.id" :disabled="!!reason(sample)" @click="emit('choose', sample.id)">
        <img v-if="thumbnails[sample.id] && !failures[sample.id]" :src="thumbnails[sample.id]" :alt="sample.name"
          @error="failures = { ...failures, [sample.id]: '预览不可用' }" />
        <span v-else class="preview-placeholder">{{ failures[sample.id] ?? '预览加载中' }}</span>
        <strong>{{ sample.name }}</strong>
        <span class="small muted">{{ source(sample) }}</span>
        <span v-if="reason(sample)" class="small invalid">{{ reason(sample) }}</span>
      </button>
    </div>
    <nav v-if="!error && pages > 1" class="pagination" aria-label="用户素材分页">
      <Button label="上一页素材" text size="small" :disabled="page === 1" @click="page--" />
      <span class="small" aria-live="polite">第 {{ page }} / {{ pages }} 页 · 共 {{ items.length }} 项</span>
      <Button label="下一页素材" text size="small" :disabled="page === pages" @click="page++" />
    </nav>
  </section>
</template>

<style scoped>
.user-library { display: grid; gap: var(--space-2); border-top: 1px solid var(--color-line); padding-top: var(--space-3); }
.library-heading, .pagination { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); flex-wrap: wrap; }
.user-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(145px, 1fr)); gap: var(--space-2); }
.user-card { display: grid; gap: .4rem; text-align: left; padding: .6rem; border: 1px solid var(--color-line); border-radius: var(--radius-sm); background: var(--color-panel); color: inherit; font: inherit; cursor: pointer; min-width: 0; overflow-wrap: anywhere; }
.user-card:hover, .user-card:focus-visible, .user-card[aria-pressed="true"] { border-color: var(--color-primary); }
.user-card:disabled { opacity: .65; cursor: default; }
.user-card img, .preview-placeholder { width: 100%; height: 90px; object-fit: contain; border-radius: 4px; background: var(--color-stage); }
.preview-placeholder { display: grid; place-items: center; font-size: var(--text-small); color: var(--color-muted); }
.invalid { color: var(--color-primary-hover); }
</style>
