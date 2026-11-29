<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import Button from 'primevue/button'
import Popover from 'primevue/popover'
import ToggleSwitch from 'primevue/toggleswitch'

const storageKey = 'cv-reduce-motion'
const systemQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
const narrowQuery = window.matchMedia('(max-width: 720px)')
const systemReduced = ref(systemQuery.matches)
const narrow = ref(narrowQuery.matches)
const preferred = ref(false)
const menu = ref<InstanceType<typeof Popover>>()

try {
  preferred.value = localStorage.getItem(storageKey) === 'true'
} catch {
  preferred.value = false
}

const reduced = computed(() => systemReduced.value || preferred.value)
const updateSystem = (event: MediaQueryListEvent) => { systemReduced.value = event.matches }
const updateWidth = (event: MediaQueryListEvent) => { narrow.value = event.matches }

function setPreference(value: boolean) {
  if (systemReduced.value) return
  preferred.value = value
  try {
    localStorage.setItem(storageKey, String(value))
  } catch {
    return
  }
}

watch(reduced, value => {
  document.documentElement.toggleAttribute('data-reduced-motion', value)
}, { immediate: true, flush: 'sync' })

onMounted(() => {
  systemQuery.addEventListener('change', updateSystem)
  narrowQuery.addEventListener('change', updateWidth)
})

onUnmounted(() => {
  systemQuery.removeEventListener('change', updateSystem)
  narrowQuery.removeEventListener('change', updateWidth)
  document.documentElement.removeAttribute('data-reduced-motion')
})
</script>

<template>
  <template v-if="narrow">
    <Button label="设置" text size="small" @click="menu?.toggle($event)" />
    <Popover ref="menu" aria-label="显示设置">
      <div class="motion-setting">
        <label for="reduce-motion">减少动效</label>
        <ToggleSwitch input-id="reduce-motion" :model-value="reduced" :disabled="systemReduced"
          @update:model-value="setPreference" />
        <span v-if="systemReduced" class="small muted">系统已启用</span>
      </div>
    </Popover>
  </template>
  <div v-else class="motion-setting">
    <label for="reduce-motion">减少动效</label>
    <ToggleSwitch input-id="reduce-motion" :model-value="reduced" :disabled="systemReduced"
      @update:model-value="setPreference" />
    <span v-if="systemReduced" class="small muted">系统已启用</span>
  </div>
</template>

<style scoped>
.motion-setting { display: flex; gap: var(--space-2); align-items: center; white-space: nowrap; font-size: var(--text-small); }
</style>
