import { useEffect, useState } from 'react'

export type FeedItem = { id: number; text: string; t0: number; kind: 'horn' | 'wink' | 'interest' | 'constellation' | 'catch' | 'meteor' }

const LIFE_MS = 14000

/** Live feed of harbor events for the big screen: last 5, fading out with age. */
export default function HarborFeed({ items }: { items: FeedItem[] }) {
  const [, setTick] = useState(0)
  useEffect(() => {
    const id = window.setInterval(() => setTick((n) => n + 1), 500)
    return () => window.clearInterval(id)
  }, [])
  const now = Date.now()
  const visible = items.filter((i) => now - i.t0 < LIFE_MS).slice(-5)
  if (!visible.length) return null
  return (
    <ul className="feed" aria-live="polite">
      {visible.map((i) => {
        const age = (now - i.t0) / LIFE_MS
        const opacity = age < 0.6 ? 1 : Math.max(0, 1 - (age - 0.6) / 0.4)
        return (
          <li key={i.id} className={`feed-item ${i.kind}`} style={{ opacity }}>
            <span className="feed-icon">{i.kind === 'interest' ? '✨' : i.kind === 'wink' ? '✦' : i.kind === 'constellation' ? '🌌' : i.kind === 'catch' ? '🎣' : i.kind === 'meteor' ? '🌠' : '📣'}</span>
            {i.text}
          </li>
        )
      })}
    </ul>
  )
}
