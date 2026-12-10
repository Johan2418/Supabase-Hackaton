// Sky time + palette. Ecuador is fixed UTC-5 (no DST). Never use device timezone.

export type SkyState = {
  id: number
  mode: 'real' | 'override' | string
  base_hour: number | string | null
  speed: number | string | null
  anchor_at: string | null
  expires_at: string | null
  updated_at?: string | null
}

const HOUR_MS = 3_600_000

export function ecuadorHour(nowMs: number = Date.now()): number {
  const h = (nowMs / HOUR_MS - 5) % 24
  return (h + 24) % 24
}

export function isOverrideActive(state: SkyState | null | undefined, nowMs: number = Date.now()): boolean {
  if (!state || state.mode !== 'override' || !state.anchor_at) return false
  if (state.expires_at && nowMs >= Date.parse(state.expires_at)) return false
  return true
}

// Dev-only: `?hour=21` freezes the sky at that Ecuador hour (never in production builds).
const DEV_HOUR: number | null = (() => {
  if (!import.meta.env.DEV || typeof window === 'undefined') return null
  const raw = new URLSearchParams(window.location.search).get('hour')
  if (raw == null || raw === '') return null
  const n = Number(raw)
  return Number.isFinite(n) ? ((n % 24) + 24) % 24 : null
})()

/** Contract formula: override (until expires_at) else real Ecuador hour. */
export function skyHour(state: SkyState | null | undefined, nowMs: number = Date.now()): number {
  if (DEV_HOUR != null) return DEV_HOUR
  if (state && isOverrideActive(state, nowMs)) {
    const base = Number(state.base_hour ?? 0)
    const speed = Number(state.speed ?? 0)
    const minutes = (nowMs - Date.parse(state.anchor_at as string)) / 60_000
    const h = (base + speed * minutes) % 24
    return (h + 24) % 24
  }
  return ecuadorHour(nowMs)
}

export function formatHour(hour: number): string {
  const total = Math.floor(hour * 60) % (24 * 60)
  const h = Math.floor(total / 60)
  const m = total % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

// ---------- palette ----------

type RGB = [number, number, number]

function hex(h: string): RGB {
  const n = parseInt(h.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

type Key = { h: number; top: RGB; mid: RGB; bot: RGB; sea: RGB; land: RGB }

const k = (h: number, top: string, mid: string, bot: string, sea: string, land: string): Key => ({
  h,
  top: hex(top),
  mid: hex(mid),
  bot: hex(bot),
  sea: hex(sea),
  land: hex(land),
})

// Keyframes across the day (Ecuador: sunrise ~6:10, sunset ~18:20)
const KEYS: Key[] = [
  k(0, '#03050f', '#070c22', '#0d1634', '#050b1c', '#02040a'),
  k(4.9, '#03050f', '#070c22', '#0d1634', '#050b1c', '#02040a'),
  k(5.6, '#0c1236', '#2a2556', '#5a3a66', '#141a3a', '#0a0a1a'),
  k(6.05, '#2b3f7e', '#b0687a', '#f4a26a', '#3a4f7a', '#1e1a2c'),
  k(6.5, '#3d7fcf', '#8fc0ea', '#d8ecf7', '#1f6aa3', '#2c3a3a'),
  k(12, '#2a72d0', '#6fb0ec', '#bfe3f8', '#1a73b0', '#34463e'),
  k(17.4, '#3a79c4', '#8cb8de', '#f2dcb0', '#226a9c', '#33403c'),
  k(17.95, '#34508f', '#c98a7c', '#f6a35c', '#2c4f80', '#2a2a36'),
  k(18.3, '#22265e', '#a24a6a', '#f0663e', '#2a3466', '#1c1626'),
  k(18.6, '#121640', '#4a2a5e', '#9a3e4e', '#16204a', '#100c1a'),
  k(18.95, '#060a20', '#0e1436', '#22204a', '#0a1128', '#05050e'),
  k(19.5, '#03050f', '#070c22', '#0d1634', '#050b1c', '#02040a'),
  k(24, '#03050f', '#070c22', '#0d1634', '#050b1c', '#02040a'),
]

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const mix = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
export const rgb = (c: RGB, a = 1) =>
  a >= 1 ? `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})` : `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

export type SkyPalette = {
  top: string
  mid: string
  bot: string
  sea: string
  seaDeep: string
  land: string
  dayness: number // 0 night .. 1 full day
  lanternness: number // lanterns glowing (dusk -> early night, and dawn)
  starness: number // boat-stars risen
  duskness: number // warm horizon glow intensity
}

export function skyPalette(hour: number): SkyPalette {
  const h = ((hour % 24) + 24) % 24
  let i = 0
  while (i < KEYS.length - 2 && KEYS[i + 1].h <= h) i++
  const a = KEYS[i]
  const b = KEYS[i + 1]
  const t = b.h === a.h ? 0 : smoothstep(0, 1, (h - a.h) / (b.h - a.h))
  const sea = mix(a.sea, b.sea, t)

  const dayness = Math.min(smoothstep(5.6, 6.6, h), 1 - smoothstep(17.8, 18.9, h))
  const lanternness = Math.max(
    Math.min(smoothstep(17.7, 18.3, h), 1 - smoothstep(20.5, 21.5, h)),
    Math.min(smoothstep(4.6, 5.0, h), 1 - smoothstep(5.9, 6.4, h)) * 0.7,
  )
  const starness = Math.max(smoothstep(18.55, 19.6, h), 1 - smoothstep(4.9, 5.9, h))
  const duskness = Math.max(
    Math.min(smoothstep(17.3, 18.2, h), 1 - smoothstep(18.4, 19.0, h)),
    Math.min(smoothstep(5.4, 6.0, h), 1 - smoothstep(6.1, 6.7, h)),
  )

  return {
    top: rgb(mix(a.top, b.top, t)),
    mid: rgb(mix(a.mid, b.mid, t)),
    bot: rgb(mix(a.bot, b.bot, t)),
    sea: rgb(sea),
    seaDeep: rgb([sea[0] * 0.55, sea[1] * 0.6, sea[2] * 0.7]),
    land: rgb(mix(a.land, b.land, t)),
    dayness,
    lanternness,
    starness,
    duskness,
  }
}

/** Day if the sun is meaningfully up. */
export const isDay = (hour: number) => skyPalette(hour).dayness > 0.5
