import { useCallback, useEffect, useRef, useState } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import type { HornPayload } from '../lib/types'

/** Broadcast channel `harbor` (event `horn`) + presence for "online now". */
export function useHarbor(myBoatId: string | null, onHorn: (p: HornPayload) => void) {
  const [online, setOnline] = useState(0)
  const chRef = useRef<RealtimeChannel | null>(null)
  const onHornRef = useRef(onHorn)
  onHornRef.current = onHorn

  useEffect(() => {
    const ch = supabase.channel('harbor', {
      config: { broadcast: { self: false }, presence: { key: myBoatId ?? `viewer-${Math.random().toString(36).slice(2)}` } },
    })
    ch.on('broadcast', { event: 'horn' }, ({ payload }) => {
      if (payload && typeof payload === 'object') onHornRef.current(payload as HornPayload)
    })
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

  const sendHorn = useCallback((p: HornPayload) => {
    chRef.current?.send({ type: 'broadcast', event: 'horn', payload: p })
  }, [])

  return { online, sendHorn }
}
