<script setup lang="ts">
import type { Component } from 'vue'
import { renderToString } from 'katex'
import { formatTemplate } from '../core/pipeline/parameters'
import type { DataStore } from '../core/data/store'
import type { RuntimeRegistry } from '../core/pipeline/registry'
import type { PipelineProjection } from '../core/pipeline/projection'
import type { DataRef } from '../core/schema/data'
import PipelineExplainer from './PipelineExplainer.vue'

defineProps<{
  step?: PipelineProjection['steps'][number]
  values: Readonly<Record<string, unknown>>
  registry: RuntimeRegistry<Component>
  store: DataStore
  refs: Readonly<Record<string, DataRef>>
}>()
</script>

<template>
  <section class="step-explanation" aria-label="步骤讲解">
    <template v-if="step">
      <h2 class="section-title">{{ step.label }}</h2>
      <p v-if="step.presentation.description" class="small muted">{{ step.presentation.description }}</p>
      <PipelineExplainer v-for="explainer in step.explainers" :key="explainer.explainerId"
        :config="explainer" :registry="registry" :store="store" :refs="refs" :parameters="values" />
      <figure v-for="formula in step.presentation.formulas ?? []" :key="formula.label" class="formula">
        <figcaption class="small muted">{{ formula.label }}</figcaption>
        <div v-html="renderToString(formatTemplate(formula.latex, values), { throwOnError: false })"></div>
      </figure>
      <div v-for="code in step.presentation.codeTemplates ?? []" :key="code.label" class="code">
        <h3 class="small">{{ code.label }}</h3>
        <pre><code>{{ formatTemplate(code.source, values) }}</code></pre>
      </div>
    </template>
    <p v-else class="small muted">选择流程节点查看步骤讲解与实际产物。</p>
  </section>
</template>

<style scoped>
.step-explanation { display: grid; gap: var(--space-3); min-width: 0; }
.formula, .code pre { overflow: auto; max-width: 100%; }
.code pre { margin: 0; padding: var(--space-3); background: var(--color-stage); border-radius: var(--radius-sm); }
</style>
