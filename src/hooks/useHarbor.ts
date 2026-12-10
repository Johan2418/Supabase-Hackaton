import { useCallback, useEffect, useRef, useState } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import type { HarborEvent } from '../lib/types'
import { emitHornHeard, emitShine, type ShinePayload } from '../effects/ShineOverlay'
import { emitCatchHeard, type CatchPayload } from '../effects/FishingOverlay'
import { emitMeteorEvent, type MeteorSend } from '../effects/MeteorGame'

function isHarborEvent(p: unknown): p is HarborEvent {
  if (!p || typeof p !== 'object') return false
  const o = p as Record<string, unknown>
  return typeof o.from_boat === 'string' && typeof o.to_boat === 'string' && typeof o.kind === 'string'
}

/** Broadcast channel `harbor` (events `horn` + `interest`) + presence for "online now". */
export function useHarbor(myBoatId: string | null, onEvent: (p: HarborEvent) => void) {
  const [online, setOnline] = useState(0)
  const chRef = useRef<RealtimeChannel | null>(null)
  const onEventRef = useRef(onEvent)
  onEventRef.current = onEvent

  useEffect(() => {
    const ch = supabase.channel('harbor', {
      config: { broadcast: { self: false }, presence: { key: myBoatId ?? `viewer-${Math.random().toString(36).slice(2)}` } },
    })
    ch.on('broadcast', { event: 'horn' }, ({ payload }) => {
      if (isHarborEvent(payload)) {
        const kind = payload.kind === 'wink' ? 'wink' : 'horn'
        emitHornHeard(kind)
        onEventRef.current({ ...payload, kind })
      }
    })
    ch.on('broadcast', { event: 'shine' }, ({ payload }) => {
      const o = payload as Partial<ShinePayload> | null
      if (o && typeof o.boat_id === 'string' && typeof o.color === 'string') emitShine({ boat_id: o.boat_id, color: o.color })
    })
    ch.on('broadcast', { event: 'interest' }, ({ payload }) => {
      if (isHarborEvent(payload)) onEventRef.current({ ...payload, kind: 'interest' })
    })
    ch.on('broadcast', { event: 'catch' }, ({ payload }) => {
      const o = payload as Partial<CatchPayload> | null
      if (o && typeof o.from_boat === 'string' && typeof o.to_boat === 'string') emitCatchHeard({ from_boat: o.from_boat, to_boat: o.to_boat })
    })
    for (const ev of ['meteor', 'meteor_catch', 'meteor_won'] as const) {
      ch.on('broadcast', { event: ev }, ({ payload }) => emitMeteorEvent(ev, payload))
    }
    ch.on('presence', { event: 'sync' }, () => {
      const state = ch.presenceState<{ boat_id?: string }>()
      let n = 0
      for (const key of Object.keys(state)) if (state[key]?.some((m) => m.boat_id)) n++
      setOnline(n)
    })
    ch.subscribe(async (status) => {
      if (status === 'SUBSCRIBED' && myBoatId) {
        try {
          await ch.track({ boat_id: myBoatId })
        } catch {
          /* ignore */
        }
      }
    })
    chRef.current = ch
    return () => {
      chRef.current = null
      supabase.removeChannel(ch)
    }
  }, [myBoatId])

  const send = useCallback((p: HarborEvent) => {
    const event = p.kind === 'interest' ? 'interest' : 'horn'
    chRef.current?.send({ type: 'broadcast', event, payload: p })
  }, [])

  /** Broadcast a shine burst; self:false so we echo locally too. */
  const sendShine = useCallback((p: ShinePayload) => {
    emitShine(p)
    chRef.current?.send({ type: 'broadcast', event: 'shine', payload: p })
  }, [])

  /** Broadcast a "fished an idea" event (`catch`). */
  const sendCatch = useCallback((p: CatchPayload) => {
    emitCatchHeard(p)
    chRef.current?.send({ type: 'broadcast', event: 'catch', payload: p })
  }, [])

  /** Meteor game events; self:false so we echo locally too. */
  const sendMeteor = useCallback<MeteorSend>((event, payload) => {
    emitMeteorEvent(event, payload)
    chRef.current?.send({ type: 'broadcast', event, payload })
  }, [])

  return { online, send, sendHorn: send, sendShine, sendCatch, sendMeteor }
}
