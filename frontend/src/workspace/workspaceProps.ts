import type { Component } from 'vue'
import type { ExperimentDatabase } from '../core/data/experimentDatabase'
import type { DataStore } from '../core/data/store'
import type { ArtifactCodec } from '../core/execution/runJournal'
import type { RuntimeRegistry } from '../core/pipeline/registry'

export interface WorkspaceProps {
  registry: RuntimeRegistry<Component>
  algorithmId: string
  executorId: string
  version?: string
  dataStore?: DataStore
  database?: ExperimentDatabase
  categoryId?: string
  artifactCodec?: ArtifactCodec
}
