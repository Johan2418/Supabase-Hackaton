// Web Audio horn/chime — no assets. Call unlockAudio() from a user gesture first.
let ctx: AudioContext | null = null

function getCtx(): AudioContext | null {
  if (ctx) return ctx
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return null
    ctx = new AC()
  } catch {
    ctx = null
  }
  return ctx
}

export function unlockAudio(): void {
  const c = getCtx()
  if (!c) return
  if (c.state === 'suspended') c.resume().catch(() => {})
  try {
    // silent blip so iOS fully unlocks
    const g = c.createGain()
    g.gain.value = 0
    const o = c.createOscillator()
    o.connect(g).connect(c.destination)
    o.start()
    o.stop(c.currentTime + 0.01)
  } catch {
    /* ignore */
  }
}

export function isAudioUnlocked(): boolean {
  return !!ctx && ctx.state === 'running'
}

export function playHorn(kind: 'horn' | 'wink', volume = 1): void {
  const c = getCtx()
  if (!c || c.state !== 'running') return
  try {
    const t = c.currentTime
    const out = c.createGain()
    out.gain.value = Math.max(0, Math.min(1, volume))
    out.connect(c.destination)
    if (kind === 'horn') {
      const lp = c.createBiquadFilter()
      lp.type = 'lowpass'
      lp.frequency.value = 700
      lp.Q.value = 1.2
      lp.connect(out)
      // two tones: low then lower, slightly detuned pairs
      const tones: [number, number, number][] = [
        [146.8, 0, 0.32],
        [110, 0.3, 0.34],
      ]
      for (const [f, start, dur] of tones) {
        const env = c.createGain()
        env.gain.setValueAtTime(0, t + start)
        env.gain.linearRampToValueAtTime(0.22, t + start + 0.04)
        env.gain.setValueAtTime(0.22, t + start + dur - 0.08)
        env.gain.linearRampToValueAtTime(0, t + start + dur)
        env.connect(lp)
        for (const det of [-6, 6]) {
          const o = c.createOscillator()
          o.type = 'sawtooth'
          o.frequency.value = f
          o.detune.value = det
          o.connect(env)
          o.start(t + start)
          o.stop(t + start + dur + 0.02)
        }
      }
    } else {
      // soft two-note chime
      const notes: [number, number][] = [
        [1318.5, 0],
        [1975.5, 0.09],
      ]
      for (const [f, start] of notes) {
        const env = c.createGain()
        env.gain.setValueAtTime(0, t + start)
        env.gain.linearRampToValueAtTime(0.12, t + start + 0.01)
        env.gain.exponentialRampToValueAtTime(0.0001, t + start + 0.7)
        env.connect(out)
        const o = c.createOscillator()
        o.type = 'sine'
        o.frequency.value = f
        o.connect(env)
        o.start(t + start)
        o.stop(t + start + 0.75)
      }
    }
  } catch {
    /* ignore */
  }
}
