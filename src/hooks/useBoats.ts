import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import type { Constellation, PublicBoat } from '../lib/types'

export type ConstellationRename = { id: number; name: string; prev: string | null; t0: number }

/**
 * Public boats + constellations with realtime refetch.
 * `renamedAt` maps constellation id -> ms timestamp of its last detected (re)naming
 * (diff of constellations between fetches; the first load never counts as a rename).
 */
export function useBoats(onRename?: (r: ConstellationRename) => void) {
  const [boats, setBoats] = useState<PublicBoat[]>([])
  const [constellations, setConstellations] = useState<Constellation[]>([])
  const [renamedAt, setRenamedAt] = useState<Record<number, number>>({})
  const timer = useRef<number | undefined>(undefined)
  const prevNames = useRef<Map<number, string> | null>(null)
  const onRenameRef = useRef(onRename)
  onRenameRef.current = onRename

  const diffConstellations = useCallback((next: Constellation[]) => {
    const prev = prevNames.current
    const map = new Map(next.map((c) => [c.id, c.name]))
    prevNames.current = map
    if (!prev) return
    const t0 = Date.now()
    const changed: ConstellationRename[] = []
    for (const c of next) {
      const old = prev.get(c.id)
      if (c.name && old !== c.name) changed.push({ id: c.id, name: c.name, prev: old ?? null, t0 })
    }
    if (!changed.length) return
    setRenamedAt((r) => {
      const out = { ...r }
      for (const c of changed) out[c.id] = t0
      return out
    })
    for (const c of changed) onRenameRef.current?.(c)
  }, [])

  const fetchAll = useCallback(async () => {
    try {
      const [b, c] = await Promise.all([
        supabase.from('boats_public').select('*').order('created_at', { ascending: true }).limit(500),
        supabase.from('constellations').select('id,name,updated_at'),
      ])
      if (!b.error && Array.isArray(b.data)) setBoats(b.data as PublicBoat[])
      if (!c.error && Array.isArray(c.data)) {
        diffConstellations(c.data as Constellation[])
        setConstellations(c.data as Constellation[])
      }
    } catch {
      /* DB not ready: keep empty scene */
    }
  }, [diffConstellations])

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

  return { boats, constellations, renamedAt, refetch: fetchAll }
}
