import { Fragment, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { fmtTime, to24h } from '../../lib/time'
import { propName } from '../../constants/org'
import { allocateValet } from '../../constants/valetMatrix'
import { VENUE_COLORS } from '../../lib/lms'
import { Button, Card, Loader, Spinner } from '../../components/common/UI'
import Icon from '../../components/common/Icon'
import Modal from '../../components/common/Modal'
import { esc, openPrintable } from '../../lib/printable'
import DatePicker from '../../components/common/DatePicker'
import TimePicker from '../../components/common/TimePicker'
import { useIsMobile } from '../../hooks/useMediaQuery'

// The next fifteen days of valet work: venues down the side, dates across the
// top. Each function is one small box: its pax, and below it the valet time
// from the F&B Function Plan. Green = valet booked, white = not booked yet.
// Tapping a box opens everything else in plain words, with a "Book valet"
// (or "Edit booking") button.
//
// A function drops out of the list once it is booked, matched on the guest
// name at that venue that day — F&B times are edited to the minute (19:03),
// so the time is not part of the match.

export const PLAN_DAYS = 15
// the longest custom frame: two months of columns is already a lot to scroll
export const PLAN_MAX_DAYS = 62
const PRESETS = [7, 15, 30]
// Janakpuri is not on the Valet Plan, by request
const PLAN_SKIP = new Set(['jp'])

// customer + 24h time, the key both a booking and an LMS event can produce
export const slotKey = (name, time) =>
  `${String(name || '').trim().toLowerCase()}|${to24h(String(time || '')) || String(time || '').trim()}`

const addDays = (iso, n) => {
  const [y, m, d] = iso.split('-').map(Number)
  const x = new Date(y, m - 1, d + n)
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
}

// "21 Dec – 4 Jan 2027"
function fmtRange(a, b, hi) {
  const loc = hi ? 'hi-IN' : 'en-GB'
  const d = (iso, o) => new Date(`${iso}T00:00:00`).toLocaleDateString(loc, o)
  return `${d(a, { day: 'numeric', month: 'short' })} – ${d(b, { day: 'numeric', month: 'short', year: 'numeric' })}`
}

// the dates the plan covers (fifteen unless a custom frame is set), first day first
export function planDates(today, days = PLAN_DAYS) {
  const n = Math.min(PLAN_MAX_DAYS, Math.max(1, Number(days) || PLAN_DAYS))
  return Array.from({ length: n }, (_, i) => addDays(today, i))
}

// whole days from a to b, both ISO dates
const daysBetween = (a, b) => Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 86400000)

// "02:00 PM" / "14:00" -> "2:00 PM"
const clock = (t) => (t ? fmtTime(to24h(t) || t).replace(':00 ', ' ') : '')

// The valet window from the FP: "7:00 PM – 1:00 AM", "from 5:00 PM", or ''.
export function valetWindow(f, hi) {
  if (!f) return ''
  const a = clock(f.valetStart)
  const b = clock(f.valetEnd)
  if (a && b) return `${a} – ${b}`
  if (a) return hi ? `${a} से` : `from ${a}`
  if (b) return hi ? `${b} तक` : `until ${b}`
  return ''
}

// "BHARAT JAIN" / "sandeep" -> "Bharat Jain" / "Sandeep". Short honorifics and
// initials keep their dots; nothing else about the name is touched.
export const niceName = (s) => String(s || '').trim().toLowerCase()
  .replace(/(^|[\s/(.-])([a-z])/g, (_, a, b) => a + b.toUpperCase())

const nameKey = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ')

const num = (n) => Number(n || 0).toLocaleString('en-IN')

// staff for a booking: the saved snapshot first (it may be an admin override),
// then the stored total
function bookingStaff(b) {
  if (Array.isArray(b.staff_breakdown)) return b.staff_breakdown.reduce((s, x) => s + (Number(x.count) || 0), 0)
  return b.staff_total ?? null
}

const REMARKS_KEY = 'valetPlanRemarks'

// No busy-day list after the grid: the PDF is one page, and nothing a
// rounding difference pushes past the bottom may start a second one.
const ONE_PAGE = '<style>@media print { html { height: 210mm; overflow: hidden; } body { height: 209mm; overflow: hidden; } }</style>'

// Shrinks the plan, if it has to, so it prints on ONE A4 landscape page:
// 285 × 198 mm inside the 6 mm margins, less the heading above the table.
const FIT_SCRIPT = `<script>(function () {
  var fit = document.getElementById('fit'), top = document.getElementById('top'); if (!fit) return;
  var mm = 96 / 25.4, W = 297, availH = 0.97 * (209 * mm - (top ? fit.getBoundingClientRect().top - top.getBoundingClientRect().top : 0));
  var rem = document.getElementById('rem');
  if (rem && rem.previousElementSibling === fit) availH -= rem.getBoundingClientRect().height + 12;
  function apply(z) { fit.style.zoom = String(z); fit.style.width = (W / z) + 'mm'; }
  // fits: one page tall, and no card or table wider than its room
  function fits() {
    if (fit.getBoundingClientRect().height > availH) return false;
    var t = fit.querySelector('table'); if (t && t.scrollWidth > t.clientWidth + 1) return false;
    var c = fit.querySelectorAll('.fn, th.venue');
    for (var i = 0; i < c.length; i++) if (c[i].scrollWidth > c[i].clientWidth + 1) return false;
    return true;
  }
  // the largest zoom that still fits: big where there is room, smaller where not
  var lo = 0.4, hi = 2.4;
  for (var k = 0; k < 14; k++) { var m = (lo + hi) / 2; apply(m); if (fits()) lo = m; else hi = m; }
  apply(lo);
  // then let the rows grow to the bottom of the page: no empty half page
  var t = fit.querySelector('table.plan'), h = fit.getBoundingClientRect().height;
  if (t && h < availH - 2) t.style.height = Math.floor(t.getBoundingClientRect().height / lo + (availH - 2 - h) / lo) + 'px';
})();</script>`

export default function ValetPlan({
  C, lang, today, start, onStartChange, days = PLAN_DAYS, onDaysChange, maxDate, visibleProps, scopeAll, bookings, loading, functions, fnLoading, fnError, matrix,
  valetById = {}, onEditBooking, onCancelBooking, onCreate, onSaveStaff, onSaveTime, planStaff = {},
}) {
  const hi = lang === 'hi'
  const first = start || today
  const dates = useMemo(() => planDates(first, days), [first, days])
  const n = dates.length
  const last = dates[dates.length - 1]
  const [open, setOpen] = useState(null)   // the function or booking shown in the detail window
  const [printBlocked, setPrintBlocked] = useState(false)
  // Remarks printed at the end of the PDF. Kept on this device so a note
  // typed once is still there for the next print; empty = blank lines to
  // write on by hand.
  const [remarks, setRemarks] = useState(() => { try { return localStorage.getItem(REMARKS_KEY) || '' } catch { return '' } })
  const [remarksOpen, setRemarksOpen] = useState(false)
  const saveRemarks = (v) => {
    setRemarks(v)
    try { if (v) localStorage.setItem(REMARKS_KEY, v); else localStorage.removeItem(REMARKS_KEY) } catch { /* private window */ }
  }
  // A phone gets a compact grid: a narrow venue column so three or four days
  // fit across, no "+" boxes on empty cells, and the stats in one row.
  const phone = useIsMobile()
  // Venues the plan leaves out, by request (no valet planning there)
  const planProps = useMemo(() => visibleProps.filter((p) => !PLAN_SKIP.has(p.code)), [visibleProps])

  // venue -> date -> { booked: [], open: [], fnFor: {bookingId: function} }
  const grid = useMemo(() => {
    const g = {}
    const cell = (code, iso) => {
      g[code] ||= {}
      return (g[code][iso] ||= { booked: [], open: [], fnFor: {} })
    }
    bookings.forEach((b) => {
      if (b.event_date >= first && b.event_date <= last) cell(b.property, b.event_date).booked.push(b)
    })
    const visible = new Set(planProps.map((p) => p.code))
    functions.forEach((fn) => {
      let f = fn
      if (!f.date || f.date < first || f.date > last) return
      // A venue this app knows and this admin can see. Anything else
      // (Outdoor Catering, an unknown venue) is left out: no valet there,
      // by request.
      const code = f.code
      if (!code || !visible.has(code)) return
      const typed = planStaff[String(f.id)]?.valet_start
      if (!f.valetStart && typed) f = { ...f, valetStart: typed, timeByHand: true }
      const covering = (g[code]?.[f.date]?.booked || []).find((b) => nameKey(b.customer_name) === nameKey(f.guest))
      if (covering) cell(code, f.date).fnFor[covering.id] = f
      else cell(code, f.date).open.push(f)
    })
    Object.values(g).forEach((byDate) => Object.values(byDate).forEach((x) => {
      x.booked.sort((a, b) => String(to24h(a.event_time) || '').localeCompare(String(to24h(b.event_time) || '')))
      x.open.sort((a, b) => String(to24h(a.time) || '').localeCompare(String(to24h(b.time) || '')))
    }))
    return g
  }, [bookings, functions, planProps, first, last, planStaff])

  const rows = useMemo(() => {
    const list = planProps.map((p) => ({ code: p.code, name: propName(p.code, lang), color: VENUE_COLORS[p.code] || C.tl }))
    return list
  }, [planProps, lang, C.tl])

  // Every entry in the plan, flattened to one shape. A function at a venue
  // that already has its valet booked that day counts as having valet: one
  // booking per venue per day covers the venue.
  const entries = useMemo(() => {
    const out = {}
    rows.forEach((r) => dates.forEach((iso) => {
      const c = grid[r.code]?.[iso]
      if (!c) return
      const list = []
      c.booked.forEach((b) => {
        const f = c.fnFor[b.id]
        list.push({
          key: b.id, kind: 'booked', iso, venue: r, booking: b, fn: f,
          guest: b.customer_name, pax: b.guests, paxFromFnb: false,
          time: b.event_time, staff: bookingStaff(b),
        })
      })
      c.open.forEach((f) => {
        const covered = c.booked.length > 0
        list.push({
          key: f.id, kind: covered ? 'covered' : 'open', iso, venue: r, fn: f,
          guest: f.guest, pax: f.pax, paxFromFnb: f.paxFrom === 'fnb', time: f.time,
          staff: !covered && r.code !== '_other' && f.pax ? allocateValet(r.code, f.pax, matrix)?.total ?? null : null,
          canBook: !covered && r.code !== '_other' && iso >= today && iso <= maxDate,
        })
      })
      ;(out[r.code] ||= {})[iso] = list
    }))
    return out
  }, [rows, dates, grid, matrix, maxDate, today])

  const all = useMemo(() => Object.values(entries).flatMap((byDate) => Object.values(byDate).flat()), [entries])
  const summary = useMemo(() => ({
    total: all.length,
    done: all.filter((e) => e.kind !== 'open').length,
    todo: all.filter((e) => e.kind === 'open').length,
  }), [all])

  const dayPax = (iso) => rows.reduce((t, r) => t + (entries[r.code]?.[iso] || []).reduce((x, e) => x + (Number(e.pax) || 0), 0), 0)

  // Print / Save as PDF: the same venues × dates grid on landscape A4. Two
  // versions: with pax (for the team) and without (to hand to the valet vendor).
  // No guest names on either, by request: pax and timing only.
  const printPlan = (withPax) => {
    // A bit bigger print when there are few days, then the whole table is
    // shrunk, if it must be, to fit ONE landscape page (script below).
    // sizes are a base; the fit script then zooms the grid to fill the page
    const px = (v) => `${v}px`
    const fmt = (iso, o) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', o)
    const head = dates.map((iso) => {
      const pax = dayPax(iso)
      return `<th class="${iso === today ? 'today' : ''}">${esc(fmt(iso, { weekday: 'short' }))}<br><b>${esc(fmt(iso, { day: 'numeric', month: 'short' }))}</b>${
        withPax && pax ? `<br><span class="sub">${esc(num(pax))} pax</span>` : ''}</th>`
    }).join('')
    // the counts a function prints with, and its valet start ("from 7 PM";
    // "7 PM" never splits, the line may break after "from")
    const staffOf = (e, r) => (e.kind !== 'covered' && r.code !== '_other' ? staffFor(e, matrix, planStaff).list : [])
    const countOf = (st, role) => { const c = st.find((y) => y.role === role)?.count; return c == null ? '—' : String(c) }
    // "7 PM" never splits; "from" may go on its own line when the column is
    // narrow, so a long time does not hold the whole grid's type size down
    const fromOf = (e) => (e.fn?.valetStart ? `from ${clock(e.fn.valetStart).replace(/ /g, '\u00a0')}` : '')
    // no guest names on paper, only pax, timing and staff
    const card = (e, r) => {
      const win = fromOf(e)
      const pax = Number(e.pax) || 0
      const lines = [
        withPax ? (pax
          ? `<div class="pax"><b>${esc(num(pax))}</b> <b class="u">PAX</b></div>`
          : '<div class="pax none">pax not set</div>') : '',
        e.fn?.fnType ? `<div class="type">${esc(e.fn.fnType)}</div>` : '',
        win ? `<div class="time">${esc(win)}</div>` : '',
      ].filter(Boolean)
      const st = staffOf(e, r)
      const staff = st.length
        ? `<div class="staff">${STAFF_ROLES.map((x) => `<span><i>${esc(x.en)}</i><b>${esc(countOf(st, x.role))}</b></span>`).join('')}</div>`
        : ''
      return `<div class="fn ${e.kind !== 'open' ? 'done' : ''}">${
        lines.length ? lines.join('') : (staff ? '' : '<div class="time">—</div>')}${staff}${
        e.kind !== 'open' ? '<div class="ok">✓ Booked</div>' : ''}</div>`
    }
    // A busy day (more than BUSY functions at one venue) keeps the grid to one
    // page: one summary card there, and its functions listed in full after.
    const BUSY = 3
    const busy = []
    const dayName = (iso) => fmt(iso, { weekday: 'short', day: 'numeric', month: 'short' })
    const body = rows.map((r) => {
      const mine = dates.flatMap((iso) => entries[r.code]?.[iso] || [])
      const vPax = mine.reduce((t, e) => t + (Number(e.pax) || 0), 0)
      const cells = dates.map((iso) => {
        const list = entries[r.code]?.[iso] || []
        if (list.length > BUSY) {
          busy.push({ iso, r, list })
          const p = list.reduce((t, e) => t + (Number(e.pax) || 0), 0)
          return `<td><div class="fn busy"><div class="pax"><b>${list.length}</b> functions</div>${
            withPax && p ? `<div class="time">${esc(num(p))} pax</div>` : ''}<div class="see">see list ${busy.length} below</div></div></td>`
        }
        return `<td>${list.map((e) => card(e, r)).join('')}</td>`
      }).join('')
      const sub = mine.length
        ? `${mine.length} function${mine.length === 1 ? '' : 's'}${withPax && vPax ? ` · ${num(vPax)} pax` : ''}`
        : 'Nothing on'
      return `<tr><th class="venue" style="border-left:4px solid ${esc(r.color)}"><span class="vn">${esc(r.name)}</span><br><span class="sub">${esc(sub)}</span></th>${cells}</tr>`
    }).join('')
    // Remarks, last thing in the PDF: what was typed, or a labelled blank
    // box with lines to write on by hand
    // empty: one slim line, "Remarks: ______", so the grid keeps its size
    const remarksHtml = remarks
      ? `<div class="rem" id="rem"><div class="rem-h">Remarks</div><div class="rem-t">${esc(remarks).replace(/\n/g, '<br>')}</div></div>`
      : '<div class="rem rem-empty" id="rem"><span class="rem-h">Remarks:</span><span class="rem-l"></span></div>'
    // the busy days, each its own table, starting on a fresh page
    const lists = busy.map(({ iso, r, list }, i) => {
      const p = list.reduce((t, e) => t + (Number(e.pax) || 0), 0)
      const rowsHtml = list.map((e, j) => {
        const st = staffOf(e, r)
        return `<tr><td>${j + 1}</td>${withPax ? `<td><b>${Number(e.pax) ? esc(num(e.pax)) : '—'}</b></td>` : ''}<td>${esc(fromOf(e) || '—')}</td>${
          STAFF_ROLES.map((x) => `<td>${esc(countOf(st, x.role))}</td>`).join('')}<td>${e.kind !== 'open' ? '<span class="okc">✓ Booked</span>' : 'Not booked'}</td></tr>`
      }).join('')
      return `<section class="day${i === 0 ? ' first' : ''}"><h2>${i + 1}. ${esc(dayName(iso))} · ${esc(r.name)} — ${list.length} functions${withPax && p ? ` · ${esc(num(p))} pax` : ''}</h2>
        <table class="list"><thead><tr><th>#</th>${withPax ? '<th>Pax</th>' : ''}<th>Valet</th>${STAFF_ROLES.map((x) => `<th>${esc(x.en)}</th>`).join('')}<th>Status</th></tr></thead><tbody>${rowsHtml}</tbody></table></section>`
    }).join('')
    const extra = `<style>
      /* margin 0: the browser then has no room for its own header (title) and
         footer (date, page no.) and leaves them off; the white edge comes
         from the body's padding instead */
      @page { size: A4 landscape; margin: 0; }
      /* edge to edge: the full 297 x 210 mm sheet. Print with the printer's
         Borderless option on, or it shrinks the page / cuts the edge off */
      body { margin: 0; padding: 0; }
      section.day { padding-top: 0; }
      table.plan { table-layout: fixed; }
      table.plan th, table.plan td { padding: ${px(1.5)}; font-size: ${px(9.5)}; vertical-align: top; text-align: center; }
      table.plan th { background: #f4eef0; color: #374151; font-weight: normal; }
      table.plan th b { font-size: ${px(11)}; color: #111827; }
      table.plan th.today { background: #7B1E2F; color: #fff; }
      table.plan th.today b, table.plan th.today .sub { color: #fff; }
      table.plan th.venue { text-align: left; width: ${px(72)}; font-weight: bold; overflow-wrap: normal; word-break: normal; color: #111827; font-size: ${px(11)}; }
      .vn { white-space: nowrap; }
      .sub { color: #6b7280; font-size: ${px(8.5)}; font-weight: normal; }
      table.plan td { background: #fff; }
      /* one neat card per function: a coloured edge on the left, the pax
         large, the valet time small below it; booked ones in soft green */
      .fn {
        box-sizing: border-box; width: 100%; margin: 0 0 2px; padding: ${px(1.5)} ${px(2)} ${px(1.5)} ${px(3)}; text-align: left; overflow: hidden;
        background: #f9fafb; border: 1px solid #e5e7eb; border-left: 2px solid #9ca3af; border-radius: 4px;
        page-break-inside: avoid; break-inside: avoid; line-height: 1.18;
      }
      .fit { width: 297mm; }
      .rem { width: 297mm; box-sizing: border-box; margin-top: 3mm; padding: 2mm 3mm; border: 1px solid #d1d5db; border-radius: 4px; break-inside: avoid; }
      .rem-h { font-size: 12px; font-weight: bold; color: #7B1E2F; margin-bottom: 1mm; }
      .rem-t { font-size: 12px; color: #111827; line-height: 1.45; white-space: normal; }
      .rem-empty { display: flex; align-items: flex-end; gap: 2mm; border: 0; padding: 0 1mm; margin-top: 2mm; }
      .rem-empty .rem-h { margin: 0; white-space: nowrap; }
      .rem-l { flex: 1; height: 5mm; border-bottom: 1px solid #9ca3af; }
      .top { display: flex; align-items: baseline; gap: 10px; margin: 0 0 4px; padding: 0; }
      .top b { font-size: 15px; color: #7B1E2F; }
      .top span { font-size: 12px; color: #6b7280; }
      .fn.busy { background: #fff7ed; border-color: #fed7aa; border-left-color: #c2410c; }
      .fn .see { margin-top: 2px; font-size: ${px(7.5)}; color: #9a3412; font-weight: bold; }
      section.day { margin-top: 14px; break-inside: avoid; page-break-inside: avoid; }
      section.day.first { break-before: page; page-break-before: always; margin-top: 0; }
      section.day h2 { font-size: 14px; color: #7B1E2F; margin: 0 0 6px; }
      table.list { width: 100%; max-width: 640px; }
      table.list th, table.list td { padding: 5px 10px; font-size: 12px; text-align: center; }
      table.list th { background: #f4eef0; color: #374151; }
      table.list td:first-child, table.list th:first-child { width: 30px; color: #6b7280; }
      .okc { color: #15803d; font-weight: bold; }
      .fn.done { background: #effaf3; border-color: #bbe5c8; border-left-color: #15803d; }
      .fn .pax { font-size: ${px(10)}; color: #6b7280; }
      .fn .pax b { white-space: nowrap; }
      .fn .pax b { font-size: ${px(14)}; color: #111827; letter-spacing: -0.01em; }
      .fn .pax b.u { font-size: ${px(10.5)}; font-weight: 800; letter-spacing: 0.03em; }
      .fn .type { font-size: ${px(10.5)}; font-weight: 800; color: #111827; overflow-wrap: anywhere; }
      .fn .time { margin-top: 0; font-size: ${px(10.5)}; font-weight: bold; color: #374151; }
      .fn .none { font-size: ${px(8.5)}; font-weight: normal; color: #9ca3af; font-style: italic; }
      .fn .staff { margin-top: 1px; padding-top: 1px; border-top: 1px solid #e5e7eb; display: grid; gap: 0; }
      .fn .staff:first-child { margin-top: 0; padding-top: 0; border-top: 0; }
      .fn.done .staff { border-top-color: #bbe5c8; }
      .fn .staff span { display: flex; justify-content: space-between; align-items: baseline; gap: 3px; font-size: ${px(9.5)}; line-height: 1.2; }
      .fn .staff i { white-space: nowrap; }
      .fn .staff i { font-style: normal; color: #6b7280; }
      .fn .staff b { color: #111827; font-size: ${px(11)}; }
      .fn .ok { margin-top: 2px; color: #15803d; font-weight: bold; font-size: ${px(8)}; }
    </style>`
    const ok = openPrintable({
      title: withPax ? `Valet plan — ${n} days (with pax)` : `Valet plan — ${n} days`,
      heading: first === today ? `Valet plan — next ${n} days` : `Valet plan — ${n} days`,
      // just the dates: no counts, no notes (by request)
      subtitle: `${fmt(dates[0], { day: 'numeric', month: 'long' })} – ${fmt(last, { day: 'numeric', month: 'long', year: 'numeric' })}`,
      bare: true,
      // one line on top: the dates and how many days (by request — no title,
      // no "Printed" lines)
      body: `${extra}<div class="top" id="top"><b>${esc(fmt(dates[0], { day: 'numeric', month: 'short' }))} – ${esc(fmt(last, { day: 'numeric', month: 'short', year: 'numeric' }))}</b><span>${n} ${n === 1 ? 'day' : 'days'}${withPax ? '' : ' · without pax'}</span></div>${lists ? '' : ONE_PAGE}<div class="fit" id="fit"><table class="plan"><thead><tr><th class="venue">Venue</th>${head}</tr></thead><tbody>${body}</tbody></table></div>${lists ? '' : remarksHtml}${FIT_SCRIPT}${lists}${lists ? remarksHtml : ''}`,
    })
    setPrintBlocked(!ok)
  }

  // open the booking form for an unbooked function, filled in from the FP
  const book = (e) => onCreate(e.iso, {
    property: e.venue.code,
    event_date: e.iso,
    event_time: to24h(e.time) || '',
    customer_name: e.guest || '',
    guests: e.pax,
  })

  if (loading) return <Loader />

  const line = `1px solid ${C.border}`
  const VENUE_COL = phone ? 96 : 176
  const DAY_COL = phone ? 80 : 104
  const cols = `${VENUE_COL}px repeat(${dates.length}, minmax(${DAY_COL}px, 1fr))`
  const stickyLeft = { position: 'sticky', left: 0, zIndex: 2, background: C.card, boxShadow: `1px 0 0 ${C.border}` }

  return (
    <div>
      {/* the date frame: From and To pick any range (past ones too, to look
          back), the chips set a length, arrows step by that length, Today
          comes home */}
      {onStartChange && (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 14 }}>
          <Button variant="ghost" className="vp-print" onClick={() => onStartChange(addDays(first, -n))}
            aria-label={hi ? `पिछले ${n} दिन` : `Previous ${n} days`} title={hi ? `पिछले ${n} दिन` : `Previous ${n} days`}
            style={{ padding: '7px 12px', fontSize: 16, fontWeight: 800 }}>‹</Button>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 14.5, color: C.tl, fontWeight: 600 }}>
            {hi ? 'से' : 'From'}
            <DatePicker
              C={C} hi={hi} label={hi ? 'शुरू की तारीख़' : 'Start date'}
              value={first} rangeStart={first} rangeEnd={last}
              onChange={(v) => onStartChange(v)}
            />
          </label>
          {onDaysChange && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 14.5, color: C.tl, fontWeight: 600 }}>
              {hi ? 'तक' : 'To'}
              <DatePicker
                C={C} hi={hi} label={hi ? 'आख़िरी तारीख़' : 'End date'}
                value={last} rangeStart={first} rangeEnd={last}
                min={first}
                max={addDays(first, PLAN_MAX_DAYS - 1)}
                onChange={(v) => {
                  if (!v) return
                  // an end before the start moves the start there: one day
                  if (v < first) { onStartChange(v); onDaysChange(1); return }
                  onDaysChange(Math.min(PLAN_MAX_DAYS, daysBetween(first, v) + 1))
                }}
              />
            </label>
          )}
          <Button variant="ghost" className="vp-print" onClick={() => onStartChange(addDays(first, n))}
            aria-label={hi ? `अगले ${n} दिन` : `Next ${n} days`} title={hi ? `अगले ${n} दिन` : `Next ${n} days`}
            style={{ padding: '7px 12px', fontSize: 16, fontWeight: 800 }}>›</Button>
          {onDaysChange && (
            <div role="group" aria-label={hi ? 'कितने दिन' : 'How many days'} style={{
              display: 'inline-flex', gap: 2, padding: 3, borderRadius: 11, background: C.cardAlt, border: `1px solid ${C.border}`,
            }}>
              {PRESETS.map((d) => {
                const on = n === d
                return (
                  <button key={d} type="button" aria-pressed={on} onClick={() => onDaysChange(d)}
                    style={{
                      padding: '6px 12px', borderRadius: 8, fontSize: 14, fontWeight: on ? 800 : 600, whiteSpace: 'nowrap',
                      background: on ? C.card : 'transparent', color: on ? C.maroon : C.tl,
                      border: `1px solid ${on ? C.border : 'transparent'}`, boxShadow: on ? C.shadow : 'none',
                    }}>
                    {hi ? `${d} दिन` : `${d} days`}
                  </button>
                )
              })}
            </div>
          )}
          {first !== today && (
            <Button variant="soft" className="vp-print" onClick={() => onStartChange(today)} style={{ padding: '7px 14px', fontSize: 14.5, fontWeight: 700 }}>
              {hi ? 'आज' : 'Today'}
            </Button>
          )}
          <span style={{ fontSize: 15, color: C.tl, fontWeight: 600 }}>
            {fmtRange(first, last, hi)}
            <span style={{ color: C.faint, fontWeight: 500 }}>{hi ? ` · ${n} दिन` : ` · ${n} ${n === 1 ? 'day' : 'days'}`}</span>
            {last < today && <span style={{ color: C.faint, fontWeight: 500 }}>{hi ? ' · पिछली तारीख़ें — बुकिंग बंद, स्टाफ़ संख्या बदल सकते हैं' : ' · past dates — no new bookings, staff numbers can still be changed'}</span>}
          </span>
        </div>
      )}

      {/* the fortnight in three numbers, said in words */}
      <div style={{ display: 'grid', gap: phone ? 8 : 10, gridTemplateColumns: phone ? 'repeat(3, minmax(0, 1fr))' : 'repeat(auto-fit, minmax(220px, 1fr))', marginBottom: phone ? 12 : 16 }}>
        <Stat C={C} phone={phone} icon="calendar" tone={C.blue} value={summary.total}
          label={phone ? (hi ? 'फ़ंक्शन' : 'Functions') : first === today
            ? (hi ? `फ़ंक्शन, अगले ${n} दिन` : `Functions in the next ${n} days`)
            : (hi ? `फ़ंक्शन, इन ${n} दिनों में` : `Functions in these ${n} days`)} />
        <Stat C={C} phone={phone} icon="check" tone={C.green} value={summary.done}
          label={hi ? 'वैले बुक हो चुका' : 'Valet booked'} />
        <Stat C={C} phone={phone} icon="valet" tone={summary.todo ? C.yellow : C.tl} value={summary.todo}
          label={phone ? (hi ? 'बुक करना है' : 'To book') : (hi ? 'वैले अभी बुक करना है' : 'Valet still to book')} />
      </div>

      {/* how to read it: two colours, nothing else */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 18px', marginBottom: 10, fontSize: 14.5, color: C.text }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
          <Swatch C={C} done /> {hi ? 'वैले बुक है' : 'Valet booked'}
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
          <Swatch C={C} /> {hi ? 'वैले बुक नहीं हुआ' : 'Valet not booked yet'}
        </span>
        {!phone && (
          <span style={{ color: C.tl }}>
            {hi ? 'डिब्बे में: pax, और नीचे वैले का समय' : 'In each box: pax, and the valet time below it'}
          </span>
        )}
        <span style={{ marginLeft: phone ? 0 : 'auto', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13.5, color: fnError ? C.red : C.faint }}>
          {fnLoading
            ? <><Spinner size={13} /> {hi ? 'F&B से फ़ंक्शन आ रहे हैं…' : 'Loading functions from F&B…'}</>
            : fnError
              ? <><Icon name="warning" size={13} color={C.red} />{fnError}</>
              : (hi ? 'समय: F&B FP · pax: LMS' : 'Times from the F&B FP · pax from LMS')}
        </span>
        <span style={{ display: 'flex', gap: 8, ...(phone ? { width: '100%', flexWrap: 'wrap' } : null) }}>
          <Button variant="ghost" className="vp-print" onClick={() => setRemarksOpen(true)}
            title={remarks ? remarks : (hi ? 'PDF के आख़िर में छपेगा' : 'Printed at the end of the PDF')}
            style={{ padding: '7px 14px', fontSize: 14.5, fontWeight: 700, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, ...(phone ? { flex: '1 1 100%', padding: '9px 8px' } : null) }}>
            <Icon name="edit" size={14} color={C.maroon} /> {hi ? 'रिमार्क्स' : 'Remarks'}
            {remarks && <span aria-label={hi ? 'लिखा है' : 'written'} style={{ width: 7, height: 7, borderRadius: '50%', background: C.maroon }} />}
          </Button>
          <Button variant="soft" className="vp-print" onClick={() => printPlan(true)} style={{ padding: '7px 14px', fontSize: 14.5, fontWeight: 700, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, ...(phone ? { flex: 1, padding: '9px 8px' } : null) }}>
            <Icon name="download" size={14} color={C.maroon} /> {hi ? 'PDF (pax के साथ)' : 'PDF with pax'}
          </Button>
          <Button variant="soft" className="vp-print" onClick={() => printPlan(false)} style={{ padding: '7px 14px', fontSize: 14.5, fontWeight: 700, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, ...(phone ? { flex: 1, padding: '9px 8px' } : null) }}>
            <Icon name="download" size={14} color={C.maroon} /> {hi ? 'PDF (बिना pax)' : 'PDF without pax'}
          </Button>
        </span>
      </div>
      {printBlocked && (
        <div style={{ fontSize: 14, color: C.red, margin: '-4px 0 10px' }}>
          {hi ? 'ब्राउज़र ने नई विंडो रोक दी — इस साइट के लिए पॉप-अप चालू करें और फिर दबाएँ।' : 'The browser blocked the print window. Allow pop-ups for this site and press the button again.'}
        </div>
      )}

      <Card style={{ padding: 0, overflow: 'hidden' }}>
        <div className="no-bar" style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
          <div style={{ display: 'grid', gridTemplateColumns: cols, minWidth: VENUE_COL + dates.length * DAY_COL }}>
            {/* header row: the dates */}
            <div style={{ ...stickyLeft, zIndex: 3, background: C.cardAlt, borderBottom: line, padding: '0 16px', display: 'flex', alignItems: 'center', fontSize: 15.5, fontWeight: 600, color: C.tl }}>
              {hi ? 'वेन्यू' : 'Venue'}
            </div>
            {dates.map((iso) => {
              const d = new Date(`${iso}T00:00:00`)
              const isToday = iso === today
              const sunday = d.getDay() === 0
              const pax = dayPax(iso)
              return (
                <div key={iso} style={{
                  padding: '8px 4px', textAlign: 'center', borderBottom: isToday ? `2px solid ${C.maroon}` : line, borderLeft: line,
                  background: isToday ? C.maroonSoft : C.cardAlt,
                }}>
                  <div style={{ fontSize: 11.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: isToday ? C.maroon : sunday ? C.red : C.tl }}>
                    {isToday ? (hi ? 'आज' : 'Today') : d.toLocaleDateString(hi ? 'hi-IN' : 'en-GB', { weekday: 'short' })}
                  </div>
                  <div style={{ fontSize: 17, fontWeight: 800, lineHeight: 1.2, color: isToday ? C.maroon : C.text }}>
                    {d.getDate()} <span style={{ fontSize: 12.5, fontWeight: 700, color: C.tl }}>{d.toLocaleDateString(hi ? 'hi-IN' : 'en-GB', { month: 'short' })}</span>
                  </div>
                  <div style={{ fontSize: 11.5, color: pax ? C.tl : C.faint, marginTop: 1, whiteSpace: 'nowrap' }}>
                    {pax ? `${num(pax)} pax` : '—'}
                  </div>
                </div>
              )
            })}

            {/* one row per venue */}
            {rows.map((r) => {
              const mine = dates.flatMap((iso) => entries[r.code]?.[iso] || [])
              const vPax = mine.reduce((t, e) => t + (Number(e.pax) || 0), 0)
              return (
              <Fragment key={r.code}>
                {/* the venue's own colour, lightly, so the name column stands apart
                    from the grid; layered on the card colour so it stays opaque
                    when the dates scroll under it */}
                <div style={{
                  ...stickyLeft, padding: phone ? '10px 8px 10px 9px' : '12px 14px 12px 13px', borderBottom: line,
                  background: `linear-gradient(${r.color}1C, ${r.color}1C), ${C.card}`,
                  borderLeft: `4px solid ${r.color}`,
                  display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 3,
                }}>
                  <span style={{ fontSize: phone ? 14.5 : 16, fontWeight: 800, color: C.text, lineHeight: 1.2, overflowWrap: 'anywhere' }}>{r.name}</span>
                  <span style={{ fontSize: phone ? 12.5 : 13.5, color: C.tl, lineHeight: 1.3 }}>
                    {phone
                      ? (vPax ? `${num(vPax)} pax` : (hi ? 'कुछ नहीं' : 'Nothing on'))
                      : mine.length
                      ? `${hi ? `${mine.length} फ़ंक्शन` : `${mine.length} function${mine.length === 1 ? '' : 's'}`}${vPax ? ` · ${num(vPax)} pax` : ''}`
                      : (hi ? 'कुछ नहीं' : 'Nothing on')}
                  </span>
                </div>
                {dates.map((iso) => {
                  const list = entries[r.code]?.[iso] || []
                  const canAdd = !phone && !list.length && r.code !== '_other' && iso >= today && iso <= maxDate
                  return (
                    <div key={iso} className="vp-cell" style={{
                      padding: phone ? 4 : 6, borderBottom: line, borderLeft: line, minHeight: phone ? 56 : 76, minWidth: 0,
                      display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: phone ? 8 : 12, alignContent: 'start',
                      background: iso === today ? `${C.maroon}0F` : undefined,
                    }}>
                      {list.map((e) => (
                        <Entry key={e.key} C={C} hi={hi} e={e} phone={phone} matrix={matrix} today={today} planStaff={planStaff}
                          onClick={() => setOpen(e)} onSaveStaff={onSaveStaff} onSaveTime={onSaveTime} />
                      ))}
                      {canAdd && (
                        <button
                          type="button"
                          className="vp-add"
                          onClick={() => onCreate(iso, { property: r.code, event_date: iso })}
                          aria-label={hi ? 'बुकिंग जोड़ें' : 'Add booking'}
                          title={hi ? 'बुकिंग जोड़ें' : 'Add booking'}
                          style={{
                            height: 62, borderRadius: 12, border: `1.5px dashed ${C.borderStrong}`, background: 'transparent',
                            color: C.tl, fontSize: 17, cursor: 'pointer',
                          }}
                        >
                          +
                        </button>
                      )}
                    </div>
                  )
                })}
              </Fragment>
              )
            })}
          </div>
        </div>
      </Card>

      <div style={{ fontSize: 13.5, color: C.faint, marginTop: 8 }}>
        {hi ? 'किसी भी डिब्बे पर टैप करें — पूरी जानकारी और “वैले बुक करें” बटन खुलेगा।' : 'Tap any box to see the full details and book its valet.'}
      </div>

      {remarksOpen && (
        <RemarksModal C={C} hi={hi} value={remarks}
          onClose={() => setRemarksOpen(false)}
          onSave={(v) => { saveRemarks(v.trim()); setRemarksOpen(false) }} />
      )}
      <Detail
        C={C} hi={hi} e={open} valetById={valetById}
        onClose={() => setOpen(null)}
        onBook={(e) => { setOpen(null); book(e) }}
        onEdit={(b) => { setOpen(null); onEditBooking(b) }}
        onCancel={onCancelBooking && (async (b) => { if (await onCancelBooking(b)) setOpen(null) })}
      />
    </div>
  )
}

function Stat({ C, phone, icon, tone, value, label }) {
  if (phone) {
    return (
      <Card style={{ padding: '10px 10px', minWidth: 0, textAlign: 'center' }}>
        <span style={{ display: 'block', fontSize: 22, fontWeight: 800, color: tone, fontVariantNumeric: 'tabular-nums', lineHeight: 1.05 }}>{value}</span>
        <span style={{ display: 'block', fontSize: 13, color: C.tl, marginTop: 3, lineHeight: 1.25 }}>{label}</span>
      </Card>
    )
  }
  return (
    <Card style={{ padding: '14px 16px', minWidth: 0, display: 'flex', alignItems: 'center', gap: 14 }}>
      <span style={{ width: 44, height: 44, borderRadius: 12, background: `${tone}1A`, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
        <Icon name={icon} size={22} color={tone} />
      </span>
      <span style={{ minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 26, fontWeight: 800, color: C.text, fontVariantNumeric: 'tabular-nums', lineHeight: 1.05 }}>{value}</span>
        <span style={{ display: 'block', fontSize: 15, color: C.tl, marginTop: 2 }}>{label}</span>
      </span>
    </Card>
  )
}

// Booked: SOLID green, white text: nothing else in the grid looks like it.
// A light green tint was too close to Manaktala's own green, so a booking did
// not show. Not booked: plain white, grey border. No venue colour on a box
// at all: Manaktala's colour is green, and a green edge on an unbooked box
// read as "booked". The row label already says which venue it is.
const look = (C, done) => (done
  ? { background: C.successBg, border: `1px solid ${C.successBg}` }
  : { background: C.card, border: `1px solid ${C.borderStrong}` })

function Swatch({ C, done }) {
  return (
    <span style={{
      width: 26, height: 16, borderRadius: 5, display: 'inline-grid', placeItems: 'center',
      fontSize: 11, fontWeight: 800, color: '#fff',
      ...look(C, done),
    }}>
      {done ? '✓' : ''}
    </span>
  )
}

// One function in a cell:
//   375 pax
//   from 11 AM         <- valet start from the FP
// No icon on the time line: in a column this narrow every pixel goes to the
// time, so it is never cut off. "7 PM" never splits; a long window may break
// after the dash, never inside a time. With no valet time in the FP, just
// the pax (the user asked not to show the function time in its place).
function Entry({ C, hi, e, phone, matrix, today, planStaff, onClick, onSaveStaff, onSaveTime }) {
  const done = e.kind !== 'open'
  const [timing, setTiming] = useState(false)
  const canTime = !!onSaveTime && !!e.fn?.id && e.iso >= today && (!e.fn.valetStart || e.fn.timeByHand)
  const nb = (t) => t.replace(/ /g, '\u00a0')
  const start = nb(clock(e.fn?.valetStart))
  const name = niceName(e.guest)
  // Only when valet starts ("from 6:30 PM"), by request: the end time is in
  // the detail window. Each part is one unbreakable piece; the box wraps only
  // between them, so "from 10:30 AM" becomes "from" / "10:30 AM" when narrow.
  const parts = start ? (hi ? [start, 'से'] : ['from', start]) : []
  const pax = Number(e.pax) || 0
  return (
    <div className="vp-card" data-click="1" style={{
      ...look(C, done), minWidth: 0, overflow: 'hidden', borderRadius: phone ? 8 : 10,
      boxShadow: '0 1px 2px rgba(15,23,42,0.06)',
    }}>
    <button
      type="button"
      onClick={onClick}
      title={name || undefined}
      style={{
        background: 'transparent', border: 'none',
        width: '100%', minWidth: 0, padding: phone ? '5px 5px 4px 6px' : '7px 6px 5px 8px', cursor: 'pointer',
        color: done ? '#fff' : C.text, textAlign: 'left', display: 'grid', gap: 4, alignContent: 'start',
      }}
    >
      <span style={{ fontSize: phone ? 16 : 17, fontWeight: 800, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
        {pax ? num(pax) : '—'}
        <span style={{ fontSize: 12.5, fontWeight: 800, color: done ? '#fff' : C.text, marginLeft: 4, letterSpacing: '0.03em' }}>PAX</span>
      </span>
      {e.fn?.fnType && (
        <span className="vp-type" style={{
          fontSize: 13.5, fontWeight: 800, lineHeight: 1.2, minWidth: 0, overflowWrap: 'anywhere',
          letterSpacing: '-0.005em', color: done ? '#fff' : C.text,
        }}>
          {e.fn.fnType}
        </span>
      )}
      {parts.length > 0 && (
        <span style={{
          display: 'flex', flexWrap: 'wrap', columnGap: '0.3em', minWidth: 0,
          fontSize: 13, lineHeight: 1.3, fontWeight: 700, letterSpacing: '-0.01em',
          color: done ? '#fff' : C.text, fontVariantNumeric: 'tabular-nums',
        }}>
          {parts.map((t, i) => <Fragment key={t}>{i ? ' ' : ''}<span>{t}</span></Fragment>)}
        </span>
      )}
      {done && (
        <span style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '0.02em', color: '#fff', whiteSpace: 'nowrap' }}>
          ✓ {hi ? 'बुक' : 'Booked'}
        </span>
      )}
    </button>
    {canTime && (
      <button type="button" className="vp-time" onClick={() => setTiming(true)}
        title={hi ? 'वैले का समय डालें' : 'Add valet time'}
        style={{
          display: 'flex', alignItems: 'center', gap: 4, width: '100%', minWidth: 0,
          padding: phone ? '0 5px 5px 6px' : '0 6px 6px 8px',
          background: 'transparent', border: 'none', cursor: 'pointer', textAlign: 'left',
          fontSize: 12, fontWeight: 700, color: done ? 'rgba(255,255,255,0.85)' : C.tl, whiteSpace: 'nowrap',
        }}>
        <Icon name={e.fn.timeByHand ? 'edit' : 'plus'} size={12} />
        {e.fn.timeByHand ? (hi ? 'समय बदलें' : 'Edit time') : (hi ? 'समय डालें' : 'Add time')}
      </button>
    )}
    {timing && createPortal(
      <TimeModal C={C} hi={hi} e={e}
        onClose={() => setTiming(false)}
        onSave={async (t) => { if (await onSaveTime(e, t)) setTiming(false) }} />,
      document.body,
    )}
    {e.kind !== 'covered' && e.venue.code !== '_other' && (
      <StaffRow C={C} hi={hi} e={e} phone={phone} done={done} matrix={matrix} today={today} planStaff={planStaff} onSaveStaff={onSaveStaff} />
    )}
    </div>
  )
}

// Key Man / Driver / Guard under each box. Double-click a number, type,
// Enter (or click away) saves it: on a booking, into the booking; on a
// function not booked yet, into valet_plan_staff. Until someone types one,
// the number is the staff chart's suggestion, in grey. Past dates: read only.
export const STAFF_ROLES = [
  { role: 'Key Man', col: 'key_man', en: 'Key Man', hi: 'की मैन', short: 'K' },
  { role: 'Driver', col: 'driver', en: 'Driver', hi: 'ड्राइवर', short: 'D' },
  { role: 'Guard', col: 'guard', en: 'Guard', hi: 'गार्ड', short: 'G' },
]

// The counts a box shows, and whether they were set by hand (saved) or are
// only the chart's suggestion.
export function staffFor(e, matrix, planStaff = {}) {
  const b = e.booking
  if (b && Array.isArray(b.staff_breakdown)) return { list: b.staff_breakdown, saved: true }
  const typed = !b && e.fn?.id ? planStaff[e.fn.id] : null
  if (typed && STAFF_ROLES.some((r) => typed[r.col] != null)) {
    return { list: STAFF_ROLES.map((r) => ({ role: r.role, count: typed[r.col] })).filter((x) => x.count != null), saved: true }
  }
  const pax = Number(b ? b.guests : e.pax) || 0
  return { list: pax ? allocateValet(e.venue.code, pax, matrix)?.breakdown || [] : [], saved: false }
}

function StaffRow({ C, hi, e, phone, done, matrix, planStaff, onSaveStaff }) {
  const [editing, setEditing] = useState(null)   // the role the pop-up opens on
  const { list: base, saved } = useMemo(() => staffFor(e, matrix, planStaff), [e, matrix, planStaff])
  const count = (role) => base.find((x) => x.role === role)?.count
  // past dates too, by request: the numbers that actually went out get
  // filled in afterwards (booking itself stays closed for past dates)
  const editable = !!onSaveStaff && (!!e.booking || !!e.fn?.id)

  const ink = done ? '#fff' : C.text
  const soft = done ? 'rgba(255,255,255,0.8)' : C.tl
  const tip = editable ? (hi ? 'बदलने के लिए डबल-क्लिक करें' : 'Double-click to change') : undefined

  return (
    <>
      <div className={editable ? 'vp-staff' : undefined} title={tip}
        onDoubleClick={() => editable && setEditing('Key Man')}
        style={{
          display: 'grid', gap: 2, padding: phone ? '4px 5px 5px 6px' : '5px 6px 6px 8px',
          borderTop: `1px solid ${done ? 'rgba(255,255,255,0.28)' : C.border}`,
          cursor: editable ? 'pointer' : 'default', userSelect: 'none',
        }}>
        {STAFF_ROLES.map((r) => {
          const c = count(r.role)
          return (
            <div key={r.role} onDoubleClick={(ev) => { if (editable) { ev.stopPropagation(); setEditing(r.role) } }}
              style={{
                display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', alignItems: 'center', columnGap: 4,
                minHeight: 20, fontSize: phone ? 11.5 : 12, lineHeight: 1.2,
              }}>
              <span style={{ color: soft, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {phone ? r.short : (hi ? r.hi : r.en)}
              </span>
              <span aria-label={`${hi ? r.hi : r.en}: ${c ?? '—'}`} style={{
                fontSize: phone ? 13 : 14, fontWeight: 800, fontVariantNumeric: 'tabular-nums', textAlign: 'right',
                color: saved ? ink : soft,
              }}>
                {c ?? '—'}
              </span>
            </div>
          )
        })}
      </div>
      {/* portalled: the box it sits in clips and lifts on hover */}
      {editing && createPortal(
        <StaffModal C={C} hi={hi} e={e} base={base}
          onClose={() => setEditing(null)}
          onSave={async (next) => { if (await onSaveStaff(e, next)) setEditing(null) }} />,
        document.body,
      )}
    </>
  )
}

// The pop-up a double-click opens: all three counts, each with − / + and a
// box to type in. Save writes them in one go; Cancel or Esc leaves them.
function StaffModal({ C, hi, e, base, onClose, onSave }) {
  const [vals, setVals] = useState(() => Object.fromEntries(STAFF_ROLES.map((r) => [r.role, String(base.find((x) => x.role === r.role)?.count ?? '')])))
  const [busy, setBusy] = useState(false)
  const set = (role, v) => setVals((m) => ({ ...m, [role]: v }))
  const clamp = (v) => Math.max(0, Math.min(99, Math.round(Number(v) || 0)))
  const step = (role, d) => set(role, String(clamp((Number(vals[role]) || 0) + d)))
  const total = STAFF_ROLES.reduce((t, r) => t + clamp(vals[r.role]), 0)
    + base.filter((x) => !STAFF_ROLES.some((r) => r.role === x.role)).reduce((t, x) => t + (Number(x.count) || 0), 0)

  const save = async () => {
    const next = base.filter((x) => !STAFF_ROLES.some((r) => r.role === x.role))
    const ordered = STAFF_ROLES.map((r) => ({ ...(base.find((x) => x.role === r.role) || { role: r.role }), count: clamp(vals[r.role]) }))
    setBusy(true)
    await onSave([...ordered, ...next])
    setBusy(false)
  }

  const date = new Date(`${e.iso}T00:00:00`).toLocaleDateString(hi ? 'hi-IN' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
  const pax = Number(e.pax) || 0
  const stepBtn = {
    width: 44, height: 44, borderRadius: 12, border: `1px solid ${C.border}`, background: C.cardAlt,
    color: C.text, fontSize: 22, fontWeight: 700, lineHeight: 1, cursor: 'pointer', display: 'grid', placeItems: 'center',
  }

  const footer = (
    <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
      <Button variant="ghost" onClick={onClose} disabled={busy}>{hi ? 'रद्द करें' : 'Cancel'}</Button>
      <Button onClick={save} disabled={busy}>{busy ? (hi ? 'सेव हो रहा है…' : 'Saving…') : (hi ? 'सेव करें' : 'Save')}</Button>
    </div>
  )

  return (
    <Modal open onClose={busy ? undefined : onClose} title={hi ? 'वैले स्टाफ़' : 'Valet staff'} footer={footer} maxWidth={380}>
      <div style={{ fontSize: 14.5, color: C.tl, marginBottom: 16 }}>
        {e.venue.name} · {date}{pax ? ` · ${num(pax)} pax` : ''}
      </div>
      <form onSubmit={(ev) => { ev.preventDefault(); save() }} style={{ display: 'grid', gap: 12 }}>
        {STAFF_ROLES.map((r) => (
          <div key={r.role} style={{ display: 'grid', gridTemplateColumns: '1fr auto auto auto', alignItems: 'center', gap: 8 }}>
            <label htmlFor={`vp-st-${r.col}`} style={{ fontSize: 16, fontWeight: 700, color: C.text }}>{hi ? r.hi : r.en}</label>
            <button type="button" style={stepBtn} onClick={() => step(r.role, -1)} aria-label={`${hi ? r.hi : r.en} −1`}>−</button>
            <input
              id={`vp-st-${r.col}`} type="text" inputMode="numeric" pattern="[0-9]*" maxLength={2} className="vp-num"
              value={vals[r.role]}
              // digits only; no select-all on focus (by request): the cursor
              // just goes to the end of the number
              onChange={(ev) => set(r.role, ev.target.value.replace(/\D/g, '').slice(0, 2))}
              onFocus={(ev) => { const el = ev.target; const n = el.value.length; requestAnimationFrame(() => el.setSelectionRange?.(n, n)) }}
              style={{
                width: 64, height: 44, textAlign: 'center', fontSize: 20, fontWeight: 800, fontVariantNumeric: 'tabular-nums',
                borderRadius: 12, border: `1.5px solid ${C.borderStrong}`, background: C.card, color: C.text, outline: 'none',
              }}
            />
            <button type="button" style={stepBtn} onClick={() => step(r.role, 1)} aria-label={`${hi ? r.hi : r.en} +1`}>+</button>
          </div>
        ))}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 16, paddingTop: 12, borderTop: `1px solid ${C.border}`, fontSize: 15 }}>
        <span style={{ color: C.tl, fontWeight: 600 }}>{hi ? 'कुल स्टाफ़' : 'Total staff'}</span>
        <b style={{ fontSize: 17, color: C.text, fontVariantNumeric: 'tabular-nums' }}>{total}</b>
      </div>
    </Modal>
  )
}

// Valet start for a function whose FP has none: a time box, Save, and Clear
// for a time typed earlier.
function TimeModal({ C, hi, e, onClose, onSave }) {
  const [val, setVal] = useState(() => (e.fn?.timeByHand ? to24h(e.fn.valetStart) : ''))
  const [busy, setBusy] = useState(false)
  const save = async (t) => { setBusy(true); await onSave(t); setBusy(false) }
  const date = new Date(`${e.iso}T00:00:00`).toLocaleDateString(hi ? 'hi-IN' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
  const footer = (
    <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', width: '100%' }}>
      {e.fn?.timeByHand && (
        <Button variant="ghost" onClick={() => save(null)} disabled={busy} style={{ marginRight: 'auto', color: C.red }}>
          {hi ? 'हटाएँ' : 'Clear'}
        </Button>
      )}
      <Button variant="ghost" onClick={onClose} disabled={busy}>{hi ? 'रद्द करें' : 'Cancel'}</Button>
      <Button onClick={() => save(val)} disabled={busy || !to24h(val)}>{busy ? (hi ? 'सेव हो रहा है…' : 'Saving…') : (hi ? 'सेव करें' : 'Save')}</Button>
    </div>
  )
  return (
    <Modal open onClose={busy ? undefined : onClose} title={hi ? 'वैले का समय' : 'Valet time'} footer={footer} maxWidth={400}>
      <div style={{ fontSize: 14.5, color: C.tl, marginBottom: 14 }}>
        {niceName(e.guest) ? `${niceName(e.guest)} · ` : ''}{e.venue.name} · {date}
      </div>
      <form onSubmit={(ev) => { ev.preventDefault(); if (to24h(val)) save(val) }}>
        <div style={{ fontSize: 15, fontWeight: 700, color: C.text, marginBottom: 8 }}>
          {hi ? 'वैले कब से' : 'Valet from'}
        </div>
        {/* our own picker: big buttons instead of the browser's tiny wheels */}
        <TimePicker C={C} hi={hi} value={val} onChange={setVal} label={hi ? 'वैले कब से' : 'Valet from'} />
        <div style={{ fontSize: 13, color: C.tl, marginTop: 12 }}>
          {hi ? 'FP में वैले का समय नहीं है, इसलिए यहाँ डालें।' : 'The FP has no valet time, so set it here.'}
        </div>
      </form>
    </Modal>
  )
}

// The Remarks box: a note that prints at the end of the PDF.
function RemarksModal({ C, hi, value, onClose, onSave }) {
  const [val, setVal] = useState(value)
  const footer = (
    <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', width: '100%' }}>
      {value && (
        <Button variant="ghost" onClick={() => onSave('')} style={{ marginRight: 'auto', color: C.red }}>
          {hi ? 'हटाएँ' : 'Clear'}
        </Button>
      )}
      <Button variant="ghost" onClick={onClose}>{hi ? 'रद्द करें' : 'Cancel'}</Button>
      <Button onClick={() => onSave(val)}>{hi ? 'सेव करें' : 'Save'}</Button>
    </div>
  )
  return (
    <Modal open onClose={onClose} title={hi ? 'रिमार्क्स' : 'Remarks'} footer={footer} maxWidth={480}>
      <div style={{ fontSize: 14, color: C.tl, marginBottom: 10 }}>
        {hi
          ? 'यह PDF के आख़िर में छपेगा। ख़ाली छोड़ें तो PDF में लिखने के लिए ख़ाली लाइनें आएँगी।'
          : 'This prints at the end of both PDFs. Leave it empty and the PDF gets blank lines to write on by hand.'}
      </div>
      <textarea
        aria-label={hi ? 'रिमार्क्स' : 'Remarks'}
        value={val}
        onChange={(ev) => setVal(ev.target.value)}
        rows={6}
        maxLength={1200}
        placeholder={hi ? 'जैसे: 25 Dec को 2 ड्राइवर ज़्यादा भेजें…' : 'e.g. Send 2 extra drivers on 25 Dec…'}
        style={{
          width: '100%', boxSizing: 'border-box', padding: '10px 12px', fontSize: 16, lineHeight: 1.45, resize: 'vertical',
          borderRadius: 12, border: `1.5px solid ${C.borderStrong}`, background: C.card, color: C.text, outline: 'none', fontFamily: 'inherit',
        }}
      />
    </Modal>
  )
}

// Everything about one function, in plain words, with the one thing to do next.
function Detail({ C, hi, e, valetById, onClose, onBook, onEdit, onCancel }) {
  if (!e) return null
  const f = e.fn
  const vendor = e.booking && valetById[e.booking.valet_vendor_id]
  const date = new Date(`${e.iso}T00:00:00`).toLocaleDateString(hi ? 'hi-IN' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
  const win = valetWindow(f, hi)
  const status = {
    booked: { text: hi ? 'वैले बुक है' : 'Valet booked', ink: C.green, bg: C.gBg },
    covered: { text: hi ? 'वैले बुक है (इस दिन वेन्यू की बुकिंग में)' : 'Valet booked (covered by this venue’s booking for the day)', ink: C.green, bg: C.gBg },
    open: { text: hi ? 'वैले अभी बुक नहीं हुआ' : 'Valet not booked yet', ink: C.yellow, bg: C.yBg },
  }[e.kind]

  const rows = [
    [hi ? 'वेन्यू' : 'Venue', f?.code ? e.venue.name : (f?.venue || e.venue.name)],
    [hi ? 'तारीख़' : 'Date', date],
    [hi ? 'फ़ंक्शन' : 'Function', f?.fnType || '—'],
    [hi ? 'मेहमान' : 'Guests (pax)', e.pax ? `${num(e.pax)}${e.paxFromFnb ? (hi ? ' (F&B से — LMS में नहीं मिला)' : ' (from F&B — not found in LMS)') : ''}` : '—'],
    [hi ? 'वैले का समय' : 'Valet time', win ? `${win}${f?.timeByHand ? (hi ? ' (हाथ से डाला)' : ' (set by hand)') : ''}` : (hi ? 'FP में नहीं भरा' : 'Not filled in the FP')],
    [hi ? 'फ़ंक्शन का समय' : 'Function time', e.time ? clock(e.time) : '—'],
    [hi ? 'वैले स्टाफ़' : 'Valet staff', e.kind === 'booked'
      ? (e.staff != null ? `${e.staff}${vendor ? ` · ${hi && vendor.name_hi ? vendor.name_hi : vendor.name}` : ''}` : '—')
      : e.staff != null ? (hi ? `लगभग ${e.staff} चाहिए` : `About ${e.staff} needed`) : '—'],
    ['FP', f ? (f.fpReady ? (hi ? 'किचन को भेजा गया' : 'Sent to kitchen') : (hi ? 'अभी नहीं भेजा' : 'Not sent yet')) : '—'],
  ]

  const footer = e.kind === 'booked'
    ? (
      <>
        {onCancel && (
          <Button variant="ghost" onClick={() => onCancel(e.booking)} style={{ flex: 1, color: C.red, borderColor: `${C.red}55` }}>
            {hi ? 'बुकिंग रद्द करें' : 'Cancel booking'}
          </Button>
        )}
        <Button onClick={() => onEdit(e.booking)} style={{ flex: 1 }}>{hi ? 'बुकिंग बदलें' : 'Edit booking'}</Button>
      </>
    )
    : e.canBook
      ? <Button full variant="success" onClick={() => onBook(e)}>{hi ? 'वैले बुक करें' : 'Book valet'}</Button>
      : <Button full variant="ghost" onClick={onClose}>{hi ? 'बंद करें' : 'Close'}</Button>

  return (
    <Modal open onClose={onClose} title={niceName(e.guest) || (hi ? 'फ़ंक्शन' : 'Function')} footer={footer} maxWidth={440}>
      <div style={{ display: 'inline-block', fontSize: 14.5, fontWeight: 700, color: status.ink, background: status.bg, borderRadius: 999, padding: '4px 12px', marginBottom: 12 }}>
        {status.text}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '10px 16px', fontSize: 15.5 }}>
        {rows.map(([k, v]) => (
          <Fragment key={k}>
            <span style={{ color: C.tl }}>{k}</span>
            <span style={{ color: C.text, fontWeight: 600 }}>{v}</span>
          </Fragment>
        ))}
      </div>
    </Modal>
  )
}
