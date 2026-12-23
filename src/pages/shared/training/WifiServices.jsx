import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../../../lib/supabase'
import { todayISO, fmtDate } from '../../../lib/time'
import { useColors } from '../../../context/ThemeContext'
import { useT, useLang } from '../../../context/LangContext'
import { useAuth } from '../../../context/AuthContext'
import { propName, PROPERTIES, scopedProperty } from '../../../constants/org'
import { transliterateToHindi } from '../../../lib/translate'
import { Loader, EmptyState, Button } from '../../../components/common/UI'
import Icon from '../../../components/common/Icon'
import { useConfirm } from '../../../components/common/ConfirmDialog'
import { useMediaQuery } from '../../../hooks/useMediaQuery'

// The wifi connection at each venue: who runs it, who to ring, and when it is
// next due.
//
// Written as a sheet rather than a list of cards with a dialog behind each,
// because that is what it is — five short columns and a handful of rows, all of
// which an admin wants to read at once and correct in place. The roster works
// the same way and for the same reason: opening a modal to change a phone
// number is three clicks to type six characters.

const DAY = 86400000
const daysUntil = (d) => Math.ceil((new Date(d) - new Date(todayISO())) / DAY)

// A date turns amber before it turns red. A bill that lapsed yesterday is
// already somebody's problem; the point of the register is to catch it the week
// before, so "6 days left" gets its own colour rather than sharing "fine".
// How far off the renewal is. These read as full phrases because they sit under
// the date now rather than in an 84px column of their own — "5 days overdue"
// against "On track" is legible at a glance where "5d over" against "ok" was a
// puzzle to be worked out.
// Enough of a number to be worth a button. Ten-digit mobiles, eight-digit
// landlines and "0120 4567890" all pass; "98" does not, and a tel: link to half
// a number places a wrong call.
const dialable = (v) => ((v || '').match(/\d/g) || []).length >= 6

function dueStatus(due, hi) {
  if (!due) return { color: 'faint', label: '—' }
  const d = daysUntil(due)
  if (d < 0) {
    const n = Math.abs(d)
    return { color: 'red', label: hi ? `${n} दिन देरी` : `${n} day${n === 1 ? '' : 's'} overdue` }
  }
  if (d === 0) return { color: 'red', label: hi ? 'आज देय' : 'Due today' }
  if (d <= 7) return { color: 'yellow', label: hi ? `${d} दिन में` : `In ${d} day${d === 1 ? '' : 's'}` }
  return { color: 'green', label: hi ? 'ठीक है' : 'On track' }
}

// The heading colour follows the theme: the fixed slate it used to be was the
// light theme's `faint`, and on the dark sheet it sat a step too bright.
const thBase = {
  padding: '11px 10px', fontSize: 11.5, fontWeight: 700,
  textTransform: 'uppercase', letterSpacing: '0.1em', textAlign: 'left',
}
const tdCell = { padding: '9px 10px', minWidth: 0 }
// One step of nesting. Wide enough for the rail and its elbow to be a shape
// rather than a smudge.
const INDENT = 20
// Where a row of depth d draws the rail belonging to its parent.
const railX = (depth) => 10 + (depth - 1) * INDENT + 6
// A maroon tint, not the border grey. This line has to be followed by eye across
// a 1500px sheet, and in grey it vanished into the row rules crossing it.
const RAIL = (C) => `${C.maroon}55`
const cellInput = (C) => ({
  width: '100%', background: C.white, color: C.text,
  border: `1px solid ${C.border}`, borderRadius: 7,
  padding: '6px 8px', fontSize: 15, fontWeight: 500, outline: 'none',
})

// A password or a phone number reads as a code, the same way it does on the CCTV
// cards: even-width digits and a little air between characters, in the sheet's
// own face. Without it "9871 0" and "98710" are hard to tell apart at a glance,
// and a wifi key is read out over the phone character by character.
const CODE = { fontVariantNumeric: 'tabular-nums', letterSpacing: '0.03em', fontWeight: 600 }

/**
 * The same day next month, for a bill just paid.
 *
 * Clamped to the month's last day, the way the nightly rollover's Postgres
 * `+ interval '1 month'` is (SUPABASE-MIGRATION-WIFI-DUE-ROLLOVER.sql): the 31st
 * of January becomes the 28th of February rather than spilling into March,
 * which is what `new Date(y, m + 1, 31)` would do. Plain string in, plain
 * string out — no time zone gets a chance to move the day.
 */
export function nextMonthISO(iso) {
  const [y, m, d] = String(iso).split('-').map(Number)
  const ty = m === 12 ? y + 1 : y
  const tm = m === 12 ? 1 : m + 1
  const last = new Date(ty, tm, 0).getDate()   // day 0 of the month after = last of this one
  const day = Math.min(d, last)
  return `${ty}-${String(tm).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

// id for a row that exists only on screen. Prefixed so the save can tell a new
// row from a saved one without a second flag to keep in step.
let seq = 0
const newKey = () => `new:${++seq}`

export default function WifiServices() {
  const confirm = useConfirm()
  const C = useColors()
  const t = useT()
  const { lang } = useLang()
  const hi = lang === 'hi'
  const { user } = useAuth()
  // null for the super admin and the all-venue admins; everyone else is pinned
  const propScope = scopedProperty(user)
  // the sheet needs its width; below that it scrolls sideways rather than
  // crushing a phone number into two characters
  const wide = useMediaQuery('(min-width: 860px)')

  const [rows, setRows] = useState([])       // what is on screen, edits included
  const [saved, setSaved] = useState([])     // what the table last said
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [toast, setToast] = useState(false)
  const [copied, setCopied] = useState('')   // which password was just copied

  const load = useCallback(async () => {
    let q = supabase.from('wifi_services').select('*')
      // soonest first, and connections with no date at the end rather than the
      // top, where a blank would outrank a bill due tomorrow
      .order('due_date', { ascending: true, nullsFirst: false })
      // ...then id, which is the part that was missing. Most rows have no due
      // date, so most rows tied — and a tie leaves the order to the database,
      // which returns an updated row wherever it now sits on disk. Saving a row
      // made it jump down the list. With a tiebreaker every row has one place.
      .order('id', { ascending: true })
    if (propScope) q = q.eq('property', propScope)
    const { data, error } = await q
    if (error) setErr(error.message)
    const list = (data || []).map((r) => ({ ...r, key: String(r.id) }))
    setRows(list)
    setSaved(list)
    setLoading(false)
  }, [propScope])

  useEffect(() => { load() }, [load])

  // The venues this admin may file against. A single-venue admin gets one, and
  // a new row fills it in rather than asking.
  const venues = useMemo(
    () => (propScope ? PROPERTIES.filter((p) => p.code === propScope) : PROPERTIES),
    [propScope]
  )

  const set = (key, patch) =>
    setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)))

  // The narrowest the sheet can be drawn — the sum of the column floors in COLS
  // below. gridMin is 0 on a wide screen because nothing needs forcing there, so
  // it cannot answer "does this fit"; this can. Declared here rather than beside
  // COLS because the effect below reads it in a dependency array, which is
  // evaluated during render — a const declared further down is still in its
  // temporal dead zone at that point and throws.
  const FLOOR_W = wide ? 1229 : 1414

  // Whether the columns fit, and how far down the page the app header ends.
  //
  // Both are needed for one thing: pinning the heading row. `overflow-x: auto`
  // makes a box a scrollport on both axes, and a sticky child of a scrollport
  // pins to the box — which never scrolls vertically here, so it would pin to a
  // line that does not move. Only when the sheet fits can the wrapper be
  // `visible`, and only then does sticky reach the page.
  const sheetRef = useRef(null)
  const [fits, setFits] = useState(true)
  const [headerH, setHeaderH] = useState(0)
  useEffect(() => {
    const el = sheetRef.current
    const measure = () => {
      if (el) setFits(el.clientWidth >= FLOOR_W)
      // The app header is sticky at top: 0, so anything pinned to 0 hides behind
      // it — and it is a different height on a phone, so it is measured.
      setHeaderH(document.querySelector('header')?.offsetHeight || 0)
    }
    measure()
    const ro = new ResizeObserver(measure)
    if (el) ro.observe(el)
    window.addEventListener('resize', measure)
    return () => { ro.disconnect(); window.removeEventListener('resize', measure) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [FLOOR_W, loading, rows.length])

  // Parent first, then whatever hangs off it, then whatever hangs off that. The
  // load already returns them in the order the register wants (due date, then
  // id); this only lifts each child up to sit under its own parent, and records
  // how deep it is so the name cell can show it.
  //
  // Anything whose parent is not in this list — a child of a row filtered out by
  // the venue scope — is treated as top level rather than dropped. A row you
  // cannot see is not a reason to hide a row you can.
  const ordered = useMemo(() => {
    const byParent = new Map()
    const present = new Set(rows.map((r) => String(r.id)))
    rows.forEach((r) => {
      const key = r.parent_id && present.has(String(r.parent_id)) ? String(r.parent_id) : 'root'
      if (!byParent.has(key)) byParent.set(key, [])
      byParent.get(key).push(r)
    })
    const out = []
    const walk = (key, depth) => {
      const kids = byParent.get(key) || []
      kids.forEach((r, idx) => {
        // isLastChild decides whether the rail continues past this row or ends in
        // an elbow; hasKids tells a parent to draw the top half of the line, from
        // its own field down to where its first child picks it up.
        const mine = r.id ? (byParent.get(String(r.id)) || []) : []
        out.push({
          ...r, depth,
          isLastChild: idx === kids.length - 1,
          hasKids: mine.length > 0,
          kidCount: mine.length,
        })
        if (r.id) walk(String(r.id), depth + 1)
      })
    }
    walk('root', 0)
    return out
  }, [rows])

  // The ordered list, cut into families: each one starts at a depth-0 row and
  // runs until the next. Every family gets its own box.
  const families = useMemo(() => {
    const out = []
    ordered.forEach((r) => {
      if (!r.depth || !out.length) out.push([r])
      else out[out.length - 1].push(r)
    })
    return out
  }, [ordered])

  // Which Hindi cells the machine is allowed to write. A cell starts out its own
  // once it has been typed in, and stays that way — `tenda` transliterates to
  // ठंडा ("cold"), and re-imposing that every time somebody fixed it would make
  // the column worse than empty. Keyed "<row>|<field>".
  const machineOwns = useRef(new Set())
  const claim = (key, field) => machineOwns.current.delete(`${key}|${field}`)

  // Fill the Hindi from the English once typing stops. One network call per
  // name, so it waits rather than firing per keystroke.
  const PAIRS = [
    ['wifi_name', 'wifi_name_hi'],
    ['operator_name', 'operator_name_hi'],
    ['location', 'location_hi'],
    ['notes', 'notes_hi'],
  ]
  const sourceSig = rows
    .map((r) => `${r.key}:${r.wifi_name || ''}:${r.operator_name || ''}:${r.location || ''}:${r.notes || ''}`)
    .join('|')
  useEffect(() => {
    const id = setTimeout(async () => {
      const jobs = []
      rows.forEach((r) => {
        PAIRS.forEach(([src, dst]) => {
          const from = (r[src] || '').trim()
          const to = (r[dst] || '').trim()
          const owned = machineOwns.current.has(`${r.key}|${dst}`)
          // blank, or ours to replace because the English behind it changed
          if (from && (!to || owned)) jobs.push({ key: r.key, src, dst, from })
        })
      })
      if (!jobs.length) return
      for (const j of jobs) {
        let out = null
        try { out = await transliterateToHindi(j.from) } catch { /* leave it blank */ }
        if (!out) continue
        machineOwns.current.add(`${j.key}|${j.dst}`)
        setRows((list) => list.map((r) => (r.key === j.key ? { ...r, [j.dst]: out } : r)))
      }
    }, 700)
    return () => clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceSig])

  const blank = (over = {}) => ({
    key: newKey(),
    property: propScope || venues[0]?.code || '',
    wifi_name: '', wifi_name_hi: '', password: '',
    location: '', location_hi: '',
    operator_name: '', operator_name_hi: '', contact: '', due_date: '',
    notes: '', notes_hi: '',
    parent_id: null,
    ...over,
  })

  // Which row to jump to once it has rendered. Both add paths set it; the
  // effect below clears it, so it fires once per row rather than on every
  // re-render that happens to still have it set.
  const [focusKey, setFocusKey] = useState(null)

  const addRow = () => {
    const row = blank()
    setRows((list) => [...list, row])
    setFocusKey(row.key)
  }

  // A branch off an existing connection. Property and operator come from the
  // parent because it is the same line — a branch off Airtel at Pushpanjali is
  // not going to be a Tenda line at Exotica — and they are the two fields that
  // would otherwise be retyped identically every time.
  const addChild = (parent) => {
    const row = blank({
      parent_id: parent.id,
      property: parent.property,
      operator_name: parent.operator_name || '',
      operator_name_hi: parent.operator_name_hi || '',
    })
    setRows((list) => [...list, row])
    setFocusKey(row.key)
  }

  // Scroll to the row that was just added and put the cursor in its name. The
  // button that makes a row is at the top of the page and the row appears at the
  // bottom of a sheet several boxes long, so without this the button looked like
  // it had done nothing at all.
  useEffect(() => {
    if (!focusKey) return
    const el = document.querySelector(`[data-row="${focusKey}"]`)
    if (!el) return
    // preventScroll first: focus() alone jumps the page instantly and the smooth
    // scroll below would then have nothing left to do.
    el.querySelector('input')?.focus({ preventScroll: true })
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setFocusKey(null)
  }, [focusKey, ordered])

  // What the save has to write. A new row counts only once it has a name — an
  // empty row somebody added and thought better of is not a change.
  const dirty = useMemo(() => {
    const before = new Map(saved.map((r) => [r.key, r]))
    const changed = rows.filter((r) => {
      if (r.key.startsWith('new:')) return !!(r.wifi_name.trim() || r.wifi_name_hi?.trim())
      const b = before.get(r.key)
      if (!b) return false
      return ['property', 'location', 'location_hi', 'parent_id',
        'wifi_name', 'wifi_name_hi', 'password',
        'operator_name', 'operator_name_hi', 'contact', 'due_date',
        'notes', 'notes_hi']
        .some((f) => (r[f] || '') !== (b[f] || ''))
    })
    return changed
  }, [rows, saved])

  // A last resort only. The effect above fills these as you type; this catches
  // the row saved before it finished, or one whose transliteration failed.
  async function otherScript(text, existing) {
    if (existing?.trim()) return existing.trim()
    const q = (text || '').trim()
    if (!q) return null
    try { return (await transliterateToHindi(q)) || null } catch { return null }
  }

  // A dropped request, not a refused one: no status, no body, just a fetch that
  // did not finish. Worth one more try; anything the server actually rejected
  // will fail again the same way and is not retried.
  const isDropped = (e) => /failed to fetch|networkerror|load failed|network request failed/i
    .test(e?.message || String(e || ''))

  async function saveAll() {
    if (!dirty.length) return
    setBusy(true); setErr('')
    // Rows go one at a time, so a failure part way through leaves the earlier
    // ones written. Which ones is the difference between "try again" and "try
    // again and hope it is not saved twice".
    let done = 0
    try {
      for (const r of dirty) {
        const patch = {
          property: r.property,
          wifi_name: r.wifi_name.trim(),
          wifi_name_hi: await otherScript(r.wifi_name, r.wifi_name_hi),
          // not trimmed to nothing: a password may legitimately start or end
          // with a space, and silently eating one makes it simply wrong
          password: r.password || null,
          location: r.location?.trim() || null,
          location_hi: await otherScript(r.location, r.location_hi),
          parent_id: r.parent_id || null,
          operator_name: r.operator_name?.trim() || null,
          operator_name_hi: await otherScript(r.operator_name, r.operator_name_hi),
          contact: r.contact?.trim() || null,
          due_date: r.due_date || null,
          notes: r.notes?.trim() || null,
          notes_hi: await otherScript(r.notes, r.notes_hi),
          updated_at: new Date().toISOString(),
        }
        const write = () => (r.key.startsWith('new:')
          ? supabase.from('wifi_services').insert(patch)
          : supabase.from('wifi_services').update(patch).eq('id', r.id))

        let { error } = await write()
        if (error && isDropped(error)) {
          // Long enough for a wifi handover or a sleeping radio to come back,
          // short enough that nobody reaches for the button again.
          await new Promise((ok) => setTimeout(ok, 900))
          ;({ error } = await write())
        }
        if (error) throw error
        done += 1
      }
      await load()
      setToast(true)
      setTimeout(() => setToast(false), 2200)
    } catch (e) {
      setErr(isDropped(e)
        ? (hi
          ? `नेटवर्क नहीं मिला। ${dirty.length} में से ${done} पंक्तियाँ सहेजी गईं — बाकी नीचे वैसी ही हैं, दोबारा सहेजें।`
          : `No network. Saved ${done} of ${dirty.length} rows — the rest are still below, just save again.`)
        : (e.message || String(e)))
    } finally {
      setBusy(false)
    }
  }

  async function remove(r) {
    // A row that was never saved just goes; only a real one is worth asking about
    if (r.key.startsWith('new:')) {
      setRows((list) => list.filter((x) => x.key !== r.key))
      return
    }
    // Deleting a link in the chain does not orphan what hangs off it — the
    // branches move up to whatever this row hung off. Right, but not guessable
    // from the row's name alone, so it is said out loud.
    const upTo = r.parent_id ? rows.find((x) => String(x.id) === String(r.parent_id)) : null
    const branchNote = !r.kidCount ? '' : (hi
      ? ` · ${r.kidCount} जुड़े वाई-फ़ाई ${upTo ? `"${upTo.wifi_name_hi || upTo.wifi_name}" से जुड़ जाएँगे` : 'अलग लाइन बन जाएँगे'}`
      : ` · ${r.kidCount} branch${r.kidCount === 1 ? '' : 'es'} ${upTo ? `will move up to "${upTo.wifi_name}"` : 'will become lines of their own'}`)
    const ok = await confirm({
      message: hi
        ? `"${r.wifi_name_hi || r.wifi_name}" हटाएँ?`
        : `Remove "${r.wifi_name}"?`,
      detail: propName(r.property, lang) + branchNote,
      confirmLabel: t.delete,
    })
    if (!ok) return
    const { error } = await supabase.from('wifi_services').delete().eq('id', r.id)
    if (error) { setErr(error.message); return }
    load()
  }

  // Paid: the due date moves to the same day next month, which also takes the
  // reminder off the Dashboard (it only shows a bill inside its last 3 days).
  //
  // Written straight away, for this one field, rather than waiting for Save:
  // paying a bill is an event, not an edit, and it should not sit unsaved on a
  // sheet somebody may walk away from. The row's other unsaved edits are left
  // exactly as they were — only due_date is touched, on screen and in `saved`,
  // so Save still knows what else is pending.
  async function markPaid(r) {
    if (!r.id || !r.due_date) return
    const next = nextMonthISO(r.due_date)
    const ok = await confirm({
      message: hi ? 'बिल भर दिया?' : 'Mark this bill paid?',
      detail: `${(hi && r.wifi_name_hi) || r.wifi_name || ''} · ${hi ? 'अगली तारीख़' : 'next due'} ${fmtDate(next)}`,
      confirmLabel: hi ? 'हाँ, भर दिया' : 'Paid',
    })
    if (!ok) return
    const { error } = await supabase.from('wifi_services')
      .update({ due_date: next, updated_at: new Date().toISOString() })
      .eq('id', r.id)
    if (error) { setErr(error.message); return }
    const bump = (list) => list.map((x) => (x.key === r.key ? { ...x, due_date: next } : x))
    setRows(bump)
    setSaved(bump)
  }

  async function copyPassword(r) {
    if (!r.password) return
    try {
      await navigator.clipboard.writeText(r.password)
      setCopied(r.key)
      setTimeout(() => setCopied(''), 1600)
    } catch {
      // clipboard is refused on an insecure origin and in some in-app browsers;
      // the password is on screen either way, so there is nothing to recover
    }
  }

  if (loading) return <Loader label={t.loading} />

  // name | password | property | location | operator | contact | due+status | remarks | bin
  //
  // 156px on the property, measured: "Pushpanjali" is the longest venue and a
  // <select> spends about 26px of its own width on the arrow. At 120px every
  // name was clipped.
  //
  // Location shares the stretch with name and operator rather than taking a
  // fixed width — "MD office" and "1st floor pantry, behind the door" both
  // belong in it, and only the wide layout has room to be generous.
  const COLS = wide
    // Floors, summed: 175+175+156+130+120+135+152+140+40 = 1223, against 1528px
    // of content now that Training is a wide route. Sized to the values rather
    // than to a budget: "MD office Skynet" and "Ambria@0044" set the first two,
    // and password matches the name for shorter text because its copy button
    // comes out of the same track.
    ? 'minmax(175px, 1.2fr) minmax(175px, 1fr) 156px minmax(130px, 1.1fr) minmax(120px, 1fr) minmax(135px, 1fr) 152px minmax(140px, 1.2fr) 46px'
    : '200px 190px 156px 170px 160px 155px 152px 185px 46px'
  // 200+190+156+170+160+155+152+185+46 — 26px of button plus the cell's padding
  const gridMin = wide ? 0 : 1414
  const thCell = { ...thBase, color: C.faint }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
        <span style={{ fontSize: 14, color: C.faint, lineHeight: 1.5, flex: '1 1 260px' }}>
          {hi
            ? 'हर प्रॉपर्टी का वाई-फ़ाई — सीधे यहीं बदलें, फिर सहेजें।'
            : 'The wifi at each property — edit in place, then save.'}
        </span>
        <Button variant="ghost" onClick={addRow} style={{ flexShrink: 0 }}>
          <Icon name="plus" size={14} color={C.maroon} style={{ marginRight: 5 }} />
          {hi ? 'वाई-फ़ाई जोड़ें' : 'Add wifi'}
        </Button>
      </div>

      {err && <div style={{ color: C.red, fontSize: 14.5, marginBottom: 10 }}>{err}</div>}

      {rows.length === 0 ? (
        <EmptyState
          icon="globe"
          title={hi ? 'अभी कोई वाई-फ़ाई दर्ज नहीं' : 'No wifi connections yet'}
          hint={hi ? '“वाई-फ़ाई जोड़ें” से पहला जोड़ें।' : 'Use “Add wifi” to enter the first one.'}
        />
      ) : (
        <div
          ref={sheetRef}
          style={{
            // No border of its own — the heading row and each family draw their
            // own. Sideways scroll only when the columns genuinely do not fit:
            // `auto` unconditionally would make this a scrollport on both axes
            // and the sticky heading below would pin to it instead of the page.
            overflowX: fits ? 'visible' : 'auto',
          }}
        >
          <div style={{ minWidth: gridMin || undefined, display: 'grid', gap: 12 }}>
            {/* Boxed like the families below it. Flush inside a single outer
                border it would be 2px wider than they are and every column would
                sit one pixel out. */}
            <div style={{
              display: 'grid', gridTemplateColumns: COLS,
              // opaque: rows scroll underneath this, and any translucency there
              // reads as a rendering fault
              background: C.cardAlt,
              border: `1px solid ${C.borderStrong}`, borderRadius: 10,
              // Only while the wrapper is not a scrollport — see it above. A
              // heading pinned over columns it has slid sideways from would be
              // worse than one that scrolls away honestly.
              ...(fits ? { position: 'sticky', top: headerH, zIndex: 20 } : null),
            }}>
              <span style={thCell}>{hi ? 'वाई-फ़ाई' : 'WiFi name'}</span>
              <span style={thCell}>{hi ? 'पासवर्ड' : 'Password'}</span>
              <span style={thCell}>{t.properties}</span>
              <span style={thCell}>{hi ? 'सटीक जगह' : 'Location'}</span>
              <span style={thCell}>{hi ? 'ऑपरेटर' : 'Operator'}</span>
              <span style={thCell}>{hi ? 'संपर्क' : 'Contact'}</span>
              <span style={thCell}>{hi ? 'देय तारीख़' : 'Due date'}</span>
              <span style={thCell}>{hi ? 'टिप्पणी' : 'Remarks'}</span>
              <span style={thCell} />
            </div>

            {/* One box per connection. Its branches are the rows underneath it
                inside the same box, so the shape of the register — which lines are
                lines and which are extensions of one — is visible before you read
                a single field. */}
            {families.map((fam) => (
            <div
              key={fam[0].key}
              style={{
                border: `1px solid ${C.borderStrong}`, borderRadius: 10,
                overflow: 'hidden',   // so a row's tint respects the rounded corner
                background: C.white,
                // A maroon edge on a box that holds branches, so a family is
                // distinguishable from a single line at a glance. Drawn as an
                // inset shadow rather than a border-left: a 3px border would take
                // 3px off this box's content width and its columns would then sit
                // out of line with every other box on the sheet.
                boxShadow: fam.length > 1
                  ? `inset 3px 0 0 ${C.maroon}66, ${C.shadow}`
                  : C.shadow,
              }}
            >
            {fam.map((r, i) => {
              const st = dueStatus(r.due_date, hi)
              const isNew = r.key.startsWith('new:')
              return (
                <div
                  key={r.key}
                  data-row={r.key}
                  style={{
                    // start, not center: the date cell is taller than the rest
                    // whenever it carries a status pill, and centring lifted its
                    // input above every other input in the row
                    display: 'grid', gridTemplateColumns: COLS, alignItems: 'start',
                    // A hairline between a connection and its branches. Nothing
                    // after the last one — the box edge is already there.
                    borderBottom: i === fam.length - 1 ? 'none' : `1px solid ${C.border}`,
                    // Only an unsaved line is tinted, so it is obvious what Save
                    // will write. Branches are not: the box already says they
                    // belong together, and banding them made one connection and
                    // its extensions look like two kinds of row.
                    background: isNew ? C.maroonSoft : 'transparent',
                  }}
                >
                  {/* In Hindi the cell edits the Hindi name, with the English
                      as the placeholder so the row is still recognisable before
                      a Hindi spelling exists. Saving fills the blank one. */}
                  {/* Wired to its parent, not just indented, and both ends draw
                      their half:

                        a parent with branches runs a line from the middle of its
                        own field down to its bottom edge;
                        a child runs one from its top edge down to its own field
                        and turns into it — the full height instead if more
                        branches follow, so the line carries on past.

                      They meet at the row border, so a family reads as one line
                      from the parent's name to the last branch's elbow. Drawn per
                      row and positioned absolutely because a row is a grid child:
                      it cannot be wrapped in a container of its own without
                      breaking the columns. */}
                  <span style={{
                    ...tdCell, position: 'relative',
                    // stretch: the row is aligned to the top, so a cell is
                    // otherwise only as tall as its own field — and the rail's
                    // 100% and bottom: 0 then resolve against that instead of the
                    // row, leaving a gap above the next row's segment. flex-start
                    // keeps the field itself on the same line as the others.
                    alignSelf: 'stretch',
                    display: 'flex', alignItems: 'flex-start', gap: 0,
                    paddingLeft: 10 + (r.depth || 0) * INDENT,
                  }}>
                    {r.hasKids && (
                      <span aria-hidden="true" style={{
                        position: 'absolute', left: railX((r.depth || 0) + 1), top: 24, bottom: 0,
                        width: 2, borderRadius: 1, background: RAIL(C),
                      }} />
                    )}
                    {r.depth > 0 && (
                      <>
                        <span aria-hidden="true" style={{
                          position: 'absolute', left: railX(r.depth), top: 0,
                          width: 2, borderRadius: 1, background: RAIL(C),
                          height: r.isLastChild ? 26 : '100%',
                        }} />
                        <span aria-hidden="true" style={{
                          position: 'absolute', left: railX(r.depth), top: 24,
                          width: INDENT - 8, height: 2, borderRadius: 1, background: RAIL(C),
                        }} />
                      </>
                    )}
                    <input
                      className="sheet-cell"
                      style={cellInput(C)}
                      value={(hi ? r.wifi_name_hi : r.wifi_name) || ''}
                      placeholder={hi ? (r.wifi_name || 'नाम') : 'Name'}
                      onChange={(e) => {
                        if (hi) claim(r.key, 'wifi_name_hi')
                        set(r.key, hi
                          ? { wifi_name_hi: e.target.value }
                          : { wifi_name: e.target.value })
                      }}
                    />
                  </span>
                  {/* Shown, not hidden. A wifi key is written to be given away,
                      and a reveal button would add a tap to the commonest thing
                      done here while protecting nothing — the row is readable by
                      anyone who can open the tab. Copy is the useful action. */}
                  <span style={{ ...tdCell, display: 'flex', alignItems: 'center', gap: 4 }}>
                    <input
                      className="sheet-cell"
                      style={{ ...cellInput(C), ...CODE }}
                      value={r.password || ''}
                      placeholder={hi ? 'पासवर्ड' : 'Password'}
                      onChange={(e) => set(r.key, { password: e.target.value })}
                    />
                    {r.password && (
                      <button
                        type="button"
                        onClick={() => copyPassword(r)}
                        title={hi ? 'कॉपी करें' : 'Copy'}
                        aria-label={hi ? 'कॉपी करें' : 'Copy'}
                        style={{ background: 'transparent', width: 30, height: 30, display: 'grid', placeItems: 'center', borderRadius: 8, flexShrink: 0 }}
                      >
                        <Icon name={copied === r.key ? 'check' : 'copy'} size={14}
                              color={copied === r.key ? C.green : C.tl} />
                      </button>
                    )}
                  </span>
                  <span style={tdCell}>
                    <select
                      className="sheet-cell"
                      style={cellInput(C)}
                      value={r.property}
                      onChange={(e) => set(r.key, { property: e.target.value })}
                    >
                      {venues.map((p) => (
                        <option key={p.code} value={p.code}>{propName(p.code, lang)}</option>
                      ))}
                    </select>
                  </span>
                  {/* Devanagari sibling like the name and the operator. The
                      respelling is phonetic, not a translation — and for somebody
                      who reads no Latin script, "हर्ष सर ऑफ़िस" is readable where
                      "Harsh sir office" is not. */}
                  <span style={tdCell}>
                    <input
                      className="sheet-cell"
                      style={cellInput(C)}
                      value={(hi ? r.location_hi : r.location) || ''}
                      placeholder={hi
                        ? (r.location || 'जैसे एमडी ऑफ़िस, रिसेप्शन के पीछे')
                        : 'e.g. MD office, behind reception'}
                      onChange={(e) => {
                        if (hi) claim(r.key, 'location_hi')
                        set(r.key, hi
                          ? { location_hi: e.target.value }
                          : { location: e.target.value })
                      }}
                    />
                  </span>
                  <span style={tdCell}>
                    <input
                      className="sheet-cell"
                      style={cellInput(C)}
                      value={(hi ? r.operator_name_hi : r.operator_name) || ''}
                      placeholder={hi ? (r.operator_name || 'जैसे एयरटेल') : 'e.g. Airtel'}
                      onChange={(e) => {
                        if (hi) claim(r.key, 'operator_name_hi')
                        set(r.key, hi
                          ? { operator_name_hi: e.target.value }
                          : { operator_name: e.target.value })
                      }}
                    />
                  </span>
                  <span style={tdCell}>
                    {/* Whatever the operator actually gave you. The column is
                        text on purpose — landlines with extensions, two numbers
                        split by a slash, sometimes an email — and a ten-digit
                        rule refused all three and stopped the save with them. */}
                    <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <input
                        className="sheet-cell"
                        inputMode="tel"
                        style={{ ...cellInput(C), ...CODE }}
                        value={r.contact || ''}
                        placeholder="98XXXXXXXX"
                        onChange={(e) => set(r.key, { contact: e.target.value })}
                      />
                      {dialable(r.contact) && (
                        <a
                          href={`tel:${r.contact}`}
                          title={hi ? 'कॉल करें' : 'Call'}
                          aria-label={hi ? 'कॉल करें' : 'Call'}
                          style={{ width: 30, height: 30, display: 'grid', placeItems: 'center', borderRadius: 8, flexShrink: 0 }}
                        >
                          <Icon name="phone" size={14} color={C.maroon} />
                        </a>
                      )}
                    </span>
                  </span>
                  {/* Status lives here, not in a column of its own. It is
                      computed from this date and from nothing else, so as a
                      separate column it was the same fact written twice — and
                      "—" on every row without a date. */}
                  <span style={tdCell}>
                    <input
                      type="date"
                      className="sheet-cell"
                      style={cellInput(C)}
                      value={r.due_date || ''}
                      onChange={(e) => set(r.key, { due_date: e.target.value })}
                    />
                    {r.due_date && (
                      <span style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 6, marginTop: 5, flexWrap: 'wrap' }}>
                        <span style={{
                          fontSize: 10.5, fontWeight: 700, letterSpacing: '0.04em',
                          color: C[st.color] || C.faint,
                          background: `${C[st.color] || C.faint}18`,
                          borderRadius: 999, padding: '2px 8px', whiteSpace: 'nowrap',
                        }}>
                          {st.label}
                        </span>
                        {/* Saved rows only: an unsaved row has no id to write
                            to, and its date is not a bill anybody has yet. */}
                        {!isNew && r.id && (
                          <button
                            type="button"
                            onClick={() => markPaid(r)}
                            title={hi ? 'बिल भरा — अगले महीने की तारीख़' : 'Paid — move to next month'}
                            style={{
                              display: 'inline-flex', alignItems: 'center', gap: 3,
                              fontSize: 11, fontWeight: 800, letterSpacing: '0.03em',
                              color: C.green, background: C.gBg,
                              border: `1px solid ${C.green}55`, borderRadius: 999,
                              padding: '2px 8px', cursor: 'pointer', whiteSpace: 'nowrap',
                            }}
                          >
                            <Icon name="check" size={11} color={C.green} />
                            {hi ? 'भर दिया' : 'Paid'}
                          </button>
                        )}
                      </span>
                    )}
                  </span>
                  {/* Whatever the row does not have a column for, in either
                      script. Respelt phonetically rather than translated, which is
                      what the transliterator does everywhere else here — and the
                      moment somebody edits the Hindi by hand it stops being
                      overwritten. */}
                  <span style={tdCell}>
                    <textarea
                      className="sheet-cell"
                      rows={2}
                      style={{ ...cellInput(C), resize: 'vertical', lineHeight: 1.35, minHeight: 46 }}
                      value={(hi ? r.notes_hi : r.notes) || ''}
                      placeholder={hi ? (r.notes || 'जैसे बिल मार्च तक भरा') : 'e.g. bill paid till Mar'}
                      onChange={(e) => {
                        if (hi) claim(r.key, 'notes_hi')
                        set(r.key, hi
                          ? { notes_hi: e.target.value }
                          : { notes: e.target.value })
                      }}
                    />
                  </span>
                  {/* One above the other. Side by side, two 26px buttons never
                      fitted the column — 20px of usable width — and no amount of
                      redrawing the + was going to fix that. Stacked, one button
                      wide is all the column has to be.
                      No minHeight: the buttons set the height, and the row is
                      top-aligned, so the + sits level with the fields. */}
                  <span style={{
                    ...tdCell,
                    display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 5,
                  }}>
                    {/* Only on a saved row: a child stores its parent's id, and
                        an unsaved parent has not got one yet. */}
                    {!isNew && r.id && (
                      <button
                        type="button"
                        onClick={() => addChild(r)}
                        title={hi ? 'इससे जुड़ा वाई-फ़ाई जोड़ें' : 'Add a wifi branching off this'}
                        aria-label={hi ? 'इससे जुड़ा वाई-फ़ाई जोड़ें' : 'Add a wifi branching off this'}
                        style={{
                          display: 'grid', placeItems: 'center', flexShrink: 0,
                          width: 26, height: 26, borderRadius: 8,
                          background: C.maroonSoft, border: `1px solid ${C.maroon}33`,
                          lineHeight: 0,
                        }}
                      >
                        {/* strokeWidth, not size: two hairlines in a 24px viewBox
                            scale to about 1.17px at 14 and vanish next to the
                            bin's five paths. */}
                        <Icon name="plus" size={16} strokeWidth={2.6} color={C.maroon} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => remove(r)}
                      title={t.delete}
                      aria-label={t.delete}
                      style={{
                        display: 'grid', placeItems: 'center', flexShrink: 0,
                        width: 26, height: 26, borderRadius: 8,
                        background: `${C.red}14`, border: `1px solid ${C.red}33`,
                        lineHeight: 0,
                      }}
                    >
                      <Icon name="trash" size={14} color={C.red} />
                    </button>
                  </span>
                </div>
              )
            })}
            </div>
            ))}
          </div>
        </div>
      )}

      {(dirty.length > 0 || toast) && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
          {dirty.length > 0 && (
            <>
              <Button variant="ghost" onClick={() => setRows(saved)} disabled={busy} style={{ flex: wide ? '0 0 auto' : '1 1 0', background: C.card }}>
                {hi ? 'बदलाव छोड़ें' : 'Discard changes'}
              </Button>
              <Button variant="primary" onClick={saveAll} disabled={busy} style={{ flex: wide ? '0 0 auto' : '2 1 0' }}>
                {t.save} ({dirty.length})
              </Button>
            </>
          )}
          {toast && (
            <span style={{ fontSize: 14.5, fontWeight: 700, color: C.green,
                           display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Icon name="check" size={15} color={C.green} /> {hi ? 'सहेज दिया' : 'Saved'}
            </span>
          )}
        </div>
      )}
    </div>
  )
}
