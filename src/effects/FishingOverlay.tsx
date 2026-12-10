import { useEffect, useRef, useState } from 'react'
import type { PublicBoat } from '../lib/types'
import './fishing.css'

export type CatchPayload = { from_boat: string; to_boat: string }

// tiny module-level bus so useHarbor (receiver) and /screen (feed) stay decoupled
type Listener = (p: CatchPayload) => void
const listeners = new Set<Listener>()
export function emitCatchHeard(p: CatchPayload) {
  listeners.forEach((l) => l(p))
}
export function onCatchHeard(l: Listener): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

const RECENT_KEY = 'dpac.recentCatches'
let memRecent: string[] = []
function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
    if (Array.isArray(v)) return v.filter((x) => typeof x === 'string')
  } catch {
    /* ignore */
  }
  return memRecent
}
function pushRecent(id: string) {
  memRecent = [...readRecent().filter((x) => x !== id), id].slice(-5)
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(memRecent))
  } catch {
    /* ignore */
  }
}

/** Random other boat: prefer non-seed, avoid last 5 catches. */
export function pickCatch(boats: PublicBoat[], myId: string): PublicBoat | null {
  const others = boats.filter((b) => b.id !== myId)
  if (!others.length) return null
  const recent = new Set(readRecent())
  const tiers = [
    others.filter((b) => !b.is_seed && !recent.has(b.id)),
    others.filter((b) => !recent.has(b.id)),
    others.filter((b) => !b.is_seed),
    others,
  ]
  const pool = tiers.find((t) => t.length) ?? others
  const pick = pool[Math.floor(Math.random() * pool.length)]
  pushRecent(pick.id)
  return pick
}

let ctx: AudioContext | null = null
function playSplash() {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return
    ctx ??= new AC()
    const c = ctx
    if (c.state === 'suspended') void c.resume()
    const len = Math.floor(c.sampleRate * 0.35)
    const buf = c.createBuffer(1, len, c.sampleRate)
    const d = buf.getChannelData(0)
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.5)
    const src = c.createBufferSource()
    src.buffer = buf
    const f = c.createBiquadFilter()
    f.type = 'bandpass'
    f.frequency.setValueAtTime(1800, c.currentTime)
    f.frequency.exponentialRampToValueAtTime(400, c.currentTime + 0.3)
    const g = c.createGain()
    g.gain.value = 0.5
    src.connect(f).connect(g).connect(c.destination)
    src.start()
  } catch {
    /* ignore */
  }
}

type Phase = 'idle' | 'cast' | 'bite'

/** "🎣 Pescar" button + cast/bobber/splash overlay. Calls onCatch with a random other boat. */
export default function FishingOverlay({
  boats,
  myBoatId,
  color,
  hidden,
  onCatch,
  onEmpty,
}: {
  boats: PublicBoat[]
  myBoatId: string
  color: string
  hidden: boolean
  onCatch: (boat: PublicBoat) => void
  onEmpty?: () => void
}) {
  const [phase, setPhase] = useState<Phase>('idle')
  const timers = useRef<number[]>([])
  const boatsRef = useRef(boats)
  boatsRef.current = boats
  const onCatchRef = useRef(onCatch)
  onCatchRef.current = onCatch

  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), [])

  const fish = () => {
    if (phase !== 'idle') return
    if (!boatsRef.current.some((b) => b.id !== myBoatId)) {
      onEmpty?.()
      return
    }
    setPhase('cast')
    timers.current.push(
      window.setTimeout(() => {
        setPhase('bite')
        playSplash()
        try {
          navigator.vibrate?.([60, 40, 60])
        } catch {
          /* ignore */
        }
      }, 1800),
      window.setTimeout(() => {
        setPhase('idle')
        const b = pickCatch(boatsRef.current, myBoatId)
        if (b) onCatchRef.current(b)
      }, 2600),
    )
  }

  return (
    <>
      {phase !== 'idle' && (
        <div className={`fishing-overlay ${phase}`} aria-hidden="true">
          <svg className="fishing-line" viewBox="0 0 100 100" preserveAspectRatio="none">
            <path d="M 88 100 Q 74 66 50 75" />
          </svg>
          <div className="fishing-bobber" />
          {phase === 'bite' && (
            <>
              <div className="fishing-ripple" />
              <div className="fishing-ripple r2" />
              <div className="fishing-bite">¡Picó algo!</div>
            </>
          )}
        </div>
      )}
      {!hidden && (
        <button
          type="button"
          aria-label="Pescar una idea"
          onClick={fish}
          disabled={phase !== 'idle'}
          style={{
            position: 'fixed',
            right: 16,
            bottom: 'calc(164px + env(safe-area-inset-bottom, 0px))',
            width: 68,
            height: 68,
            borderRadius: '50%',
            border: '1px solid rgba(255,255,255,0.35)',
            background: `radial-gradient(circle at 35% 30%, #fff8, ${color})`,
            color: '#fff',
            fontSize: 13,
            fontWeight: 700,
            lineHeight: 1.1,
            boxShadow: `0 0 18px ${color}aa, 0 4px 14px #0006`,
            zIndex: 45,
            cursor: 'pointer',
            touchAction: 'manipulation',
            opacity: phase !== 'idle' ? 0.6 : 1,
          }}
        >
          🎣
          <br />
          Pescar
        </button>
      )}
    </>
  )
}
