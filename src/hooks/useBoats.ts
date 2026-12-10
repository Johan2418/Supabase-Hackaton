import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import type { Constellation, PublicBoat } from '../lib/types'

export function useBoats() {
  const [boats, setBoats] = useState<PublicBoat[]>([])
  const [constellations, setConstellations] = useState<Constellation[]>([])
  const timer = useRef<number | undefined>(undefined)

  const fetchAll = useCallback(async () => {
    try {
      const [b, c] = await Promise.all([
        supabase.from('boats_public').select('*').order('created_at', { ascending: true }).limit(500),
        supabase.from('constellations').select('id,name,updated_at'),
      ])
      if (!b.error && Array.isArray(b.data)) setBoats(b.data as PublicBoat[])
      if (!c.error && Array.isArray(c.data)) setConstellations(c.data as Constellation[])
    } catch {
      /* DB not ready: keep empty scene */
    }
  }, [])

  const refetch = useCallback(() => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(fetchAll, 350)
  }, [fetchAll])

  useEffect(() => {
    fetchAll()
    const ch = supabase
      .channel('db-boats')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'boats' }, refetch)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'constellations' }, refetch)
      .subscribe()
    // safety net in case realtime drops
    const poll = window.setInterval(fetchAll, 30_000)
    return () => {
      window.clearTimeout(timer.current)
      window.clearInterval(poll)
      supabase.removeChannel(ch)
    }
  }, [fetchAll, refetch])

  return { boats, constellations, refetch: fetchAll }
}
