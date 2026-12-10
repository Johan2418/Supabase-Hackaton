import { useEffect, useRef } from 'react'
import { skyPalette, smoothstep } from '../lib/sky'
import type { Constellation, HornEffect, PublicBoat } from '../lib/types'

type Props = {
  boats: PublicBoat[]
  constellations: Constellation[]
  getHour: () => number
  myBoatId?: string | null
  selectedId?: string | null
  effects?: HornEffect[]
  onSelect?: (boat: PublicBoat | null) => void
  big?: boolean // big screen: larger sizes/labels
  /** constellation id -> ms timestamp of last rename (pulse highlight) */
  renamedAt?: Record<number, number>
  /** viewport-px rects (e.g. landing title / CTA) the sky layout must keep clear. Memoize: identity change triggers relayout. */
  reserved?: Rect[]
}
export type Rect = { x: number; y: number; w: number; h: number }

// ---------- constellation model (rebuilt only when data/size changes) ----------
type Fleet = {
  fid: number
  name: string
  ids: string[]
  sig: string
  edges: Array<[number, number]> // indices into ids, Prim order (stroke grows along it)
  line: string // tinted rgb triplet "r,g,b"
  drawStart: number
  pulseAt: number
}
type Model = {
  boats: PublicBoat[]
  cons: Constellation[]
  W: number
  H: number
  big: boolean
  res: Rect[] | undefined
  targets: Map<string, { x: number; y: number }>
  fleets: Fleet[]
}
const LINE_MS = 1500
const PULSE_MS = 4500

// ---------- deterministic hashing ----------
function hash(str: string, seed: number): number {
  let h = 2166136261 ^ seed
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  h ^= h >>> 13
  h = Math.imul(h, 0x5bd1e995)
  h ^= h >>> 15
  return (h >>> 0) / 4294967295
}

const EFFECT_MS = 3200
const frac = (n: number) => n - Math.floor(n)
// R2 low-discrepancy sequence: deterministic, evenly spread positions by boat_no
const R2_A1 = 0.7548776662466927
const R2_A2 = 0.5698402909980532
const ease = (t: number) => t * t * (3 - 2 * t)

type Placed = { boat: PublicBoat; bx: number; by: number; s: number; sx: number; sy: number; sr: number; depth: number }

// background stars (static, normalized)
const BG_STARS = Array.from({ length: 140 }, (_, i) => ({
  x: hash('bg' + i, 1),
  y: hash('bg' + i, 2) * 0.55,
  r: 0.4 + hash('bg' + i, 3) * 1.1,
  p: hash('bg' + i, 4) * Math.PI * 2,
}))

// Coastline skyline windows (normalized)
const WINDOWS = Array.from({ length: 26 }, (_, i) => ({
  x: 0.04 + hash('w' + i, 1) * 0.38,
  y: hash('w' + i, 2),
  on: hash('w' + i, 3) > 0.35,
}))

export default function Scene({ boats, constellations, getHour, myBoatId, selectedId, effects, onSelect, big, renamedAt, reserved }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const propsRef = useRef({ boats, constellations, getHour, myBoatId, selectedId, effects, onSelect, big, renamedAt, reserved })
  propsRef.current = { boats, constellations, getHour, myBoatId, selectedId, effects, onSelect, big, renamedAt, reserved }
  const placedRef = useRef<Placed[]>([])
  const starnessRef = useRef(0)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let W = 0
    let H = 0
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      W = canvas.clientWidth
      H = canvas.clientHeight
      canvas.width = Math.round(W * dpr)
      canvas.height = Math.round(H * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)

    let shownHour = propsRef.current.getHour()
    let model: Model | null = null
    let wasLit = false // starness above the "draw constellations" threshold last frame
    const skyPos = new Map<string, { x: number; y: number }>() // tweened sky positions (px)
    let last = performance.now()
    let raf = 0

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      const t = now / 1000
      const p = propsRef.current

      // smooth hour jumps (captain overrides) along the shortest circular path
      const target = p.getHour()
      const d = ((target - shownHour + 36) % 24) - 12
      if (Math.abs(d) < 0.01) shownHour = target
      else shownHour = (shownHour + d * Math.min(1, dt * 2.2) + 24) % 24
      const hour = shownHour
      const pal = skyPalette(hour)
      starnessRef.current = pal.starness

      const small = !p.big && W < 700
      const horizon = H * (small ? 0.5 : 0.6)
      const seaH = H - horizon
      const unit = Math.max(9, Math.min(26, Math.min(W, H) / (p.big ? 32 : 26)))
      const boatScale = small ? 1.5 : 1

      // ---- sky ----
      const g = ctx.createLinearGradient(0, 0, 0, horizon)
      g.addColorStop(0, pal.top)
      g.addColorStop(0.62, pal.mid)
      g.addColorStop(1, pal.bot)
      ctx.fillStyle = g
      ctx.fillRect(0, 0, W, horizon + 1)

      // background stars
      const nightBg = Math.max(0, 1 - pal.dayness * 1.6) * (0.25 + 0.75 * pal.starness)
      if (nightBg > 0.02) {
        ctx.fillStyle = '#fff'
        for (const s of BG_STARS) {
          ctx.globalAlpha = nightBg * (0.45 + 0.4 * Math.sin(t * 1.3 + s.p))
          ctx.fillRect(s.x * W, s.y * H, s.r, s.r)
        }
        ctx.globalAlpha = 1
      }

      // sun (6.1 -> 18.35)
      const sunT = (hour - 6.1) / (18.35 - 6.1)
      let sunX = -1
      let sunLow = 0
      let sunA = 0
      if (sunT > -0.06 && sunT < 1.06) {
        const sx = W * (0.08 + 0.84 * sunT)
        const sy = horizon - Math.sin(Math.PI * Math.min(1, Math.max(0, sunT))) * horizon * 0.78 + (sunT < 0 || sunT > 1 ? unit : 0)
        const low = 1 - Math.sin(Math.PI * Math.min(1, Math.max(0, sunT)))
        const r = unit * (1.3 + low * 0.5)
        const glow = ctx.createRadialGradient(sx, sy, 0, sx, sy, r * 6)
        glow.addColorStop(0, `rgba(255,${200 - low * 80},${120 - low * 60},0.55)`)
        glow.addColorStop(1, 'rgba(255,180,90,0)')
        ctx.fillStyle = glow
        ctx.fillRect(sx - r * 6, sy - r * 6, r * 12, r * 12)
        ctx.fillStyle = `rgb(255,${236 - low * 90},${170 - low * 110})`
        ctx.beginPath()
        ctx.arc(sx, sy, r, 0, Math.PI * 2)
        ctx.fill()
        sunX = sx
        sunLow = low
        sunA = smoothstep(-0.06, 0.02, sunT) * (1 - smoothstep(0.98, 1.06, sunT))
      }

      // moon: rises in the east (left, like the sun) after sunset, arcs over, sets toward dawn
      const moonT = ((hour - 18.4 + 24) % 24) / 11.6 // 18.4 -> 6.0
      let moonX = -1
      let moonA = 0
      if (moonT >= 0 && moonT <= 1) {
        const alt = Math.sin(Math.PI * moonT)
        const r = unit * 1.05
        const mx = W * (0.1 + 0.8 * moonT)
        const my = horizon + r * 1.2 - alt * (horizon * 0.72 + r * 1.2)
        // fade in/out near the horizon and against daylight
        const a = smoothstep(0, 0.06, alt) * (1 - pal.dayness * 0.85)
        if (a > 0.01) {
          moonX = mx
          moonA = a * smoothstep(0.02, 0.15, alt)
          const glow = ctx.createRadialGradient(mx, my, r * 0.8, mx, my, r * 6)
          glow.addColorStop(0, `rgba(225,232,255,${0.3 * a})`)
          glow.addColorStop(0.35, `rgba(200,215,255,${0.09 * a})`)
          glow.addColorStop(1, 'rgba(200,215,255,0)')
          ctx.fillStyle = glow
          ctx.fillRect(mx - r * 6, my - r * 6, r * 12, r * 12)
          ctx.save()
          ctx.beginPath()
          ctx.arc(mx, my, r, 0, Math.PI * 2)
          ctx.clip()
          // warmer when low (atmosphere), silvery when high
          const lowK = 1 - smoothstep(0.1, 0.5, alt)
          const body = ctx.createRadialGradient(mx - r * 0.35, my - r * 0.35, r * 0.1, mx, my, r * 1.05)
          body.addColorStop(0, `rgba(${250},${246 - lowK * 30},${232 - lowK * 70},${a})`)
          body.addColorStop(1, `rgba(${214 - lowK * 10},${210 - lowK * 35},${196 - lowK * 70},${a})`)
          ctx.fillStyle = body
          ctx.fillRect(mx - r, my - r, r * 2, r * 2)
          // maria / craters
          ctx.fillStyle = `rgba(150,150,145,${0.28 * a})`
          ctx.beginPath()
          ctx.arc(mx - r * 0.3, my - r * 0.22, r * 0.26, 0, Math.PI * 2)
          ctx.arc(mx + r * 0.32, my + r * 0.28, r * 0.17, 0, Math.PI * 2)
          ctx.arc(mx + r * 0.1, my - r * 0.48, r * 0.11, 0, Math.PI * 2)
          ctx.arc(mx - r * 0.45, my + r * 0.4, r * 0.09, 0, Math.PI * 2)
          ctx.fill()
          ctx.fillStyle = `rgba(120,120,125,${0.18 * a})`
          ctx.beginPath()
          ctx.arc(mx + r * 0.05, my + r * 0.05, r * 0.14, 0, Math.PI * 2)
          ctx.arc(mx - r * 0.05, my + r * 0.62, r * 0.08, 0, Math.PI * 2)
          ctx.fill()
          // soft limb shading
          const limb = ctx.createRadialGradient(mx, my, r * 0.55, mx, my, r)
          limb.addColorStop(0, 'rgba(40,46,80,0)')
          limb.addColorStop(1, `rgba(40,46,80,${0.28 * a})`)
          ctx.fillStyle = limb
          ctx.fillRect(mx - r, my - r, r * 2, r * 2)
          ctx.restore()
        }
      }

      // dusk/dawn horizon glow
      if (pal.duskness > 0.01) {
        const dg = ctx.createLinearGradient(0, horizon - H * 0.25, 0, horizon)
        dg.addColorStop(0, 'rgba(255,120,60,0)')
        dg.addColorStop(1, `rgba(255,110,60,${0.35 * pal.duskness})`)
        ctx.fillStyle = dg
        ctx.fillRect(0, horizon - H * 0.25, W, H * 0.25)
      }

      // ---- coastline (Manta: hills to the west, city + port, crane) ----
      ctx.fillStyle = pal.land
      ctx.beginPath()
      ctx.moveTo(0, horizon + 2)
      ctx.lineTo(0, horizon - H * 0.075)
      ctx.quadraticCurveTo(W * 0.06, horizon - H * 0.105, W * 0.12, horizon - H * 0.07)
      ctx.quadraticCurveTo(W * 0.16, horizon - H * 0.05, W * 0.2, horizon - H * 0.035)
      // city blocks
      const blocks = [0.03, 0.05, 0.028, 0.06, 0.04, 0.022, 0.045, 0.03, 0.018]
      let bx = W * 0.2
      for (let i = 0; i < blocks.length; i++) {
        const bw = W * 0.024
        ctx.lineTo(bx, horizon - H * blocks[i])
        ctx.lineTo(bx + bw, horizon - H * blocks[i])
        bx += bw
      }
      ctx.lineTo(bx, horizon - H * 0.012)
      ctx.lineTo(W * 0.62, horizon - H * 0.006)
      ctx.lineTo(W, horizon - H * 0.004)
      ctx.lineTo(W, horizon + 2)
      ctx.closePath()
      ctx.fill()
      // port pier + crane
      const px = W * 0.5
      ctx.fillRect(px, horizon - H * 0.008, W * 0.13, H * 0.008)
      ctx.strokeStyle = pal.land
      ctx.lineWidth = Math.max(1.5, W * 0.0025)
      ctx.beginPath()
      ctx.moveTo(px + W * 0.1, horizon - H * 0.006)
      ctx.lineTo(px + W * 0.1, horizon - H * 0.07)
      ctx.lineTo(px + W * 0.06, horizon - H * 0.055)
      ctx.moveTo(px + W * 0.1, horizon - H * 0.07)
      ctx.lineTo(px + W * 0.125, horizon - H * 0.06)
      ctx.stroke()
      // city lights
      const lightsA = 1 - pal.dayness
      if (lightsA > 0.05) {
        ctx.fillStyle = `rgba(255,214,140,${0.8 * lightsA})`
        for (const w of WINDOWS) {
          if (!w.on) continue
          ctx.fillRect(W * (0.2 + (w.x - 0.04) * 0.55), horizon - H * 0.004 - w.y * H * 0.03, 1.6, 1.6)
        }
      }

      // ---- sea ----
      const sg = ctx.createLinearGradient(0, horizon, 0, H)
      sg.addColorStop(0, pal.sea)
      sg.addColorStop(1, pal.seaDeep)
      ctx.fillStyle = sg
      ctx.fillRect(0, horizon, W, seaH)

      // waves
      ctx.strokeStyle = pal.dayness > 0.4 ? 'rgba(255,255,255,0.16)' : 'rgba(170,190,255,0.09)'
      ctx.lineWidth = 1
      for (let row = 0; row < 7; row++) {
        const yy = horizon + seaH * (0.08 + row * 0.14)
        const amp = 1.5 + row * 0.8
        const len = 40 + row * 18
        ctx.beginPath()
        for (let x = 0; x <= W; x += 12) {
          const y = yy + Math.sin(x / len + t * (0.6 + row * 0.1) + row) * amp
          if (x === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        }
        ctx.stroke()
      }

      // ---- constellation model: fleet-clustered sky targets + MST, rebuilt on data/size change ----
      if (!model || model.boats !== p.boats || model.cons !== p.constellations || model.W !== W || model.H !== H || model.big !== !!p.big || model.res !== p.reserved) {
        // reserved rects arrive in viewport px; convert to canvas px once per rebuild
        const cr = canvas.getBoundingClientRect()
        const res = (p.reserved ?? []).map((r) => ({ x: r.x - cr.left, y: r.y - cr.top, w: r.w, h: r.h }))
        model = buildModel(p.boats, p.constellations, W, H, horizon, small, !!p.big, model, now, res)
        model.res = p.reserved
      }
      const lit = pal.starness > 0.6
      if (lit && !wasLit) for (const f of model.fleets) f.drawStart = now
      wasLit = lit
      const ra = p.renamedAt
      if (ra) {
        for (const f of model.fleets) {
          const at = ra[f.fid]
          if (at && at !== f.pulseAt) {
            f.pulseAt = at
            f.drawStart = now // re-draw the lines when a constellation is (re)named
          }
        }
      }
      const tweenK = 1 - Math.exp(-dt * 1.8)

      // ---- place boats + stars ----
      const placed: Placed[] = []
      const e = ease(pal.starness)
      for (const b of p.boats) {
        const n = Number(b.boat_no) || Math.floor(hash(b.id, 10) * 1000)
        const hx = frac(0.5 + n * R2_A1)
        const depth = frac(0.5 + n * R2_A2)
        const phase = hash(b.id, 13) * Math.PI * 2
        const ic = Math.min(b.interest_count || 0, 12)
        const sizeF = 1 + ic * 0.05
        const s = unit * (0.55 + 0.6 * depth) * sizeF * boatScale
        const margin = small ? 0.09 : 0.05
        const x = W * (margin + (1 - 2 * margin) * hx) + Math.sin(t * 0.15 + phase) * unit * 0.5
        const y = horizon + s * 1.6 + (seaH - s * 1.6) * (small ? 0.04 + 0.7 * depth : 0.06 + 0.78 * depth) + Math.sin(t * 1.5 + phase) * s * 0.12
        const tg = model.targets.get(b.id)!
        let cur = skyPos.get(b.id)
        if (!cur) {
          cur = { x: tg.x, y: tg.y }
          skyPos.set(b.id, cur)
        } else {
          cur.x += (tg.x - cur.x) * tweenK
          cur.y += (tg.y - cur.y) * tweenK
        }
        const skyX = cur.x
        const skyY = cur.y
        const sr = ((p.big ? 2.2 : 1.6) + Math.min(b.interest_count || 0, 15) * 0.4) * (small ? 1.25 : 1)
        placed.push({
          boat: b,
          bx: x,
          by: y,
          s,
          sx: x + (skyX - x) * e,
          sy: y - s * 1.4 + (skyY - (y - s * 1.4)) * e,
          sr,
          depth,
        })
      }
      placedRef.current = placed
      if (import.meta.env.DEV && Math.floor(t * 2) !== Math.floor((t - dt) * 2)) {
        // test hook (dev only): expose boat positions to e2e scripts
        canvas.dataset.placed = JSON.stringify(placed.map((q) => ({ id: q.boat.id, bx: q.bx, by: q.by, s: q.s, sx: q.sx, sy: q.sy })))
      }
      const byId = new Map(placed.map((q) => [q.boat.id, q]))

      // ---- sea reflections (clipped to sea): sun/moon glitter, star + lantern shimmer ----
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, horizon, W, seaH)
      ctx.clip()
      const glitter = (cx: number, alpha: number, rgbStr: string, spread: number) => {
        const rows = 26
        ctx.fillStyle = `rgb(${rgbStr})`
        for (let i = 0; i < rows; i++) {
          const k = i / (rows - 1)
          const yy = horizon + 2 + k * k * seaH * 0.98
          const half = unit * spread * (0.35 + k * 2.6)
          const dh = 1 + k * 2
          for (let j = 0; j < 3; j++) {
            const ph = i * 1.7 + j * 2.3
            const fl = 0.5 + 0.5 * Math.sin(t * (2.1 + j * 0.7) + ph * 3.1)
            const off = Math.sin(t * (0.9 + j * 0.35) + ph) * half
            const dw = unit * (0.4 + k * 1.6) * (0.4 + 0.6 * fl)
            ctx.globalAlpha = alpha * (1 - k * 0.55) * (0.35 + 0.65 * fl)
            ctx.fillRect(cx + off - dw / 2, yy, dw, dh)
          }
        }
        ctx.globalAlpha = 1
      }
      if (sunX >= 0 && sunA > 0.01) {
        // stronger + wider + more golden as the sun nears the horizon
        const sa = sunA * (0.22 + 0.5 * sunLow)
        glitter(sunX, sa, sunLow > 0.5 ? '255,196,110' : '255,236,190', 0.6 + sunLow * 0.8)
      }
      if (moonX >= 0 && moonA > 0.01) glitter(moonX, moonA * 0.42 * (1 - pal.dayness), '214,224,255', 0.45)
      if (pal.starness > 0.05) {
        // faint shimmer under the brightest stars
        ctx.fillStyle = 'rgb(220,230,255)'
        for (const q of placed) {
          if (q.sr < 2.4 && (q.boat.interest_count || 0) < 3) continue
          const depthK = (horizon - q.sy) / horizon
          const ry = horizon + 6 + depthK * seaH * 0.5
          for (let j = 0; j < 3; j++) {
            const off = Math.sin(t * (1.3 + j * 0.5) + q.sx * 0.05 + j * 2) * unit * 0.35
            ctx.globalAlpha = pal.starness * 0.22 * (0.5 + 0.5 * Math.sin(t * 2.6 + j + q.sy))
            ctx.fillRect(q.sx + off - unit * 0.25, ry + j * 4, unit * 0.5, 1)
          }
        }
        for (const w of WINDOWS) {
          if (!w.on) continue
          const wx = W * (0.2 + (w.x - 0.04) * 0.55)
          ctx.globalAlpha = (1 - pal.dayness) * 0.35 * (0.5 + 0.5 * Math.sin(t * 2 + w.y * 20))
          ctx.fillStyle = 'rgb(255,210,140)'
          ctx.fillRect(wx + Math.sin(t * 1.4 + w.x * 40) * 2 - 2, horizon + 3 + w.y * 10, 4, 1)
        }
        ctx.globalAlpha = 1
      }
      if (pal.lanternness > 0.01) {
        // warm wavering dashes beneath each boat's lantern
        ctx.fillStyle = 'rgb(255,190,95)'
        for (const q of placed) {
          const lx = q.bx - q.s * 0.18
          for (let j = 0; j < 4; j++) {
            const yy = q.by + q.s * (0.45 + j * 0.28)
            const off = Math.sin(t * (2.2 + j * 0.6) + q.depth * 20 + j * 1.9) * q.s * 0.22
            const dw = q.s * (0.42 - j * 0.07)
            ctx.globalAlpha = pal.lanternness * (0.5 - j * 0.1) * (0.7 + 0.3 * Math.sin(t * 9 + q.depth * 30))
            ctx.fillRect(lx + off - dw / 2, yy, dw, Math.max(1, q.s * 0.06))
          }
        }
        ctx.globalAlpha = 1
      }
      ctx.restore()

      // twin ropes
      ctx.setLineDash([3, 5])
      ctx.lineWidth = 1
      for (const q of placed) {
        const tw = q.boat.twin_id ? byId.get(q.boat.twin_id) : undefined
        if (!tw || q.boat.id > tw.boat.id) continue
        const focus = !!p.selectedId && (q.boat.id === p.selectedId || tw.boat.id === p.selectedId)
        ctx.lineWidth = focus ? 2.5 : 1
        ctx.setLineDash(focus ? [6, 5] : [3, 5])
        if (focus) {
          ctx.strokeStyle = `rgba(255,236,170,0.95)`
          ctx.beginPath()
          if (pal.starness < 0.5) {
            ctx.moveTo(q.bx, q.by)
            ctx.quadraticCurveTo((q.bx + tw.bx) / 2, Math.max(q.by, tw.by) + unit, tw.bx, tw.by)
          } else {
            ctx.moveTo(q.sx, q.sy)
            ctx.lineTo(tw.sx, tw.sy)
          }
          ctx.stroke()
          continue
        }
        if (pal.starness < 0.5) {
          ctx.strokeStyle = `rgba(255,255,255,${0.18 * (1 - pal.starness)})`
          ctx.beginPath()
          ctx.moveTo(q.bx, q.by)
          ctx.quadraticCurveTo((q.bx + tw.bx) / 2, Math.max(q.by, tw.by) + unit, tw.bx, tw.by)
          ctx.stroke()
        } else {
          ctx.strokeStyle = `rgba(200,220,255,${0.14 * pal.starness})`
          ctx.beginPath()
          ctx.moveTo(q.sx, q.sy)
          ctx.lineTo(tw.sx, tw.sy)
          ctx.stroke()
        }
      }
      ctx.setLineDash([])

      // constellations: MST lines (stroke grows), tinted glow, serif labels
      if (pal.starness > 0.3 && model.fleets.length) {
        const vis = smoothstep(0.3, 0.75, pal.starness)
        const nowMs = Date.now()
        ctx.lineCap = 'round'
        ctx.textAlign = 'center'
        for (const f of model.fleets) {
          const pulse = f.pulseAt && nowMs - f.pulseAt < PULSE_MS ? 1 - (nowMs - f.pulseAt) / PULSE_MS : 0
          const pts: Placed[] = []
          for (const id of f.ids) {
            const q = byId.get(id)
            if (q) pts.push(q)
          }
          if (!pts.length) continue
          const prog = Math.min(1, (now - f.drawStart) / LINE_MS)
          const ne = f.edges.length
          if (ne && pts.length === f.ids.length) {
            const grow = prog * ne
            // 2 passes max: soft wide glow + crisp core
            for (let pass = 0; pass < 2; pass++) {
              const glow = pass === 0
              const a = glow ? (0.24 + 0.3 * pulse) * vis : (0.55 + 0.4 * pulse) * vis
              ctx.strokeStyle = glow ? `rgba(${f.line},${a})` : `rgba(235,242,255,${a})`
              ctx.lineWidth = glow ? (p.big ? 7 : 5) + pulse * 6 : (p.big ? 1.6 : 1.2) + pulse
              ctx.beginPath()
              for (let i = 0; i < ne; i++) {
                const k = Math.min(1, grow - i)
                if (k <= 0) break
                const A = pts[f.edges[i][0]]
                const B = pts[f.edges[i][1]]
                ctx.moveTo(A.sx, A.sy)
                ctx.lineTo(A.sx + (B.sx - A.sx) * k, A.sy + (B.sy - A.sy) * k)
              }
              ctx.stroke()
            }
          }
          if (f.name && pal.starness > 0.45) {
            let cx = 0
            let minY = Infinity
            for (const q of pts) {
              cx += q.sx
              minY = Math.min(minY, q.sy - q.sr * 4)
            }
            cx /= pts.length
            const fs = (p.big ? 26 : 14) * (1 + 0.25 * pulse)
            const la = smoothstep(0.45, 0.9, pal.starness) * Math.min(1, 0.35 + prog) * (0.85 + 0.15 * pulse)
            ctx.font = `italic 500 ${fs | 0}px Fraunces, Georgia, serif`
            const half = ctx.measureText(f.name).width / 2 + 8
            const lx = half * 2 > W ? W / 2 : Math.min(W - half, Math.max(half, cx))
            const ly = Math.max(fs + 8, minY - (p.big ? 14 : 8))
            if (pulse > 0) {
              const gr = fs * 4
              const g2 = ctx.createRadialGradient(lx, ly - fs * 0.35, 0, lx, ly - fs * 0.35, gr)
              g2.addColorStop(0, `rgba(${f.line},${0.45 * pulse})`)
              g2.addColorStop(1, `rgba(${f.line},0)`)
              ctx.fillStyle = g2
              ctx.fillRect(lx - gr, ly - fs * 0.35 - gr, gr * 2, gr * 2)
            }
            ctx.fillStyle = `rgba(4,8,24,${0.55 * la})`
            ctx.fillText(f.name, lx + 1, ly + 1.5)
            ctx.fillStyle = pulse > 0 ? `rgba(255,240,200,${la})` : `rgba(226,234,255,${la})`
            ctx.fillText(f.name, lx, ly)
          }
        }
        ctx.lineCap = 'butt'
      }

      // boats (back to front)
      const sorted = placed.slice().sort((a, b) => a.depth - b.depth)
      const boatAlpha = 1 - 0.5 * pal.starness
      for (const q of sorted) {
        drawBoat(ctx, q, t, boatAlpha, pal.lanternness, q.boat.id === p.myBoatId, q.boat.id === p.selectedId, unit, pal.dayness)
      }

      // stars
      if (pal.starness > 0.01) {
        for (const q of placed) {
          const tw = 0.72 + 0.28 * Math.sin(t * 2.2 + hash(q.boat.id, 16) * 20)
          const a = pal.starness * tw
          const r = q.sr * (0.8 + 0.2 * tw)
          const bright = Math.min(q.boat.interest_count || 0, 10) / 10
          const glow = ctx.createRadialGradient(q.sx, q.sy, 0, q.sx, q.sy, r * 6)
          glow.addColorStop(0, hexA(q.boat.color, Math.min(1, (0.55 + 0.4 * bright) * a)))
          glow.addColorStop(1, hexA(q.boat.color, 0))
          ctx.fillStyle = glow
          ctx.fillRect(q.sx - r * 6, q.sy - r * 6, r * 12, r * 12)
          ctx.fillStyle = `rgba(255,255,255,${a})`
          ctx.beginPath()
          ctx.arc(q.sx, q.sy, r, 0, Math.PI * 2)
          ctx.fill()
          // cross sparkle
          ctx.strokeStyle = `rgba(255,255,255,${0.5 * a})`
          ctx.lineWidth = 0.8
          ctx.beginPath()
          ctx.moveTo(q.sx - r * 3, q.sy)
          ctx.lineTo(q.sx + r * 3, q.sy)
          ctx.moveTo(q.sx, q.sy - r * 3)
          ctx.lineTo(q.sx, q.sy + r * 3)
          ctx.stroke()
          if (q.boat.id === p.myBoatId || q.boat.id === p.selectedId) {
            ctx.strokeStyle = `rgba(255,255,255,${0.7 * pal.starness})`
            ctx.lineWidth = 1.2
            ctx.beginPath()
            ctx.arc(q.sx, q.sy, r * 4 + 2, 0, Math.PI * 2)
            ctx.stroke()
            if (q.boat.id === p.myBoatId && pal.starness > 0.5) {
              ctx.fillStyle = `rgba(255,255,255,${0.9 * pal.starness})`
              ctx.font = '600 11px Inter, system-ui, sans-serif'
              ctx.textAlign = 'center'
              ctx.fillText('Tú', q.sx, q.sy + r * 4 + 14)
            }
          }
          if (p.big && pal.starness > 0.6) {
            ctx.fillStyle = `rgba(230,236,255,${0.55 * pal.starness})`
            ctx.font = '500 12px Inter, system-ui, sans-serif'
            ctx.textAlign = 'center'
            ctx.fillText(q.boat.display_name, q.sx, q.sy + r * 4 + 12)
          }
        }
      }

      // horn effects
      const effs = p.effects ?? []
      const nowMs = Date.now()
      for (const ef of effs) {
        const age = nowMs - ef.t0
        if (age < 0 || age > EFFECT_MS) continue
        const q = byId.get(ef.to_boat)
        if (!q) continue
        const night = pal.starness > 0.5
        const cx = night ? q.sx : q.bx
        const cy = night ? q.sy : q.by - q.s * 0.6
        const k = age / EFFECT_MS
        if (ef.kind === 'interest') {
          drawSparkle(ctx, cx, cy, k, unit * (p.big ? 1.3 : 1), q.boat.color, t)
          ctx.globalAlpha = 1 - smoothstep(0.65, 1, k)
          ctx.fillStyle = '#fff'
          ctx.font = `800 ${p.big ? 28 : 16}px Inter, system-ui, sans-serif`
          ctx.textAlign = 'center'
          ctx.shadowColor = 'rgba(0,0,0,0.5)'
          ctx.shadowBlur = 8
          ctx.fillText('✨ ¡Le interesa!', cx, cy - unit * 1.8 - k * unit * 2)
          ctx.shadowBlur = 0
          ctx.globalAlpha = 1
          continue
        }
        // glow flash on the target
        const flash = 1 - smoothstep(0, 0.5, k)
        if (flash > 0) {
          const fr = unit * (p.big ? 4 : 3)
          const fg = ctx.createRadialGradient(cx, cy, 0, cx, cy, fr)
          fg.addColorStop(0, `rgba(255,245,200,${0.6 * flash})`)
          fg.addColorStop(1, 'rgba(255,245,200,0)')
          ctx.fillStyle = fg
          ctx.fillRect(cx - fr, cy - fr, fr * 2, fr * 2)
        }
        for (let i = 0; i < 4; i++) {
          const kk = (k * 1.6 - i * 0.2)
          if (kk <= 0 || kk >= 1) continue
          ctx.strokeStyle = night ? `rgba(255,240,180,${1 - kk})` : `rgba(255,255,255,${1 - kk})`
          ctx.lineWidth = (p.big ? 4 : 2.5) * (1 - kk * 0.6)
          ctx.beginPath()
          ctx.arc(cx, cy, unit * (0.6 + kk * (p.big ? 5 : 3.5)), 0, Math.PI * 2)
          ctx.stroke()
        }
        ctx.globalAlpha = 1 - smoothstep(0.65, 1, k)
        ctx.fillStyle = '#fff'
        ctx.font = `800 ${p.big ? 30 : 18}px Inter, system-ui, sans-serif`
        ctx.textAlign = 'center'
        ctx.shadowColor = 'rgba(0,0,0,0.5)'
        ctx.shadowBlur = 8
        ctx.fillText(ef.kind === 'wink' ? 'Guiño ✦' : '¡Bocinazo!', cx, cy - unit * 1.6 - k * unit * 2)
        ctx.shadowBlur = 0
        ctx.globalAlpha = 1
      }
    }
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [])

  const handlePointer = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const onSelect = propsRef.current.onSelect
    if (!onSelect) return
    const rect = ev.currentTarget.getBoundingClientRect()
    const x = ev.clientX - rect.left
    const y = ev.clientY - rect.top
    const night = starnessRef.current > 0.5
    let best: Placed | null = null
    let bestD = Infinity
    for (const q of placedRef.current) {
      const px = night ? q.sx : q.bx
      const py = night ? q.sy : q.by - q.s * 0.6
      const d = Math.hypot(px - x, py - y)
      const lim = Math.max(26, (night ? q.sr * 5 : q.s * 1.4) + 10)
      if (d < lim && d < bestD) {
        best = q
        bestD = d
      }
    }
    onSelect(best ? best.boat : null)
  }

  return <canvas ref={canvasRef} className="scene" onPointerUp={handlePointer} />
}

function hexA(hex: string, a: number): string {
  const n = parseInt((hex || '#ffffff').replace('#', '').slice(0, 6), 16) || 0xffffff
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}

function drawBoat(
  ctx: CanvasRenderingContext2D,
  q: Placed,
  t: number,
  alpha: number,
  lantern: number,
  mine: boolean,
  selected: boolean,
  unit: number,
  dayness: number,
) {
  const ic = Math.min(q.boat.interest_count || 0, 10)
  const boost = ic / 10
  const { bx: x, by: y, s } = q
  const color = q.boat.color || '#ffffff'
  const tilt = Math.sin(t * 1.3 + q.depth * 9) * 0.06
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.translate(x, y)
  ctx.rotate(tilt)

  // daytime interest halo: boats people like glow in their own color
  if (boost > 0 && dayness > 0.2) {
    const hr = s * (1.4 + boost * 1.2)
    const hg = ctx.createRadialGradient(0, -s * 0.6, 0, 0, -s * 0.6, hr)
    hg.addColorStop(0, hexA(color, (0.18 + 0.32 * boost) * (0.8 + 0.2 * Math.sin(t * 2 + q.depth * 7))))
    hg.addColorStop(1, hexA(color, 0))
    ctx.fillStyle = hg
    ctx.fillRect(-hr, -s * 0.6 - hr, hr * 2, hr * 2)
  }

  // reflection
  ctx.fillStyle = hexA(color, 0.18)
  ctx.fillRect(-s * 0.7, s * 0.28, s * 1.4, s * 0.25)

  // hull
  ctx.fillStyle = '#2a1d18'
  ctx.beginPath()
  ctx.moveTo(-s, 0)
  ctx.lineTo(s, 0)
  ctx.lineTo(s * 0.7, s * 0.32)
  ctx.lineTo(-s * 0.7, s * 0.32)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = color
  ctx.fillRect(-s * 0.95, -s * 0.02, s * 1.9, s * 0.08)

  // mast
  ctx.strokeStyle = '#e8e0d0'
  ctx.lineWidth = Math.max(1, s * 0.07)
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.lineTo(0, -s * 1.5)
  ctx.stroke()

  // sails
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(s * 0.06, -s * 1.45)
  ctx.lineTo(s * 0.06, -s * 0.12)
  ctx.lineTo(s * 0.85, -s * 0.12)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = hexA(color, 0.75)
  ctx.beginPath()
  ctx.moveTo(-s * 0.06, -s * 1.15)
  ctx.lineTo(-s * 0.06, -s * 0.12)
  ctx.lineTo(-s * 0.6, -s * 0.12)
  ctx.closePath()
  ctx.fill()

  // lantern
  if (lantern > 0.01) {
    const fl = 0.85 + 0.15 * Math.sin(t * 9 + q.depth * 30)
    const la = lantern * fl
    const ly = -s * 0.55
    const lr = s * (1.3 + boost * 1.4)
    const gr = ctx.createRadialGradient(-s * 0.18, ly, 0, -s * 0.18, ly, lr)
    gr.addColorStop(0, `rgba(255,200,90,${Math.min(1, (0.75 + 0.25 * boost) * la)})`)
    gr.addColorStop(1, 'rgba(255,170,60,0)')
    ctx.fillStyle = gr
    ctx.fillRect(-s * 0.18 - lr, ly - lr, lr * 2, lr * 2)
    ctx.fillStyle = `rgba(255,236,170,${la})`
    ctx.beginPath()
    ctx.arc(-s * 0.18, ly, Math.max(1.5, s * 0.1), 0, Math.PI * 2)
    ctx.fill()
    // water reflection
    ctx.fillStyle = `rgba(255,190,90,${0.25 * la})`
    ctx.fillRect(-s * 0.25, s * 0.38, s * 0.14, s * 0.9)
  }
  ctx.restore()

  if (mine || selected) {
    ctx.save()
    ctx.globalAlpha = Math.max(alpha, 0.6)
    ctx.strokeStyle = mine ? 'rgba(255,255,255,0.9)' : 'rgba(255,240,180,0.9)'
    ctx.lineWidth = 1.5
    ctx.setLineDash([4, 4])
    ctx.beginPath()
    ctx.ellipse(x, y - s * 0.5, s * 1.4, s * 1.3, 0, 0, Math.PI * 2)
    ctx.stroke()
    ctx.setLineDash([])
    if (mine) {
      ctx.fillStyle = '#fff'
      ctx.font = `700 ${Math.max(11, unit * 0.6)}px Inter, system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.fillText('Tú', x, y - s * 1.95)
    }
    ctx.restore()
  }
}

function drawSparkle(ctx: CanvasRenderingContext2D, cx: number, cy: number, k: number, unit: number, color: string, t: number) {
  const fade = 1 - smoothstep(0.6, 1, k)
  // pulsing glow in the boat's color
  const pulse = 0.6 + 0.4 * Math.sin(k * Math.PI * 6)
  const gr = unit * (2 + k * 3)
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, gr)
  g.addColorStop(0, hexA(color, 0.7 * fade * pulse))
  g.addColorStop(0.4, `rgba(255,240,200,${0.35 * fade * pulse})`)
  g.addColorStop(1, hexA(color, 0))
  ctx.fillStyle = g
  ctx.fillRect(cx - gr, cy - gr, gr * 2, gr * 2)
  // 4-point sparkles flying outward
  const n = 10
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * Math.PI * 2 + t * 0.6
    const dist = unit * (0.8 + ease(Math.min(1, k * 1.4)) * 3.2) * (i % 2 ? 0.75 : 1)
    const px = cx + Math.cos(ang) * dist
    const py = cy + Math.sin(ang) * dist
    const r = unit * (i % 2 ? 0.28 : 0.42) * fade
    if (r <= 0.2) continue
    ctx.fillStyle = i % 3 === 0 ? hexA(color, fade) : `rgba(255,250,220,${fade})`
    ctx.beginPath()
    ctx.moveTo(px, py - r * 2)
    ctx.quadraticCurveTo(px, py, px + r * 2, py)
    ctx.quadraticCurveTo(px, py, px, py + r * 2)
    ctx.quadraticCurveTo(px, py, px - r * 2, py)
    ctx.quadraticCurveTo(px, py, px, py - r * 2)
    ctx.fill()
  }
}

function hexRgb(hex: string): [number, number, number] {
  const n = parseInt((hex || '#ffffff').replace('#', '').slice(0, 6), 16)
  const v = Number.isFinite(n) ? n : 0xffffff
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
}

/** Deterministic sky targets: fleets cluster around a centroid (R2 seq of fleet_id), each boat offset by hash(id). */
function buildModel(
  boats: PublicBoat[],
  cons: Constellation[],
  W: number,
  H: number,
  horizon: number,
  small: boolean,
  isBig: boolean,
  prev: Model | null,
  now: number,
  reserved: Rect[] = [],
): Model {
  const groups = new Map<number, PublicBoat[]>()
  for (const b of boats) {
    if (b.fleet_id == null) continue
    const g = groups.get(b.fleet_id)
    if (g) g.push(b)
    else groups.set(b.fleet_id, [b])
  }
  const slot = new Map<string, number>() // member index within its fleet (sorted by id)
  for (const g of groups.values()) {
    g.sort((a, b) => (a.id < b.id ? -1 : 1))
    g.forEach((b, i) => slot.set(b.id, i))
  }
  const names = new Map(cons.map((c) => [c.id, c.name]))
  const prevF = new Map((prev?.fleets ?? []).map((f) => [f.fid, f]))
  const targets = new Map<string, { x: number; y: number }>()
  const fleets: Fleet[] = []
  // fleet centroids: grid cells by sorted fleet id (no overlaps), jittered by hash(fleet_id)
  const fids = [...groups.keys()].filter((f) => groups.get(f)!.length >= 2).sort((a, b) => a - b)
  const k = fids.length
  const cols = Math.max(1, small ? Math.min(k, 2) : Math.min(k, k > 6 ? 4 : 3))
  const rows = Math.max(1, Math.ceil(k / cols))
  // usable sky box (big screen avoids title top-left and legend top-right)
  const x0 = W * (small ? 0.04 : 0.05)
  const x1 = W * (small ? 0.96 : isBig ? 0.74 : 0.95)
  const y0 = horizon * (small ? 0.16 : 0.3)
  const y1 = horizon * 0.9
  const cellW = (x1 - x0) / cols
  const cellH = (y1 - y0) / rows
  const centers = new Map<number, { cx: number; cy: number; R: number }>()
  fids.forEach((fid, i) => {
    const n = groups.get(fid)!.length
    const R = Math.min(0.4 * Math.min(cellW, cellH), Math.min(W, horizon) * (isBig ? 0.09 + 0.04 * Math.sqrt(n) : 0.07 + 0.035 * Math.sqrt(n)))
    const col = i % cols
    const row = Math.floor(i / cols)
    const jx = (hash(String(fid), 31) - 0.5) * Math.max(0, cellW - 2 * R) * 0.8
    const jy = (hash(String(fid), 32) - 0.5) * Math.max(0, cellH - 2 * R) * 0.8
    // stagger alternate rows so the sky doesn't look like a table
    const stagger = rows > 1 && row % 2 ? cellW * 0.18 : 0
    const cx = Math.min(x1 - R, Math.max(x0 + R, x0 + cellW * (col + 0.5) + jx + stagger))
    centers.set(fid, { cx, cy: y0 + cellH * (row + 0.5) + jy, R: reserved.length ? R * 0.75 : R })
  })

  // ---- collision pass: keep fleet clusters (+ their label) and lone stars clear of reserved UI + each other ----
  const pad = 10
  const obstacles: Rect[] = reserved.map((r) => ({ x: r.x - pad, y: r.y - pad, w: r.w + 2 * pad, h: r.h + 2 * pad }))
  const overlap = (a: Rect) => {
    let s = 0
    for (const o of obstacles) {
      const ix = Math.min(a.x + a.w, o.x + o.w) - Math.max(a.x, o.x)
      const iy = Math.min(a.y + a.h, o.y + o.h) - Math.max(a.y, o.y)
      if (ix > 0 && iy > 0) s += ix * iy
    }
    return s
  }
  const fs = isBig ? 26 : 14
  const fleetBox = (fid: number, cx: number, cy: number, R: number): Rect => {
    const lw = (names.get(fid) ?? '').length * fs * 0.55 + 16
    const hw = Math.max(R + 10, lw / 2)
    const top = cy - R * 0.85 - 22 - fs // label sits above the highest star
    return { x: cx - hw, y: top, w: hw * 2, h: cy + R * 0.85 + 16 - top }
  }
  const skyTop = Math.max(4, horizon * 0.02)
  const skyBot = horizon * 0.93
  for (const fid of fids) {
    const c = centers.get(fid)!
    let best = fleetBox(fid, c.cx, c.cy, c.R)
    let bestS = overlap(best)
    let bx = c.cx
    let by = c.cy
    for (let j = 0; j < 64 && bestS > 0; j++) {
      const cx = c.R + hash(fid + ':' + j, 41) * Math.max(0, W - 2 * c.R)
      const cy = skyTop + c.R * 0.85 + 22 + fs + hash(fid + ':' + j, 42) * Math.max(0, skyBot - c.R * 0.85 - (skyTop + c.R * 0.85 + 22 + fs))
      const box = fleetBox(fid, cx, cy, c.R)
      const s = overlap(box)
      if (s < bestS) [best, bestS, bx, by] = [box, s, cx, cy]
    }
    c.cx = bx
    c.cy = by
    obstacles.push(best)
  }

  for (const b of boats) {
    const n = Number(b.boat_no) || Math.floor(hash(b.id, 10) * 1000)
    const g = b.fleet_id == null ? undefined : groups.get(b.fleet_id)
    if (!g || g.length < 2) {
      // lone star: legacy R2 spot first, then deterministic hash candidates; fall back to least-overlapping
      let bx = W * (0.06 + 0.88 * frac(0.25 + n * R2_A2))
      let by = horizon * (0.08 + 0.78 * frac(0.75 + n * R2_A1))
      const r = 9
      let best: Rect = { x: bx - r, y: by - r, w: 2 * r, h: 2 * r }
      let bestS = overlap(best)
      for (let j = 0; j < 40 && bestS > 0; j++) {
        const x = W * (0.05 + 0.9 * hash(b.id + ':' + j, 43))
        const y = skyTop + r + hash(b.id + ':' + j, 44) * (skyBot - skyTop - 2 * r)
        const box = { x: x - r, y: y - r, w: 2 * r, h: 2 * r }
        const s = overlap(box)
        if (s < bestS) [best, bestS, bx, by] = [box, s, x, y]
      }
      obstacles.push(best)
      targets.set(b.id, { x: bx, y: by })
      continue
    }
    const { cx, cy, R } = centers.get(b.fleet_id as number)!
    // even angular spread + per-boat jitter so members never stack, shape still varies per fleet
    const i = slot.get(b.id) ?? 0
    const ang = hash(String(b.fleet_id), 33) * Math.PI * 2 + (i / g.length) * Math.PI * 2 + (hash(b.id, 21) - 0.5) * (2.4 / g.length)
    const rad = R * (g.length <= 2 ? 0.9 : 0.5 + 0.5 * hash(b.id, 22))
    targets.set(b.id, { x: cx + Math.cos(ang) * rad, y: cy + Math.sin(ang) * rad * 0.85 })
  }

  for (const [fid, g] of groups) {
    if (g.length < 2) continue
    const ids = g.map((b) => b.id)
    const name = names.get(fid) ?? ''
    const sig = ids.join(',') + '|' + name
    // Prim's MST on targets (O(n^2), n is small)
    const pts = ids.map((id) => targets.get(id)!)
    const inTree = new Array(pts.length).fill(false)
    const dist = new Array(pts.length).fill(Infinity)
    const from = new Array(pts.length).fill(-1)
    const edges: Array<[number, number]> = []
    dist[0] = 0
    for (let it = 0; it < pts.length; it++) {
      let u = -1
      for (let i = 0; i < pts.length; i++) if (!inTree[i] && (u < 0 || dist[i] < dist[u])) u = i
      inTree[u] = true
      if (from[u] >= 0) edges.push([from[u], u])
      for (let v = 0; v < pts.length; v++) {
        if (inTree[v]) continue
        const d = (pts[u].x - pts[v].x) ** 2 + (pts[u].y - pts[v].y) ** 2
        if (d < dist[v]) {
          dist[v] = d
          from[v] = u
        }
      }
    }
    let r = 0
    let gg = 0
    let bb = 0
    for (const b of g) {
      const c = hexRgb(b.color)
      r += c[0]
      gg += c[1]
      bb += c[2]
    }
    const c = g.length
    const line = `${Math.round((r / c) * 0.6 + 200 * 0.4)},${Math.round((gg / c) * 0.6 + 215 * 0.4)},${Math.round((bb / c) * 0.6 + 255 * 0.4)}`
    const old = prevF.get(fid)
    const same = old && old.sig === sig
    fleets.push({
      fid,
      name,
      ids,
      sig,
      edges,
      line,
      // keep the animation if only the size changed; restart it when membership or name changes
      drawStart: same || (old && old.ids.join(',') === ids.join(',')) ? old!.drawStart : now,
      pulseAt: old?.pulseAt ?? 0,
    })
  }
  return { boats, cons, W, H, big: isBig, res: undefined, targets, fleets }
}
