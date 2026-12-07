<script setup lang="ts">
import { computed } from 'vue'
import Select from 'primevue/select'
import type { ParameterSpec } from '../../core/schema/pipeline'

const props = defineProps<{ inputId: string; spec: ParameterSpec; modelValue: unknown }>()
const emit = defineEmits<{ 'update:modelValue': [value: unknown] }>()
const choices = computed(() => Array.isArray(props.spec.constraints?.choices) ? props.spec.constraints.choices : [])
</script>

<template>
  <Select :input-id="inputId" :model-value="modelValue" :options="choices" :aria-labelledby="inputId + '-label'"
    fluid @update:model-value="emit('update:modelValue', $event)" />
</template>
