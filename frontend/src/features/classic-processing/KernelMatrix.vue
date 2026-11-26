<script setup lang="ts">
import type { Matrix } from './algorithms'

defineProps<{ matrix: Matrix; label: string }>()
function formatCell(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(3)
}
</script>

<template>
  <figure class="kernel">
    <figcaption class="small muted">{{ label }}</figcaption>
    <table :aria-label="label" class="numeric">
      <tr v-for="(row, index) in matrix" :key="index">
        <td v-for="(value, column) in row" :key="column">{{ formatCell(value) }}</td>
      </tr>
    </table>
  </figure>
</template>

<style scoped>
.kernel { display: grid; gap: var(--space-1); }
table { border-collapse: separate; border-spacing: 2px; width: max-content; }
td {
  min-width: 3.25rem;
  padding: var(--space-1) var(--space-2);
  border-radius: 4px;
  background: var(--color-stage);
  text-align: right;
  font-size: var(--text-small);
}
</style>
