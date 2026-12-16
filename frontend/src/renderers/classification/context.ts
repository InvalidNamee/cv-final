import type { InjectionKey, ShallowRef } from 'vue'
import type { GradCam } from '../../api/classification'

export const classificationActions: InjectionKey<{
  referenceCam: ShallowRef<GradCam | undefined>
  selectTarget: (index: number) => void
}> = Symbol('classificationActions')
