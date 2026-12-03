import type { Component } from 'vue'
import { vi } from 'vitest'
import { canny } from '../../src/algorithms/edge-detection/canny'
import { pipelineRegistrations } from '../../src/app/pipelineRegistry'
import type { OperationImplementation } from '../../src/core/execution/contracts'
import { createPipelineRegistry } from '../../src/core/pipeline/registry'
import type { Algorithm } from '../../src/core/schema/pipeline'
import type { Sample } from '../../src/core/schema/sample'

export function imageSample(): Sample {
  return {
    id: 'image-sample', name: '图像', tags: [], relations: [], metadata: {},
    resources: [{
      id: 'file-1', role: 'image', type: 'image', metadata: {},
      dataRef: { id: 'image', storage: 'object-url', locator: 'blob:image' },
    }],
  }
}

export function testCannyRegistry(algorithm: Algorithm = canny, implementation?: OperationImplementation['invoke']) {
  return createPipelineRegistry<Component>({
    ...pipelineRegistrations,
    algorithms: [algorithm],
    executors: pipelineRegistrations.executors.map(executor => ({
      ...executor,
      implementations: executor.implementations.map(entry => ({
        ...entry,
        invoke: implementation ?? (call => Object.fromEntries([...call.outputs].map(([port, node]) =>
          [port, { schema: node.schema, value: new Blob([port], { type: 'image/png' }) }]))),
      })),
    })),
  })
}

export function fakeOpenCv() {
  const matrices: FakeMat[] = []
  class FakeMat {
    rows = 3
    cols = 4
    delete = vi.fn()
    convertTo = vi.fn()
    clone = () => new FakeMat()
    constructor() { matrices.push(this) }
  }
  return {
    matrices,
    cv: {
      Mat: FakeMat, Size: class { constructor(readonly width: number, readonly height: number) {} },
      COLOR_RGBA2GRAY: 11, CV_32F: 5, matFromImageData: vi.fn(() => new FakeMat()),
      cvtColor: vi.fn(), GaussianBlur: vi.fn(), Sobel: vi.fn(), cartToPolar: vi.fn(),
      Canny: vi.fn(), convertScaleAbs: vi.fn(), imshow: vi.fn(),
    },
  }
}
