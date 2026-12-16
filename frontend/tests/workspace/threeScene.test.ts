import { expect, test } from 'vitest'
import * as THREE from 'three'
import { ARROW_LENGTH, cameraClipPlanes, channelPlateOffsets, computeEffectivePixelRatio, createMergeSymbolBadge, createOperationBadge, createPipelineSceneGraph, defaultCameraUp, DEFAULT_SCREEN_SCALE_X, planEdgeSegments, projectedStageWidth, setPreviewMaterial, shearRightFaceGeometry, textureFaceForGeometry, toWorldX, toWorldY } from '../../src/workspace/pipeline/threeScene'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { projectPipeline } from '../../src/core/pipeline/projection'
import { computeElkLayout, edgeHasArrowhead } from '../../src/workspace/pipeline/elkLayout'
import { RIGHT_FACE_SCREEN_SCALE } from '../../src/workspace/pipeline/tensorSizing'

test('汇聚符号面向默认相机，投影居中且位于球面外侧', () => {
  const texture = new THREE.Texture()
  const badge = createMergeSymbolBadge(texture)
  const camera = new THREE.OrthographicCamera(-200, 200, 100, -100, 1, 2000)
  const direction = new THREE.Vector3(RIGHT_FACE_SCREEN_SCALE, 0, Math.sqrt(1 - RIGHT_FACE_SCREEN_SCALE ** 2))
  camera.position.copy(direction).multiplyScalar(1000)
  camera.up.copy(defaultCameraUp())
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  const center = new THREE.Vector3().project(camera)
  const projectedBadge = badge.position.clone().project(camera)
  expect(projectedBadge.x).toBeCloseTo(center.x)
  expect(projectedBadge.y).toBeCloseTo(center.y)
  expect(badge.position.length()).toBeGreaterThan(11)
  expect(projectedBadge.z).toBeLessThan(center.z)
  const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(badge.quaternion)
  expect(normal.dot(direction)).toBeCloseTo(1)
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(badge.quaternion)
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(badge.quaternion)
  const projectedRight = badge.position.clone().add(right).project(camera)
  const projectedUp = badge.position.clone().add(up).project(camera)
  expect(projectedRight.x).toBeGreaterThan(projectedBadge.x)
  expect(projectedRight.y).toBeCloseTo(projectedBadge.y)
  expect(projectedUp.x).toBeCloseTo(projectedBadge.x)
  expect(projectedUp.y).toBeGreaterThan(projectedBadge.y)
  badge.geometry.dispose()
  badge.material.dispose()
  texture.dispose()
})

test('普通算子和汇聚贴片使用不透明材质并参与深度遮挡', () => {
  const texture = new THREE.Texture()
  for (const badge of [createOperationBadge('#4b7a78'), createMergeSymbolBadge(texture)]) {
    expect(badge.material.opacity).toBe(1)
    expect(badge.material.transparent).toBe(false)
    expect(badge.material.depthTest).toBe(true)
    expect(badge.material.depthWrite).toBe(true)
    badge.geometry.dispose()
    badge.material.dispose()
  }
  texture.dispose()
})

test('张量的通道层板在盒体内有序排布，宽张量显示更多层', () => {
  const thin = channelPlateOffsets(8)
  const wide = channelPlateOffsets(44)

  expect(thin).toHaveLength(2)
  expect(wide.length).toBeGreaterThan(thin.length)
  for (const [width, offsets] of [[8, thin], [44, wide]] as const) {
    expect(offsets[0]).toBeGreaterThan(-width / 2)
    expect(offsets.at(-1)).toBeLessThan(width / 2)
    expect(offsets.every((offset, index) => index === 0 || offset > offsets[index - 1])).toBe(true)
  }
})

test('默认相机的屏幕右向量与流程 X 轴对齐，复位采用同一方向', () => {
  const camera = new THREE.OrthographicCamera(-200, 200, 100, -100, 1, 2000)
  camera.position.set(RIGHT_FACE_SCREEN_SCALE, 0, Math.sqrt(1 - RIGHT_FACE_SCREEN_SCALE ** 2)).multiplyScalar(1000)
  camera.up.copy(defaultCameraUp())
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  const origin = new THREE.Vector3(0, 0, 0).project(camera)
  const next = new THREE.Vector3(100, 0, 0).project(camera)
  const down = new THREE.Vector3(0, -100, 0).project(camera)
  expect(next.x).toBeGreaterThan(origin.x)
  expect(Math.abs(next.y - origin.y)).toBeLessThan(1e-6)
  expect(down.y).toBeLessThan(origin.y)
  expect(Math.abs(down.x - origin.x)).toBeLessThan(1e-6)
  expect(defaultCameraUp().length()).toBeCloseTo(1)
})

test('右侧图片面横边向右上方倾斜、竖边沿屏幕 y，连线轴仍保持正交', () => {
  const camera = new THREE.OrthographicCamera(-200, 200, 100, -100, 1, 2000)
  camera.position.set(RIGHT_FACE_SCREEN_SCALE, 0, Math.sqrt(1 - RIGHT_FACE_SCREEN_SCALE ** 2)).multiplyScalar(1000)
  camera.up.copy(defaultCameraUp())
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  const geometry = shearRightFaceGeometry(new THREE.BufferGeometry().setAttribute('position',
    new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, -100, 0, -100, 0], 3)))
  const attr = geometry.getAttribute('position')
  const origin = new THREE.Vector3().fromBufferAttribute(attr, 0).project(camera)
  const imageRight = new THREE.Vector3().fromBufferAttribute(attr, 1).project(camera)
  const imageDown = new THREE.Vector3().fromBufferAttribute(attr, 2).project(camera)
  expect(imageRight.x).toBeGreaterThan(origin.x)
  expect(imageRight.y).toBeGreaterThan(origin.y)
  expect(Math.abs(imageDown.x - origin.x)).toBeLessThan(1e-6)
  expect(imageDown.y).toBeLessThan(origin.y)
  geometry.dispose()
})

test('图像、热力图和折叠预览只选右侧可见大面作为纹理面', () => {
  for (const kind of ['image-slab', 'tensor', 'kernel-plate', 'compressed-stage'] as const) {
    expect(textureFaceForGeometry(kind)).toBe('right')
  }
  for (const kind of ['hist-bars', 'points-plane', 'prism'] as const) expect(textureFaceForGeometry(kind)).toBe('right')
  expect(textureFaceForGeometry('op-sphere')).toBe('front')
  expect(textureFaceForGeometry('op-badge')).toBe('front')
})

test('图片位于内部透明切片外侧，移除后恢复原色与透明层级', () => {
  const material = new THREE.MeshBasicMaterial({ color: '#fde6b4', transparent: true, opacity: 0.68, depthWrite: false })
  const texture = new THREE.Texture()
  setPreviewMaterial(material, texture, '#fde6b4', 0.68, false)
  expect(material.map).toBe(texture)
  expect(material.opacity).toBe(1)
  expect(material.depthWrite).toBe(true)
  expect(material.color.getHexString()).toBe('ffffff')
  setPreviewMaterial(material, undefined, '#fde6b4', 0.68, false)
  expect(material.map).toBeNull()
  expect(material.opacity).toBe(0.68)
  expect(material.depthWrite).toBe(false)
  expect(material.color.getHexString()).toBe('fde6b4')
  texture.dispose()
  material.dispose()
})

test('每条指向数据产物的连线都带完整箭头，锥体尖落在目标节点边缘', async () => {
  for (const [id, backend] of [['resnet18', 'python-backend'], ['gabor-bank', 'opencv-wasm']] as const) {
    const projection = projectPipeline(pipelineRegistry.resolve(id, backend))
    const layout = await computeElkLayout(projection, new Set())
    const byKey = new Map(layout.nodes.map(node => [node.key, node]))
    for (const edge of layout.edges) {
      const points = edge.points.map(pt => new THREE.Vector3(pt.x, pt.y, 0))
      const plan = planEdgeSegments(points, edgeHasArrowhead(edge))
      if (!edgeHasArrowhead(edge)) {
        expect(plan.arrow).toBeUndefined()
        continue
      }
      expect(plan.arrow, `${id}: ${edge.id} 缺少箭头`).toBeDefined()
      expect(plan.arrow!.length).toBeCloseTo(ARROW_LENGTH)
      expect(Math.abs(plan.arrow!.tip.x - byKey.get(edge.to)!.x)).toBeLessThanOrEqual(2)
      const lastSegment = plan.segments.at(-1)!
      expect(lastSegment[1].distanceTo(plan.arrow!.tip)).toBeCloseTo(ARROW_LENGTH)
    }
  }
})

test('末段过短时缩小箭头而不是省略', () => {
  const plan = planEdgeSegments([new THREE.Vector3(0, 0, 0), new THREE.Vector3(8, 0, 0)], true)
  expect(plan.arrow).toBeDefined()
  expect(plan.arrow!.length).toBeLessThan(ARROW_LENGTH)
})

test('连续更新布局时复用已有节点组并保持几何体与材质数量不增长，释放后归零', async () => {
  const projection = projectPipeline(pipelineRegistry.resolve('resnet18', 'python-backend'))
  const baseLayout = await computeElkLayout(projection, new Set())
  const sceneGraph = createPipelineSceneGraph()
  try {
    sceneGraph.updateLayout(baseLayout, {})
    const initialStats = sceneGraph.getStats()
    expect(initialStats.nodes).toBe(baseLayout.nodes.length)
    expect(initialStats.geometries).toBeGreaterThan(0)
    expect(initialStats.materials).toBeGreaterThan(0)

    const sampleKey = baseLayout.nodes[0].key
    const initialGroup = sceneGraph.getNodeGroup(sampleKey)
    expect(initialGroup).toBeDefined()
    const initialX = initialGroup!.position.x

    for (let step = 1; step <= 10; step++) {
      const dx = step * 12
      const shiftedLayout = {
        ...baseLayout,
        nodes: baseLayout.nodes.map(node => ({ ...node, x: node.x + dx })),
        edges: baseLayout.edges.map(edge => ({
          ...edge,
          start: { x: edge.start.x + dx, y: edge.start.y },
          end: { x: edge.end.x + dx, y: edge.end.y },
          points: edge.points.map(pt => ({ x: pt.x + dx, y: pt.y })),
        })),
      }
      sceneGraph.updateLayout(shiftedLayout, {})
      expect(sceneGraph.getNodeGroup(sampleKey)).toBe(initialGroup)
      expect(sceneGraph.getNodeGroup(sampleKey)!.position.x).not.toBe(initialX)
      const stats = sceneGraph.getStats()
      expect(stats.geometries).toBe(initialStats.geometries)
      expect(stats.materials).toBe(initialStats.materials)
      expect(stats.nodes).toBe(initialStats.nodes)
    }

    sceneGraph.dispose()
    expect(sceneGraph.getStats()).toEqual({ geometries: 0, materials: 0, nodes: 0 })
    expect(sceneGraph.rootGroup.children).toHaveLength(0)
  } finally {
    sceneGraph.dispose()
  }
})

test('默认正交投影按同一 z=0 平面缩放模块框与节点宽度，消除左留白与模块重叠', async () => {
  const dir = new THREE.Vector3(RIGHT_FACE_SCREEN_SCALE, 0, DEFAULT_SCREEN_SCALE_X)
  for (const [id, backend] of [['resnet18', 'python-backend'], ['canny', 'opencv-wasm']] as const) {
    const projection = projectPipeline(pipelineRegistry.resolve(id, backend))
    const layout = await computeElkLayout(projection, new Set())
    const viewW = projectedStageWidth(layout.width)
    const viewH = Math.max(180, Math.round(layout.height))
    const camera = new THREE.OrthographicCamera(-viewW / 2, viewW / 2, viewH / 2, -viewH / 2, -2500, 4000)
    camera.position.copy(dir).multiplyScalar(900)
    camera.up.copy(defaultCameraUp())
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld()

    const v = new THREE.Vector3()
    const projectBox = (box: { x: number; y: number; width: number; height: number }) => {
      const wy = toWorldY(box.y + box.height / 2, layout)
      v.set(toWorldX(box.x + box.width / 2, layout), wy, 0).project(camera)
      const sx = (v.x * 0.5 + 0.5) * viewW
      const sy = (-v.y * 0.5 + 0.5) * viewH
      v.set(toWorldX(box.x, layout), wy, 0).project(camera)
      const sxLeft = (v.x * 0.5 + 0.5) * viewW
      v.set(toWorldX(box.x + box.width, layout), wy, 0).project(camera)
      const sxRight = (v.x * 0.5 + 0.5) * viewW
      const w = Math.max(1, Math.round(Math.abs(sxRight - sxLeft)))
      const h = Math.max(1, Math.round(box.height))
      return { x: Math.round(sx - w / 2), y: Math.round(sy - h / 2), width: w, height: h }
    }

    const pNodes = layout.nodes.map(n => ({ node: n, rect: projectBox(n) }))
    const pBoxes = layout.stageBoxes.map(b => ({ box: b, rect: projectBox(b) }))
    expect(Math.min(...pNodes.map(n => n.rect.x))).toBeLessThan(80)

    const overlaps = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) =>
      a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

    for (let i = 0; i < pBoxes.length; i++) {
      for (let j = i + 1; j < pBoxes.length; j++) {
        expect(overlaps(pBoxes[i].rect, pBoxes[j].rect), `${id}: ${pBoxes[i].box.id} vs ${pBoxes[j].box.id}`).toBe(false)
      }
      for (const { node, rect } of pNodes) {
        if (node.stageId === pBoxes[i].box.id) continue
        expect(overlaps(rect, pBoxes[i].rect), `${id}: ${node.key} vs ${pBoxes[i].box.id}`).toBe(false)
      }
    }
  }
})

test('超宽网络全展开时远近裁剪面覆盖最左与最右节点，像素比受限于硬件最大缓冲尺寸', async () => {
  const dir = new THREE.Vector3(RIGHT_FACE_SCREEN_SCALE, 0, DEFAULT_SCREEN_SCALE_X)
  for (const id of ['googlenet', 'mobilenet_v3_large', 'vit_b_16'] as const) {
    const projection = projectPipeline(pipelineRegistry.resolve(id, 'python-backend'))
    const layout = await computeElkLayout(projection, new Set())
    const viewW = projectedStageWidth(layout.width)
    const viewH = Math.max(180, Math.round(layout.height))
    const { near, far } = cameraClipPlanes(viewW)
    const camera = new THREE.OrthographicCamera(-viewW / 2, viewW / 2, viewH / 2, -viewH / 2, near, far)
    camera.position.copy(dir).multiplyScalar(900)
    camera.up.copy(defaultCameraUp())
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld()

    const halfDepth = Math.max(...layout.nodes.map(n => n.metrics.boxDepth)) / 2
    for (const node of layout.nodes) {
      const wx = toWorldX(node.x + node.width / 2, layout)
      const wy = toWorldY(node.y + node.bodyCenterY, layout)
      for (const dz of [-halfDepth, halfDepth]) {
        const ndc = new THREE.Vector3(wx, wy, dz).project(camera)
        expect(ndc.z, `${id}:${node.key}`).toBeGreaterThan(-1)
        expect(ndc.z, `${id}:${node.key}`).toBeLessThan(1)
      }
    }

    const dpr = computeEffectivePixelRatio(viewW, viewH, 2, 8192)
    expect(viewW * dpr).toBeLessThanOrEqual(8192)
    expect(viewH * dpr).toBeLessThanOrEqual(8192)
    expect(dpr).toBeGreaterThan(0.5)
  }

  expect(computeEffectivePixelRatio(1200, 320, 2, 8192)).toBe(2)
  expect(computeEffectivePixelRatio(12263, 350, 2, 8192) * 12263).toBeLessThanOrEqual(8192)
})
