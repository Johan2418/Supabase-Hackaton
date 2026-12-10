import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { skyHour, type SkyState } from '../lib/sky'

export function useSky() {
  const stateRef = useRef<SkyState | null>(null)
  const [skyState, setSkyState] = useState<SkyState | null>(null)
  const [hour, setHour] = useState(() => skyHour(null))

  const apply = (s: SkyState | null) => {
    stateRef.current = s
    setSkyState(s)
  }

  const fetchSky = useCallback(async () => {
    try {
      const { data, error } = await supabase.from('sky_state').select('*').eq('id', 1).maybeSingle()
      if (!error) apply((data as SkyState) ?? null)
    } catch {
      /* fallback: real time */
    }
  }, [])

  useEffect(() => {
    fetchSky()
    const ch = supabase
      .channel('db-sky')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sky_state' }, (p) => {
        if (p.new && typeof p.new === 'object' && 'id' in p.new) apply(p.new as SkyState)
        else fetchSky()
      })
      .subscribe()
    const tick = window.setInterval(() => setHour(skyHour(stateRef.current)), 1000)
    const poll = window.setInterval(fetchSky, 60_000)
    return () => {
      window.clearInterval(tick)
      window.clearInterval(poll)
      supabase.removeChannel(ch)
    }
  }, [fetchSky])

  /** Per-frame hour getter (stable identity). */
  const getHour = useCallback(() => skyHour(stateRef.current), [])

  return { skyState, hour, getHour, refetch: fetchSky }
}
