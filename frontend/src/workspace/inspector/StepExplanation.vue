<script setup lang="ts">
import type { Component } from 'vue'
import { renderToString } from 'katex'
import { formatTemplate } from '../../core/parameters/parameter-store'
import { highlightCode } from './codeHighlight'
import type { DataStore } from '../../core/data/store'
import type { RuntimeRegistry } from '../../core/registry/registry'
import type { PipelineProjection } from '../../core/pipeline/projection'
import type { DataRef } from '../../core/schema/data'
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
      <div class="explain-block" aria-label="原理">
        <h3 class="wb-detail-heading">原理</h3>
        <p v-if="step.presentation.description" class="small muted explain-desc">{{ step.presentation.description }}</p>
        <PipelineExplainer v-for="explainer in step.explainers" :key="explainer.explainerId"
          :config="explainer" :registry="registry" :store="store" :refs="refs" :parameters="values" />
        <figure v-for="formula in step.presentation.formulas ?? []" :key="formula.label" class="formula">
          <figcaption class="small muted">{{ formula.label }}</figcaption>
          <div class="formula-body" v-html="renderToString(formatTemplate(formula.latex, values), { throwOnError: false })"></div>
        </figure>
      </div>
      <div v-if="(step.presentation.codeTemplates ?? []).length" class="explain-block" aria-label="代码">
        <h3 class="wb-detail-heading">代码</h3>
        <div v-for="code in step.presentation.codeTemplates ?? []" :key="code.label" class="code">
          <h4 class="small code-label">{{ code.label }}</h4>
          <pre class="hljs-code"><code class="hljs" v-html="highlightCode(formatTemplate(code.source, values), code.language)"></code></pre>
        </div>
      </div>
    </template>
    <p v-else class="small muted">选择流程节点查看步骤讲解与实际产物。</p>
  </section>
</template>

<style scoped>
.step-explanation { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-3); min-width: 0; max-width: 100%; }
.explain-block { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-2); min-width: 0; max-width: 100%; }
.explain-desc { margin: 0; line-height: 1.55; white-space: pre-line; }
.code-label { margin: 0; font-weight: 600; color: var(--color-text); }
.formula, .code { margin: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-1); min-width: 0; max-width: 100%; }
.formula-body { overflow-x: auto; max-width: 100%; padding-block: 2px; }
.code pre { margin: 0; overflow-x: auto; max-width: 100%; white-space: pre; }
</style>
