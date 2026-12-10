import { useCallback, useEffect, useRef, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import Scene from '../components/Scene'
import { useBoats } from '../hooks/useBoats'
import { useSky } from '../hooks/useSky'
import { useHarbor } from '../hooks/useHarbor'
import { supabase } from '../lib/supabase'
import { isDay } from '../lib/sky'
import { BOAT_COLORS, INTERACT_REASONS, type HornEffect, type HornPayload, type MyBoat, type PublicBoat } from '../lib/types'

type Step = 'landing' | 'loading' | 'form' | 'sea'

export default function Home() {
  const { boats, constellations, refetch } = useBoats()
  const { getHour, hour } = useSky()
  const [session, setSession] = useState<Session | null>(null)
  const [myBoat, setMyBoat] = useState<MyBoat | null>(null)
  const [step, setStep] = useState<Step>('landing')
  const [selected, setSelected] = useState<PublicBoat | null>(null)
  const [effects, setEffects] = useState<HornEffect[]>([])
  const [toast, setToast] = useState<string | null>(null)
  const toastTimer = useRef<number | undefined>(undefined)

  const showToast = useCallback((msg: string) => {
    setToast(msg)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), 3200)
  }, [])

  const addEffect = useCallback((p: HornPayload) => {
    const ef = { ...p, t0: Date.now() }
    setEffects((prev) => [...prev.filter((e) => Date.now() - e.t0 < 3000), ef])
  }, [])

  const loadMyBoat = useCallback(async (): Promise<MyBoat | null> => {
    try {
      const { data, error } = await supabase.rpc('my_boat')
      if (error || !data) return null
      const b = (Array.isArray(data) ? data[0] : data) as MyBoat | undefined
      return b && b.id ? b : null
    } catch {
      return null
    }
  }, [])

  // restore session
  useEffect(() => {
    let alive = true
    supabase.auth.getSession().then(async ({ data }) => {
      if (!alive || !data.session) return
      setSession(data.session)
      const b = await loadMyBoat()
      if (!alive) return
      if (b) {
        setMyBoat(b)
        setStep('sea')
      }
    })
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => {
      alive = false
      sub.subscription.unsubscribe()
    }
  }, [loadMyBoat])

  const myName = myBoat ? boats.find((b) => b.id === myBoat.id)?.display_name : undefined

  const { online, sendHorn } = useHarbor(myBoat?.id ?? null, (p) => {
    addEffect(p)
    if (myBoat && p.to_boat === myBoat.id) {
      try {
        navigator.vibrate?.([200, 100, 200])
      } catch {
        /* ignore */
      }
      const from = boats.find((b) => b.id === p.from_boat)?.display_name ?? 'Alguien'
      showToast(p.kind === 'wink' ? `${from} te guiñó desde el cielo ✦` : `¡${from} te tocó la bocina!`)
    }
  })

  const embark = async () => {
    setStep('loading')
    try {
      let s = session
      if (!s) {
        const { data, error } = await supabase.auth.signInAnonymously()
        if (error) throw error
        s = data.session
        setSession(s)
      }
      const b = await loadMyBoat()
      if (b) {
        setMyBoat(b)
        setStep('sea')
      } else setStep('form')
    } catch (err) {
      console.error(err)
      showToast('No pudimos zarpar. Revisa tu conexión e inténtalo otra vez.')
      setStep('landing')
    }
  }

  const nameBoat = useCallback(
    (boatId: string) => {
      supabase.functions
        .invoke('name-boat', { body: { boat_id: boatId } })
        .then(async () => {
          const b = await loadMyBoat()
          if (b) setMyBoat(b)
          refetch()
        })
        .catch(() => {
          /* keeps "Barco #N" */
        })
    },
    [loadMyBoat, refetch],
  )

  const createBoat = async (sentence: string, color: string) => {
    const { data, error } = await supabase.from('boats').insert({ sentence, color }).select('id').single()
    if (error || !data) {
      showToast('No pudimos botar tu barco. Inténtalo de nuevo.')
      return
    }
    nameBoat(data.id as string)
    const b = await loadMyBoat()
    setMyBoat(b ?? ({ id: data.id, sentence, color, boat_no: 0, ai_name: null, description_en: null, twin_id: null, fleet_id: null, interest_count: 0, horn_count: 0, flag_url: null } as MyBoat))
    setStep('sea')
    refetch()
    showToast('¡Zarpaste! La IA está bautizando tu barco…')
  }

  const interact = async (target: PublicBoat, kind: 'interest' | 'horn') => {
    if (!myBoat) return
    try {
      const { data, error } = await supabase.rpc('interact', { target: target.id, kind })
      if (error) throw error
      const res = (data ?? {}) as { ok?: boolean; reason?: string }
      if (!res.ok) {
        showToast(INTERACT_REASONS[res.reason ?? ''] ?? 'No se pudo completar.')
        return
      }
      if (kind === 'horn') {
        const payload: HornPayload = { from_boat: myBoat.id, to_boat: target.id, kind: isDay(getHour()) ? 'horn' : 'wink' }
        sendHorn(payload)
        addEffect(payload)
        showToast(payload.kind === 'wink' ? 'Guiño enviado ✦' : '¡Bocinazo enviado!')
      } else showToast('Interés registrado. ¡Que se conecten!')
      refetch()
    } catch {
      showToast('No se pudo completar. Inténtalo otra vez.')
    }
  }

  const selectedIsMine = !!(selected && myBoat && selected.id === myBoat.id)
  const liveSelected = selected ? boats.find((b) => b.id === selected.id) ?? selected : null

  return (
    <div className="page">
      <Scene
        boats={boats}
        constellations={constellations}
        getHour={getHour}
        myBoatId={myBoat?.id}
        selectedId={liveSelected?.id}
        effects={effects}
        onSelect={step === 'sea' ? setSelected : undefined}
      />

      {(step === 'landing' || step === 'loading') && (
        <div className="landing">
          <h1 className="title">Del Puerto al Cielo</h1>
          <p className="tagline">Llegas como barco, te vas como estrella.</p>
          <button className="btn-primary big" onClick={embark} disabled={step === 'loading'}>
            {step === 'loading' ? 'Preparando el muelle…' : 'Zarpa tu barco'}
          </button>
          <p className="hint">Manta · {boats.length} barcos en el puerto</p>
        </div>
      )}

      {step === 'form' && <BoatForm onSubmit={createBoat} />}

      {step === 'sea' && (
        <>
          <div className="topbar">
            <span className="brand">Del Puerto al Cielo</span>
            <span className="pill">
              {boats.length} barcos · {online} en línea
            </span>
          </div>
          {!liveSelected && (
            <button className="mine-chip" onClick={() => myBoat && setSelected(boats.find((b) => b.id === myBoat.id) ?? null)}>
              {myName ?? 'Tu barco'} · toca un barco para conocerlo
            </button>
          )}
        </>
      )}

      {liveSelected && step === 'sea' && (
        <div className="sheet-backdrop" onClick={() => setSelected(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            {selectedIsMine && myBoat ? (
              <MyBoatCard
                boat={myBoat}
                pub={liveSelected}
                fleetName={constellations.find((c) => c.id === liveSelected.fleet_id)?.name}
                twinName={boats.find((b) => b.id === liveSelected.twin_id)?.display_name}
                onSaved={async (msg) => {
                  const b = await loadMyBoat()
                  if (b) setMyBoat(b)
                  refetch()
                  showToast(msg)
                }}
                onError={showToast}
                uid={session?.user.id}
              />
            ) : (
              <BoatCard
                boat={liveSelected}
                fleetName={constellations.find((c) => c.id === liveSelected.fleet_id)?.name}
                twinName={boats.find((b) => b.id === liveSelected.twin_id)?.display_name}
                day={isDay(hour)}
                onInterest={() => interact(liveSelected, 'interest')}
                onHorn={() => interact(liveSelected, 'horn')}
              />
            )}
            <button className="btn-ghost close" onClick={() => setSelected(null)}>
              Cerrar
            </button>
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}

function BoatForm({ onSubmit }: { onSubmit: (sentence: string, color: string) => Promise<void> }) {
  const [sentence, setSentence] = useState('')
  const [color, setColor] = useState(BOAT_COLORS[Math.floor(Math.random() * BOAT_COLORS.length)])
  const [busy, setBusy] = useState(false)
  const valid = sentence.trim().length >= 3
  return (
    <form
      className="panel form"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!valid || busy) return
        setBusy(true)
        await onSubmit(sentence.trim(), color)
        setBusy(false)
      }}
    >
      <h2>¿Qué estás construyendo hoy?</h2>
      <textarea
        value={sentence}
        maxLength={140}
        rows={3}
        autoFocus
        placeholder="Una app que conecta pescadores de Manta con restaurantes…"
        onChange={(e) => setSentence(e.target.value)}
      />
      <div className="counter">{sentence.length}/140</div>
      <ColorPicker value={color} onChange={setColor} />
      <button className="btn-primary" type="submit" disabled={!valid || busy}>
        {busy ? 'Botando el barco…' : 'Botar mi barco'}
      </button>
    </form>
  )
}

function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="swatches" role="radiogroup" aria-label="Color de la vela">
      {BOAT_COLORS.map((c) => (
        <button
          type="button"
          key={c}
          role="radio"
          aria-checked={value === c}
          className={`swatch ${value === c ? 'on' : ''}`}
          style={{ background: c }}
          onClick={() => onChange(c)}
        />
      ))}
    </div>
  )
}

function BoatCard({
  boat,
  fleetName,
  twinName,
  day,
  onInterest,
  onHorn,
}: {
  boat: PublicBoat
  fleetName?: string
  twinName?: string
  day: boolean
  onInterest: () => void
  onHorn: () => void
}) {
  return (
    <>
      <div className="card-head">
        <span className="dot" style={{ background: boat.color }} />
        <h3>{boat.display_name}</h3>
      </div>
      {boat.flag_url && <img className="flag" src={boat.flag_url} alt="Bandera" />}
      {boat.description_en ? <p className="desc">{boat.description_en}</p> : <p className="desc muted">Aún sin bautizar…</p>}
      <div className="meta">
        {fleetName && <span>Constelación: {fleetName}</span>}
        {twinName && <span>Barco gemelo: {twinName}</span>}
        <span>
          {boat.interest_count} interesados · {boat.horn_count} bocinazos
        </span>
      </div>
      <div className="actions">
        <button className="btn-primary" onClick={onInterest}>
          Me interesa
        </button>
        <button className="btn-secondary" onClick={onHorn}>
          {day ? 'Bocinazo' : 'Guiño'}
        </button>
      </div>
    </>
  )
}

function MyBoatCard({
  boat,
  pub,
  fleetName,
  twinName,
  onSaved,
  onError,
  uid,
}: {
  boat: MyBoat
  pub: PublicBoat
  fleetName?: string
  twinName?: string
  onSaved: (msg: string) => void
  onError: (msg: string) => void
  uid?: string
}) {
  const [sentence, setSentence] = useState(boat.sentence ?? '')
  const [color, setColor] = useState(boat.color)
  const [busy, setBusy] = useState(false)

  const save = async () => {
    if (sentence.trim().length < 3) return
    setBusy(true)
    const { error } = await supabase.from('boats').update({ sentence: sentence.trim(), color }).eq('id', boat.id)
    setBusy(false)
    if (error) onError('No se pudo guardar.')
    else onSaved('Barco actualizado.')
  }

  const upload = async (file: File) => {
    if (!uid) return
    setBusy(true)
    try {
      const path = `${uid}/flag.jpg`
      const { error } = await supabase.storage.from('flags').upload(path, file, { upsert: true, contentType: file.type || 'image/jpeg' })
      if (error) throw error
      const { data } = supabase.storage.from('flags').getPublicUrl(path)
      const url = `${data.publicUrl}?v=${Date.now()}`
      const { error: e2 } = await supabase.from('boats').update({ flag_url: url }).eq('id', boat.id)
      if (e2) throw e2
      onSaved('Bandera izada.')
    } catch {
      onError('No se pudo subir la bandera.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="card-head">
        <span className="dot" style={{ background: color }} />
        <h3>{pub.display_name}</h3>
        <span className="pill small">Tu barco</span>
      </div>
      {pub.description_en && <p className="desc">{pub.description_en}</p>}
      <div className="meta">
        {fleetName && <span>Constelación: {fleetName}</span>}
        {twinName && <span>Barco gemelo: {twinName}</span>}
        <span>
          {pub.interest_count} interesados · {pub.horn_count} bocinazos
        </span>
      </div>
      <textarea value={sentence} maxLength={140} rows={2} onChange={(e) => setSentence(e.target.value)} />
      <ColorPicker value={color} onChange={setColor} />
      <div className="actions">
        <button className="btn-primary" disabled={busy} onClick={save}>
          Guardar
        </button>
        <label className="btn-secondary file">
          {pub.flag_url ? 'Cambiar bandera' : 'Subir bandera'}
          <input type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
        </label>
      </div>
    </>
  )
}
