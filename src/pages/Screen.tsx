import { useCallback, useEffect, useState } from 'react'
import QRCode from 'qrcode'
import Scene from '../components/Scene'
import { useBoats } from '../hooks/useBoats'
import { useSky } from '../hooks/useSky'
import { useHarbor } from '../hooks/useHarbor'
import { formatHour, isOverrideActive } from '../lib/sky'
import type { HornEffect, HornPayload } from '../lib/types'

export default function Screen() {
  const { boats, constellations } = useBoats()
  const { getHour, hour, skyState } = useSky()
  const [effects, setEffects] = useState<HornEffect[]>([])
  const [qr, setQr] = useState<string>('')
  const url = window.location.origin

  const onHorn = useCallback((p: HornPayload) => {
    setEffects((prev) => [...prev.filter((e) => Date.now() - e.t0 < 3000), { ...p, t0: Date.now() }])
  }, [])
  const { online } = useHarbor(null, onHorn)

  useEffect(() => {
    QRCode.toDataURL(url, { margin: 1, width: 360, color: { dark: '#0b1530', light: '#ffffff' } })
      .then(setQr)
      .catch(() => setQr(''))
  }, [url])

  const override = isOverrideActive(skyState)
  const stars = constellations.length

  return (
    <div className="page screen">
      <Scene boats={boats} constellations={constellations} getHour={getHour} effects={effects} big />
      <div className="screen-title">
        <h1 className="title">Del Puerto al Cielo</h1>
        <p className="tagline">Llegas como barco, te vas como estrella.</p>
      </div>
      <div className="screen-clock">
        <div className="clock">{formatHour(hour)}</div>
        <div className="clock-sub">{override ? 'Cielo acelerado' : 'Hora de Manta'}</div>
      </div>
      <div className="screen-qr">
        {qr && <img src={qr} alt="QR para zarpar" />}
        <div className="qr-cap">Escanea y zarpa tu barco</div>
        <div className="qr-url">{url.replace(/^https?:\/\//, '')}</div>
      </div>
      <div className="screen-stats">
        <div>
          <b>{boats.length}</b>
          <span>barcos</span>
        </div>
        <div>
          <b>{online}</b>
          <span>en línea</span>
        </div>
        <div>
          <b>{stars}</b>
          <span>constelaciones</span>
        </div>
      </div>
    </div>
  )
}
