import { inject, provide, reactive, type InjectionKey } from 'vue'

export interface PixelPosition { x: number; y: number }
interface ArtifactSelection {
  pixel?: PixelPosition
  gray: number
  outputGray?: number
  window?: number
}
const key: InjectionKey<ArtifactSelection> = Symbol('artifact-selection')

export function provideArtifactSelection() {
  const selection = reactive<ArtifactSelection>({ gray: 0 })
  provide(key, selection)
  return selection
}

export function useArtifactSelection() {
  return inject(key, () => reactive<ArtifactSelection>({ gray: 0 }), true)
}
