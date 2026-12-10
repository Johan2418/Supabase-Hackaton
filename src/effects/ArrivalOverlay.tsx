import { useEffect, useRef, useState } from 'react'
import './arrival.css'

type BoatLike = { id: string; display_name: string }
type Banner = { key: number; text: string; small: boolean }
type Job = { kind: 'arrive'; id: string; name: string } | { kind: 'rename'; name: string }

const PLACEHOLDER = /^Barco #\d+$/

function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return (h >>> 0) / 4294967295
}

const STREAK_MS = 1400
const BURST_MS = 900

export default function ArrivalOverlay({ boats }: { boats: BoatLike[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const known = useRef<Map<string, string> | null>(null)
  const queue = useRef<Job[]>([])
  const busy = useRef(false)
  const bannerKey = useRef(0)
  const [banner, setBanner] = useState<Banner | null>(null)

  const runNext = useRef<() => void>(() => {})
  runNext.current = () => {
    if (busy.current) return
    const job = queue.current.shift()
    if (!job) return
    busy.current = true
    if (job.kind === 'rename') {
      setBanner({ key: ++bannerKey.current, text: `Ahora se llama ${job.name} ⛵`, small: true })
      window.setTimeout(() => {
        setBanner(null)
        busy.current = false
        runNext.current()
      }, 2600)
      return
    }
    animateStar(job.id, () => {
      setBanner({ key: ++bannerKey.current, text: `¡Zarpó ${job.name}!`, small: false })
    })
    window.setTimeout(() => {
      setBanner(null)
      busy.current = false
      runNext.current()
    }, STREAK_MS + 4000)
  }

  function animateStar(id: string, onLand: () => void) {
    const canvas = canvasRef.current
    if (!canvas) {
      onLand()
      return
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      onLand()
      return
    }
    const dpr = window.devicePixelRatio || 1
    const W = window.innerWidth
    const H = window.innerHeight
    canvas.width = W * dpr
    canvas.height = H * dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const r = hash(id)
    const fromLeft = r < 0.5
    const sx = fromLeft ? -40 : W + 40
    const sy = -40
    const ex = W * (0.12 + 0.76 * r)
    const ey = H * (0.7 + 0.2 * hash(id + 'y'))
    const start = performance.now()
    let landed = false
    const trail: { x: number; y: number }[] = []

    const frame = (now: number) => {
      const t = now - start
      ctx.clearRect(0, 0, W, H)
      if (t < STREAK_MS) {
        const p = t / STREAK_MS
        const e = p * p * (3 - 2 * p)
        const x = sx + (ex - sx) * e
        const y = sy + (ey - sy) * e
        trail.push({ x, y })
        if (trail.length > 28) trail.shift()
        for (let i = 1; i < trail.length; i++) {
          const a = i / trail.length
          ctx.strokeStyle = `rgba(255, 236, 190, ${a * 0.85})`
          ctx.lineWidth = 1 + a * 5
          ctx.lineCap = 'round'
          ctx.beginPath()
          ctx.moveTo(trail[i - 1].x, trail[i - 1].y)
          ctx.lineTo(trail[i].x, trail[i].y)
          ctx.stroke()
        }
        const g = ctx.createRadialGradient(x, y, 0, x, y, 22)
        g.addColorStop(0, 'rgba(255,255,255,1)')
        g.addColorStop(0.3, 'rgba(255,230,170,0.8)')
        g.addColorStop(1, 'rgba(255,200,120,0)')
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.arc(x, y, 22, 0, Math.PI * 2)
        ctx.fill()
      } else {
        if (!landed) {
          landed = true
          onLand()
        }
        const p = (t - STREAK_MS) / BURST_MS
        if (p >= 1) {
          ctx.clearRect(0, 0, W, H)
          return
        }
        const fade = 1 - p
        const rad = 12 + p * 90
        const g = ctx.createRadialGradient(ex, ey, 0, ex, ey, rad)
        g.addColorStop(0, `rgba(255,255,255,${fade})`)
        g.addColorStop(0.4, `rgba(255,220,150,${fade * 0.6})`)
        g.addColorStop(1, 'rgba(255,200,120,0)')
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.arc(ex, ey, rad, 0, Math.PI * 2)
        ctx.fill()
        ctx.strokeStyle = `rgba(255,240,200,${fade})`
        ctx.lineWidth = 2
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2
          const r0 = rad * 0.5
          const r1 = rad * 1.1
          ctx.beginPath()
          ctx.moveTo(ex + Math.cos(a) * r0, ey + Math.sin(a) * r0)
          ctx.lineTo(ex + Math.cos(a) * r1, ey + Math.sin(a) * r1)
          ctx.stroke()
        }
      }
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  }

  useEffect(() => {
    if (known.current === null) {
      if (boats.length === 0) return
      known.current = new Map(boats.map((b) => [b.id, b.display_name]))
      return
    }
    const map = known.current
    let added = false
    for (const b of boats) {
      const prev = map.get(b.id)
      if (prev === undefined) {
        queue.current.push({ kind: 'arrive', id: b.id, name: b.display_name })
        added = true
      } else if (prev !== b.display_name && PLACEHOLDER.test(prev) && !PLACEHOLDER.test(b.display_name)) {
        queue.current.push({ kind: 'rename', name: b.display_name })
        added = true
      }
      map.set(b.id, b.display_name)
    }
    if (added) runNext.current()
  }, [boats])

  return (
    <div className="arrival-overlay" aria-live="polite">
      <canvas ref={canvasRef} className="arrival-canvas" />
      {banner && (
        <div key={banner.key} className={`arrival-banner${banner.small ? ' small' : ''}`}>
          {banner.text}
        </div>
      )}
    </div>
  )
}
