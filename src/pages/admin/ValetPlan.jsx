import { Fragment, useMemo, useState } from 'react'
import { fmtTime, to24h } from '../../lib/time'
import { propName } from '../../constants/org'
import { allocateValet } from '../../constants/valetMatrix'
import { VENUE_COLORS } from '../../lib/lms'
import { Button, Card, Loader, Spinner } from '../../components/common/UI'
import Icon from '../../components/common/Icon'
import Modal from '../../components/common/Modal'
import { esc, openPrintable } from '../../lib/printable'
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

// the fifteen dates the plan covers, the first day first
export function planDates(today) {
  return Array.from({ length: PLAN_DAYS }, (_, i) => addDays(today, i))
}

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

export default function ValetPlan({
  C, lang, today, start, onStartChange, maxDate, visibleProps, scopeAll, bookings, loading, functions, fnLoading, fnError, matrix,
  valetById = {}, onEditBooking, onCancelBooking, onCreate,
}) {
  const hi = lang === 'hi'
  const first = start || today
  const dates = useMemo(() => planDates(first), [first])
  const last = dates[dates.length - 1]
  const [open, setOpen] = useState(null)   // the function or booking shown in the detail window
  const [printBlocked, setPrintBlocked] = useState(false)
  // A phone gets a compact grid: a narrow venue column so three or four days
  // fit across, no "+" boxes on empty cells, and the stats in one row.
  const phone = useIsMobile()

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
    const visible = new Set(visibleProps.map((p) => p.code))
    functions.forEach((f) => {
      if (!f.date || f.date < first || f.date > last) return
      // A venue this app knows and this admin can see. Anything else (Outdoor
      // Catering, an unknown venue) goes to its own row — for all-venue
      // admins only, since a venue-locked admin sees their own venue alone.
      const code = f.code || '_other'
      if (code !== '_other' && !visible.has(code)) return
      if (code === '_other' && !scopeAll) return
      const covering = (g[code]?.[f.date]?.booked || []).find((b) => nameKey(b.customer_name) === nameKey(f.guest))
      if (covering) cell(code, f.date).fnFor[covering.id] = f
      else cell(code, f.date).open.push(f)
    })
    Object.values(g).forEach((byDate) => Object.values(byDate).forEach((x) => {
      x.booked.sort((a, b) => String(to24h(a.event_time) || '').localeCompare(String(to24h(b.event_time) || '')))
      x.open.sort((a, b) => String(to24h(a.time) || '').localeCompare(String(to24h(b.time) || '')))
    }))
    return g
  }, [bookings, functions, visibleProps, scopeAll, first, last])

  const rows = useMemo(() => {
    const list = visibleProps.map((p) => ({ code: p.code, name: propName(p.code, lang), color: VENUE_COLORS[p.code] || C.tl }))
    if (grid._other) list.push({ code: '_other', name: hi ? 'आउटडोर / अन्य' : 'Outdoor / other', color: C.tl })
    return list
  }, [visibleProps, grid, lang, hi, C.tl])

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
    const fmt = (iso, o) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', o)
    const head = dates.map((iso) => {
      const pax = dayPax(iso)
      return `<th class="${iso === today ? 'today' : ''}">${esc(fmt(iso, { weekday: 'short' }))}<br><b>${esc(fmt(iso, { day: 'numeric', month: 'short' }))}</b>${
        withPax && pax ? `<br><span class="sub">${esc(num(pax))} pax</span>` : ''}</th>`
    }).join('')
    const body = rows.map((r) => {
      const mine = dates.flatMap((iso) => entries[r.code]?.[iso] || [])
      const vPax = mine.reduce((t, e) => t + (Number(e.pax) || 0), 0)
      const cells = dates.map((iso) => {
        const list = entries[r.code]?.[iso] || []
        return `<td>${list.map((e) => {
          // valet start only, as on screen
          const win = e.fn?.valetStart ? `from ${clock(e.fn.valetStart)}` : ''
          const pax = Number(e.pax) || 0
          // no guest names on paper, only pax and timing; a function with
          // neither (pax-less print, no valet time in its FP) still gets a box
          const lines = [
            withPax ? `<div class="pax">${pax ? esc(num(pax)) : '—'} pax</div>` : '',
            win ? `<div class="time">${esc(win)}</div>` : '',
          ].filter(Boolean)
          return `<div class="fn ${e.kind !== 'open' ? 'done' : ''}">${
            lines.length ? lines.join('') : '<div class="time">—</div>'}${
            e.kind !== 'open' ? '<div class="ok">✓ Booked</div>' : ''}</div>`
        }).join('')}</td>`
      }).join('')
      const sub = mine.length
        ? `${mine.length} function${mine.length === 1 ? '' : 's'}${withPax && vPax ? ` · ${num(vPax)} pax` : ''}`
        : 'Nothing on'
      return `<tr><th class="venue" style="border-left:4px solid ${esc(r.color)}">${esc(r.name)}<br><span class="sub">${esc(sub)}</span></th>${cells}</tr>`
    }).join('')
    const extra = `<style>
      @page { size: A4 landscape; margin: 8mm; }
      body { margin: 14px; }
      table.plan { table-layout: fixed; }
      table.plan th, table.plan td { padding: 4px; font-size: 9.5px; vertical-align: top; text-align: center; }
      table.plan th { background: #f4eef0; color: #374151; font-weight: normal; }
      table.plan th b { font-size: 11px; color: #111827; }
      table.plan th.today { background: #7B1E2F; color: #fff; }
      table.plan th.today b, table.plan th.today .sub { color: #fff; }
      table.plan th.venue { text-align: left; width: 92px; font-weight: bold; color: #111827; font-size: 11px; }
      .sub { color: #6b7280; font-size: 8.5px; font-weight: normal; }
      .fn { border: 1px solid #d1d5db; border-radius: 4px; padding: 3px 2px; margin-bottom: 3px; text-align: left; page-break-inside: avoid; }
      .fn.done { background: #dcfce7; border-color: #15803d; }
      .fn .pax { font-weight: bold; font-size: 11px; color: #111827; }
      .fn .time { color: #111827; font-weight: bold; }
      .fn .ok { color: #15803d; font-weight: bold; font-size: 8.5px; }
    </style>`
    const ok = openPrintable({
      title: withPax ? 'Valet plan — 15 days (with pax)' : 'Valet plan — 15 days',
      heading: first === today ? 'Valet plan — next 15 days' : 'Valet plan — 15 days',
      // just the dates: no counts, no notes (by request)
      subtitle: `${fmt(dates[0], { day: 'numeric', month: 'long' })} – ${fmt(last, { day: 'numeric', month: 'long', year: 'numeric' })}`,
      body: `${extra}<table class="plan"><thead><tr><th class="venue">Venue</th>${head}</tr></thead><tbody>${body}</tbody></table>`,
    })
    setPrintBlocked(!ok)
  }

  if (loading) return <Loader />

  const line = `1px solid ${C.border}`
  const VENUE_COL = phone ? 96 : 176
  const DAY_COL = phone ? 80 : 92
  const cols = `${VENUE_COL}px repeat(${dates.length}, minmax(${DAY_COL}px, 1fr))`
  const stickyLeft = { position: 'sticky', left: 0, zIndex: 2, background: C.card, boxShadow: `1px 0 0 ${C.border}` }

  return (
    <div>
      {/* which fifteen days: arrows step a fortnight, the picker jumps to any
          date (past ones too, to look back), Today comes home */}
      {onStartChange && (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 14 }}>
          <Button variant="ghost" className="vp-print" onClick={() => onStartChange(addDays(first, -PLAN_DAYS))}
            aria-label={hi ? 'पिछले 15 दिन' : 'Previous 15 days'} title={hi ? 'पिछले 15 दिन' : 'Previous 15 days'}
            style={{ padding: '7px 12px', fontSize: 15, fontWeight: 800 }}>‹</Button>
          <input
            type="date"
            aria-label={hi ? 'शुरू की तारीख़' : 'Start date'}
            value={first}
            onChange={(ev) => ev.target.value && onStartChange(ev.target.value)}
            style={{
              padding: '7px 10px', borderRadius: 11, border: `1px solid ${C.border}`, background: C.card,
              color: C.text, fontSize: 14, fontWeight: 600, fontFamily: 'inherit',
            }}
          />
          <Button variant="ghost" className="vp-print" onClick={() => onStartChange(addDays(first, PLAN_DAYS))}
            aria-label={hi ? 'अगले 15 दिन' : 'Next 15 days'} title={hi ? 'अगले 15 दिन' : 'Next 15 days'}
            style={{ padding: '7px 12px', fontSize: 15, fontWeight: 800 }}>›</Button>
          {first !== today && (
            <Button variant="soft" className="vp-print" onClick={() => onStartChange(today)} style={{ padding: '7px 14px', fontSize: 13, fontWeight: 700 }}>
              {hi ? 'आज' : 'Today'}
            </Button>
          )}
          <span style={{ fontSize: 13.5, color: C.tl, fontWeight: 600 }}>
            {fmtRange(first, last, hi)}
            {last < today && <span style={{ color: C.faint, fontWeight: 500 }}>{hi ? ' · पिछली तारीख़ें — सिर्फ़ देखने के लिए' : ' · past dates — view only'}</span>}
          </span>
        </div>
      )}

      {/* the fortnight in three numbers, said in words */}
      <div style={{ display: 'grid', gap: phone ? 8 : 10, gridTemplateColumns: phone ? 'repeat(3, minmax(0, 1fr))' : 'repeat(auto-fit, minmax(220px, 1fr))', marginBottom: phone ? 12 : 16 }}>
        <Stat C={C} phone={phone} icon="calendar" tone={C.blue} value={summary.total}
          label={phone ? (hi ? 'फ़ंक्शन' : 'Functions') : first === today
            ? (hi ? 'फ़ंक्शन, अगले 15 दिन' : 'Functions in the next 15 days')
            : (hi ? 'फ़ंक्शन, इन 15 दिनों में' : 'Functions in these 15 days')} />
        <Stat C={C} phone={phone} icon="check" tone={C.green} value={summary.done}
          label={hi ? 'वैले बुक हो चुका' : 'Valet booked'} />
        <Stat C={C} phone={phone} icon="valet" tone={summary.todo ? C.yellow : C.tl} value={summary.todo}
          label={phone ? (hi ? 'बुक करना है' : 'To book') : (hi ? 'वैले अभी बुक करना है' : 'Valet still to book')} />
      </div>

      {/* how to read it: two colours, nothing else */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 18px', marginBottom: 10, fontSize: 13, color: C.text }}>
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
        <span style={{ marginLeft: phone ? 0 : 'auto', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: fnError ? C.red : C.faint }}>
          {fnLoading
            ? <><Spinner size={13} /> {hi ? 'F&B से फ़ंक्शन आ रहे हैं…' : 'Loading functions from F&B…'}</>
            : fnError
              ? <><Icon name="warning" size={13} color={C.red} />{fnError}</>
              : (hi ? 'समय: F&B FP · pax: LMS' : 'Times from the F&B FP · pax from LMS')}
        </span>
        <span style={{ display: 'flex', gap: 8, ...(phone ? { width: '100%' } : null) }}>
          <Button variant="soft" className="vp-print" onClick={() => printPlan(true)} style={{ padding: '7px 14px', fontSize: 13, fontWeight: 700, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, ...(phone ? { flex: 1, padding: '9px 8px' } : null) }}>
            <Icon name="download" size={14} color={C.maroon} /> {hi ? 'PDF (pax के साथ)' : 'PDF with pax'}
          </Button>
          <Button variant="soft" className="vp-print" onClick={() => printPlan(false)} style={{ padding: '7px 14px', fontSize: 13, fontWeight: 700, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, ...(phone ? { flex: 1, padding: '9px 8px' } : null) }}>
            <Icon name="download" size={14} color={C.maroon} /> {hi ? 'PDF (बिना pax)' : 'PDF without pax'}
          </Button>
        </span>
      </div>
      {printBlocked && (
        <div style={{ fontSize: 12.5, color: C.red, margin: '-4px 0 10px' }}>
          {hi ? 'ब्राउज़र ने नई विंडो रोक दी — इस साइट के लिए पॉप-अप चालू करें और फिर दबाएँ।' : 'The browser blocked the print window. Allow pop-ups for this site and press the button again.'}
        </div>
      )}

      <Card style={{ padding: 0, overflow: 'hidden' }}>
        <div className="no-bar" style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
          <div style={{ display: 'grid', gridTemplateColumns: cols, minWidth: VENUE_COL + dates.length * DAY_COL }}>
            {/* header row: the dates */}
            <div style={{ ...stickyLeft, zIndex: 3, background: C.cardAlt, borderBottom: line, padding: '0 16px', display: 'flex', alignItems: 'center', fontSize: 14, fontWeight: 600, color: C.tl }}>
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
                  <div style={{ fontSize: 10.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: isToday ? C.maroon : sunday ? C.red : C.tl }}>
                    {isToday ? (hi ? 'आज' : 'Today') : d.toLocaleDateString(hi ? 'hi-IN' : 'en-GB', { weekday: 'short' })}
                  </div>
                  <div style={{ fontSize: 17, fontWeight: 800, lineHeight: 1.2, color: isToday ? C.maroon : C.text }}>
                    {d.getDate()} <span style={{ fontSize: 11, fontWeight: 700, color: C.tl }}>{d.toLocaleDateString(hi ? 'hi-IN' : 'en-GB', { month: 'short' })}</span>
                  </div>
                  <div style={{ fontSize: 10.5, color: pax ? C.tl : C.faint, marginTop: 1, whiteSpace: 'nowrap' }}>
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
                  <span style={{ fontSize: phone ? 13 : 15, fontWeight: 800, color: C.text, lineHeight: 1.2, overflowWrap: 'anywhere' }}>{r.name}</span>
                  <span style={{ fontSize: phone ? 11 : 12, color: C.tl, lineHeight: 1.3 }}>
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
                      display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: phone ? 4 : 6, alignContent: 'start',
                      background: iso === today ? `${C.maroon}0F` : undefined,
                    }}>
                      {list.map((e) => (
                        <Entry key={e.key} C={C} hi={hi} e={e} phone={phone} onClick={() => setOpen(e)} />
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

      <div style={{ fontSize: 12, color: C.faint, marginTop: 8 }}>
        {hi ? 'किसी भी डिब्बे पर टैप करें — पूरी जानकारी और “वैले बुक करें” बटन खुलेगा।' : 'Tap any box to see the full details and book its valet.'}
      </div>

      <Detail
        C={C} hi={hi} e={open} valetById={valetById}
        onClose={() => setOpen(null)}
        onBook={(e) => {
          setOpen(null)
          onCreate(e.iso, {
            property: e.venue.code,
            event_date: e.iso,
            event_time: to24h(e.time) || '',
            customer_name: e.guest || '',
            guests: e.pax,
          })
        }}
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
        <span style={{ display: 'block', fontSize: 11.5, color: C.tl, marginTop: 3, lineHeight: 1.25 }}>{label}</span>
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
        <span style={{ display: 'block', fontSize: 13.5, color: C.tl, marginTop: 2 }}>{label}</span>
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
      fontSize: 10, fontWeight: 800, color: '#fff',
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
function Entry({ C, hi, e, phone, onClick }) {
  const done = e.kind !== 'open'
  const nb = (t) => t.replace(/ /g, '\u00a0')
  const start = nb(clock(e.fn?.valetStart))
  const name = niceName(e.guest)
  // Only when valet starts ("from 6:30 PM"), by request: the end time is in
  // the detail window. Each part is one unbreakable piece; the box wraps only
  // between them, so "from 10:30 AM" becomes "from" / "10:30 AM" when narrow.
  const parts = start ? (hi ? [start, 'से'] : ['from', start]) : []
  const pax = Number(e.pax) || 0
  return (
    <button
      type="button"
      onClick={onClick}
      data-click="1"
      className="vp-card"
      title={name || undefined}
      style={{
        ...look(C, done),
        width: '100%', minWidth: 0, overflow: 'hidden', borderRadius: phone ? 8 : 10, padding: phone ? '5px 5px 5px 6px' : '7px 6px 7px 8px', cursor: 'pointer',
        color: done ? '#fff' : C.text, textAlign: 'left', display: 'grid', gap: 4, alignContent: 'start',
        boxShadow: '0 1px 2px rgba(15,23,42,0.06)',
      }}
    >
      <span style={{ fontSize: phone ? 15 : 17, fontWeight: 800, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
        {pax ? num(pax) : '—'}
        <span style={{ fontSize: 11, fontWeight: 600, color: done ? 'rgba(255,255,255,0.85)' : C.tl, marginLeft: 3 }}>pax</span>
      </span>
      {parts.length > 0 && (
        <span style={{
          display: 'flex', flexWrap: 'wrap', columnGap: '0.3em', minWidth: 0,
          fontSize: 11.5, lineHeight: 1.3, fontWeight: 700, letterSpacing: '-0.01em',
          color: done ? '#fff' : C.text, fontVariantNumeric: 'tabular-nums',
        }}>
          {parts.map((t, i) => <Fragment key={t}>{i ? ' ' : ''}<span>{t}</span></Fragment>)}
        </span>
      )}
      {done && (
        <span style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: '0.02em', color: '#fff', whiteSpace: 'nowrap' }}>
          ✓ {hi ? 'बुक' : 'Booked'}
        </span>
      )}
    </button>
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
    [hi ? 'मेहमान' : 'Guests (pax)', e.pax ? `${num(e.pax)}${e.paxFromFnb ? (hi ? ' (F&B से — LMS में नहीं मिला)' : ' (from F&B — not found in LMS)') : ''}` : '—'],
    [hi ? 'वैले का समय' : 'Valet time', win || (hi ? 'FP में नहीं भरा' : 'Not filled in the FP')],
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
      <div style={{ display: 'inline-block', fontSize: 13, fontWeight: 700, color: status.ink, background: status.bg, borderRadius: 999, padding: '4px 12px', marginBottom: 12 }}>
        {status.text}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '10px 16px', fontSize: 14 }}>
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
