<script setup lang="ts">
import Dialog from 'primevue/dialog'
import type { ExperimentDatabase } from '../../core/data/experimentDatabase'
import type { RunInput } from '../../core/execution/contracts'
import type { SampleContract } from '../../core/schema/sample'
import type { SavedSample } from '../../samples/storage/categorySamples'
import MediaInput, { type MediaSelection } from '../../samples/ui/MediaInput.vue'
import UserSampleLibrary from '../../samples/ui/UserSampleLibrary.vue'

defineProps<{
  visible: boolean
  categoryId?: string
  demoSampleIds?: readonly string[]
  preferredSampleIds?: readonly string[]
  mediaInputs: SampleContract['inputs']
  source?: RunInput
  mediaReset: number
  database?: ExperimentDatabase
  refreshKey: number
  compatible: (sample: SavedSample) => string | undefined
}>()

const emit = defineEmits<{
  'update:visible': [visible: boolean]
  'after-hide': []
  select: [role: string, selection: MediaSelection | null]
  choose: [id: string]
}>()
</script>

<template>
  <Dialog :visible="visible" modal dismissable-mask header="选择素材" class="workspace-media"
    :style="{ width: 'min(52rem, 94vw)' }" @update:visible="emit('update:visible', $event)" @after-hide="emit('after-hide')">
    <section v-for="input in mediaInputs" :key="input.name">
      <h2 v-if="mediaInputs.length > 1" class="section-title">{{ input.name }}</h2>
      <MediaInput retain-selection :category-id="categoryId" :demo-sample-ids="demoSampleIds"
        :preferred-sample-ids="preferredSampleIds"
        :selected-label="source?.sample.resources.find(resource => resource.role === input.name)?.metadata.label as string | undefined"
        :selection-reset="mediaReset" @select="emit('select', input.name, $event)" />
    </section>
    <UserSampleLibrary v-if="database" :database="database" :category-id="categoryId" :selected-id="source?.sample.id"
      :compatible="compatible" :refresh-key="refreshKey" @choose="emit('choose', $event)" />
  </Dialog>
</template>
