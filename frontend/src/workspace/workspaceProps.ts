import type { Component } from 'vue'
import type { ExperimentDatabase } from '../core/data/experimentDatabase'
import type { DataStore } from '../core/data/store'
import type { ArtifactCodec } from '../core/execution/runJournal'
import type { DemoLoader } from '../samples/definitions/backendDemos'
import type { RuntimeRegistry } from '../core/registry/registry'

export interface WorkspaceProps {
  registry: RuntimeRegistry<Component>
  algorithmId: string
  executorId: string
  version?: string
  dataStore?: DataStore
  database?: ExperimentDatabase
  categoryId?: string
  loadDemos?: DemoLoader
  statusBadges?: Readonly<Partial<Record<string, '待准备' | '缺依赖'>>>
  artifactCodec?: ArtifactCodec
}
