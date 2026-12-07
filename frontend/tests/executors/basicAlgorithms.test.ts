/** @vitest-environment node */
import { createRequire } from 'node:module'
import type { Mat } from '@techstark/opencv-js'
import { beforeAll, expect, test, vi } from 'vitest'
import { basicExperiments } from '../../src/algorithms/basicExperiments'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { createDataStore } from '../../src/core/data/store'
import { createRunManager } from '../../src/core/execution/runManager'
import { createParameterStore } from '../../src/core/parameters/parameter-store'
import { openCvExecutor } from '../../src/executors/opencv/operations'
import { loadOpenCv, type OpenCv } from '../../src/executors/opencv/runtime'
import { imageSample } from '../fixtures/canny'

vi.mock('../../src/executors/opencv/runtime', () => ({ loadOpenCv: vi.fn() }))

let cv: OpenCv
beforeAll(async () => {
  const binding = createRequire(import.meta.url)('@techstark/opencv-js/dist/opencv.js')
  const runtime = await new Promise<{ cv: OpenCv }>(resolve => binding.then((cv: OpenCv) => resolve({ cv })))
  cv = runtime.cv
  vi.mocked(loadOpenCv).mockResolvedValue(runtime)
})

async function execute(id: string, input: Mat) {
  const plan = pipelineRegistry.resolve(id, openCvExecutor.id)
  const store = createDataStore()
  const owner = store.createOwner('sample')
  const rgba = new cv.Mat()
  cv.cvtColor(input, rgba, cv.COLOR_GRAY2RGBA)
  const dataRef = store.put(owner, {
    value: rgba, schema: plan.data.get('original')!.schema, dispose: () => rgba.delete(),
  })
  const sample = imageSample()
  const manager = createRunManager(pipelineRegistry, store, openCvExecutor.id, () => {})
  const parameters = createParameterStore(plan)
  const run = await manager.start(plan, {
    owner, sample: { ...sample, resources: [{ ...sample.resources[0], dataRef }] },
  }, parameters.snapshot())
  return {
    plan, run,
    close() { manager.clear(); store.release(owner) },
  }
}

test.each(basicExperiments.map(algorithm => [algorithm.id]))('%s 使用实际 OpenCV 完成运行', async id => {
  const input = cv.matFromArray(8, 8, cv.CV_8U, Array.from({ length: 64 }, (_, index) => (index * 37) % 256))
  try {
    const run = await execute(id, input)
    try {
      if (run.run.status !== 'succeeded') throw new Error(run.run.error)
      for (const output of run.plan.algorithm.pipeline.outputNodeIds) {
        expect(run.run.dataInstances[output], output).toBeDefined()
      }
    } finally {
      run.close()
    }
  } finally {
    input.delete()
  }
})
