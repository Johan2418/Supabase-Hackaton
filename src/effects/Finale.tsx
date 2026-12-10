import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { SkyState } from '../lib/sky'
import './finale.css'

type Phase = 'idle' | 'in' | 'line2' | 'out'

const ZOOM_IN_MS = 6000
const LINE2_DELAY_MS = 1500
const HOLD_MS = 10000
const OUT_MS = 4000

/**
 * Pitch-closing finale for /screen. Wraps the scene (for the zoom) and renders
 * letterbox + text overlay. Triggers: end of "Del día a la noche" (override,
 * speed 0, base_hour≈20.5 after speed>0), override at base_hour 20.75, or key "F".
 */
export default function Finale({ skyState, children }: { skyState: SkyState | null; children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [line1, setLine1] = useState(false)
  const timers = useRef<number[]>([])
  const running = useRef(false)
  const wasMoving = useRef(false)
  const lastKey = useRef('')

  const play = () => {
    if (running.current) return
    running.current = true
    timers.current.forEach((t) => window.clearTimeout(t))
    const at = (ms: number, fn: () => void) => timers.current.push(window.setTimeout(fn, ms))
    setPhase('in')
    at(1800, () => setLine1(true))
    at(1800 + LINE2_DELAY_MS, () => setPhase('line2'))
    const outAt = ZOOM_IN_MS + HOLD_MS
    at(outAt, () => setPhase('out'))
    at(outAt + OUT_MS, () => {
      setPhase('idle')
      setLine1(false)
      running.current = false
    })
  }
  const playRef = useRef(play)
  playRef.current = play

  // sky_state triggers
  useEffect(() => {
    if (!skyState) return
    const speed = Number(skyState.speed ?? 0)
    const base = Number(skyState.base_hour ?? NaN)
    const override = skyState.mode === 'override'
    const key = `${skyState.mode}|${base}|${speed}|${(skyState as { anchor_at?: string | null }).anchor_at ?? ''}`
    const changed = key !== lastKey.current
    lastKey.current = key
    if (override && speed > 0) {
      wasMoving.current = true
      return
    }
    if (!changed) return
    const endOfSequence = override && speed === 0 && Math.abs(base - 20.5) < 0.05 && wasMoving.current
    const manualSlider = override && base === 20.75
    if (endOfSequence || manualSlider) {
      wasMoving.current = false
      playRef.current()
    }
    if (!override) wasMoving.current = false
  }, [skyState])

  // keyboard trigger
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      if (e.key === 'f' || e.key === 'F') playRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), [])

  const active = phase === 'in' || phase === 'line2'
  const zoomCls = `finale-zoom${active ? ' on' : ''}${phase === 'out' ? ' out' : ''}`
  const layerCls = `finale-layer${active ? ' on' : ''}${phase === 'out' ? ' out' : ''}`

  return (
    <>
      <div className={zoomCls}>{children}</div>
      <div className={layerCls} aria-hidden>
        <div className="finale-bar top" />
        <div className="finale-bar bottom" />
        <div className="finale-text">
          <div className={`finale-line${line1 ? ' show' : ''}`}>Llegaron como barcos.</div>
          <div className={`finale-line${phase === 'line2' || (phase === 'out' && line1) ? ' show' : ''}`}>
            Se van como estrellas.
          </div>
        </div>
      </div>
    </>
  )
}
