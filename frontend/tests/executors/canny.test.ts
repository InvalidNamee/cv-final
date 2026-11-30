import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createDataStore } from '../../src/core/data/store'
import { createRunManager } from '../../src/core/execution/runManager'
import { createParameterStore } from '../../src/core/pipeline/parameters'
import { openCvExecutor, renderImagePreview } from '../../src/executors/opencv/operations'
import { loadOpenCv, type OpenCv } from '../../src/executors/opencv/runtime'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { fakeOpenCv, imageSample } from '../fixtures/canny'

vi.mock('../../src/executors/opencv/runtime', () => ({ loadOpenCv: vi.fn() }))
let fake: ReturnType<typeof fakeOpenCv>
beforeEach(() => {
  fake = fakeOpenCv()
  vi.mocked(loadOpenCv).mockResolvedValue({ cv: fake.cv as unknown as OpenCv })
})
afterEach(() => vi.restoreAllMocks())

async function execute() {
  const plan = pipelineRegistry.resolve('canny', openCvExecutor.id)
  const store = createDataStore()
  const owner = store.createOwner('sample')
  const input = new fake.cv.Mat()
  const dataRef = store.put(owner, { value: input, schema: plan.data.get('original')!.schema, dispose: () => input.delete() })
  const sample = imageSample()
  const manager = createRunManager(pipelineRegistry, store, openCvExecutor.id, () => {})
  const run = await manager.start(plan, {
    owner, sample: { ...sample, resources: [{ ...sample.resources[0], dataRef }] },
  }, createParameterStore(plan).snapshot())
  return { store, run, manager, input }
}

test('OpenCV 适配器共用平滑产物，矩阵与 PNG 由存储持有和释放', async () => {
  const { store, run, manager, input } = await execute()
  const cv = fake.cv
  expect(run.status).toBe('succeeded')
  const [gray, smooth] = cv.GaussianBlur.mock.calls[0]
  expect(gray).toBe(cv.cvtColor.mock.calls[0][1])
  expect(cv.Sobel.mock.calls.map(call => call[0])).toEqual([smooth, smooth])
  expect(cv.Canny).toHaveBeenCalledWith(smooth, expect.any(Object), 50, 150, 3, true)

  const angle = run.dataInstances.angle
  expect(angle.schema.dtype).toBe('float32')
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => callback(new Blob(['preview'])))
  const preview = await store.preview(angle.dataRef, 'angle-image', data => renderImagePreview(data, { scale: 255 / 360 }))
  expect(store.read(preview!).schema.type).toBe('encoded-image')
  expect(store.read(angle.dataRef).schema.dtype).toBe('float32')
  expect(cv.convertScaleAbs).toHaveBeenCalledWith(expect.any(Object), expect.any(Object), 255 / 360)
  manager.clear()
  expect(() => store.read(angle.dataRef)).toThrow('引用不可用')
  for (const mat of fake.matrices.filter(mat => mat !== input)) expect(mat.delete).toHaveBeenCalledOnce()
  expect(input.delete).not.toHaveBeenCalled()
})

test('OpenCV 出错会标明操作、释放临时矩阵和已提交的产物', async () => {
  fake.cv.Canny.mockImplementationOnce(() => { throw new Error('处理失败') })
  const { run, input } = await execute()
  expect(run.status).toBe('failed')
  expect(run.error).toContain('处理失败')
  expect(run.operationStates['detect-edges']).toMatchObject({ status: 'failed', message: '处理失败' })
  expect(run.dataInstances).toEqual({})
  for (const mat of fake.matrices.filter(mat => mat !== input)) expect(mat.delete).toHaveBeenCalledOnce()
})
