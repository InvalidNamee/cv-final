<script setup lang="ts">
import ToggleSwitch from 'primevue/toggleswitch'

defineProps<{ inputId: string; modelValue: unknown }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>()
</script>

<template>
  <ToggleSwitch :input-id="inputId" :aria-labelledby="inputId + '-label'" :model-value="modelValue === true"
    @update:model-value="emit('update:modelValue', $event)" />
</template>
