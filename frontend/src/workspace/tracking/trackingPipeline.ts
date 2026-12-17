import type { DetectorId, TrackerId, TrackingFrameResult } from '../../api/tracking'
import { projectPipeline, type DisplayOperation, type PipelineProjection } from '../../core/pipeline/projection'
import type { DataNode, Stage, StageStep } from '../../core/schema/pipeline'
import type { TrackingArchId } from './TrackingSidebar.vue'
import { controlOwner, controlOwnerForArch, explanations, TRACKING_PARAM_DOCS } from './trackingExplanation'

function createBuilder(ownerLookup: (key: string) => string | undefined) {
  const data = new Map<string, DataNode>()
  const sequence: DisplayOperation[] = []
  const steps: StageStep[] = []
  const stages: Stage[] = []

  function addData(id: string, label: string) {
    const image = ['frame', 'image', 'luma'].includes(id)
    const tensor = ['c3', 'c4', 'c5', 'pyramid', 'cls', 'obj', 'bbox', 'kps'].includes(id)
    data.set(id, {
      id,
      label,
      schema: { type: image ? 'image' : tensor ? 'tensor' : 'table' },
      visual: { role: image ? 'input' : tensor ? 'conv' : 'artifact' },
      defaultRenderer: 'image',
      renderers: [{ rendererId: 'image', source: 'actual', label: '示例静图' }],
    })
  }

  function ports(ids: string[]) {
    return new Map(ids.map(id => [id, data.get(id)!]))
  }

  function op(id: keyof typeof explanations, label: string, inputs: string[], outputs: Record<string, string>) {
    const explanation = explanations[id]
    const docs = TRACKING_PARAM_DOCS.filter(doc => ownerLookup(doc.key) === id)
    const description = [explanation.description, ...docs.map(doc => `${doc.label} (${doc.key}) · ${doc.description}`)].join('\n')
    for (const [key, name] of Object.entries(outputs)) addData(key, name)
    const dataNodeIds = Object.keys(outputs)
    steps.push({ id, label, operationNodeId: id, dataNodeIds })
    sequence.push({
      node: { id, operationId: id, label },
      definition: { label, presentation: { ...explanation, description } },
      inputs: ports(inputs),
      outputs: ports(dataNodeIds),
    })
  }

  // 阶段边界由公共投影根据真实连线推导。
  function stage(id: string, name: string, build: () => void) {
    const start = steps.length
    build()
    const members = steps.slice(start)
    stages.push({
      id,
      name,
      collapsible: true,
      children: [],
      steps: members,
      operationNodeIds: members.map(step => step.id),
      inputNodeIds: [],
      outputNodeIds: [],
      dataNodeIds: [],
    })
  }

  function appendDetector(detector: DetectorId) {
    addData('frame', '视频帧')
    op('sample', '采样与解码', ['frame'], { image: 'BGR 图像' })
    if (detector === 'yunet') {
      stage('features', 'YuNet 多尺度特征', () => {
        op('backbone', 'ConvStem 与骨干', ['image'], { c3: 'C3 · /8', c4: 'C4 · /16', c5: 'C5 · /32' })
        op('fpn', 'Tiny FPN', ['c3', 'c4', 'c5'], { pyramid: 'P3 / P4 / P5' })
      })
      stage('detection', '预测与解码', () => {
        op('heads', '多尺度预测头', ['pyramid'], { cls: '分类 cls ×3', obj: '目标 obj ×3', bbox: '框 bbox ×3', kps: '关键点 kps ×3' })
        op('decode', '解码与 NMS', ['cls', 'obj', 'bbox', 'kps'], { detections: '人脸框与五点' })
      })
    } else {
      stage('features', 'Haar 矩形特征', () => {
        op('gray', '灰度与均衡化', ['image'], { luma: '均衡灰度图' })
        op('integral', '积分图求和', ['luma'], { sums: '矩形区域和' })
      })
      stage('detection', '窗口筛选', () => {
        op('scan', '多尺度滑窗', ['sums'], { windows: '候选窗口' })
        op('cascade', '级联早退', ['windows'], { accepted: '通过的窗口' })
        op('merge', '合并与评分', ['accepted'], { detections: '人脸框与分数' })
      })
    }
  }

  function appendTracker(tracker: TrackerId, bypass: boolean) {
    const byte = tracker === 'bytetrack'
    addData('history', '上一帧轨迹')
    stage('association', byte ? 'ByteTrack 双阶段关联' : 'SORT 单阶段关联', () => {
      op('predict', 'Kalman 预测', ['history'], { predicted: '预测框' })
      op('match', '高分 IoU 关联', ['detections', 'predicted'], byte ? { first: '首轮结果与低分框' } : { matches: '关联结果' })
      if (byte) op('rescue', '低分补配', ['first'], { matches: '两轮关联结果' })
      op('manage', '轨迹管理', bypass ? ['matches', 'predicted'] : ['matches'], { retained: '保留轨迹' })
    })
  }

  function finalize(inputNodeIds: string[], outputNodeIds: string[]): PipelineProjection {
    return projectPipeline({
      data,
      steps,
      sequence,
      operations: new Map(sequence.map(item => [item.node.id, item])),
      algorithm: { pipeline: { inputNodeIds, outputNodeIds, stages } },
    })
  }

  return { addData, op, appendDetector, appendTracker, finalize }
}

export function architectureProjection(arch: TrackingArchId, bypass: boolean): PipelineProjection {
  const b = createBuilder(key => controlOwnerForArch(arch, key))
  if (arch === 'yunet' || arch === 'haar') {
    b.appendDetector(arch)
    return b.finalize(['frame'], ['detections'])
  }
  b.addData('detections', '人脸检测框')
  b.appendTracker(arch, bypass)
  return b.finalize(['detections', 'history'], ['retained'])
}

export function trackingProjection(detector: DetectorId, tracker: TrackerId, bypass: boolean): PipelineProjection {
  const b = createBuilder(key => controlOwner[key])
  b.appendDetector(detector)
  b.appendTracker(tracker, bypass)
  b.op('overlay', '叠加与显示', ['retained'], { tracks: '实时轨迹' })
  return b.finalize(['frame', 'history'], ['tracks'])
}

export function trackingLabels(plan: PipelineProjection, frame?: TrackingFrameResult) {
  const labels: Record<string, string> = {
    frame: '视频输入',
    detections: '输入检测框',
    history: '历史状态',
  }
  for (const op of plan.graph) {
    const skipped = frame?.predictedOnly && !['sample', 'predict', 'manage', 'overlay'].includes(op.id)
    labels[op.id] = !frame ? '示例演算' : skipped ? '已跳过' : frame.predictedOnly ? '纯预测' : '检测帧'
    for (const { data } of op.outputs) labels[data.id] = labels[op.id]
  }
  return labels
}
