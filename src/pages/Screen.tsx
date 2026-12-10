import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import QRCode from 'qrcode'
import Scene from '../components/Scene'
import HarborFeed, { type FeedItem } from '../components/HarborFeed'
import ArrivalOverlay from '../effects/ArrivalOverlay'
import Finale from '../effects/Finale'
import ShineOverlay from '../effects/ShineOverlay'
import MeteorGame, { onMeteorWon } from '../effects/MeteorGame'
import { onCatchHeard } from '../effects/FishingOverlay'
import { useBoats } from '../hooks/useBoats'
import { useSky } from '../hooks/useSky'
import { useHarbor } from '../hooks/useHarbor'
import { formatHour, isOverrideActive, skyPalette } from '../lib/sky'
import type { HarborEvent, HornEffect } from '../lib/types'

export function describeEvent(p: HarborEvent, nameOf: (id: string) => string): string {
  const from = nameOf(p.from_boat)
  const to = nameOf(p.to_boat)
  if (p.kind === 'interest') return `A alguien le interesa ${to}`
  if (p.kind === 'wink') return `${from} le guiñó a ${to}`
  return `${from} le tocó la bocina a ${to}`
}

export default function Screen() {
  const [feed, setFeed] = useState<FeedItem[]>([])
  const feedId = useRef(0)
  const { boats, constellations, renamedAt, refetch } = useBoats((r) => {
    setFeed((prev) => [...prev.slice(-9), { id: ++feedId.current, text: `Nueva constelación: ${r.name}`, t0: r.t0, kind: 'constellation' }])
  })
  const { getHour, hour, skyState } = useSky()
  const [effects, setEffects] = useState<HornEffect[]>([])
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
  const { online, sendMeteor } = useHarbor(null, onEvent)
  const nameOfBoat = useCallback((id: string) => boatsRef.current.find((b) => b.id === id)?.display_name ?? 'Un barco', [])
  useEffect(
    () =>
      onMeteorWon((p) => {
        setFeed((prev) => [...prev.slice(-9), { id: ++feedId.current, text: `${nameOfBoat(p.boat_id)} atrapó la estrella fugaz`, t0: Date.now(), kind: 'meteor' }])
      }),
    [nameOfBoat],
  )
  useEffect(
    () =>
      onCatchHeard((p) => {
        const nameOf = (id: string) => boatsRef.current.find((b) => b.id === id)?.display_name ?? 'Un barco'
        setFeed((prev) => [...prev.slice(-9), { id: ++feedId.current, text: `${nameOf(p.from_boat)} pescó la idea de ${nameOf(p.to_boat)}`, t0: Date.now(), kind: 'catch' }])
      }),
    [],
  )

  useEffect(() => {
    QRCode.toDataURL(url, { margin: 1, width: 360, color: { dark: '#0b1530', light: '#ffffff' } })
      .then(setQr)
      .catch(() => setQr(''))
  }, [url])

  const override = isOverrideActive(skyState)
  const night = skyPalette(hour).starness > 0.5
  const legend = useMemo(() => {
    const counts = new Map<number, number>()
    for (const b of boats) if (b.fleet_id != null) counts.set(b.fleet_id, (counts.get(b.fleet_id) ?? 0) + 1)
    return constellations
      .filter((c) => c.name && (counts.get(c.id) ?? 0) >= 2)
      .map((c) => ({ id: c.id, name: c.name, n: counts.get(c.id) ?? 0 }))
      .sort((a, b) => b.n - a.n)
      .slice(0, 8)
  }, [boats, constellations])
  const stars = legend.length

  return (
    <div className="page screen">
      <Finale skyState={skyState}>
        <Scene boats={boats} constellations={constellations} getHour={getHour} effects={effects} renamedAt={renamedAt} big />
      </Finale>
      <div className="screen-title">
        <h1 className="title">Del Puerto al Cielo</h1>
        <p className="tagline">Llegas como barco, te vas como estrella.</p>
      </div>
      <div className="screen-clock">
        <div className="clock">{formatHour(hour)}</div>
        <div className="clock-sub">{override ? 'Cielo acelerado' : 'Hora de Manta'}</div>
      </div>
      {night && legend.length > 0 && (
        <div className="screen-legend">
          <div className="legend-title">Constelaciones de esta noche</div>
          <ul>
            {legend.map((c) => (
              <li key={c.id} className={Date.now() - (renamedAt[c.id] ?? 0) < 4500 ? 'pulse' : ''}>
                <span className="legend-name">{c.name}</span>
                <span className="legend-n">{c.n}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="screen-qr">
        {qr && <img src={qr} alt="QR para zarpar" />}
        <div className="qr-cap">Escanea y zarpa tu barco</div>
        <div className="qr-url">{url.replace(/^https?:\/\//, '')}</div>
      </div>
      <HarborFeed items={feed} />
      <ShineOverlay big />
      <MeteorGame host getHour={getHour} nameOf={nameOfBoat} send={sendMeteor} />
      <ArrivalOverlay boats={boats} />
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
