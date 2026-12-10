import { useCallback, useEffect, useRef, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase, OWNER_EMAIL } from '../lib/supabase'
import { useSky } from '../hooks/useSky'
import { formatHour, isOverrideActive, skyHour } from '../lib/sky'
import '../captain/captain.css'

const MIN = 60_000
const PITCH_START = 12
const PITCH_END = 20.5
const PITCH_SECONDS = 45
const PITCH_SPEED = (PITCH_END - PITCH_START) / (PITCH_SECONDS / 60) // ≈ 11.33 sky-h per real minute
const PITCH_MINUTES = 3

type Msg = { kind: 'ok' | 'err'; text: string } | null

const norm = (h: number) => ((h % 24) + 24) % 24
const iso = (ms: number) => new Date(ms).toISOString()

function fmtCountdown(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export default function Captain() {
  const { skyState, refetch } = useSky()
  const [session, setSession] = useState<Session | null>(null)
  const [authReady, setAuthReady] = useState(false)
  const [email, setEmail] = useState(OWNER_EMAIL)
  const [msg, setMsg] = useState<Msg>(null)
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [scrub, setScrub] = useState<number | null>(null)
  const holdTimer = useRef<number | null>(null)
  const scrubTimer = useRef<number | null>(null)
  const scrubIdle = useRef<number | null>(null)
  const skyRef = useRef(skyState)
  skyRef.current = skyState

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setAuthReady(true)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession(s)
      setAuthReady(true)
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 250)
    return () => {
      window.clearInterval(t)
      if (holdTimer.current) window.clearTimeout(holdTimer.current)
      if (scrubTimer.current) window.clearTimeout(scrubTimer.current)
      if (scrubIdle.current) window.clearTimeout(scrubIdle.current)
    }
  }, [])

  const userEmail = session?.user?.email?.toLowerCase() ?? ''
  const isAnon = !session || !!session.user.is_anonymous
  const isOwner = !isAnon && userEmail === OWNER_EMAIL.toLowerCase()

  const active = isOverrideActive(skyState, now)
  const hour = skyHour(skyState, now)
  const remaining = active && skyState?.expires_at ? Date.parse(skyState.expires_at) - now : 0

  const sendLink = async () => {
    setBusy(true)
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: window.location.href, shouldCreateUser: true },
    })
    setBusy(false)
    setMsg(
      error
        ? { kind: 'err', text: `Error: ${error.message}` }
        : { kind: 'ok', text: 'Revisa tu correo y abre el enlace mágico en este teléfono.' },
    )
  }

  /** Writes sky_state; returns true only if a row was actually updated (RLS-aware). */
  const write = useCallback(
    async (patch: Record<string, unknown>, label: string, opts: { quiet?: boolean } = {}) => {
      if (!opts.quiet) setBusy(true)
      const { data, error } = await supabase
        .from('sky_state')
        .update({ ...patch, updated_at: iso(Date.now()) })
        .eq('id', 1)
        .select()
      if (!opts.quiet) setBusy(false)
      if (error) {
        setMsg({ kind: 'err', text: `Error: ${error.message}` })
        return false
      }
      if (!data || data.length === 0) {
        setMsg({ kind: 'err', text: 'No se pudo cambiar el cielo: 0 filas actualizadas (¿no eres el capitán? RLS).' })
        return false
      }
      if (!opts.quiet) setMsg({ kind: 'ok', text: `Listo: ${label}` })
      refetch()
      return true
    },
    [refetch],
  )

  const cancelHold = () => {
    if (holdTimer.current) {
      window.clearTimeout(holdTimer.current)
      holdTimer.current = null
    }
  }

  const override = (base: number, speed: number, minutes: number, label: string) => {
    cancelHold()
    const t = Date.now()
    return write(
      { mode: 'override', base_hour: norm(base), speed, anchor_at: iso(t), expires_at: iso(t + minutes * MIN) },
      label,
    )
  }

  /** Minutes left on the current override, or a default if none. */
  const leftMinutes = (fallback: number) =>
    active && skyState?.expires_at ? Math.max(1, (Date.parse(skyState.expires_at) - Date.now()) / MIN) : fallback

  const dayToNight = async () => {
    cancelHold()
    const t = Date.now()
    const expires = iso(t + PITCH_MINUTES * MIN)
    const ok = await write(
      { mode: 'override', base_hour: PITCH_START, speed: PITCH_SPEED, anchor_at: iso(t), expires_at: expires },
      'Del día a la noche (45 s)',
    )
    if (!ok) return
    holdTimer.current = window.setTimeout(() => {
      holdTimer.current = null
      write(
        { mode: 'override', base_hour: PITCH_END, speed: 0, anchor_at: iso(Date.now()), expires_at: expires },
        'Noche (20:30) fija',
      )
    }, PITCH_SECONDS * 1000)
  }

  const freeze = () => {
    const h = skyHour(skyRef.current)
    override(h, 0, leftMinutes(10), `Congelado en ${formatHour(h)}`)
  }

  const backToReal = () => {
    cancelHold()
    write({ mode: 'real' }, 'Hora real')
  }

  const onScrub = (v: number) => {
    cancelHold()
    setScrub(v)
    if (scrubTimer.current) window.clearTimeout(scrubTimer.current)
    if (scrubIdle.current) window.clearTimeout(scrubIdle.current)
    scrubTimer.current = window.setTimeout(() => {
      const t = Date.now()
      const s = skyRef.current
      const exp =
        isOverrideActive(s, t) && s?.expires_at && Date.parse(s.expires_at) - t > MIN
          ? s.expires_at
          : iso(t + 5 * MIN)
      write({ mode: 'override', base_hour: norm(v), speed: 0, anchor_at: iso(t), expires_at: exp }, 'Mover el cielo', {
        quiet: true,
      })
    }, 150)
    // Release local slider control shortly after the user stops dragging.
    scrubIdle.current = window.setTimeout(() => setScrub(null), 1500)
  }

  const sliderValue = scrub ?? hour

  return (
    <div className="cap">
      <div className="cap-wrap">
        <p className="cap-title">Capitanía · Del Puerto al Cielo</p>

        <div className="cap-clock">{formatHour(hour)}</div>
        <p className="cap-sub">Hora del cielo (Ecuador)</p>
        <div className={`cap-badge ${active ? 'override' : 'real'}`}>
          {active
            ? `Modo presentador · vuelve a la hora real en ${fmtCountdown(remaining)}`
            : 'Hora real'}
        </div>

        {!authReady ? (
          <p className="cap-muted">Cargando…</p>
        ) : isAnon ? (
          <>
            <label className="cap-label" htmlFor="cap-email">
              Correo del capitán
            </label>
            <input
              id="cap-email"
              className="cap-input"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <button className="cap-btn cap-hero" disabled={busy || !email.trim()} onClick={sendLink}>
              Enviar enlace mágico
            </button>
            {session?.user.is_anonymous && (
              <button className="cap-btn cap-ghost" onClick={() => supabase.auth.signOut()}>
                Cerrar sesión anónima
              </button>
            )}
          </>
        ) : !isOwner ? (
          <>
            <p className="cap-msg err">
              Conectado como {userEmail || 'anónimo'}. Esta cuenta no es la del capitán, no puede mover el cielo.
            </p>
            <button className="cap-btn cap-ghost" onClick={() => supabase.auth.signOut()}>
              Cerrar sesión
            </button>
          </>
        ) : (
          <>
            {msg && <p className={`cap-msg ${msg.kind}`}>{msg.text}</p>}

            <button className="cap-btn cap-hero" disabled={busy} onClick={dayToNight}>
              🌅 Del día a la noche
            </button>

            <button className="cap-btn cap-real" disabled={busy} onClick={backToReal}>
              Volver a la hora real
            </button>

            <div className="cap-grid">
              <button
                className="cap-btn"
                disabled={busy}
                onClick={() => override(skyHour(skyRef.current), 6, 5, 'Time-lapse (6 h/min, 5 min)')}
              >
                ⏩ Time-lapse
              </button>
              <button className="cap-btn" disabled={busy} onClick={freeze}>
                ⏸ Congelar
              </button>
              <button
                className="cap-btn"
                disabled={busy}
                onClick={() =>
                  override(
                    skyHour(skyRef.current) + 1,
                    active ? Number(skyState?.speed ?? 0) : 1 / 60,
                    leftMinutes(20),
                    '+1 hora',
                  )
                }
              >
                +1 hora
              </button>
              <button className="cap-btn" disabled={busy} onClick={() => override(18, 1 / 60, 20, 'Atardecer (18:00)')}>
                🌇 Atardecer
              </button>
              <button className="cap-btn" disabled={busy} onClick={() => override(20, 1 / 60, 20, 'Noche (20:00)')}>
                🌙 Noche
              </button>
              <button className="cap-btn" disabled={busy} onClick={() => override(6.1, 1 / 60, 20, 'Amanecer (06:06)')}>
                🌄 Amanecer
              </button>
            </div>

            <div className="cap-slider-box">
              <div className="cap-slider-head">
                <span>Mover el cielo</span>
                <span>{formatHour(sliderValue)}</span>
              </div>
              <input
                className="cap-slider"
                type="range"
                min={0}
                max={23.99}
                step={0.05}
                value={sliderValue}
                onChange={(e) => onScrub(Number(e.target.value))}
                aria-label="Mover el cielo"
              />
            </div>

            <p className="cap-muted">Conectado como {userEmail}</p>
            <button className="cap-btn cap-ghost" onClick={() => supabase.auth.signOut()}>
              Cerrar sesión
            </button>
          </>
        )}

        {msg && !isOwner && <p className={`cap-msg ${msg.kind}`}>{msg.text}</p>}
      </div>
    </div>
  )
}
