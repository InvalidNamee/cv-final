const storeName = 'records'

export function createExperimentDatabase(name = 'cv-experiments', factory = globalThis.indexedDB) {
  let connection: Promise<IDBDatabase> | undefined

  function open() {
    return connection ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(name, 1)
      request.onupgradeneeded = () => request.result.createObjectStore(storeName)
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        request.result.onversionchange = () => {
          request.result.close()
          connection = undefined
        }
        resolve(request.result)
      }
    }).catch(error => {
      connection = undefined
      throw error
    })
  }

  async function read<T>(query: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await open()
    return new Promise((resolve, reject) => {
      const request = query(db.transaction(storeName).objectStore(storeName))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  }

  async function atomic<T>(action: (store: IDBObjectStore) => T, signal?: AbortSignal): Promise<T> {
    const db = await open()
    signal?.throwIfAborted()
    return new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite')
      const abort = () => transaction.abort()
      let failure: unknown
      let result: T
      signal?.addEventListener('abort', abort, { once: true })
      transaction.oncomplete = () => {
        signal?.removeEventListener('abort', abort)
        resolve(result)
      }
      transaction.onabort = () => {
        signal?.removeEventListener('abort', abort)
        reject(failure ?? signal?.reason ?? transaction.error ?? new Error('无法保存实验记录'))
      }
      try {
        result = action(transaction.objectStore(storeName))
      } catch (error) {
        failure = error
        abort()
      }
    })
  }

  function mutate(entries: readonly (readonly [string, unknown])[], deletes: readonly string[] = [], signal?: AbortSignal) {
    return atomic(records => {
      for (const key of deletes) records.delete(key)
      for (const [key, data] of entries) records.put(data, key)
    }, signal)
  }

  async function entries<T>(prefix: string) {
    const db = await open()
    return new Promise<[string, T][]>((resolve, reject) => {
      const result: [string, T][] = []
      const transaction = db.transaction(storeName)
      const request = transaction.objectStore(storeName).openCursor(IDBKeyRange.bound(prefix, prefix + '\uffff'))
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const cursor = request.result
        if (!cursor) return
        result.push([String(cursor.key), cursor.value as T])
        cursor.continue()
      }
      transaction.oncomplete = () => resolve(result)
      transaction.onabort = () => reject(transaction.error)
    })
  }

  return {
    name,
    read: <T>(key: string) => read<T | undefined>(store => store.get(key)),
    list: <T>(prefix: string) => read<T[]>(store => store.getAll(IDBKeyRange.bound(prefix, prefix + '\uffff'))),
    atomic, mutate, entries,
    write: (entries: readonly (readonly [string, unknown])[], signal?: AbortSignal) => mutate(entries, [], signal),
    async close() {
      const opened = connection
      connection = undefined
      const database = await opened
      database?.close()
    },
  }
}

export type ExperimentDatabase = ReturnType<typeof createExperimentDatabase>
