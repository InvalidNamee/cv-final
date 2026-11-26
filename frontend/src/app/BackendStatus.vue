<script setup lang="ts">
import { onMounted, ref } from 'vue'

const status = ref('正在检查后端连接…')
const connected = ref<boolean>()

onMounted(async () => {
  try {
    const response = await fetch('/api/health', {
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    })
    connected.value = response.ok && (await response.json())?.status === 'ok'
  } catch {
    connected.value = false
  }
  status.value = connected.value ? '后端已连接' : '无法连接后端'
})
</script>

<template>
  <span class="backend-status" :class="{ ok: connected === true, failed: connected === false }">
    <span class="dot" aria-hidden="true" />
    <span role="status">{{ status }}</span>
  </span>
</template>

<style scoped>
.backend-status {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: 999px;
  color: var(--color-muted);
  font-size: var(--text-small);
}
.dot { width: .5rem; height: .5rem; border-radius: 50%; background: var(--color-control); }
/* 状态色只用于连接状态 */
.ok .dot { background: var(--p-green-600); }
.failed { color: var(--p-red-700); }
.failed .dot { background: var(--p-red-600); }
</style>
