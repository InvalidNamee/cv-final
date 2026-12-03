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

  async function write(entries: readonly (readonly [string, unknown])[], signal?: AbortSignal) {
    const db = await open()
    signal?.throwIfAborted()
    return new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite')
      const abort = () => transaction.abort()
      let failure: unknown
      signal?.addEventListener('abort', abort, { once: true })
      transaction.oncomplete = () => {
        signal?.removeEventListener('abort', abort)
        resolve()
      }
      transaction.onabort = () => {
        signal?.removeEventListener('abort', abort)
        reject(failure ?? signal?.reason ?? transaction.error ?? new Error('无法保存实验记录'))
      }
      try {
        const records = transaction.objectStore(storeName)
        for (const [key, data] of entries) records.put(data, key)
      } catch (error) {
        failure = error
        abort()
      }
    })
  }

  return {
    read: <T>(key: string) => read<T | undefined>(store => store.get(key)),
    list: <T>(prefix: string) => read<T[]>(store => store.getAll(IDBKeyRange.bound(prefix, prefix + '\uffff'))),
    write,
    async close() {
      const opened = connection
      connection = undefined
      const database = await opened
      database?.close()
    },
  }
}

export type ExperimentDatabase = ReturnType<typeof createExperimentDatabase>
