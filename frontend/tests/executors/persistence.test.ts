import { expect, test, vi } from 'vitest'
import { encodeExperimentArtifact, decodeExperimentArtifact } from '../../src/executors/opencv/persistence'
import { loadOpenCv, type OpenCv } from '../../src/executors/opencv/runtime'
import { createDataStore } from '../../src/core/data/store'
import { angle, binary, classifiedEdges, gray, rgba, signedGradient } from '../../src/operations/opencv/definitions'

vi.mock('../../src/executors/opencv/runtime', () => ({ loadOpenCv: vi.fn() }))

class Mat {
  data: Uint8Array
  delete = vi.fn()
  constructor(readonly rows: number, readonly cols: number, private readonly cvType: number) {
    this.data = new Uint8Array(rows * cols * (cvType === 5 ? 4 : cvType === 3 ? 2 : 1))
  }
  type() { return this.cvType }
}

test('上传图像和视频帧保留输入数据与帧时间', async () => {
  for (const metadata of [{ source: 'local-file' }, { source: 'video-frame', time: 2.25 }]) {
    const original = { value: new Blob(['input'], { type: 'image/png' }), schema: rgba, metadata }
    const restored = await decodeExperimentArtifact(await encodeExperimentArtifact(original))
    expect(restored).toEqual(original)
  }
})

test('灰度、分类掩码与有符号、浮点梯度按原始字节恢复并释放活动矩阵', async () => {
  vi.mocked(loadOpenCv).mockResolvedValue({ cv: { Mat, CV_8U: 0, CV_16S: 3, CV_32F: 5 } as unknown as OpenCv })
  for (const [schema, type] of [[gray, 0], [binary, 0], [classifiedEdges, 0], [signedGradient, 3], [angle, 5]] as const) {
    const source = new Mat(1, 2, type)
    const values = type === 5 ? new Float32Array([62.123, -0.125])
      : type === 3 ? new Int16Array([-511, 769]) : new Uint8Array([127, 255])
    source.data.set(new Uint8Array(values.buffer))
    const serialized = await encodeExperimentArtifact({ value: source, schema, metadata: { width: 2, height: 1 } })
    const expected = source.data.slice()
    source.data.fill(0)
    const restored = await decodeExperimentArtifact(serialized)
    const value = restored.value as Mat
    const store = createDataStore()
    const owner = store.createOwner('node')
    const ref = store.put(owner, restored)
    expect(store.read(ref).schema).toEqual(schema)
    expect(value.data).toEqual(expected)
    expect(value.type()).toBe(type)
    expect(restored.metadata).toEqual({ width: 2, height: 1 })
    store.release(owner)
    expect(value.delete).toHaveBeenCalledOnce()
  }
})
