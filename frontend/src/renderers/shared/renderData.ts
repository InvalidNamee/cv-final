import { computed } from 'vue'
import type { DataStore } from '../../core/data/store'
import type { DataRef } from '../../core/schema/data'
import type { RendererConfig } from '../../core/schema/presentation'

export interface DataRendererProps {
  store: DataStore
  bindings: Readonly<Record<string, DataRef | undefined>>
  config: RendererConfig
  empty?: string
}

export function useRenderData<T>(props: DataRendererProps) {
  return computed(() => props.bindings.data ? props.store.read(props.bindings.data).value as T : undefined)
}
