<script setup lang="ts">
import InputNumber from 'primevue/inputnumber'
import type { ParameterSpec } from '../../core/schema/pipeline'

defineProps<{ inputId: string; spec: ParameterSpec; modelValue: unknown; compact?: boolean }>()
defineEmits<{ 'update:modelValue': [value: number | null] }>()
</script>

<template>
  <InputNumber :input-id="inputId" :model-value="typeof modelValue === 'number' ? modelValue : null"
    :use-grouping="false" :max-fraction-digits="3" :fluid="!compact"
    @update:model-value="$emit('update:modelValue', $event)" />
</template>

<style scoped>
:deep(input) { min-width: 0; }
</style>
