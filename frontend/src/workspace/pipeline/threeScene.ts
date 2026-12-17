import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { edgeHasArrowhead, FLOW_LINE_COLOR, operationBridge, type GraphSceneLayout, type Point, type SceneEdge, type SceneNode } from './elkLayout'
import { DEFAULT_SCREEN_SCALE_X, RIGHT_FACE_SCREEN_SCALE, RIGHT_FACE_SHEAR, type GeometryKind } from './tensorSizing'
export { DEFAULT_SCREEN_SCALE_X } from './tensorSizing'

export type NodeTextureSource = HTMLImageElement | HTMLCanvasElement

export interface ProjectedAnchor {
  key: string
  x: number
  y: number
  width: number
  height: number
}

export const PATH_ACCENT = '#2563eb'

export interface ThreeSceneState {
  highlightedPath?: ReadonlySet<string>
  selected?: string
  cursor?: string
  runningIds?: ReadonlySet<string>
  reducedMotion?: boolean
  textures?: ReadonlyMap<string, NodeTextureSource>
}

export interface ThreeSceneCallbacks {
  onSelect?: (id: string) => void
  onToggleStage?: (stageId: string) => void
  onProjectionUpdate?: (anchors: ReadonlyMap<string, ProjectedAnchor>) => void
}

export interface ThreePipelineScene {
  readonly webglAvailable: boolean
  updateLayout(layout: GraphSceneLayout, state: ThreeSceneState): void
  updateState(state: ThreeSceneState): void
  setInteractive(enabled: boolean): void
  resetCamera(): void
  resize(width: number, height: number): void
  getProjectedAnchors(): ReadonlyMap<string, ProjectedAnchor>
  dispose(): void
}

const DEFAULT_CAMERA_DIR = new THREE.Vector3(
  RIGHT_FACE_SCREEN_SCALE,
  0,
  DEFAULT_SCREEN_SCALE_X,
)
const CAMERA_DISTANCE = 900

export function shearRightFaceGeometry<T extends THREE.BufferGeometry>(geometry: T): T {
  const shear = new THREE.Matrix4().set(
    1, 0, 0, 0,
    0, 1, -RIGHT_FACE_SHEAR, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  )
  geometry.applyMatrix4(shear)
  return geometry
}

export function projectedStageWidth(layoutWidth: number): number {
  return Math.max(240, Math.round(layoutWidth * DEFAULT_SCREEN_SCALE_X) + 24)
}

export function cameraClipPlanes(viewWidth: number): { near: number; far: number } {
  const halfWorldX = viewWidth / (2 * DEFAULT_SCREEN_SCALE_X)
  const depthReach = Math.ceil(halfWorldX * RIGHT_FACE_SCREEN_SCALE) + 1200
  return {
    near: Math.min(-2500, CAMERA_DISTANCE - depthReach),
    far: Math.max(4000, CAMERA_DISTANCE + depthReach),
  }
}

export function computeEffectivePixelRatio(
  viewWidth: number,
  viewHeight: number,
  devicePixelRatio: number,
  maxBackingDim: number,
): number {
  const base = Math.min(Math.max(1, devicePixelRatio || 1), 2)
  const safeMax = Math.max(256, maxBackingDim)
  const widthLimit = safeMax / Math.max(1, viewWidth)
  const heightLimit = safeMax / Math.max(1, viewHeight)
  const areaLimit = Math.sqrt(2_500_000 / Math.max(1, viewWidth * viewHeight))
  return Math.min(widthLimit, heightLimit, Math.max(0.5, Math.min(base, areaLimit)))
}

export function defaultCameraUp(): THREE.Vector3 {
  const screenRight = new THREE.Vector3(1, 0, 0).addScaledVector(DEFAULT_CAMERA_DIR, -DEFAULT_CAMERA_DIR.x).normalize()
  return new THREE.Vector3().crossVectors(DEFAULT_CAMERA_DIR, screenRight).normalize()
}

export function createMergeSymbolBadge(texture: THREE.Texture): THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial> {
  const badge = new THREE.Mesh(
    new THREE.CircleGeometry(8.5, 24),
    new THREE.MeshBasicMaterial({ map: texture, transparent: false, opacity: 1 }),
  )
  badge.position.copy(DEFAULT_CAMERA_DIR).multiplyScalar(11.3)
  badge.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), DEFAULT_CAMERA_DIR)
  return badge
}

export function createOperationBadge(color: string): THREE.Mesh<THREE.CylinderGeometry, THREE.MeshLambertMaterial> {
  const geometry = new THREE.CylinderGeometry(10, 10, 8, 6)
  geometry.rotateX(Math.PI / 2)
  return new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color, transparent: false, opacity: 1 }))
}

export function textureFaceForGeometry(kind: GeometryKind): 'right' | 'front' {
  return kind === 'op-badge' || kind === 'op-sphere' ? 'front' : 'right'
}

export function setPreviewMaterial(
  material: THREE.MeshBasicMaterial,
  texture: THREE.Texture | undefined,
  fill: string,
  fallbackOpacity: number,
  fallbackDepthWrite = true,
) {
  if (material.map === (texture ?? null)) return
  material.map = texture ?? null
  material.color.set(texture ? '#ffffff' : fill)
  material.opacity = texture ? 1 : fallbackOpacity
  material.depthWrite = texture ? true : fallbackDepthWrite
  material.needsUpdate = true
}

export function channelPlateOffsets(width: number): number[] {
  const count = Math.max(2, Math.min(5, Math.round(width / 6)))
  return Array.from({ length: count }, (_, i) =>
    -width / 2 + 1.5 + (i / (count - 1)) * (width - 3))
}

function probeWebGL(canvas: HTMLCanvasElement): boolean {
  try {
    if (typeof window === 'undefined' || /jsdom/i.test(window.navigator?.userAgent ?? '')) return false
    const ctx = canvas.getContext('webgl2', { alpha: true, antialias: true })
      ?? canvas.getContext('webgl', { alpha: true, antialias: true })
    return Boolean(ctx)
  } catch {
    return false
  }
}

function makeSymbolTexture(symbol: string, bgColor: string, fgColor: string): THREE.CanvasTexture | undefined {
  if (typeof document === 'undefined') return undefined
  const canvas = document.createElement('canvas')
  canvas.width = 96
  canvas.height = 96
  const ctx = canvas.getContext('2d')
  if (!ctx) return undefined
  ctx.fillStyle = bgColor
  ctx.fillRect(0, 0, 96, 96)
  ctx.fillStyle = fgColor
  ctx.font = 'bold 54px system-ui, -apple-system, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(symbol, 48, 50)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

function createNoopScene(callbacks: ThreeSceneCallbacks): ThreePipelineScene {
  let anchors = new Map<string, ProjectedAnchor>()
  return {
    webglAvailable: false,
    updateLayout(layout) {
      const next = new Map<string, ProjectedAnchor>()
      for (const n of layout.nodes) {
        next.set(n.key, { key: n.key, x: n.x, y: n.y, width: n.width, height: n.height })
      }
      for (const b of layout.stageBoxes) {
        next.set('box:' + b.id, { key: 'box:' + b.id, x: b.x, y: b.y, width: b.width, height: b.height })
      }
      anchors = next
      callbacks.onProjectionUpdate?.(anchors)
    },
    updateState() {},
    setInteractive() {},
    resetCamera() {},
    resize() {},
    getProjectedAnchors: () => anchors,
    dispose() {},
  }
}

export const ARROW_LENGTH = 11
const ARROW_RADIUS = 4.2

/**
 * 把连线拆成线段与箭头锥体：末段回缩一个箭头长度，锥体尖落在连线端点上。
 * 末段太短时缩小锥体，保证箭头始终绘制。
 */
export function planEdgeSegments<T extends { x: number; y: number; z: number; clone(): T; addScaledVector(v: T, s: number): T; sub(v: T): T; length(): number; normalize(): T }>(
  points: readonly T[],
  withArrow: boolean,
): { segments: Array<[T, T]>; arrow?: { tip: T; dir: T; length: number } } {
  const segments: Array<[T, T]> = []
  let arrow: { tip: T; dir: T; length: number } | undefined
  for (let i = 1; i < points.length; i++) {
    const p0 = points[i - 1]
    const p1 = points[i]
    if (i === points.length - 1 && withArrow) {
      const diff = p1.clone().sub(p0)
      const segLen = diff.length()
      const dir = diff.normalize()
      const length = Math.min(ARROW_LENGTH, segLen * 0.6)
      segments.push([p0, p1.clone().addScaledVector(dir, -length)])
      arrow = { tip: p1, dir, length }
    } else {
      segments.push([p0, p1])
    }
  }
  return { segments, arrow }
}

interface OpacityTrackedMaterial {
  material: THREE.Material & { opacity: number; transparent: boolean }
  baseOpacity: number
  baseTransparent: boolean
  isFront?: boolean
}

interface NodeMeshEntry {
  node: SceneNode
  shapeSignature: string
  group: THREE.Group
  frontMaterials: THREE.MeshBasicMaterial[]
  opacityMaterials: OpacityTrackedMaterial[]
  geometries: Set<THREE.BufferGeometry>
  materials: Set<THREE.Material>
  highlightEdge?: THREE.LineSegments
  highlightMat?: THREE.LineBasicMaterial
}

export interface SceneGraphStats {
  geometries: number
  materials: number
  nodes: number
}

export interface PipelineSceneGraph {
  readonly rootGroup: THREE.Group
  readonly edgeGroup: THREE.Group
  readonly textureCache: Map<NodeTextureSource, THREE.Texture>
  updateLayout(layout: GraphSceneLayout, state?: ThreeSceneState): void
  syncState(state: ThreeSceneState): { pulseOn: boolean }
  getNodeGroup(key: string): THREE.Group | undefined
  getNodeMeshes(): ReadonlyMap<string, NodeMeshEntry>
  getStats(): SceneGraphStats
  dispose(): void
}

export function toWorldX(lx: number, layout: GraphSceneLayout): number {
  return lx - layout.width / 2
}

export function toWorldY(ly: number, layout: GraphSceneLayout): number {
  return -(ly - layout.height / 2)
}

function nodeShapeSignature(node: SceneNode): string {
  const { boxWidth, boxHeight, boxDepth, style } = node.metrics
  const compressed = node.compressed
    ? `|${node.compressed.slices.length}:${node.compressed.boxWidth}x${node.compressed.boxHeight}x${node.compressed.boxDepth}`
    : ''
  return `${node.kind}|${boxWidth}x${boxHeight}x${boxDepth}|${style.geometryKind}|${style.fill}|${style.border}|${style.stripe ?? ''}|${style.role ?? ''}|${node.color ?? ''}${compressed}`
}

export function createPipelineSceneGraph(): PipelineSceneGraph {
  const rootGroup = new THREE.Group()
  const edgeGroup = new THREE.Group()
  rootGroup.add(edgeGroup)

  const nodeVisualMeshes = new Map<string, NodeMeshEntry>()
  const textureCache = new Map<NodeTextureSource, THREE.Texture>()
  const symbolTextures = {
    add: makeSymbolTexture('+', '#4ade80', '#064e3b'),
    concat: makeSymbolTexture('‖', '#4ade80', '#064e3b'),
  }

  let unitCylinderGeom: THREE.CylinderGeometry | undefined = new THREE.CylinderGeometry(1, 1, 1, 6)
  let unitConeGeom: THREE.ConeGeometry | undefined = new THREE.ConeGeometry(1, 1, 10)
  let unitSphereGeom: THREE.SphereGeometry | undefined = new THREE.SphereGeometry(11, 20, 14)
  let unitOpBadgeGeom: THREE.CylinderGeometry | undefined = new THREE.CylinderGeometry(10, 10, 8, 6)
  unitOpBadgeGeom.rotateX(Math.PI / 2)
  let unitOpBadgeEdgeGeom: THREE.EdgesGeometry | undefined = new THREE.EdgesGeometry(unitOpBadgeGeom)
  let unitMergeBadgeGeom: THREE.CircleGeometry | undefined = new THREE.CircleGeometry(8.5, 24)
  const edgeMaterials = new Map<string, THREE.MeshBasicMaterial>()
  const arrowMaterials = new Map<string, THREE.MeshBasicMaterial>()
  const segmentPool: THREE.Mesh[] = []
  const pathMeshes: { mesh: THREE.Mesh; from: string; to: string; base: THREE.Material | THREE.Material[]; arrow: boolean }[] = []
  let highlightedPath: ReadonlySet<string> | undefined
  const arrowPool: THREE.Mesh[] = []
  let segCursor = 0
  let arrowCursor = 0
  let disposed = false

  function getOrCreateThreeTexture(source: NodeTextureSource): THREE.Texture {
    const existing = textureCache.get(source)
    if (existing) {
      existing.needsUpdate = true
      return existing
    }
    const tex = new THREE.Texture(source)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.minFilter = THREE.LinearFilter
    tex.magFilter = THREE.LinearFilter
    tex.needsUpdate = true
    textureCache.set(source, tex)
    return tex
  }

  function getEdgeMaterial(color: string): THREE.MeshBasicMaterial {
    let mat = edgeMaterials.get(color)
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.88 })
      edgeMaterials.set(color, mat)
    }
    return mat
  }

  function getArrowMaterial(color: string): THREE.MeshBasicMaterial {
    let mat = arrowMaterials.get(color)
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({ color })
      arrowMaterials.set(color, mat)
    }
    return mat
  }

  function disposeEntry(entry: NodeMeshEntry) {
    rootGroup.remove(entry.group)
    for (const geom of entry.geometries) geom.dispose()
    for (const mat of entry.materials) mat.dispose()
    entry.geometries.clear()
    entry.materials.clear()
  }

  function buildNodeEntry(node: SceneNode, layout: GraphSceneLayout): NodeMeshEntry {
    const group = new THREE.Group()
    group.position.set(
      toWorldX(node.x + node.width / 2, layout),
      toWorldY(node.y + node.bodyCenterY, layout),
      0,
    )
    group.userData = { nodeKey: node.key, nodeId: node.id, kind: node.kind }

    const geometries = new Set<THREE.BufferGeometry>()
    const materials = new Set<THREE.Material>()
    const frontMaterials: THREE.MeshBasicMaterial[] = []
    const opacityMaterials: OpacityTrackedMaterial[] = []

    const trackGeom = <T extends THREE.BufferGeometry>(g: T): T => {
      geometries.add(g)
      return g
    }
    const trackMat = <T extends THREE.Material & { opacity: number; transparent: boolean }>(
      m: T,
      isFront = false,
    ): T => {
      materials.add(m)
      opacityMaterials.push({
        material: m,
        baseOpacity: m.opacity,
        baseTransparent: m.transparent,
        isFront,
      })
      return m
    }

    const buildTensorBox = (
      w: number,
      h: number,
      d: number,
      fill: string,
      border: string,
      stripe?: string,
      opacity = 0.84,
      layered = false,
    ): { boxGroup: THREE.Group; faceMats: THREE.MeshBasicMaterial[] } => {
      const boxGroup = new THREE.Group()
      const geom = trackGeom(shearRightFaceGeometry(new THREE.BoxGeometry(w, h, d)))
      const bodyMat = trackMat(new THREE.MeshLambertMaterial({
        color: fill,
        transparent: layered || opacity < 1,
        opacity: layered ? 0.34 : opacity,
        depthWrite: !layered,
      }))
      const frontMat = trackMat(new THREE.MeshBasicMaterial({
        color: fill,
        transparent: true,
        opacity: layered ? 0.35 : Math.min(0.95, opacity + 0.08),
        depthWrite: !layered,
      }))
      const rightMat = trackMat(new THREE.MeshBasicMaterial({
        color: fill,
        transparent: true,
        opacity: layered ? 0.68 : Math.min(0.95, opacity + 0.08),
        depthWrite: !layered,
      }), true)
      const mesh = new THREE.Mesh(geom, [rightMat, bodyMat, bodyMat, bodyMat, frontMat, bodyMat])
      boxGroup.add(mesh)

      if (layered) {
        const plateGeom = trackGeom(new THREE.PlaneGeometry(d * 0.94, h * 0.94))
        plateGeom.rotateY(Math.PI / 2)
        shearRightFaceGeometry(plateGeom)
        const plateMat = trackMat(new THREE.MeshLambertMaterial({
          color: stripe ?? fill,
          transparent: true,
          opacity: stripe ? 0.6 : 0.46,
          side: THREE.DoubleSide,
          depthWrite: false,
        }))
        const outlineGeom = trackGeom(new THREE.EdgesGeometry(plateGeom))
        const outlineMat = trackMat(new THREE.LineBasicMaterial({ color: border, transparent: true, opacity: 0.64, depthWrite: false }))
        for (const [i, x] of channelPlateOffsets(w).entries()) {
          const plate = new THREE.Mesh(plateGeom, plateMat)
          const outline = new THREE.LineSegments(outlineGeom, outlineMat)
          plate.position.x = x
          outline.position.x = x + 0.12
          plate.renderOrder = i + 1
          outline.renderOrder = i + 1
          boxGroup.add(plate, outline)
        }
      }

      const edgeGeom = trackGeom(new THREE.EdgesGeometry(geom))
      const edgeMat = trackMat(new THREE.LineBasicMaterial({ color: border, transparent: true, opacity: 0.85 }))
      boxGroup.add(new THREE.LineSegments(edgeGeom, edgeMat))

      return { boxGroup, faceMats: [rightMat] }
    }

    const { boxWidth: w, boxHeight: h, boxDepth: d, style } = node.metrics

    if (node.kind === 'stage' && node.compressed) {
      const slices = node.compressed.slices
      const gap = 2
      let cursorX = -node.compressed.boxWidth / 2
      for (const slice of slices) {
        const { boxGroup } = buildTensorBox(
          slice.thickness,
          slice.height,
          slice.depth,
          slice.fill,
          slice.border,
          slice.stripe,
          0.88,
          true,
        )
        boxGroup.position.set(cursorX + slice.thickness / 2, 0, 0)
        group.add(boxGroup)
        cursorX += slice.thickness + gap
      }
      const plaqueGeom = trackGeom(new THREE.PlaneGeometry(
        Math.max(44, node.compressed.boxDepth * 0.94),
        Math.max(44, node.compressed.boxHeight * 0.86),
      ))
      plaqueGeom.rotateY(Math.PI / 2)
      shearRightFaceGeometry(plaqueGeom)
      const plaqueMat = trackMat(new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0,
      }), true)
      const plaque = new THREE.Mesh(plaqueGeom, plaqueMat)
      plaque.position.set(node.compressed.boxWidth / 2 + 1.5, 0, 0)
      group.add(plaque)
      frontMaterials.push(plaqueMat)
    } else if (style.geometryKind === 'op-sphere') {
      if (unitSphereGeom) {
        const sphereMat = trackMat(new THREE.MeshLambertMaterial({ color: style.fill }))
        group.add(new THREE.Mesh(unitSphereGeom, sphereMat))
      }

      const symTex = style.role === 'concat' ? symbolTextures.concat : symbolTextures.add
      if (symTex && unitMergeBadgeGeom) {
        const badgeMat = trackMat(new THREE.MeshBasicMaterial({ map: symTex, transparent: false, opacity: 1 }))
        const badge = new THREE.Mesh(unitMergeBadgeGeom, badgeMat)
        badge.position.copy(DEFAULT_CAMERA_DIR).multiplyScalar(11.3)
        badge.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), DEFAULT_CAMERA_DIR)
        group.add(badge)
      }
    } else if (style.geometryKind === 'op-badge') {
      if (unitOpBadgeGeom) {
        const cylMat = trackMat(new THREE.MeshLambertMaterial({ color: node.color ?? '#cbd5e1', transparent: false, opacity: 1 }))
        group.add(new THREE.Mesh(unitOpBadgeGeom, cylMat))
      }
      if (unitOpBadgeEdgeGeom) {
        const edgeMat = trackMat(new THREE.LineBasicMaterial({ color: '#475569', transparent: true, opacity: 0.75 }))
        group.add(new THREE.LineSegments(unitOpBadgeEdgeGeom, edgeMat))
      }
    } else {
      const opacity = style.geometryKind === 'image-slab' || style.geometryKind === 'kernel-plate' ? 0.96 : 0.84
      const { boxGroup, faceMats } = buildTensorBox(
        w, h, d, style.fill, style.border, style.stripe, opacity,
        style.geometryKind === 'tensor',
      )
      group.add(boxGroup)
      frontMaterials.push(...faceMats)
    }

    // Selection highlight wireframe
    const hW = (node.compressed?.boxWidth ?? w) + 7
    const hH = (node.compressed?.boxHeight ?? h) + 7
    const hD = (node.compressed?.boxDepth ?? d) + 7
    const highlightBox = trackGeom(node.kind === 'stage' || textureFaceForGeometry(style.geometryKind) === 'right'
      ? shearRightFaceGeometry(new THREE.BoxGeometry(hW, hH, hD))
      : new THREE.BoxGeometry(hW, hH, hD))
    const hlGeom = trackGeom(new THREE.EdgesGeometry(highlightBox))
    const hlMat = new THREE.LineBasicMaterial({ color: '#255c99', transparent: true, opacity: 0 })
    materials.add(hlMat)
    const hlSeg = new THREE.LineSegments(hlGeom, hlMat)
    group.add(hlSeg)

    rootGroup.add(group)
    return {
      node,
      shapeSignature: nodeShapeSignature(node),
      group,
      frontMaterials,
      opacityMaterials,
      geometries,
      materials,
      highlightEdge: hlSeg,
      highlightMat: hlMat,
    }
  }

  function applyNodeOpacity(entry: NodeMeshEntry) {
    const alpha = Math.max(0, Math.min(1, entry.node.opacity ?? 1))
    for (const item of entry.opacityMaterials) {
      if (item.isFront) continue
      item.material.opacity = item.baseOpacity * alpha
      item.material.transparent = item.baseTransparent || alpha < 0.999
    }
  }

  const yUp = new THREE.Vector3(0, 1, 0)

  function placeSegment(a: THREE.Vector3, b: THREE.Vector3, color: string, radius: number) {
    if (!unitCylinderGeom) return
    const diff = new THREE.Vector3().subVectors(b, a)
    const len = diff.length()
    if (len < 0.5) return
    let mesh = segmentPool[segCursor]
    const mat = getEdgeMaterial(color)
    if (!mesh) {
      mesh = new THREE.Mesh(unitCylinderGeom, mat)
      segmentPool.push(mesh)
      edgeGroup.add(mesh)
    } else if (mesh.material !== mat) {
      mesh.material = mat
    }
    segCursor++
    mesh.visible = true
    mesh.position.copy(a).addScaledVector(diff, 0.5)
    mesh.quaternion.setFromUnitVectors(yUp, diff.normalize())
    mesh.scale.set(radius, len, radius)
  }

  function placeArrowCone(tip: THREE.Vector3, dir: THREE.Vector3, color: string, r = ARROW_RADIUS, h = ARROW_LENGTH) {
    if (!unitConeGeom) return
    let mesh = arrowPool[arrowCursor]
    const mat = getArrowMaterial(color)
    if (!mesh) {
      mesh = new THREE.Mesh(unitConeGeom, mat)
      arrowPool.push(mesh)
      edgeGroup.add(mesh)
    } else if (mesh.material !== mat) {
      mesh.material = mat
    }
    arrowCursor++
    mesh.visible = true
    const unit = dir.clone().normalize()
    mesh.position.copy(tip).addScaledVector(unit, -h / 2)
    mesh.quaternion.setFromUnitVectors(yUp, unit)
    mesh.scale.set(r, h, r)
  }

  function placeEdge3D(edge: SceneEdge, layout: GraphSceneLayout) {
    if (edge.points.length < 2) return
    const z = -2
    const pts3 = edge.points.map((pt: Point) => new THREE.Vector3(toWorldX(pt.x, layout), toWorldY(pt.y, layout), z))

    const first = segCursor
    const cone = arrowCursor
    const radius = edge.isSkip ? 1.3 : 1.05
    const plan = planEdgeSegments(pts3, edgeHasArrowhead(edge))
    for (const [from, to] of plan.segments) placeSegment(from, to, edge.color, radius)
    if (plan.arrow) placeArrowCone(plan.arrow.tip, plan.arrow.dir, edge.color, ARROW_RADIUS, plan.arrow.length)
    for (let i = first; i < segCursor; i++) {
      const mesh = segmentPool[i]
      pathMeshes.push({ mesh, from: edge.from, to: edge.to, base: mesh.material, arrow: false })
    }
    if (arrowCursor > cone) {
      const mesh = arrowPool[cone]
      pathMeshes.push({ mesh, from: edge.from, to: edge.to, base: mesh.material, arrow: true })
    }
  }

  function placeOperationBridge3D(node: SceneNode, layout: GraphSceneLayout) {
    const [start, end] = operationBridge(node)
    placeSegment(
      new THREE.Vector3(toWorldX(start.x, layout), toWorldY(start.y, layout), -2),
      new THREE.Vector3(toWorldX(end.x, layout), toWorldY(end.y, layout), -2),
      FLOW_LINE_COLOR,
      1.05,
    )
  }

  function syncState(state: ThreeSceneState): { pulseOn: boolean } {
    if (highlightedPath !== state.highlightedPath) {
      highlightedPath = state.highlightedPath
      for (const { mesh, from, to, base, arrow } of pathMeshes) {
        mesh.material = highlightedPath?.has(from) && highlightedPath.has(to)
          ? (arrow ? getArrowMaterial(PATH_ACCENT) : getEdgeMaterial(PATH_ACCENT))
          : base
      }
    }
    const selected = state.selected
    const selectedKey = selected
      ? (selected.startsWith('stage:') ? selected : (nodeVisualMeshes.has('op:' + selected) ? 'op:' + selected : 'data:' + selected))
      : undefined
    const pulseOn = !state.reducedMotion && Boolean(state.runningIds && state.runningIds.size > 0)
    const pulseAlpha = pulseOn ? 0.55 + 0.35 * Math.sin(performance.now() * 0.008) : 0

    for (const [key, entry] of nodeVisualMeshes.entries()) {
      const alpha = Math.max(0, Math.min(1, entry.node.opacity ?? 1))
      const isSelected = !entry.node.exiting && key === selectedKey
      const isRunning = !entry.node.exiting && Boolean(state.runningIds?.has(entry.node.id))
      if (entry.highlightMat && entry.highlightEdge) {
        entry.highlightMat.opacity = (isSelected ? 0.95 : (isRunning ? pulseAlpha : 0)) * alpha
        entry.highlightMat.color.set(isSelected ? '#255c99' : '#2563eb')
      }

      const texSource = state.textures?.get(entry.node.id)
      for (const mat of entry.frontMaterials) {
        const texture = texSource ? getOrCreateThreeTexture(texSource) : undefined
        const fallbackOpacity = entry.node.kind === 'stage' ? 0
          : entry.node.metrics.style.geometryKind === 'tensor' ? 0.68 : 0.94
        const fallbackDepthWrite = entry.node.metrics.style.geometryKind !== 'tensor'
        setPreviewMaterial(mat, texture, entry.node.metrics.style.fill, fallbackOpacity, fallbackDepthWrite)
        const baseOpacity = texture ? 1 : fallbackOpacity
        mat.opacity = baseOpacity * alpha
        mat.transparent = alpha < 0.999 || !texture
        mat.depthWrite = alpha < 0.999 ? false : (texture ? true : fallbackDepthWrite)
      }
      applyNodeOpacity(entry)
    }

    const activeSources = new Set(state.textures?.values() ?? [])
    for (const [source, texture] of textureCache) {
      if (activeSources.has(source)) continue
      texture.dispose()
      textureCache.delete(source)
    }

    return { pulseOn }
  }

  return {
    rootGroup,
    edgeGroup,
    textureCache,
    updateLayout(layout, state = {}) {
      if (disposed) return
      const nextKeys = new Set<string>()
      for (const node of layout.nodes) {
        nextKeys.add(node.key)
        const sig = nodeShapeSignature(node)
        const existing = nodeVisualMeshes.get(node.key)
        if (existing && existing.shapeSignature === sig) {
          existing.node = node
          existing.group.position.set(
            toWorldX(node.x + node.width / 2, layout),
            toWorldY(node.y + node.bodyCenterY, layout),
            0,
          )
        } else {
          if (existing) disposeEntry(existing)
          nodeVisualMeshes.set(node.key, buildNodeEntry(node, layout))
        }
      }
      for (const [key, entry] of nodeVisualMeshes) {
        if (!nextKeys.has(key)) {
          disposeEntry(entry)
          nodeVisualMeshes.delete(key)
        }
      }

      pathMeshes.length = 0
      highlightedPath = undefined
      segCursor = 0
      arrowCursor = 0
      for (const edge of layout.edges) placeEdge3D(edge, layout)
      for (const node of layout.nodes) {
        if (node.kind === 'operation' && !node.exiting) placeOperationBridge3D(node, layout)
      }
      for (let i = segCursor; i < segmentPool.length; i++) segmentPool[i].visible = false
      for (let i = arrowCursor; i < arrowPool.length; i++) arrowPool[i].visible = false

      syncState(state)
    },
    syncState,
    getNodeGroup: key => nodeVisualMeshes.get(key)?.group,
    getNodeMeshes: () => nodeVisualMeshes,
    getStats() {
      if (disposed) return { geometries: 0, materials: 0, nodes: 0 }
      let geometries = (unitCylinderGeom ? 1 : 0)
        + (unitConeGeom ? 1 : 0)
        + (unitSphereGeom ? 1 : 0)
        + (unitOpBadgeGeom ? 1 : 0)
        + (unitOpBadgeEdgeGeom ? 1 : 0)
        + (unitMergeBadgeGeom ? 1 : 0)
      let materials = edgeMaterials.size + arrowMaterials.size
      for (const entry of nodeVisualMeshes.values()) {
        geometries += entry.geometries.size
        materials += entry.materials.size
      }
      return { geometries, materials, nodes: nodeVisualMeshes.size }
    },
    dispose() {
      disposed = true
      for (const entry of nodeVisualMeshes.values()) disposeEntry(entry)
      nodeVisualMeshes.clear()
      while (edgeGroup.children.length > 0) edgeGroup.remove(edgeGroup.children.pop()!)
      while (rootGroup.children.length > 0) rootGroup.remove(rootGroup.children.pop()!)
      pathMeshes.length = 0
      segmentPool.length = 0
      arrowPool.length = 0
      unitCylinderGeom?.dispose()
      unitCylinderGeom = undefined
      unitConeGeom?.dispose()
      unitConeGeom = undefined
      unitSphereGeom?.dispose()
      unitSphereGeom = undefined
      unitOpBadgeGeom?.dispose()
      unitOpBadgeGeom = undefined
      unitOpBadgeEdgeGeom?.dispose()
      unitOpBadgeEdgeGeom = undefined
      unitMergeBadgeGeom?.dispose()
      unitMergeBadgeGeom = undefined
      for (const mat of edgeMaterials.values()) mat.dispose()
      edgeMaterials.clear()
      for (const mat of arrowMaterials.values()) mat.dispose()
      arrowMaterials.clear()
      symbolTextures.add?.dispose()
      symbolTextures.concat?.dispose()
      for (const tex of textureCache.values()) tex.dispose()
      textureCache.clear()
    },
  }
}

export function createThreePipelineScene(
  canvas: HTMLCanvasElement,
  callbacks: ThreeSceneCallbacks = {},
): ThreePipelineScene {
  if (!probeWebGL(canvas)) {
    return createNoopScene(callbacks)
  }

  let renderer: THREE.WebGLRenderer
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' })
  } catch {
    return createNoopScene(callbacks)
  }

  const gl = renderer.getContext()
  const maxViewport = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as ArrayLike<number> | null
  const maxBackingDim = Math.min(
    Number(maxViewport?.[0]) || 8192,
    Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || 8192,
    Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 8192,
  )

  renderer.setPixelRatio(computeEffectivePixelRatio(600, 400, window.devicePixelRatio || 1, maxBackingDim))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.setClearColor(0x000000, 0)

  const scene = new THREE.Scene()
  const camera = new THREE.OrthographicCamera(-300, 300, 200, -200, -2500, 4000)

  const ambient = new THREE.AmbientLight(0xffffff, 1.35)
  const keyLight = new THREE.DirectionalLight(0xf4f8ff, 0.95)
  keyLight.position.set(320, 460, 620)
  const rimLight = new THREE.DirectionalLight(0xdbeafe, 0.45)
  rimLight.position.set(-280, -180, 360)
  scene.add(ambient, keyLight, rimLight)

  const sceneGraph = createPipelineSceneGraph()
  scene.add(sceneGraph.rootGroup)

  const controls = new OrbitControls(camera, canvas)
  controls.enabled = false
  controls.enableDamping = false
  controls.screenSpacePanning = true
  controls.minZoom = 0.45
  controls.maxZoom = 2.6

  let currentLayout: GraphSceneLayout | undefined
  let currentState: ThreeSceneState = {}
  let viewWidth = 600
  let viewHeight = 400
  let cameraInitialized = false
  let rafId = 0
  let pulseRafId = 0
  let disposed = false

  const raycaster = new THREE.Raycaster()
  const pointerNdc = new THREE.Vector2()

  function applyRendererSize(width: number, height: number) {
    renderer.setPixelRatio(computeEffectivePixelRatio(width, height, window.devicePixelRatio || 1, maxBackingDim))
    renderer.setSize(width, height, false)
  }

  function applyCameraDefaults() {
    const { near, far } = cameraClipPlanes(viewWidth)
    camera.left = -viewWidth / 2
    camera.right = viewWidth / 2
    camera.top = viewHeight / 2
    camera.bottom = -viewHeight / 2
    camera.near = near
    camera.far = far
    camera.zoom = 1
    camera.position.copy(DEFAULT_CAMERA_DIR).multiplyScalar(CAMERA_DISTANCE)
    camera.up.copy(defaultCameraUp())
    camera.lookAt(0, 0, 0)
    camera.updateProjectionMatrix()
    controls.target.set(0, 0, 0)
    controls.update()
    cameraInitialized = true
  }

  function syncTexturesAndHighlights(state: ThreeSceneState) {
    const { pulseOn } = sceneGraph.syncState(state)
    if (pulseOn && !pulseRafId && !disposed) {
      pulseRafId = requestAnimationFrame(() => {
        pulseRafId = 0
        if (!disposed) {
          syncTexturesAndHighlights(currentState)
          renderNow()
        }
      })
    }
  }

  function computeProjectedAnchors(): Map<string, ProjectedAnchor> {
    const result = new Map<string, ProjectedAnchor>()
    if (!currentLayout) return result
    camera.updateMatrixWorld()
    const v = new THREE.Vector3()
    const projectRect = (x: number, y: number, width: number, height: number) => {
      const wxCenter = toWorldX(x + width / 2, currentLayout!)
      const wxLeft = toWorldX(x, currentLayout!)
      const wxRight = toWorldX(x + width, currentLayout!)
      const wy = toWorldY(y + height / 2, currentLayout!)
      v.set(wxCenter, wy, 0).project(camera)
      const sx = (v.x * 0.5 + 0.5) * viewWidth
      const sy = (-v.y * 0.5 + 0.5) * viewHeight
      v.set(wxLeft, wy, 0).project(camera)
      const sxLeft = (v.x * 0.5 + 0.5) * viewWidth
      v.set(wxRight, wy, 0).project(camera)
      const sxRight = (v.x * 0.5 + 0.5) * viewWidth
      const scaledW = Math.max(1, Math.round(Math.abs(sxRight - sxLeft)))
      const scaledH = Math.max(1, Math.round(height * camera.zoom))
      return {
        x: Math.round(sx - scaledW / 2),
        y: Math.round(sy - scaledH / 2),
        width: scaledW,
        height: scaledH,
      }
    }
    for (const node of currentLayout.nodes) {
      result.set(node.key, {
        key: node.key,
        ...projectRect(node.x, node.y, node.width, node.height),
      })
    }
    for (const box of currentLayout.stageBoxes) {
      result.set('box:' + box.id, {
        key: 'box:' + box.id,
        ...projectRect(box.x, box.y, box.width, box.height),
      })
    }
    return result
  }

  function renderNow() {
    if (disposed) return
    renderer.render(scene, camera)
  }

  function requestRender(emitProjection = false) {
    if (disposed || rafId) return
    rafId = requestAnimationFrame(() => {
      rafId = 0
      if (disposed) return
      renderNow()
      if (emitProjection) callbacks.onProjectionUpdate?.(computeProjectedAnchors())
    })
  }

  controls.addEventListener('change', () => {
    requestRender(true)
  })

  function pickAtPointer(event: MouseEvent, isDouble: boolean) {
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
    pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
    raycaster.setFromCamera(pointerNdc, camera)
    const hits = raycaster.intersectObjects(sceneGraph.rootGroup.children, true)
    for (const hit of hits) {
      let cur: THREE.Object3D | null = hit.object
      while (cur && !cur.userData?.nodeKey) cur = cur.parent
      if (cur?.userData?.nodeKey) {
        const key = String(cur.userData.nodeKey)
        const id = String(cur.userData.nodeId)
        if (isDouble && cur.userData.kind === 'stage') {
          callbacks.onToggleStage?.(id)
        } else {
          callbacks.onSelect?.(cur.userData.kind === 'stage' ? key : id)
        }
        return
      }
    }
  }

  const onClick = (event: MouseEvent) => pickAtPointer(event, false)
  const onDblClick = (event: MouseEvent) => pickAtPointer(event, true)
  canvas.addEventListener('click', onClick)
  canvas.addEventListener('dblclick', onDblClick)

  return {
    webglAvailable: true,
    updateLayout(layout, state) {
      currentLayout = layout
      currentState = state
      const nextW = projectedStageWidth(layout.width)
      const nextH = Math.max(180, Math.round(layout.height))
      if (!cameraInitialized || nextW !== viewWidth || nextH !== viewHeight) {
        viewWidth = nextW
        viewHeight = nextH
        applyRendererSize(viewWidth, viewHeight)
        applyCameraDefaults()
      }
      sceneGraph.updateLayout(layout, state)
      syncTexturesAndHighlights(state)
      renderNow()
      callbacks.onProjectionUpdate?.(computeProjectedAnchors())
    },
    updateState(state) {
      currentState = state
      syncTexturesAndHighlights(state)
      requestRender(false)
    },
    setInteractive(enabled) {
      controls.enabled = enabled
    },
    resetCamera() {
      applyCameraDefaults()
      renderNow()
      callbacks.onProjectionUpdate?.(computeProjectedAnchors())
    },
    resize(width, height) {
      viewWidth = Math.max(240, Math.round(width))
      viewHeight = Math.max(180, Math.round(height))
      applyRendererSize(viewWidth, viewHeight)
      applyCameraDefaults()
      renderNow()
      callbacks.onProjectionUpdate?.(computeProjectedAnchors())
    },
    getProjectedAnchors: computeProjectedAnchors,
    dispose() {
      disposed = true
      if (rafId) cancelAnimationFrame(rafId)
      if (pulseRafId) cancelAnimationFrame(pulseRafId)
      canvas.removeEventListener('click', onClick)
      canvas.removeEventListener('dblclick', onDblClick)
      controls.dispose()
      sceneGraph.dispose()
      renderer.dispose()
    },
  }
}
