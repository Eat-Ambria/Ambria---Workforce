// Functions from the F&B app's Function Plans (FP) — the same list the F&B
// team's public "Function Plans — Shared View" reads.
//
// The F&B app is a separate Supabase project. Its `public-fp-view` edge
// function is the one surface it exposes without a login, and it returns an
// explicitly projected row per function: id, date, time, guest, venue, pax —
// plus, separately, which functions have an FP that sales has sent to the
// kitchen. Nothing else (contacts, notes, money) leaves that project this way.
//
// The valet timings are the Valet start / end fields on each function's FP,
// read from `event_function_plans` — three columns only. Pax is taken from
// LMS, not from F&B (see withLmsPax below).
//
// It needs that project's ANON key, which is public by design (the F&B public
// page ships it to every browser). Set both variables in .env and as GitHub
// secrets; without them the plan says so instead of failing quietly.

const URL = import.meta.env.VITE_FNB_SUPABASE_URL || ''
const KEY = import.meta.env.VITE_FNB_SUPABASE_ANON_KEY || ''

export const fnbConfigured = () => !!(URL && KEY)

// F&B venue text -> this app's property code. Matched on a word rather than
// the exact string, so "Ambria Exotica" and "Exotica" both land.
const VENUE_WORDS = [
  ['pushpanjali', 'pp'],
  ['exotica', 'ex'],
  ['manaktala', 'mk'],
  ['restro', 'rs'],
  ['janakpuri', 'jp'],
]
export function fpVenueCode(venue) {
  const v = String(venue || '').toLowerCase()
  const hit = VENUE_WORDS.find(([w]) => v.includes(w))
  return hit ? hit[1] : null
}

// One list for the whole app session, refreshed after five minutes. It is a
// few hundred small rows; the plan only ever needs fifteen days of it.
const TTL = 5 * 60 * 1000
let cache = null      // { at, rows }
let inflight = null

// An LMS-synced function's id carries its LMS entry and date:
// "LMS-V-00836-2026-11-01" (V = venue contract, C = catering).
export function lmsRef(id) {
  const m = /^LMS-([A-Z])-(\d+)-(\d{4}-\d{2}-\d{2})/.exec(String(id || ''))
  return m ? { kind: m[1], entry: Number(m[2]), date: m[3] } : null
}

const headers = () => ({ 'Content-Type': 'application/json', apikey: KEY, Authorization: `Bearer ${KEY}` })

// Valet start / end per function, from the FP. A failure here costs the
// timings, not the plan — every function still shows, with its own time.
async function loadValetTimes() {
  const out = new Map()
  for (let from = 0; ; from += 1000) {
    const res = await fetch(`${URL}/rest/v1/event_function_plans?select=event_id,valet_start_time,valet_end_time`, {
      headers: { ...headers(), Range: `${from}-${from + 999}` },
    })
    if (!res.ok) throw new Error(`FP timings: ${res.status}`)
    const rows = await res.json()
    rows.forEach((r) => out.set(r.event_id, { start: r.valet_start_time || '', end: r.valet_end_time || '' }))
    if (rows.length < 1000) break
  }
  return out
}

export async function loadFnbFunctions({ force = false } = {}) {
  if (!fnbConfigured()) throw new Error('not-configured')
  if (!force && cache && Date.now() - cache.at < TTL) return cache.rows
  if (inflight) return inflight
  inflight = (async () => {
    const [res, valet] = await Promise.all([
      fetch(`${URL}/functions/v1/public-fp-view`, {
        method: 'POST', headers: headers(), body: JSON.stringify({ action: 'list' }),
      }),
      loadValetTimes().catch(() => new Map()),
    ])
    const data = await res.json().catch(() => null)
    if (!res.ok || !data?.ok) throw new Error(data?.reason || `F&B app answered ${res.status}`)
    const ready = new Set((data.fpStatus || []).filter((r) => r.sent_to_kitchen).map((r) => r.event_id))
    const rows = (data.events || []).map((e) => ({
      id: e.id,
      date: String(e.date || '').slice(0, 10),
      time: e.time || '',
      guest: e.guest || '',
      venue: e.venue || '',
      code: fpVenueCode(e.venue),
      fpPax: e.pax == null ? null : Number(e.pax),
      fpReady: ready.has(e.id),
      hasFp: valet.has(e.id),
      valetStart: valet.get(e.id)?.start || '',
      valetEnd: valet.get(e.id)?.end || '',
      lms: lmsRef(e.id),
    }))
    cache = { at: Date.now(), rows }
    return rows
  })()
  try {
    return await inflight
  } finally {
    inflight = null
  }
}

// Pax from LMS. Each function is matched to its LMS contract by the entry
// number and date in its id; one entry can hold two functions on a date (a
// morning and an evening), so the nearest time wins among those. With no LMS
// match — a catering (ODC) function, or one made in F&B by hand — the F&B
// figure stands, and `paxFrom` says which it is.
export function withLmsPax(fns, contracts, toIso, to24) {
  const byKey = new Map()
  ;(contracts || []).forEach((c) => {
    const k = `${Number(c.entryNo)}|${toIso(c.date)}`
    if (!byKey.has(k)) byKey.set(k, [])
    byKey.get(k).push(c)
  })
  const mins = (t) => {
    const h = to24(String(t || ''))
    if (!h) return null
    const [a, b] = h.split(':').map(Number)
    return a * 60 + b
  }
  return fns.map((f) => {
    const list = f.lms ? byKey.get(`${f.lms.entry}|${f.lms.date}`) : null
    let hit = list?.[0]
    if (list && list.length > 1) {
      const ft = mins(f.time)
      if (ft != null) hit = [...list].sort((x, y) => Math.abs((mins(x.time) ?? 1e9) - ft) - Math.abs((mins(y.time) ?? 1e9) - ft))[0]
    }
    const lmsPax = hit && hit.guests != null && hit.guests !== '' ? Number(hit.guests) : null
    // which function it is (Wedding, Sangeet…), from the same LMS contract
    const fnType = hit?.functionType || ''
    return lmsPax != null && !Number.isNaN(lmsPax)
      ? { ...f, pax: lmsPax, paxFrom: 'lms', fnType }
      : { ...f, pax: f.fpPax, paxFrom: 'fnb', fnType }
  })
}
