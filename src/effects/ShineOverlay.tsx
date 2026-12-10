import { useEffect, useRef, useState } from 'react'
import { isAudioUnlocked, playHorn, unlockAudio } from './hornSound'

export type ShinePayload = { boat_id: string; color: string }

// Tiny in-page bus so the overlay doesn't need its own realtime channel.
const SHINE_EVT = 'dpac:shine'
const HORN_EVT = 'dpac:horn'
export function emitShine(p: ShinePayload) {
  window.dispatchEvent(new CustomEvent<ShinePayload>(SHINE_EVT, { detail: p }))
}
export function emitHornHeard(kind: 'horn' | 'wink') {
  window.dispatchEvent(new CustomEvent<'horn' | 'wink'>(HORN_EVT, { detail: kind }))
}

type P = { x: number; y: number; vx: number; vy: number; r: number; life: number; max: number; color: string; ph: number }
const MAX_PARTICLES = 300

function hash(s: string) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return (h >>> 0) / 4294967295
}

/** Full-screen, pointer-events:none particle canvas. `big` = /screen mode (bigger particles + quiet horn sounds + audio hint). */
export default function ShineOverlay({ big = false }: { big?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const parts = useRef<P[]>([])
  const raf = useRef<number | null>(null)
  const [hint, setHint] = useState(big && !isAudioUnlocked())

  useEffect(() => {
    const cv = canvasRef.current
    if (!cv) return
    const g = cv.getContext('2d')
    if (!g) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const resize = () => {
      cv.width = Math.floor(window.innerWidth * dpr)
      cv.height = Math.floor(window.innerHeight * dpr)
    }
    resize()
    window.addEventListener('resize', resize)

    let last = 0
    const tick = (now: number) => {
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016
      last = now
      const W = window.innerWidth
      const H = window.innerHeight
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, W, H)
      g.globalCompositeOperation = 'lighter'
      const arr = parts.current
      for (let i = arr.length - 1; i >= 0; i--) {
        const p = arr[i]
        p.life += dt
        if (p.life >= p.max) {
          arr.splice(i, 1)
          continue
        }
        p.ph += dt * 2
        p.x += (p.vx + Math.sin(p.ph) * 18) * dt
        p.y += p.vy * dt
        p.vy *= 0.995
        const k = p.life / p.max
        const a = k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85
        const r = p.r * (1 - k * 0.4)
        const grd = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 3)
        grd.addColorStop(0, `rgba(255,255,255,${a})`)
        grd.addColorStop(0.25, p.color)
        grd.addColorStop(1, 'rgba(0,0,0,0)')
        g.globalAlpha = a
        g.fillStyle = grd
        g.beginPath()
        g.arc(p.x, p.y, r * 3, 0, Math.PI * 2)
        g.fill()
      }
      g.globalAlpha = 1
      g.globalCompositeOperation = 'source-over'
      if (arr.length) raf.current = requestAnimationFrame(tick)
      else {
        raf.current = null
        last = 0
        g.clearRect(0, 0, W, H)
      }
    }

    const onShine = (e: Event) => {
      const d = (e as CustomEvent<ShinePayload>).detail
      if (!d) return
      const W = window.innerWidth
      const H = window.innerHeight
      const cx = (0.15 + 0.7 * ((hash(d.boat_id) + Math.random() * 0.3) % 1)) * W
      const scale = big ? 2.2 : 1
      const n = 25
      const room = MAX_PARTICLES - parts.current.length
      if (room <= 0) parts.current.splice(0, n)
      for (let i = 0; i < n; i++) {
        parts.current.push({
          x: cx + (Math.random() - 0.5) * W * 0.12,
          y: H + 10 + Math.random() * 40,
          vx: (Math.random() - 0.5) * 40,
          vy: -(H * (0.28 + Math.random() * 0.22)),
          r: (2 + Math.random() * 2.5) * scale,
          life: 0,
          max: 2 + Math.random() * 0.6,
          color: /^#[0-9a-f]{3,8}$/i.test(d.color) ? d.color : '#ffe9a8',
          ph: Math.random() * 6.28,
        })
      }
      if (raf.current == null) raf.current = requestAnimationFrame(tick)
    }
    const onHorn = (e: Event) => {
      if (!big) return
      const k = (e as CustomEvent<'horn' | 'wink'>).detail
      playHorn(k === 'wink' ? 'wink' : 'horn', 0.35)
    }

    window.addEventListener(SHINE_EVT, onShine)
    window.addEventListener(HORN_EVT, onHorn)
    return () => {
      window.removeEventListener(SHINE_EVT, onShine)
      window.removeEventListener(HORN_EVT, onHorn)
      window.removeEventListener('resize', resize)
      if (raf.current != null) cancelAnimationFrame(raf.current)
      raf.current = null
    }
  }, [big])

  useEffect(() => {
    if (!big) return
    const unlock = () => {
      unlockAudio()
      setHint(false)
    }
    window.addEventListener('pointerdown', unlock)
    window.addEventListener('keydown', unlock)
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
  }, [big])

  return (
    <>
      <canvas
        ref={canvasRef}
        aria-hidden
        style={{ position: 'fixed', inset: 0, width: '100vw', height: '100vh', pointerEvents: 'none', zIndex: 40 }}
      />
      {hint && (
        <div
          style={{
            position: 'fixed',
            left: '50%',
            bottom: 18,
            transform: 'translateX(-50%)',
            padding: '6px 14px',
            borderRadius: 999,
            background: 'rgba(10,20,45,0.6)',
            color: '#fff',
            fontSize: 14,
            opacity: 0.8,
            pointerEvents: 'none',
            zIndex: 41,
          }}
        >
          Toca para activar sonido 🔊
        </div>
      )}
    </>
  )
}
