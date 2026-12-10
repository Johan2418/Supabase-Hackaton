import { useCallback, useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import Scene from '../components/Scene'
import HarborFeed, { type FeedItem } from '../components/HarborFeed'
import { useBoats } from '../hooks/useBoats'
import { useSky } from '../hooks/useSky'
import { useHarbor } from '../hooks/useHarbor'
import { formatHour, isOverrideActive } from '../lib/sky'
import type { HarborEvent, HornEffect } from '../lib/types'

export function describeEvent(p: HarborEvent, nameOf: (id: string) => string): string {
  const from = nameOf(p.from_boat)
  const to = nameOf(p.to_boat)
  if (p.kind === 'interest') return `A alguien le interesa ${to}`
  if (p.kind === 'wink') return `${from} le guiñó a ${to}`
  return `${from} le tocó la bocina a ${to}`
}

export default function Screen() {
  const { boats, constellations, refetch } = useBoats()
  const { getHour, hour, skyState } = useSky()
  const [effects, setEffects] = useState<HornEffect[]>([])
  const [feed, setFeed] = useState<FeedItem[]>([])
  const feedId = useRef(0)
  const [qr, setQr] = useState<string>('')
  const url = window.location.origin
  const boatsRef = useRef(boats)
  boatsRef.current = boats

  const onEvent = useCallback(
    (p: HarborEvent) => {
      const t0 = Date.now()
      setEffects((prev) => [...prev.filter((e) => t0 - e.t0 < 3500), { ...p, t0 }])
      const nameOf = (id: string) => boatsRef.current.find((b) => b.id === id)?.display_name ?? 'Un barco'
      setFeed((prev) => [...prev.slice(-9), { id: ++feedId.current, text: describeEvent(p, nameOf), t0, kind: p.kind }])
      refetch()
    },
    [refetch],
  )
  const { online } = useHarbor(null, onEvent)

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
      <HarborFeed items={feed} />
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
