import type { RuntimeValue } from '../execution/contracts'
import type { DataRef, DataSchema } from '../schema/data'

interface Owner {
  refs: Set<string>
  holds: number
  retired: boolean
}

interface Entry {
  owner: string
  ref: DataRef
  data: RuntimeValue
  previews: Map<string, Promise<DataRef | undefined>>
}

export interface PreviewValue {
  blob: Blob
  schema: DataSchema
  metadata?: Readonly<Record<string, unknown>>
}

export function createDataStore(urls: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'> = URL) {
  const owners = new Map<string, Owner>()
  const entries = new Map<string, Entry>()
  let sequence = 0

  function createOwner(label: string) {
    const id = label + ':' + ++sequence
    owners.set(id, { refs: new Set(), holds: 0, retired: false })
    return id
  }

  function active(owner: string) {
    const scope = owners.get(owner)
    if (!scope || scope.retired) throw new Error('data/' + owner + '：资源范围已关闭')
    return scope
  }

  function entry(ref: DataRef) {
    const stored = entries.get(ref.id)
    if (!stored || stored.ref.locator !== ref.locator || stored.ref.storage !== ref.storage) {
      throw new Error('data/' + ref.id + '：引用不可用')
    }
    return stored
  }

  function put(owner: string, data: RuntimeValue, url?: string): DataRef {
    const scope = active(owner)
    const id = owner + ':' + ++sequence
    const ref = Object.freeze({ id, storage: url ? 'object-url' : 'memory', locator: url ?? id } as const)
    entries.set(id, { owner, ref, data, previews: new Map() })
    scope.refs.add(id)
    return ref
  }

  function clean(owner: string, scope: Owner) {
    if (!scope.retired || scope.holds !== 0) return
    owners.delete(owner)
    const retired = [...scope.refs].flatMap(id => {
      const stored = entries.get(id)
      entries.delete(id)
      return stored ? [stored] : []
    })
    for (const item of retired) item.data.dispose?.()
  }

  function release(owner: string) {
    const scope = owners.get(owner)
    if (!scope) return
    scope.retired = true
    clean(owner, scope)
  }

  function hold(owner: string) {
    const scope = active(owner)
    scope.holds++
    let released = false
    return () => {
      if (released) return
      released = true
      scope.holds--
      clean(owner, scope)
    }
  }

  function preview(ref: DataRef, variant: string, create: (data: RuntimeValue) => PreviewValue | Promise<PreviewValue>) {
    const stored = entry(ref)
    const scope = active(stored.owner)
    const existing = stored.previews.get(variant)
    if (existing) return existing

    const done = hold(stored.owner)
    const pending = Promise.resolve().then(async () => {
      const result = await create(stored.data)
      if (scope.retired) return undefined
      const url = urls.createObjectURL(result.blob)
      return put(stored.owner, {
        value: result.blob, schema: result.schema, metadata: result.metadata,
        dispose: () => urls.revokeObjectURL(url),
      }, url)
    }).catch(cause => {
      stored.previews.delete(variant)
      throw cause
    }).finally(done)
    stored.previews.set(variant, pending)
    return pending
  }

  return { createOwner, put, read: (ref: DataRef) => entry(ref).data, preview, hold, release }
}

export type DataStore = ReturnType<typeof createDataStore>
