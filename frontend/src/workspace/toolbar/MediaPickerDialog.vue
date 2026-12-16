<script setup lang="ts">
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import type { ExperimentDatabase } from '../../core/data/experimentDatabase'
import type { RunInput } from '../../core/execution/contracts'
import type { SampleContract } from '../../core/schema/sample'
import type { SavedSample } from '../../samples/storage/categorySamples'
import type { DemoPair } from '../../samples/definitions/backendDemos'
import type { Sample } from '../../samples/definitions/samples'
import MediaInput, { type MediaSelection } from '../../samples/ui/MediaInput.vue'
import UserSampleLibrary from '../../samples/ui/UserSampleLibrary.vue'

defineProps<{
  visible: boolean
  categoryId?: string
  demoSampleIds?: readonly string[]
  demoSamples?: readonly Sample[]
  demoPairs?: readonly DemoPair[]
  selectedLabels?: Readonly<Record<string, string | undefined>>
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
  'choose-pair': [pair: DemoPair]
}>()
</script>

<template>
  <Dialog :visible="visible" modal dismissable-mask header="选择素材" class="workspace-media"
    :style="{ width: 'min(52rem, 94vw)' }" @update:visible="emit('update:visible', $event)" @after-hide="emit('after-hide')">
    <section v-if="demoPairs?.length">
      <h2 class="section-title">示例图像对</h2>
      <div class="demo-pairs">
        <Button v-for="pair in demoPairs" :key="pair.id" type="button" outlined @click="emit('choose-pair', pair)">
          <span class="demo-pair">
            <span class="demo-thumbnails" aria-hidden="true">
              <img v-for="url in pair.previews" :key="url" :src="url" alt="" loading="lazy" />
            </span>
            {{ pair.label }}
          </span>
        </Button>
      </div>
    </section>
    <section v-for="input in mediaInputs" :key="input.name">
      <h2 v-if="mediaInputs.length > 1" class="section-title">{{ input.name === 'imageA' ? '图像 A' : input.name === 'imageB' ? '图像 B' : input.name }}</h2>
      <MediaInput retain-selection :category-id="categoryId" :demo-sample-ids="demoSampleIds" :demo-samples="demoSamples"
        :preferred-sample-ids="preferredSampleIds"
        :selected-label="selectedLabels?.[input.name] ?? (source?.sample.resources.find(resource => resource.role === input.name)?.metadata.label as string | undefined)"
        :selection-reset="mediaReset" @select="emit('select', input.name, $event)" />
    </section>
    <UserSampleLibrary v-if="database" :database="database" :category-id="categoryId" :selected-id="source?.sample.id"
      :compatible="compatible" :refresh-key="refreshKey" @choose="emit('choose', $event)" />
  </Dialog>
</template>


<style scoped>
.demo-pairs { display: flex; gap: var(--space-2); flex-wrap: wrap; }
.demo-pair { display: grid; gap: var(--space-1); }
.demo-thumbnails { display: flex; gap: var(--space-1); }
.demo-thumbnails img { width: 4rem; height: 3rem; object-fit: cover; border-radius: var(--radius-sm); }
</style>
