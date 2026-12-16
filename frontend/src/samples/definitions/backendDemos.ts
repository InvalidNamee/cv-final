import { classificationSamples } from '../../api/classification'
import { detectionSamples } from '../../api/detection'
import { segmentationSamples } from '../../api/segmentation'
import { fetchPairSample, listPairSamples } from '../../api/matching'
import { localRequest } from '../../api/local'
import type { Algorithm } from '../../core/schema/pipeline'
import type { Sample } from './samples'

export interface DemoPair {
  id: string
  label: string
  previews: readonly string[]
  load: (signal: AbortSignal) => Promise<readonly Blob[]>
}

export interface DemoCatalog {
  samples?: readonly Sample[]
  pairs?: readonly DemoPair[]
}

export type DemoLoader = (algorithm: Algorithm, signal: AbortSignal) => Promise<DemoCatalog | undefined>

export const loadMatchingDemos: DemoLoader = async (algorithm, signal) => {
  if (algorithm.sampleContract.inputs.length !== 2) return
  const pairs = (await listPairSamples(signal)).map(sample => ({
    id: sample.id, label: sample.title, previews: [sample.imageAUrl, sample.imageBUrl],
    load: (signal: AbortSignal) => fetchPairSample(sample, signal),
  }))
  return { pairs, samples: [] }
}

export const loadClassificationDemos: DemoLoader = async (_, signal) => ({ samples: await classificationSamples(signal) })

export const loadDetectionDemos: DemoLoader = async (_, signal) => ({ samples: await detectionSamples(signal) })

export const loadSegmentationDemos: DemoLoader = async (_, signal) => ({ samples: await segmentationSamples(signal) })

export async function loadDemoImage(sample: Sample, signal: AbortSignal) {
  return (await localRequest(sample.url, { signal })).blob()
}
