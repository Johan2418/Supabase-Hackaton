import { useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase, OWNER_EMAIL } from '../lib/supabase'
import { useSky } from '../hooks/useSky'
import { formatHour, isOverrideActive, skyHour } from '../lib/sky'

const MIN = 60_000

export default function Captain() {
  const { hour, skyState, refetch } = useSky()
  const [session, setSession] = useState<Session | null>(null)
  const [email, setEmail] = useState(OWNER_EMAIL)
  const [msg, setMsg] = useState<string>('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => sub.subscription.unsubscribe()
  }, [])

  const userEmail = session?.user?.email?.toLowerCase() ?? ''
  const isOwner = !!userEmail && userEmail === OWNER_EMAIL && !session?.user?.is_anonymous

  const sendLink = async () => {
    setBusy(true)
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: window.location.href, shouldCreateUser: true },
    })
    setBusy(false)
    setMsg(error ? `Error: ${error.message}` : 'Revisa tu correo y abre el enlace mágico en este dispositivo.')
  }

  const update = async (patch: Record<string, unknown>, label: string) => {
    setBusy(true)
    const { data, error } = await supabase
      .from('sky_state')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', 1)
      .select('id')
    setBusy(false)
    if (error) setMsg(`Error: ${error.message}`)
    else if (!data || data.length === 0) setMsg('Sin permiso para cambiar el cielo (RLS).')
    else {
      setMsg(`Listo: ${label}`)
      refetch()
    }
  }

  const override = (base: number, speed: number, minutes: number, label: string) => {
    const now = Date.now()
    return update(
      {
        mode: 'override',
        base_hour: ((base % 24) + 24) % 24,
        speed,
        anchor_at: new Date(now).toISOString(),
        expires_at: new Date(now + minutes * MIN).toISOString(),
      },
      label,
    )
  }

  const active = isOverrideActive(skyState)
  const curSpeed = active ? Number(skyState?.speed ?? 0) : 1 / 60

  return (
    <div className="page captain">
      <div className="panel captain-panel">
        <h1>Capitanía</h1>
        <p className="muted">
          Cielo: <b>{formatHour(hour)}</b> · {active ? `override (${Number(skyState?.speed ?? 0)} h/min)` : 'hora real de Ecuador'}
        </p>

        {!session || session.user.is_anonymous ? (
          <>
            <label>Correo del capitán</label>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <button className="btn-primary" disabled={busy || !email} onClick={sendLink}>
              Enviar enlace mágico
            </button>
          </>
        ) : !isOwner ? (
          <>
            <p>Conectado como {userEmail || 'anónimo'}. Esta cuenta no es la del capitán.</p>
            <button className="btn-ghost" onClick={() => supabase.auth.signOut()}>
              Cerrar sesión
            </button>
          </>
        ) : (
          <>
            <p className="muted">Conectado como {userEmail}</p>
            <div className="grid">
              <button className="btn-primary" disabled={busy} onClick={() => override(skyHour(skyState), 6, 5, 'Time-lapse (6 h/min, 5 min)')}>
                Time-lapse
              </button>
              <button
                className="btn-secondary"
                disabled={busy}
                onClick={() => override(skyHour(skyState) + 1, curSpeed, active ? Math.max(1, (Date.parse(skyState!.expires_at!) - Date.now()) / MIN) : 20, '+1 hora')}
              >
                +1 hora
              </button>
              <button className="btn-secondary" disabled={busy} onClick={() => override(18, 1 / 60, 20, 'Atardecer')}>
                Saltar al atardecer (18:00)
              </button>
              <button className="btn-secondary" disabled={busy} onClick={() => override(20, 1 / 60, 20, 'Noche')}>
                Saltar a la noche (20:00)
              </button>
              <button className="btn-ghost" disabled={busy} onClick={() => update({ mode: 'real' }, 'Hora real')}>
                Volver a la hora real
              </button>
            </div>
            <button className="btn-ghost small" onClick={() => supabase.auth.signOut()}>
              Cerrar sesión
            </button>
          </>
        )}
        {msg && <p className="msg">{msg}</p>}
      </div>
    </div>
  )
}
