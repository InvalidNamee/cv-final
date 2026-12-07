<script setup lang="ts">
import { computed } from 'vue'
import type { ExplainerConfig } from '../../core/schema/presentation'

type Category = 'background' | 'weak' | 'strong' | 'kept' | 'discarded'
const props = defineProps<{ config: ExplainerConfig }>()
const step = computed(() => props.config.explainerId)

const suppression = [
  [25, 70, 34],
  [47, 95, 61],
  [32, 82, 42],
]
const example = [
  { value: 25, classification: 'background', connection: 'background' },
  { value: 180, classification: 'strong', connection: 'strong' },
  { value: 100, classification: 'weak', connection: 'kept' },
  { value: 35, classification: 'background', connection: 'background' },
  { value: 10, classification: 'background', connection: 'background' },
  { value: 30, classification: 'background', connection: 'background' },
  { value: 20, classification: 'background', connection: 'background' },
  { value: 18, classification: 'background', connection: 'background' },
  { value: 24, classification: 'background', connection: 'background' },
  { value: 28, classification: 'background', connection: 'background' },
  { value: 38, classification: 'background', connection: 'background' },
  { value: 90, classification: 'weak', connection: 'discarded' },
] as const

const labels: Record<Category, string> = {
  background: '背景', weak: '弱边缘', strong: '强边缘', kept: '保留', discarded: '丢弃',
}

const legend = computed<Category[]>(() => step.value === 'threshold'
  ? ['strong', 'weak', 'background']
  : ['strong', 'kept', 'discarded'])
</script>

<template>
  <section class="principle" aria-label="原理示意">
    <h3 class="section-title">原理示意</h3>
    <template v-if="step === 'suppress'">
      <p class="small muted">梯度方向 ← → · 中列为各行的局部峰值</p>
      <div class="examples">
        <figure v-for="phase in ['比较前', '抑制后']" :key="phase">
          <figcaption class="small">{{ phase }}</figcaption>
          <table :aria-label="phase">
            <tbody>
              <tr v-for="(row, index) in suppression" :key="index">
                <td v-for="(value, column) in row" :key="column" :data-state="column === 1 ? 'kept' : 'background'">
                  {{ phase === '比较前' || column === 1 ? value : 0 }}
                </td>
              </tr>
            </tbody>
          </table>
        </figure>
      </div>
    </template>
    <template v-else>
      <p class="small muted">示例阈值 · 低 50 / 高 150</p>
      <div class="examples">
        <div class="example-grid" aria-label="示例像素">
          <div v-for="(cell, index) in example" :key="index" class="cell"
            :data-state="step === 'threshold' ? cell.classification : cell.connection">
            <strong>{{ cell.value }}</strong>
            <small>{{ labels[step === 'threshold' ? cell.classification : cell.connection] }}</small>
          </div>
        </div>
        <ul class="legend">
          <li v-for="state in legend" :key="state" :data-state="state">{{ labels[state] }}</li>
        </ul>
      </div>
    </template>
  </section>
</template>

<style scoped>
.principle { display: grid; gap: var(--space-2); min-width: 0; }
.examples { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-4); }
.example-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--space-1); max-width: 100%; }
.cell { display: grid; text-align: center; padding: var(--space-1); border-radius: var(--radius-sm); }
.cell small { font-size: .68rem; }
table { border-spacing: var(--space-1); text-align: center; }
td { min-width: 2rem; padding: var(--space-1); border-radius: var(--radius-sm); }
.legend { margin: 0; padding: 0; list-style: none; display: grid; gap: var(--space-1); }
.legend li { font-size: var(--text-small); padding: 0 var(--space-2); border-radius: var(--radius-sm); }
[data-state="background"] { background: var(--color-stage); color: var(--color-muted); }
[data-state="weak"], [data-state="kept"] { background: var(--color-primary-soft); color: var(--color-primary-hover); }
[data-state="strong"] { background: var(--color-primary-hover); color: var(--color-panel); }
[data-state="discarded"] { background: var(--color-stage); color: var(--color-muted); text-decoration: line-through; }
</style>
