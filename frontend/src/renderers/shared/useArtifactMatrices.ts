import { computed, shallowRef, watch } from 'vue'
import type { DataStore } from '../../core/data/store'
import type { DataRef } from '../../core/schema/data'
import { matrix, type NumericMatrix } from './artifactValues'

export function useArtifactMatrices(bindings: () => Readonly<Record<string, DataRef | undefined>>, store: DataStore) {
  const decoded = shallowRef<Record<string, NumericMatrix>>({})
  const refs = computed(() => Object.entries(bindings()).flatMap(([name, ref]) => ref ? [[name, store.read(ref)] as const] : []))
  watch(refs, (values, _, onCleanup) => {
    decoded.value = {}
    let active = true
    onCleanup(() => { active = false })
    for (const [name, data] of values) {
      if (!(data.value instanceof Blob)) continue
      if (typeof createImageBitmap !== 'function') continue
      void createImageBitmap(data.value).then(bitmap => {
        try {
          if (!active) return
          const canvas = document.createElement('canvas')
          canvas.width = bitmap.width
          canvas.height = bitmap.height
          const context = canvas.getContext('2d')
          if (!context) return
          context.drawImage(bitmap, 0, 0)
          const rgba = context.getImageData(0, 0, bitmap.width, bitmap.height)
          decoded.value = { ...decoded.value, [name]: { rows: bitmap.height, cols: bitmap.width, channels: 4, values: rgba.data } }
        } finally {
          bitmap.close()
        }
      }).catch(() => {})
    }
  }, { immediate: true })
  return computed(() => Object.fromEntries(refs.value.map(([name, data]) => [name, matrix(data) ?? decoded.value[name]])))
}
