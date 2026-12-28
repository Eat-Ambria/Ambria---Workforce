import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../../lib/supabase'
import { opsSupabase } from '../../lib/opsSupabase'
import { useColors } from '../../context/ThemeContext'
import { useT, useLang } from '../../context/LangContext'
import { useAuth } from '../../context/AuthContext'
import { propName, PROPERTIES, scopedProperty } from '../../constants/org'
import { Button, Card, Loader, SectionTitle, inputStyle } from '../../components/common/UI'
import Icon from '../../components/common/Icon'
import { useConfirm } from '../../components/common/ConfirmDialog'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { useHindiText } from '../../lib/hindiText'

// Kitchen equipment, one venue at a time, as a sheet you edit in place.
// Its own page in the side menu (/equipment), admins only.
//
// Laid out like the owner's Excel (Ambria_Kitchen_Equipment_Status.xlsx, loaded
// by SUPABASE-MIGRATION-KITCHEN-EQUIPMENT.sql): the same columns in the same
// order, rows in the sheet's order. Every cell is editable where it stands and
// saves when you leave it; the blank row at the bottom adds an item. No "All"
// venue: a sheet is read one venue at a time, by request.
//
// The five status tiles count UNITS (qty), as the sheet's own summary does —
// two pulverizers on one line are two machines down — and double as a filter.

// Four statuses, by request. "Recently fixed" was dropped: a fixed machine is
// a working one. Old 'fixed' rows read as 'working' until
// SUPABASE-MIGRATION-EQUIPMENT-STATUS-4.sql rewrites them.
export const STATUSES = ['working', 'unused', 'not_working', 'not_marked']

export function statusLook(C, s) {
  return {
    working: { ink: C.green, bg: C.gBg, en: 'Working', hi: 'चालू' },
    not_working: { ink: C.red, bg: C.rBg, en: 'Not working', hi: 'ख़राब' },
    unused: { ink: C.blue, bg: C.bBg, en: 'Working but unused', hi: 'चालू, पर इस्तेमाल में नहीं' },
    not_marked: { ink: C.yellow, bg: C.yBg, en: 'Not checked', hi: 'जाँच बाकी' },
  }[s] || { ink: C.tl, bg: C.cardAlt, en: s, hi: s }
}

const units = (list) => list.reduce((n, e) => n + (Number(e.qty) || 1), 0)
const bySort = (a, b) => (a.sort - b.sort) || (a.id - b.id)

// Ops venue codes -> ours.
const OPS_VENUE = { PA: 'pp', AE: 'ex', KTM: 'mk', ARC: 'rs', ACJ: 'jp' }
const norm = (s) => (s || '').trim().toLowerCase()

// Adds Ops inventory's kitchen equipment that the sheet does not have yet.
//
// A row we already hold for that item at that venue (ops_item_id) is left
// alone, hidden or not, so a row someone removed never comes back. A row typed
// by hand under the same name is linked to the item instead of getting a twin.
// Only rows this pull adds carry ops_category; that is what marks a row as
// "from Ops" on the sheet, while list and hand-typed rows show "Manual".
// New rows start as "Not checked". Returns how many rows it added or linked.
export async function syncFromOps(rows, propScope) {
  if (!opsSupabase) return 0
  const { data, error } = await opsSupabase.rpc('workforce_kitchen_equipment')
  if (error || !Array.isArray(data)) return 0

  const held = new Set(rows.filter((r) => r.ops_item_id != null).map((r) => `${r.property}:${r.ops_item_id}`))
  const lastSort = {}
  rows.forEach((r) => { lastSort[r.property] = Math.max(lastSort[r.property] || 0, r.sort || 0) })
  const linked = new Set()
  const links = []
  const inserts = []
  for (const it of data) {
    const property = OPS_VENUE[it.venue_code]
    if (!property || (propScope && property !== propScope)) continue
    if (held.has(`${property}:${it.item_id}`)) continue
    const same = rows.find((r) => r.property === property && r.ops_item_id == null && !linked.has(r.id) && norm(r.name) === norm(it.name))
    if (same) {
      linked.add(same.id)
      links.push({ id: same.id, ops_item_id: it.item_id })
      continue
    }
    if (rows.some((r) => r.property === property && norm(r.name) === norm(it.name))) continue
    lastSort[property] = (lastSort[property] || 0) + 1
    inserts.push({
      property, name: it.name, qty: Math.max(1, Math.ceil(Number(it.qty) || 1)), status: 'not_marked',
      sort: lastSort[property], ops_item_id: it.item_id, ops_category: it.category,
    })
  }

  let done = 0
  for (const l of links) {
    const { error: e } = await supabase.from('kitchen_equipment')
      .update({ ops_item_id: l.ops_item_id }).eq('id', l.id).is('ops_item_id', null)
    if (e) return done   // SUPABASE-MIGRATION-EQUIPMENT-OPS.sql not run yet
    done++
  }
  if (inserts.length) {
    const { error: e } = await supabase.from('kitchen_equipment')
      .upsert(inserts, { onConflict: 'property,ops_item_id', ignoreDuplicates: true })
    if (!e) done += inserts.length
  }
  return done
}

// readOnly: the public view (/equipment-view, linked from the hub). Same
// sheet, tabs, tiles, search and Ops tick; no cell can be changed, nothing can
// be added or removed, and it never runs the Ops pull (which writes).
export default function Equipment({ readOnly = false }) {
  const C = useColors()
  const t = useT()
  const { lang } = useLang()
  const hi = lang === 'hi'
  const { user } = useAuth()
  const confirm = useConfirm()
  const propScope = readOnly ? null : scopedProperty(user)   // null = may see every venue
  const phone = useMediaQuery('(max-width: 768px)')

  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadErr, setLoadErr] = useState('')
  const [saveErr, setSaveErr] = useState('')
  const [venue, setVenue] = useState(propScope || '')
  const [status, setStatus] = useState('all')
  const [query, setQuery] = useState('')         // the search box; kept when the venue changes
  const [savedId, setSavedId] = useState(null)   // a brief tick on the row just saved

  const load = useCallback(async () => {
    let query = supabase.from('kitchen_equipment').select('*').order('property').order('sort').order('id')
    if (propScope) query = query.eq('property', propScope)
    const { data, error } = await query
    // The table comes from a migration run by hand; until it is, say so rather
    // than showing an empty sheet that reads as "no equipment".
    setLoadErr(error ? error.message : '')
    const list = (data || []).map((r) => (r.status === 'fixed' ? { ...r, status: 'working' } : r))
    setRows(list)
    setLoading(false)
    return error ? null : list
  }, [propScope])

  // Once per visit: load, pull in what Ops inventory has that we don't, and
  // reload if that added anything.
  useEffect(() => {
    let gone = false
    load().then(async (list) => {
      if (!list || gone || readOnly) return
      const added = await syncFromOps(list, propScope)
      if (added > 0 && !gone) load()
    })
    return () => { gone = true }
  }, [load, propScope, readOnly])

  // Removed rows stay in the table, hidden, so the Ops pull knows not to add
  // them back. Rows pulled from Ops show only with "See Ops items" ticked:
  // by default the sheet is the team's own (manual) list.
  const [showOps, setShowOps] = useState(false)
  // phone only: the status tiles fold behind one summary line until tapped
  const [tilesOpen, setTilesOpen] = useState(false)
  const kept = useMemo(() => rows.filter((r) => !r.hidden), [rows])
  const visible = useMemo(() => (showOps ? kept : kept.filter((r) => r.ops_item_id == null)), [kept, showOps])
  const opsHere = (code) => kept.filter((r) => r.property === code && r.ops_item_id != null).length

  // Venue tabs in one fixed order, whatever is shown, so ticking "See Ops
  // items" never moves a tab. It opens on the first venue with manual rows,
  // which the tick does not change either.
  const venues = useMemo(() => (propScope ? [propScope] : PROPERTIES.map((p) => p.code)), [propScope])
  const firstManual = useMemo(
    () => venues.find((code) => kept.some((r) => r.property === code && r.ops_item_id == null)) || venues[0],
    [venues, kept],
  )
  const current = venue || firstManual

  const inVenue = useMemo(() => visible.filter((r) => r.property === current).sort(bySort), [visible, current])
  const counts = useMemo(() => Object.fromEntries(STATUSES.map((s) => [s, units(inVenue.filter((r) => r.status === s))])), [inVenue])
  // Search reads every word typed, in any order, across name, size, remarks,
  // handled-by and the Ops category: "freezer 450" finds "Deep Freezer, 450 L".
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  // The view-only page in Hindi: names, sizes and remarks translated, people's
  // names written in Devanagari. Display only — the admin's editable sheet
  // stays in English, so a Hindi word is never saved into a cell.
  const inHindi = readOnly && hi
  const tr = useHindiText(
    inHindi ? inVenue.flatMap((r) => [['text', r.name], ['text', r.size], ['text', r.remarks], ['name', r.handled_by]]) : [],
    inHindi,
  )
  const inLang = (r) => (inHindi
    ? { ...r, name: tr(r.name), size: tr(r.size), remarks: tr(r.remarks), handled_by: tr(r.handled_by, 'name') }
    : r)
  const matches = (r) => {
    const h = inLang(r)
    const hay = [r.name, r.size, r.remarks, r.handled_by, r.ops_category, ...(inHindi ? [h.name, h.size, h.remarks, h.handled_by] : [])]
      .filter(Boolean).join(' ').toLowerCase()
    return words.every((w) => hay.includes(w))
  }
  const shown = inVenue.filter((r) => (status === 'all' || r.status === status) && (!words.length || matches(r)))
  const shownView = inHindi ? shown.map(inLang) : shown

  const flash = (id) => {
    setSavedId(id)
    setTimeout(() => setSavedId((x) => (x === id ? null : x)), 1400)
  }

  // One field of one row. Shown at once, written behind; put back if the
  // write fails, so the sheet never shows a value the database does not hold.
  async function saveField(row, field, raw) {
    let value = typeof raw === 'string' ? raw.trim() : raw
    if (field === 'qty') value = Math.max(1, parseInt(value, 10) || 1)
    if (field === 'name' && !value) { setSaveErr(hi ? 'उपकरण का नाम खाली नहीं हो सकता' : 'Equipment name cannot be empty'); return false }
    if (field !== 'name' && field !== 'qty' && field !== 'status' && value === '') value = null
    if ((row[field] ?? null) === (value ?? null)) return true
    // One row per machine: a manual row given qty 3 becomes three rows of 1
    // (copies, straight after it), so each machine keeps its own status.
    // Ops rows keep their qty: each is tied to one Ops item.
    if (field === 'qty' && value > 1 && row.ops_item_id == null) return splitRow(row, value)
    setSaveErr('')
    setRows((list) => list.map((r) => (r.id === row.id ? { ...r, [field]: value } : r)))
    const { error } = await supabase.from('kitchen_equipment')
      .update({ [field]: value, updated_at: new Date().toISOString() }).eq('id', row.id)
    if (error) {
      setRows((list) => list.map((r) => (r.id === row.id ? { ...r, [field]: row[field] } : r)))
      setSaveErr(error.message)
      return false
    }
    flash(row.id)
    return true
  }

  async function splitRow(row, n) {
    setSaveErr('')
    const copy = { property: row.property, name: row.name, size: row.size, qty: 1, status: row.status, remarks: row.remarks, handled_by: row.handled_by, sort: row.sort }
    const { data, error } = await supabase.from('kitchen_equipment')
      .insert(Array.from({ length: n - 1 }, () => ({ ...copy })))
      .select()
    if (error) { setSaveErr(error.message); return false }
    setRows((list) => [...list, ...(data || [])])
    flash(row.id)
    return true
  }

  async function addRow(name) {
    const clean = name.trim()
    if (!clean) return false
    setSaveErr('')
    // after every row of the venue, Ops rows included even when they are not shown
    const sort = rows.filter((r) => r.property === current).reduce((m, r) => Math.max(m, r.sort || 0), 0) + 1
    const { data, error } = await supabase.from('kitchen_equipment')
      .insert({ property: current, name: clean, qty: 1, status: status === 'all' ? 'working' : status, sort })
      .select().single()
    if (error) { setSaveErr(error.message); return false }
    setRows((list) => [...list, data])
    flash(data.id)
    return true
  }

  async function removeRow(row) {
    if (!(await confirm({
      message: hi ? 'यह उपकरण सूची से हटाएँ?' : 'Remove this equipment from the list?',
      detail: `${propName(row.property, lang)} · ${row.name}${row.size ? ` (${row.size})` : ''}`,
    }))) return
    // Hidden, not deleted, so the Ops pull does not add it back. Until
    // SUPABASE-MIGRATION-EQUIPMENT-OPS.sql adds the column, a plain delete.
    let { error } = await supabase.from('kitchen_equipment')
      .update({ hidden: true, updated_at: new Date().toISOString() }).eq('id', row.id)
    if (error && !row.ops_item_id) ({ error } = await supabase.from('kitchen_equipment').delete().eq('id', row.id))
    if (error) { setSaveErr(error.message); return }
    setRows((list) => list.filter((r) => r.id !== row.id))
  }

  const title = (
    <SectionTitle subtitle={readOnly
      ? (hi ? 'हर वेन्यू की किचन मशीनें — सिर्फ़ देखने के लिए' : 'Kitchen machines at each venue — view only')
      : (hi ? 'हर वेन्यू की किचन मशीनें — किसी भी खाने पर टैप करके बदलें' : 'Kitchen machines at each venue — tap any cell to change it')}>
      {t.equipment}
    </SectionTitle>
  )

  // Jump to the blank last row and put the cursor in it. A status filter or a
  // search hides that row, so clear both first.
  const startAdd = () => {
    setStatus('all')
    setQuery('')
    setTimeout(() => {
      const el = document.querySelector('input[data-new-row]')
      if (!el) return
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      el.focus({ preventScroll: true })
    }, 0)
  }

  const tilesEl = (
      <div id="eq-tiles" style={{ display: 'grid', gap: 8, marginBottom: 12, gridTemplateColumns: phone ? 'repeat(2, minmax(0, 1fr))' : 'repeat(auto-fit, minmax(150px, 1fr))' }}>
        {STATUSES.map((s) => {
          const k = statusLook(C, s)
          const on = status === s
          return (
            <button
              key={s} type="button" aria-pressed={on}
              onClick={() => setStatus(on ? 'all' : s)}
              style={{
                textAlign: 'left', padding: phone ? '10px 12px' : '14px 18px', borderRadius: 14, minWidth: 0,
                background: on ? k.bg : C.card, color: C.text,
                border: `1px solid ${on ? k.ink : C.border}`, boxShadow: on ? 'none' : C.shadow,
                display: 'flex', flexDirection: 'column', gap: phone ? 4 : 6,
              }}
            >
              {/* name first, in readable type; then the number, large */}
              <span style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: phone ? 13 : 14.5, fontWeight: 650, color: C.text, lineHeight: 1.25, letterSpacing: '-0.005em', minWidth: 0 }}>
                <span style={{ width: 9, height: 9, borderRadius: '50%', background: k.ink, flexShrink: 0 }} />
                <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{hi ? k.hi : k.en}</span>
              </span>
              <span style={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 6, rowGap: 2, minWidth: 0 }}>
                <span style={{ fontSize: phone ? 26 : 32, fontWeight: 800, color: k.ink, lineHeight: 1, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }}>
                  {counts[s]}
                </span>
                <span style={{ fontSize: phone ? 12 : 13, fontWeight: 600, color: C.tl }}>
                  {hi ? 'यूनिट' : (counts[s] === 1 ? 'unit' : 'units')}
                </span>
              </span>
            </button>
          )
        })}
      </div>
  )

  // On a phone the tiles hide behind one small "Status" button, on the
  // same line as "See Ops items". Only a filter that is on shows on it, so a
  // narrowed list never looks whole.
  const statusBtn = (
        <button
          type="button" onClick={() => setTilesOpen((o) => !o)} aria-expanded={tilesOpen} aria-controls="eq-tiles"
          aria-label={hi ? 'स्थिति की गिनती' : 'Status counts'}
          style={{
            minHeight: 44, padding: '0 14px', borderRadius: 12,
            display: 'inline-flex', alignItems: 'center', gap: 8,
            background: status !== 'all' ? statusLook(C, status).bg : C.card,
            border: `1px solid ${status !== 'all' ? statusLook(C, status).ink : C.border}`,
            boxShadow: C.shadow, color: C.text, cursor: 'pointer', fontSize: 14.5, fontWeight: 700, whiteSpace: 'nowrap',
          }}
        >
          {status !== 'all' && (
            <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: '50%', background: statusLook(C, status).ink }} />
          )}
          {status !== 'all' ? (hi ? statusLook(C, status).hi : statusLook(C, status).en) : (hi ? 'स्थिति' : 'Status')}
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 12 12" style={{ flexShrink: 0, transform: tilesOpen ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }}>
            <path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke={C.tl} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
  )

  if (loading) return <>{title}<Loader label={t.loading} /></>

  return (
    <div>
      {title}

      {loadErr && (
        <Note C={C} tone="red">
          {hi
            ? 'उपकरण की सूची नहीं आ सकी। शायद SUPABASE-MIGRATION-KITCHEN-EQUIPMENT.sql अभी चलाना बाकी है।'
            : 'Could not load the equipment list. SUPABASE-MIGRATION-KITCHEN-EQUIPMENT.sql may not have been run yet.'}
          <span style={{ display: 'block', color: C.tl, fontSize: 12, marginTop: 2 }}>{loadErr}</span>
        </Note>
      )}

      {/* venue tabs on the left, the add button on the right */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12, flexWrap: phone ? 'wrap' : 'nowrap' }}>
      {/* one venue at a time — no "All" */}
      {venues.length > 1 && (
        // One line, always. On a phone the tabs are tighter (smaller type,
        // less padding) so all five fit a phone's width; a very narrow screen
        // scrolls them sideways rather than break the line.
        <div role="tablist" className="no-bar" style={{
          display: 'flex', gap: phone ? 0 : 2, padding: phone ? 2 : 4, overflowX: 'auto', minWidth: 0, flexWrap: 'nowrap',
          background: C.cardAlt, border: `1px solid ${C.border}`, borderRadius: 12, width: phone ? '100%' : 'fit-content', maxWidth: '100%',
        }}>
          {venues.map((code) => {
            const on = code === current
            const n = visible.filter((r) => r.property === code).length
            return (
              <button
                key={code} type="button" role="tab" aria-selected={on}
                onClick={() => { setVenue(code); setStatus('all') }}
                style={{
                  flex: phone ? '1 0 auto' : '0 0 auto', minHeight: phone ? 36 : 38, padding: phone ? '0 5px' : '0 16px', borderRadius: 9, whiteSpace: 'nowrap',
                  fontSize: phone ? 12 : 14, letterSpacing: phone ? '-0.01em' : undefined, fontWeight: on ? 800 : 500,
                  background: on ? C.card : 'transparent', color: on ? C.maroon : C.tl,
                  boxShadow: on ? C.shadow : 'none', border: `1px solid ${on ? C.border : 'transparent'}`,
                }}
              >
                {propName(code, lang)}
                {n > 0 && <span style={{ marginLeft: phone ? 3 : 6, fontSize: phone ? 10.5 : 12, fontWeight: 700, color: on ? C.maroon : C.faint }}>{n}</span>}
              </button>
            )
          })}
        </div>
      )}
        {!readOnly && <Button
          onClick={startAdd}
          style={{ marginLeft: phone ? 0 : 'auto', width: phone ? '100%' : 'auto', minHeight: 44, padding: '0 18px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, whiteSpace: 'nowrap', flexShrink: 0 }}
        >
          <Icon name="plus" size={16} color="#fff" strokeWidth={2.5} />
          {hi ? 'उपकरण जोड़ें' : 'Add equipment'}
        </Button>}
      </div>

      {/* the venue's status in five numbers; a tile is also its filter.
          Tiles are never narrower than their name and number: on a tablet,
          or beside an open sidebar, they wrap to a second row instead of
          cutting "Working" to "Wor…" and "units" off the edge. */}
      {!phone && tilesEl}

      {saveErr && <Note C={C} tone="red">{hi ? 'सेव नहीं हुआ: ' : 'Not saved: '}{saveErr}</Note>}

      <SearchBar C={C} hi={hi} phone={phone} value={query} onChange={setQuery} found={words.length ? shown.length : null}>
        {phone && statusBtn}
        <label style={{
          marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 9, minHeight: 44, padding: '0 14px',
          borderRadius: 12, border: `1px solid ${showOps ? C.blue : C.border}`, background: showOps ? C.bBg : C.card,
          cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap', fontSize: 14.5, fontWeight: 650, color: C.text,
        }}>
          <input type="checkbox" checked={showOps} onChange={(e) => setShowOps(e.target.checked)}
            style={{ accentColor: C.blue, width: 18, height: 18, margin: 0, cursor: 'pointer' }} />
          {hi ? 'Ops के आइटम देखें' : 'See Ops items'}
          <span style={{ fontSize: 13, fontWeight: 700, color: C.tl, fontVariantNumeric: 'tabular-nums' }}>{opsHere(current)}</span>
        </label>
      </SearchBar>
      {phone && tilesOpen && tilesEl}

      {/* view only on a phone: one card per machine, every field in view,
          instead of a 1000px table that scrolls sideways */}
      {readOnly && phone ? (
        <PhoneList C={C} hi={hi} rows={shownView}
          empty={words.length
            ? (hi ? `"${query.trim()}" से कोई उपकरण नहीं मिला` : `No equipment matches "${query.trim()}"`)
            : status !== 'all'
              ? (hi ? 'इस स्थिति में कुछ नहीं' : 'Nothing with this status')
              : (hi ? 'इस वेन्यू में अभी कोई उपकरण नहीं' : 'No equipment at this venue yet')} />
      ) : <Sheet
        C={C} hi={hi} phone={phone} rows={readOnly ? shownView : shown} savedId={savedId}
        filtered={status !== 'all' || words.length > 0}
        empty={words.length
          ? (hi ? `"${query.trim()}" से कोई उपकरण नहीं मिला` : `No equipment matches "${query.trim()}"`)
          : (hi ? 'इस स्थिति में कुछ नहीं' : 'Nothing with this status')}
        onSave={saveField} onAdd={addRow} onRemove={removeRow} readOnly={readOnly}
      />}

      {!readOnly && <div style={{ fontSize: 12, color: C.faint, marginTop: 8 }}>
        {hi
          ? 'किसी भी खाने में बदलें — खाने से बाहर निकलते ही सेव हो जाता है। नीचे की खाली लाइन में नया उपकरण लिखें।'
          : 'Change any cell — it saves as soon as you leave it. Type in the blank last row to add equipment.'}
      </div>}
    </div>
  )
}

// Search over the venue's sheet. Esc or the cross clears it.
function SearchBar({ C, hi, phone, value, onChange, found, children }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12, flexWrap: 'wrap' }}>
      <label style={{
        // a phone: the search has the whole first line; Status and the Ops
        // tick share the line under it, at any phone width
        position: 'relative', display: 'flex', alignItems: 'center', flex: phone ? '1 1 100%' : '1 1 320px', maxWidth: phone ? 'none' : 520,
      }}>
        <span style={{ position: 'absolute', left: 14, display: 'grid', placeItems: 'center', pointerEvents: 'none' }}>
          <Icon name="search" size={17} color={C.faint} />
        </span>
        <input
          type="search"
          aria-label={hi ? 'उपकरण खोजें' : 'Search equipment'}
          placeholder={phone
            ? (hi ? 'उपकरण खोजें…' : 'Search equipment…')
            : (hi ? 'उपकरण खोजें — नाम, साइज़, टिप्पणी…' : 'Search equipment — name, size, remarks…')}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') onChange('') }}
          className="eq-search"
          style={{
            ...inputStyle(C), width: '100%', minHeight: 44, padding: '0 40px 0 42px',
            borderRadius: 12, background: C.card, boxShadow: C.shadow,
          }}
        />
        {value && (
          <button type="button" onClick={() => onChange('')} aria-label={hi ? 'खोज साफ़ करें' : 'Clear search'}
            style={{ position: 'absolute', right: 6, width: 32, height: 32, borderRadius: 8, background: 'transparent', display: 'grid', placeItems: 'center', color: C.tl }}>
            <Icon name="close" size={15} color="currentColor" />
          </button>
        )}
      </label>
      {found != null && (
        <span style={{ fontSize: 13.5, fontWeight: 600, color: C.tl }}>
          {hi ? `${found} मिले` : `${found} found`}
        </span>
      )}
      {children}
    </div>
  )
}

function Note({ C, tone, children }) {
  const ink = tone === 'red' ? C.red : C.tl
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', background: tone === 'red' ? C.rBg : C.cardAlt, color: ink, borderRadius: 12, padding: '10px 12px', marginBottom: 12, fontSize: 13.5, lineHeight: 1.45 }}>
      <Icon name="warning" size={16} color={ink} style={{ flexShrink: 0, marginTop: 1 }} />
      <span>{children}</span>
    </div>
  )
}

// The view-only list for a phone. Each machine is a card: the name and how
// many, then size, status and who handles it, then the remarks in full.
function PhoneList({ C, hi, rows, empty }) {
  if (!rows.length) {
    return <Card style={{ padding: 20, textAlign: 'center', color: C.tl, fontSize: 14.5 }}>{empty}</Card>
  }
  const label = { fontSize: 11.5, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', color: C.faint }
  return (
    <div role="list" style={{ display: 'grid', gap: 10 }}>
      {rows.map((r) => {
        const k = statusLook(C, r.status)
        return (
          <div key={r.id} role="listitem" data-row={r.id}>
          <Card style={{ padding: '13px 14px', borderLeft: `4px solid ${k.ink}` }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
              <div aria-label={hi ? 'उपकरण' : 'Equipment'} style={{ flex: 1, minWidth: 0, fontSize: 17, fontWeight: 800, lineHeight: 1.3, color: C.text, overflowWrap: 'anywhere' }}>
                {r.name}
              </div>
              {/* where the row came from, on the name's line, never wrapped */}
              <span style={{ flexShrink: 0, marginTop: 3 }}><SourceTag C={C} hi={hi} fromOps={!!r.ops_category} inline /></span>
              {/* one machine per row now: the count shows only when it says
                  something (an Ops row can still hold several) */}
              {(Number(r.qty) || 1) > 1 && <div aria-label={hi ? 'संख्या' : 'Qty'} style={{
                flexShrink: 0, minWidth: 40, padding: '3px 10px', borderRadius: 999, textAlign: 'center',
                background: C.cardAlt, border: `1px solid ${C.border}`, fontSize: 15, fontWeight: 800, color: C.text,
                fontVariantNumeric: 'tabular-nums',
              }}>
                ×{r.qty}
              </div>}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 8px', marginTop: 8 }}>
              <span aria-label={hi ? 'स्थिति' : 'Status'} style={{
                display: 'inline-flex', alignItems: 'center', gap: 7, padding: '4px 10px', borderRadius: 999,
                background: k.bg, color: C.text, fontSize: 14, fontWeight: 700,
              }}>
                <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: '50%', background: k.ink }} />
                {hi ? k.hi : k.en}
              </span>
              {r.size && (
                <span aria-label={hi ? 'साइज़ / प्रकार' : 'Size / type'} style={{ fontSize: 14.5, fontWeight: 600, color: C.text }}>{r.size}</span>
              )}
            </div>
            {(r.remarks || r.handled_by) && (
              <div style={{ display: 'grid', gap: 6, marginTop: 10, paddingTop: 10, borderTop: `1px solid ${C.border}` }}>
                {r.handled_by && (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
                    <span style={label}>{hi ? 'देखरेख' : 'Handled by'}</span>
                    <span aria-label={hi ? 'देखरेख' : 'Handled by'} style={{ fontSize: 14.5, fontWeight: 650, color: C.text }}>{r.handled_by}</span>
                  </div>
                )}
                {r.remarks && (
                  <div aria-label={hi ? 'टिप्पणी' : 'Remarks'} style={{ fontSize: 14.5, lineHeight: 1.45, color: C.tl, overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>
                    {r.remarks}
                  </div>
                )}
              </div>
            )}
          </Card>
          </div>
        )
      })}
    </div>
  )
}

// The sheet. A real <table>: columns line up whatever the content, and the
// equipment column stays put while the rest scrolls on a phone.
function Sheet({ C, hi, phone, rows, savedId, filtered, empty, onSave, onAdd, onRemove, readOnly }) {
  const cols = [
    { key: 'n', label: '#', w: 44 },
    { key: 'name', label: hi ? 'उपकरण' : 'Equipment', w: phone ? 190 : 270 },
    { key: 'size', label: hi ? 'साइज़ / प्रकार' : 'Size / type', w: phone ? 130 : 160 },
    { key: 'qty', label: hi ? 'संख्या' : 'Qty', w: phone ? 64 : 80 },
    // wide enough for "Working but unused" on one line
    { key: 'status', label: hi ? 'स्थिति' : 'Status', w: phone ? 200 : 240 },
    { key: 'remarks', label: hi ? 'टिप्पणी' : 'Remarks', w: phone ? 220 : undefined },
    { key: 'handled_by', label: hi ? 'देखरेख' : 'Handled by', w: phone ? 140 : 170 },
    { key: 'x', label: '', w: 48 },
  ].filter((c) => !(readOnly && c.key === 'x'))
  const line = `1px solid ${C.border}`
  const th = {
    position: 'sticky', top: 0, zIndex: 1, background: C.cardAlt, color: C.tl, textAlign: 'left',
    fontSize: 12.5, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase',
    padding: '10px 8px', borderBottom: line, whiteSpace: 'nowrap',
  }
  // the first two columns stay in view while the sheet scrolls sideways
  const stick = (left, bg) => ({ position: 'sticky', left, zIndex: 2, background: bg })

  return (
    <Card style={{ padding: 0, overflow: 'hidden' }}>
      <div className="no-bar" style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
        <table style={{ width: '100%', minWidth: phone ? undefined : (readOnly ? 1090 : 1140), borderCollapse: 'separate', borderSpacing: 0, tableLayout: 'fixed' }}>
          <colgroup>{cols.map((c) => <col key={c.key} style={c.w ? { width: c.w } : undefined} />)}</colgroup>
          <thead>
            <tr>
              {cols.map((c, i) => (
                <th key={c.key} style={{ ...th, ...(i === 0 ? { ...stick(0, C.cardAlt), zIndex: 3, textAlign: 'center' } : null), ...(i === 1 ? { ...stick(44, C.cardAlt), zIndex: 3, paddingLeft: 38 } : null) }}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, idx) => (
              <SheetRow key={r.id} C={C} hi={hi} r={r} n={idx + 1} line={line} stick={stick} saved={savedId === r.id}
                onSave={onSave} onRemove={onRemove} readOnly={readOnly} />
            ))}
            {!filtered && !readOnly && <NewRow C={C} hi={hi} line={line} stick={stick} n={rows.length + 1} onAdd={onAdd} />}
            {(filtered || readOnly) && rows.length === 0 && (
              <tr><td colSpan={cols.length} style={{ padding: 20, textAlign: 'center', color: C.tl, fontSize: 13.5 }}>
                {filtered ? empty : (hi ? 'इस वेन्यू में अभी कोई उपकरण नहीं' : 'No equipment at this venue yet')}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

// A cell you type into: looks like text until touched, saves on leaving.
function Cell({ C, value, onCommit, multiline, numeric, label, placeholder, strong, readOnly }) {
  const [v, setV] = useState(value ?? '')
  const [focus, setFocus] = useState(false)
  // pick up a value that changed underneath (a failed save put back)
  useEffect(() => { if (!focus) setV(value ?? '') }, [value, focus])
  // view only: plain text in the same place and type size as the input
  if (readOnly) {
    const empty = value == null || value === ''
    return (
      <div className="eq-cell" aria-label={label} data-cell="ro" style={{
        minHeight: 36, padding: '8px 9px', lineHeight: 1.35,
        fontWeight: strong ? 700 : 500, color: empty ? C.faint : C.text,
        textAlign: numeric ? 'center' : 'left', overflowWrap: 'anywhere', whiteSpace: 'pre-wrap',
      }}>
        {empty ? (placeholder || '—') : value}
      </div>
    )
  }
  const Tag = multiline ? 'textarea' : 'input'
  return (
    <Tag
      className="eq-cell"
      aria-label={label}
      value={v}
      placeholder={placeholder}
      rows={multiline ? 1 : undefined}
      type={numeric ? 'number' : undefined}
      min={numeric ? 1 : undefined}
      inputMode={numeric ? 'numeric' : undefined}
      onChange={(e) => setV(e.target.value)}
      onFocus={(e) => { setFocus(true); if (numeric) e.target.select() }}
      onBlur={async () => {
        setFocus(false)
        const ok = await onCommit(v)
        if (ok === false) setV(value ?? '')
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !(multiline && e.shiftKey)) { e.preventDefault(); e.currentTarget.blur() }
        if (e.key === 'Escape') { setV(value ?? ''); e.currentTarget.blur() }
      }}
      style={{
        ...inputStyle(C),
        width: '100%', minHeight: 36, padding: '7px 8px', fontSize: undefined,
        fontWeight: strong ? 700 : 500, lineHeight: 1.35, resize: 'none',
        fieldSizing: multiline ? 'content' : undefined,
        background: focus ? C.card : 'transparent',
        border: `1px solid ${focus ? C.maroon : 'transparent'}`,
        borderRadius: 8, boxShadow: focus ? `0 0 0 3px ${C.maroon}22` : 'none',
        textAlign: numeric ? 'center' : 'left',
      }}
    />
  )
}

function SheetRow({ C, hi, r, n, line, stick, saved, onSave, onRemove, readOnly }) {
  const k = statusLook(C, r.status)
  const td = { borderBottom: line, padding: '3px 4px', verticalAlign: 'top', background: C.card }
  return (
    <tr data-row={r.id}>
      <td style={{ ...td, ...stick(0, C.card), textAlign: 'center', fontSize: 14, color: saved ? C.green : C.faint, paddingTop: 12, fontWeight: 700 }}>
        {saved ? '✓' : n}
      </td>
      <td style={{ ...td, ...stick(44, C.card), boxShadow: `1px 0 0 ${C.border}` }}>
        {/* Fine (working, working but unused) = green dot; needs
            attention (not working, not checked) = red dot. */}
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 4 }}>
          <span role="img" aria-label={okStatus(r.status) ? (hi ? 'ठीक' : 'OK') : (hi ? 'ध्यान दें' : 'Needs attention')}
            title={okStatus(r.status) ? (hi ? 'ठीक' : 'OK') : (hi ? 'ध्यान दें' : 'Needs attention')}
            style={{
              width: 14, height: 14, marginTop: 13, marginLeft: 6, marginRight: 2, borderRadius: '50%', flexShrink: 0,
              background: okStatus(r.status) ? C.green : C.red,
            }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <Cell C={C} strong multiline readOnly={readOnly} label={hi ? 'उपकरण' : 'Equipment'} value={r.name} onCommit={(v) => onSave(r, 'name', v)} />
            <SourceTag C={C} hi={hi} fromOps={!!r.ops_category} />
          </div>
        </div>
      </td>
      <td style={td}><Cell C={C} readOnly={readOnly} label={hi ? 'साइज़ / प्रकार' : 'Size / type'} value={r.size} placeholder="—" onCommit={(v) => onSave(r, 'size', v)} /></td>
      <td style={td}><Cell C={C} numeric readOnly={readOnly} label={hi ? 'संख्या' : 'Qty'} value={String(r.qty ?? 1)} onCommit={(v) => onSave(r, 'qty', v)} /></td>
      <td style={td}>{readOnly
        ? <StatusText C={C} hi={hi} value={r.status} />
        : <StatusPicker C={C} hi={hi} value={r.status} onPick={(v) => onSave(r, 'status', v)} />}</td>
      <td style={td}><Cell C={C} multiline readOnly={readOnly} label={hi ? 'टिप्पणी' : 'Remarks'} value={r.remarks} placeholder="—" onCommit={(v) => onSave(r, 'remarks', v)} /></td>
      <td style={td}><Cell C={C} readOnly={readOnly} label={hi ? 'देखरेख' : 'Handled by'} value={r.handled_by} placeholder="—" onCommit={(v) => onSave(r, 'handled_by', v)} /></td>
      {!readOnly && <td style={{ ...td, textAlign: 'center', whiteSpace: 'nowrap' }}>
        {/* The bin stays quiet until pointed at. */}
        <button type="button" className="eq-act eq-del" onClick={() => onRemove(r)} aria-label={hi ? 'हटाएँ' : 'Remove'} title={hi ? 'हटाएँ' : 'Remove'}
          style={{ width: 34, height: 34, marginTop: 2, borderRadius: 9, background: 'transparent', display: 'inline-grid', placeItems: 'center', color: C.faint }}>
          <Icon name="trash" size={15} color="currentColor" />
        </button>
      </td>}
    </tr>
  )
}

// Where a row came from: pulled in from Ops inventory, or put in by hand
// (the owner's list, or "Add equipment").
function SourceTag({ C, hi, fromOps, inline }) {
  const ink = fromOps ? C.blue : C.yellow
  const bg = fromOps ? C.bBg : C.yBg
  return (
    <span style={{
      display: 'inline-block', margin: inline ? 0 : '0 0 6px 8px', padding: '1px 8px', borderRadius: 999, whiteSpace: 'nowrap',
      fontSize: 11, fontWeight: 700, letterSpacing: '0.02em', color: ink, background: bg,
    }}>
      {fromOps ? (hi ? 'Ops इन्वेंटरी' : 'Ops inventory') : (hi ? 'मैन्युअल' : 'Manual')}
    </span>
  )
}

// The status as text, for the view-only sheet: dot and name, no dropdown.
function StatusText({ C, hi, value }) {
  const k = statusLook(C, value)
  return (
    <div className="eq-cell" aria-label={hi ? 'स्थिति' : 'Status'} style={{
      minHeight: 40, padding: '8px 10px', display: 'flex', alignItems: 'center', gap: 9,
      fontWeight: 600, color: C.text, lineHeight: 1.25,
    }}>
      <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: '50%', background: k.ink, flexShrink: 0 }} />
      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{hi ? k.hi : k.en}</span>
    </div>
  )
}

// Green when the machine is fine to use or simply not in use; red otherwise.
const okStatus = (s) => s === 'working' || s === 'unused'

// Our own status dropdown: the browser's list can't be styled. The menu is
// portalled and fixed to the button, so the sheet's scroll box can't clip it.
function StatusPicker({ C, hi, value, onPick }) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState(null)
  const [active, setActive] = useState(0)
  const btn = useRef(null)
  const menu = useRef(null)
  const k = statusLook(C, value)
  const label = (s) => (hi ? statusLook(C, s).hi : statusLook(C, s).en)

  const place = useCallback(() => {
    const b = btn.current?.getBoundingClientRect()
    if (!b) return
    const h = STATUSES.length * 42 + 12
    const below = window.innerHeight - b.bottom > h + 8
    setPos({ left: Math.min(b.left, window.innerWidth - 216), width: Math.max(b.width, 200), top: below ? b.bottom + 6 : b.top - h - 6 })
  }, [])

  const show = () => { place(); setActive(Math.max(0, STATUSES.indexOf(value))); setOpen(true) }
  const close = (focus = true) => { setOpen(false); if (focus) btn.current?.focus() }
  const pick = (s) => { close(); if (s !== value) onPick(s) }

  useEffect(() => {
    if (!open) return undefined
    const away = (e) => { if (!menu.current?.contains(e.target) && !btn.current?.contains(e.target)) close(false) }
    const move = () => close(false)
    document.addEventListener('mousedown', away)
    document.addEventListener('touchstart', away)
    window.addEventListener('scroll', move, true)
    window.addEventListener('resize', move)
    menu.current?.focus()
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('touchstart', away)
      window.removeEventListener('scroll', move, true)
      window.removeEventListener('resize', move)
    }
  }, [open])

  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => (i + 1) % STATUSES.length) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => (i - 1 + STATUSES.length) % STATUSES.length) }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(STATUSES[active]) }
    else if (e.key === 'Tab') close(false)
  }

  return (
    <>
      <button
        ref={btn} type="button" className="eq-cell eq-status"
        aria-label={hi ? 'स्थिति' : 'Status'} aria-haspopup="listbox" aria-expanded={open}
        onClick={() => (open ? close() : show())}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); show() } }}
        style={{
          width: '100%', minHeight: 40, padding: '8px 10px', borderRadius: 9, display: 'flex', alignItems: 'center', gap: 9,
          fontWeight: 600, color: C.text, background: open ? C.cardAlt : 'transparent', textAlign: 'left',
          border: `1px solid ${open ? C.maroon : 'transparent'}`, cursor: 'pointer',
        }}
      >
        <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: '50%', background: k.ink, flexShrink: 0 }} />
        {/* never cut: a long label (the Hindi one) wraps to a second line */}
        <span style={{ flex: 1, minWidth: 0, lineHeight: 1.25, overflowWrap: 'anywhere' }}>{label(value)}</span>
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 12 12" style={{ flexShrink: 0, transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }}>
          <path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke={C.tl} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && pos && createPortal(
        <div
          ref={menu} role="listbox" tabIndex={-1} aria-label={hi ? 'स्थिति' : 'Status'}
          aria-activedescendant={`eq-opt-${STATUSES[active]}`} onKeyDown={onKey}
          style={{
            position: 'fixed', top: pos.top, left: pos.left, width: pos.width, zIndex: 1000, padding: 6,
            background: C.card, border: `1px solid ${C.border}`, borderRadius: 12, outline: 'none',
            boxShadow: '0 12px 32px rgba(0,0,0,0.18), 0 2px 6px rgba(0,0,0,0.08)',
          }}
        >
          {STATUSES.map((s, i) => {
            const o = statusLook(C, s)
            const sel = s === value
            return (
              <div
                key={s} id={`eq-opt-${s}`} role="option" aria-selected={sel}
                onMouseEnter={() => setActive(i)} onClick={() => pick(s)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 10, height: 42, padding: '0 10px', borderRadius: 8, cursor: 'pointer',
                  fontSize: 15.5, fontWeight: sel ? 700 : 500, color: C.text,
                  background: i === active ? C.cardAlt : 'transparent',
                }}
              >
                <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: '50%', background: o.ink, flexShrink: 0 }} />
                <span style={{ flex: 1 }}>{label(s)}</span>
                {sel && <Icon name="check" size={15} color={C.maroon} />}
              </div>
            )
          })}
        </div>,
        document.body,
      )}
    </>
  )
}

// The blank last row: type a name and leave the cell to add the item.
function NewRow({ C, hi, line, stick, n, onAdd }) {
  const [name, setName] = useState('')
  const td = { borderBottom: 'none', padding: '3px 4px', background: C.cardAlt }
  async function commit() {
    if (!name.trim()) return
    if (await onAdd(name)) setName('')
  }
  return (
    <tr>
      <td style={{ ...td, ...stick(0, C.cardAlt), textAlign: 'center', color: C.faint, paddingTop: 10 }}>
        <Icon name="plus" size={14} color={C.maroon} />
      </td>
      <td style={{ ...td, ...stick(44, C.cardAlt), boxShadow: `1px 0 0 ${C.border}`, paddingLeft: 30 }}>
        <input
          data-new-row=""
          className="eq-cell"
          aria-label={hi ? 'नया उपकरण' : 'New equipment'}
          value={name}
          placeholder={hi ? '+ नया उपकरण लिखें' : '+ Type new equipment'}
          onChange={(e) => setName(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit() } }}
          style={{
            ...inputStyle(C), width: '100%', minHeight: 36, padding: '7px 8px', fontSize: undefined, fontWeight: 600,
            background: 'transparent', border: `1px dashed ${C.borderStrong}`, borderRadius: 8,
          }}
        />
      </td>
      <td colSpan={6} style={{ ...td, color: C.faint, fontSize: 14, paddingLeft: 10, verticalAlign: 'middle' }}>
        {n > 1 ? '' : (hi ? 'अभी इस वेन्यू में कुछ नहीं' : 'Nothing at this venue yet')}
      </td>
    </tr>
  )
}
