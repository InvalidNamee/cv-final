import { computed, getCurrentInstance } from 'vue'
import { useRoute, useRouter } from 'vue-router'

/**
 * Resolve and push per-algorithm URL parameters while remaining a safe no-op
 * when a page component is mounted in isolation without Vue Router.
 */
export function useAlgorithmRoute(
  routeName: string,
  validIds: readonly string[],
) {
  const hasRouter = Boolean(getCurrentInstance()?.appContext.config.globalProperties.$router)
  const route = hasRouter ? useRoute() : undefined
  const router = hasRouter ? useRouter() : undefined

  const algorithmId = computed(() => {
    const raw = route?.params.algorithmId
    const param = Array.isArray(raw) ? raw[0] : raw
    return typeof param === 'string' && validIds.includes(param) ? param : validIds[0]
  })

  function selectAlgorithm(nextId: string) {
    if (!router || nextId === algorithmId.value || !validIds.includes(nextId)) return
    void router.push({ name: routeName, params: { algorithmId: nextId } })
  }

  return { algorithmId, selectAlgorithm }
}
