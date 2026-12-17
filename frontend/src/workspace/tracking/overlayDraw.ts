import type { TrackingFrameResult } from '../../api/tracking'

const TRACK_PALETTE = [
  '#0f766e',
  '#2563eb',
  '#c2410c',
  '#7c3aed',
  '#be123c',
  '#0369a1',
  '#15803d',
  '#b45309',
] as const

export function colorForTrack(trackId: number): string {
  return TRACK_PALETTE[Math.abs(trackId - 1) % TRACK_PALETTE.length]
}

export interface OverlayDrawOptions {
  showLandmarks: boolean
  showTrails: boolean
  trailLength: number
}

export function drawTrackingOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  result: TrackingFrameResult | undefined,
  options: OverlayDrawOptions,
) {
  ctx.clearRect(0, 0, width, height)
  if (!result || !result.imageSize.width || !result.imageSize.height) return

  const sx = width / result.imageSize.width
  const sy = height / result.imageSize.height

  for (const track of result.tracks) {
    const color = colorForTrack(track.trackId)
    const [bx, by, bw, bh] = track.box
    const x = bx * sx
    const y = by * sy
    const w = bw * sx
    const h = bh * sy
    const lost = track.state === 'lost'

    if (options.showTrails && track.trail.length > 1) {
      const points = track.trail.slice(-Math.max(2, options.trailLength))
      ctx.save()
      ctx.strokeStyle = color
      ctx.lineWidth = 2.2
      ctx.globalAlpha = lost ? 0.45 : 0.85
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.beginPath()
      points.forEach(([px, py], idx) => {
        const vx = px * sx
        const vy = py * sy
        if (idx === 0) ctx.moveTo(vx, vy)
        else ctx.lineTo(vx, vy)
      })
      ctx.stroke()
      ctx.restore()
    }

    ctx.save()
    ctx.strokeStyle = color
    ctx.lineWidth = lost ? 1.8 : 2.5
    ctx.globalAlpha = lost ? 0.65 : 1
    if (lost) ctx.setLineDash([6, 4])
    ctx.strokeRect(x, y, w, h)
    ctx.restore()

    const badge = `#${track.trackId} · ${track.score.toFixed(2)}${lost ? ' (缓冲)' : ''}`
    ctx.save()
    ctx.font = '600 12px system-ui, -apple-system, sans-serif'
    const textW = Math.ceil(ctx.measureText(badge).width)
    const padX = 6
    const pillW = textW + padX * 2
    const pillH = 20
    const pillY = y >= pillH + 2 ? y - pillH - 2 : y + 2
    const pillX = Math.max(2, Math.min(width - pillW - 2, x))
    ctx.globalAlpha = lost ? 0.72 : 0.92
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.roundRect?.(pillX, pillY, pillW, pillH, 4)
    if (!ctx.roundRect) ctx.rect(pillX, pillY, pillW, pillH)
    ctx.fill()
    ctx.fillStyle = '#ffffff'
    ctx.textBaseline = 'middle'
    ctx.fillText(badge, pillX + padX, pillY + pillH / 2)
    ctx.restore()

    if (options.showLandmarks && track.landmarks && track.landmarks.length) {
      ctx.save()
      track.landmarks.forEach(([lx, ly], idx) => {
        ctx.fillStyle = idx < 2 ? '#f59e0b' : idx === 2 ? '#ef4444' : '#38bdf8'
        ctx.beginPath()
        ctx.arc(lx * sx, ly * sy, 3.2, 0, Math.PI * 2)
        ctx.fill()
        ctx.strokeStyle = '#ffffff'
        ctx.lineWidth = 1
        ctx.stroke()
      })
      ctx.restore()
    }
  }
}
