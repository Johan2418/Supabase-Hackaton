export type PublicBoat = {
  id: string
  boat_no: number
  display_name: string
  description_en: string | null
  color: string
  twin_id: string | null
  fleet_id: number | null
  interest_count: number
  horn_count: number
  flag_url: string | null
  is_seed: boolean
  created_at: string
}

export type MyBoat = {
  id: string
  boat_no: number
  sentence: string
  color: string
  ai_name: string | null
  description_en: string | null
  flagged?: boolean
  twin_id: string | null
  fleet_id: number | null
  interest_count: number
  horn_count: number
  flag_url: string | null
  created_at?: string
}

export type Constellation = { id: number; name: string; updated_at?: string }

export type HornPayload = { from_boat: string; to_boat: string; kind: 'horn' | 'wink' }

/** Any harbor broadcast event (horn/wink via event `horn`, interest via event `interest`). */
export type HarborEvent = { from_boat: string; to_boat: string; kind: 'horn' | 'wink' | 'interest' }

export type HornEffect = HarborEvent & { t0: number }

export const HORN_COOLDOWN_S = 20

export const BOAT_COLORS = ['#ff6b5b', '#ffb547', '#ffe066', '#5fd38d', '#3fc1c9', '#5b8cff', '#b07cff', '#ff7ac6']

export const INTERACT_REASONS: Record<string, string> = {
  no_boat: 'Primero zarpa tu barco.',
  own_boat: 'Ese es tu propio barco.',
  not_found: 'Ese barco ya no está en el puerto.',
  already_interested: 'Ya marcaste interés en este barco.',
  cooldown: 'Espera unos segundos antes del próximo bocinazo.',
  invalid_kind: 'Acción no válida.',
}
