import { useEffect, useRef, useState } from 'react'
import { skyPalette } from '../lib/sky'
import './meteor.css'

export type MeteorPayload = { id: string; startX: number; startY: number; endX: number; endY: number; durationMs: number; t0: number }
export type MeteorCatchPayload = { id: string; boat_id: string; at: number }
export type MeteorWonPayload = { id: string; boat_id: string }
export type MeteorEvent = 'meteor' | 'meteor_catch' | 'meteor_won'
export type MeteorSend = (event: MeteorEvent, payload: MeteorPayload | MeteorCatchPayload | MeteorWonPayload) => void

// In-page bus: useHarbor re-emits realtime meteor events here.
const EVT = 'dpac:meteor'
type BusDetail = { event: MeteorEvent; payload: unknown }
export function emitMeteorEvent(event: MeteorEvent, payload: unknown) {
  window.dispatchEvent(new CustomEvent<BusDetail>(EVT, { detail: { event, payload } }))
}
export function onMeteorEvent(fn: (event: MeteorEvent, payload: unknown) => void) {
  const h = (e: Event) => {
    const d = (e as CustomEvent<BusDetail>).detail
    if (d) fn(d.event, d.payload)
  }
  window.addEventListener(EVT, h)
  return () => window.removeEventListener(EVT, h)
}
/** Convenience for /screen feed. */
export function onMeteorWon(fn: (p: MeteorWonPayload) => void) {
  return onMeteorEvent((ev, p) => {
    const o = p as Partial<MeteorWonPayload> | null
    if (ev === 'meteor_won' && o && typeof o.id === 'string' && typeof o.boat_id === 'string') fn({ id: o.id, boat_id: o.boat_id })
  })
}

const INTERVAL_MS = 20_000
const HIT_R = 70

type Live = MeteorPayload & { start: number; caught: boolean }

function rand(a: number, b: number) {
  return a + Math.random() * (b - a)
}

type Props = {
  /** /screen: referee that launches meteors and picks winners. */
  host?: boolean
  myBoatId?: string | null
  getHour: () => number
  nameOf: (id: string) => string
  send: MeteorSend
  onToast?: (msg: string) => void
}

export default function MeteorGame({ host = false, myBoatId = null, getHour, nameOf, send, onToast }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const hitRef = useRef<HTMLButtonElement>(null)
  const live = useRef<Live | null>(null)
  const seen = useRef<Set<string>>(new Set())
  const won = useRef<Set<string>>(new Set())
  const [banner, setBanner] = useState<string | null>(null)
  const [touched, setTouched] = useState(false)
  const [score, setScore] = useState<Record<string, number>>({})
  const props = useRef({ myBoatId, nameOf, send, onToast, getHour })
  props.current = { myBoatId, nameOf, send, onToast, getHour }

  // Event handling
  useEffect(() => {
    let bannerT = 0
    return onMeteorEvent((ev, raw) => {
      const o = raw as Record<string, unknown> | null
      if (!o || typeof o.id !== 'string') return
      if (ev === 'meteor') {
        const p = o as unknown as MeteorPayload
        if (seen.current.has(p.id) || typeof p.startX !== 'number') return
        seen.current.add(p.id)
        live.current = { ...p, start: performance.now(), caught: false }
        setTouched(false)
      } else if (ev === 'meteor_catch' && host) {
        const p = o as unknown as MeteorCatchPayload
        if (typeof p.boat_id !== 'string' || won.current.has(p.id)) return
        won.current.add(p.id)
        props.current.send('meteor_won', { id: p.id, boat_id: p.boat_id })
      } else if (ev === 'meteor_won') {
        const p = o as unknown as MeteorWonPayload
        if (typeof p.boat_id !== 'string') return
        won.current.add(p.id)
        if (live.current && live.current.id === p.id) live.current.caught = true
        setBanner(`⭐ ${props.current.nameOf(p.boat_id)} atrapó la estrella fugaz`)
        window.clearTimeout(bannerT)
        bannerT = window.setTimeout(() => setBanner(null), 5000)
        if (host) setScore((s) => ({ ...s, [p.boat_id]: (s[p.boat_id] ?? 0) + 1 }))
        if (p.boat_id === props.current.myBoatId) {
          props.current.onToast?.('¡Atrapaste la estrella fugaz! 🌠')
          navigator.vibrate?.([100, 50, 200])
        }
      }
    })
  }, [host])

  // Host launcher
  useEffect(() => {
    if (!host) return
    const id = window.setInterval(() => {
      if (skyPalette(props.current.getHour()).starness <= 0.35) return
      const fromLeft = Math.random() < 0.5
      const startX = fromLeft ? rand(0.05, 0.35) : rand(0.65, 0.95)
      const p: MeteorPayload = {
        id: `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        startX,
        startY: rand(0.05, 0.2),
        endX: fromLeft ? startX + rand(0.35, 0.55) : startX - rand(0.35, 0.55),
        endY: rand(0.35, 0.55),
        durationMs: 3500,
        t0: Date.now(),
      }
      props.current.send('meteor', p)
    }, INTERVAL_MS)
    return () => window.clearInterval(id)
  }, [host])

  // Render loop
  useEffect(() => {
    const cv = canvasRef.current
    const g = cv?.getContext('2d')
    if (!cv || !g) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const resize = () => {
      cv.width = Math.floor(window.innerWidth * dpr)
      cv.height = Math.floor(window.innerHeight * dpr)
    }
    resize()
    window.addEventListener('resize', resize)
    let raf = 0
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      const W = window.innerWidth
      const H = window.innerHeight
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, W, H)
      const m = live.current
      const hit = hitRef.current
      if (!m) {
        if (hit) hit.style.display = 'none'
        return
      }
      const k = (now - m.start) / m.durationMs
      if (k >= 1.15) {
        live.current = null
        if (hit) hit.style.display = 'none'
        return
      }
      const kk = Math.min(1, k)
      const x0 = m.startX * W
      const y0 = m.startY * H
      const x1 = m.endX * W
      const y1 = m.endY * H
      const hx = x0 + (x1 - x0) * kk
      const hy = y0 + (y1 - y0) * kk
      const fade = k > 1 ? 1 - (k - 1) / 0.15 : Math.min(1, k * 6)
      // tail
      const tl = Math.min(kk, 0.35)
      const tx = hx - (x1 - x0) * tl
      const ty = hy - (y1 - y0) * tl
      g.globalCompositeOperation = 'lighter'
      const grad = g.createLinearGradient(hx, hy, tx, ty)
      const gold = m.caught
      grad.addColorStop(0, gold ? `rgba(255,215,120,${fade})` : `rgba(255,255,255,${fade})`)
      grad.addColorStop(0.3, gold ? `rgba(255,190,80,${0.5 * fade})` : `rgba(170,210,255,${0.5 * fade})`)
      grad.addColorStop(1, 'rgba(120,160,255,0)')
      g.strokeStyle = grad
      g.lineCap = 'round'
      g.lineWidth = 6
      g.beginPath()
      g.moveTo(hx, hy)
      g.lineTo(tx, ty)
      g.stroke()
      g.lineWidth = 2
      g.stroke()
      // head glow
      const r = 26
      const hg = g.createRadialGradient(hx, hy, 0, hx, hy, r)
      hg.addColorStop(0, `rgba(255,255,255,${fade})`)
      hg.addColorStop(0.25, gold ? `rgba(255,220,130,${0.8 * fade})` : `rgba(200,230,255,${0.8 * fade})`)
      hg.addColorStop(1, 'rgba(120,170,255,0)')
      g.fillStyle = hg
      g.beginPath()
      g.arc(hx, hy, r, 0, Math.PI * 2)
      g.fill()
      // sparkles
      for (let i = 0; i < 6; i++) {
        const s = Math.random() * tl
        const sx = hx - (x1 - x0) * s + rand(-8, 8)
        const sy = hy - (y1 - y0) * s + rand(-8, 8)
        g.fillStyle = `rgba(255,255,255,${Math.random() * fade})`
        g.fillRect(sx, sy, 2, 2)
      }
      g.globalCompositeOperation = 'source-over'
      if (hit) {
        const can = !!props.current.myBoatId && !m.caught && k < 1
        hit.style.display = can ? 'block' : 'none'
        hit.style.transform = `translate(${hx - HIT_R}px, ${hy - HIT_R}px)`
      }
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
    }
  }, [])

  const tap = () => {
    const m = live.current
    const me = props.current.myBoatId
    if (!m || !me || m.caught || touched) return
    setTouched(true)
    navigator.vibrate?.(30)
    props.current.send('meteor_catch', { id: m.id, boat_id: me, at: Date.now() })
    window.setTimeout(() => setTouched(false), 1500)
  }

  const top = Object.entries(score)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)

  return (
    <>
      <canvas ref={canvasRef} className="meteor-canvas" />
      <button
        ref={hitRef}
        type="button"
        aria-label="Atrapa la estrella fugaz"
        className="meteor-hit"
        style={{ width: HIT_R * 2, height: HIT_R * 2, display: 'none' }}
        onPointerDown={tap}
      />
      {touched && <div className="meteor-touched">¡La tocaste!</div>}
      {banner && <div className="meteor-banner">{banner}</div>}
      {host && top.length > 0 && (
        <div className="meteor-score">
          <div className="meteor-score-title">🌠 Estrellas fugaces</div>
          <ol>
            {top.map(([id, n]) => (
              <li key={id}>
                <span>{nameOf(id)}</span>
                <b>{n}</b>
              </li>
            ))}
          </ol>
        </div>
      )}
    </>
  )
}
