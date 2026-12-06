import { useMemo, useState } from 'react'

import { Card } from '../../components/common/UI'
import Icon from '../../components/common/Icon'
import { personName } from '../../constants/org'
import { rateTone } from './analyticsUtils'

// --- the day-wise report ------------------------------------------------------
// One row per day: owed, done, not done, and the share. `done` on its own could
// never say whether twelve was a good day — the denominator is the point.
export function DayReport({ C, lang, rows }) {
  const hi = lang === 'hi'
  if (!rows.length) return null
  const fmtDay = (iso) => {
    const d = new Date(`${iso}T00:00:00`)
    return d.toLocaleDateString(hi ? 'hi-IN' : 'en-GB', { day: '2-digit', month: 'short', weekday: 'short' })
  }

  return (
    <div style={{ display: 'grid', gap: 2 }}>
      <div style={{
        display: 'grid', gridTemplateColumns: 'minmax(96px, 1.4fr) 52px 52px 68px minmax(70px, 1fr)',
        gap: 8, padding: '0 2px 6px',
        fontSize: 10, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', color: C.faint,
      }}>
        <span>{hi ? 'दिन' : 'Day'}</span>
        <span style={{ textAlign: 'right' }}>{hi ? 'आना था' : 'Due'}</span>
        <span style={{ textAlign: 'right' }}>{hi ? 'हुआ' : 'Done'}</span>
        <span style={{ textAlign: 'right' }}>{hi ? 'नहीं हुआ' : 'Not done'}</span>
        <span>{hi ? 'कितना हुआ' : '% done'}</span>
      </div>

      {rows.map((r) => {
        // An unfinished day gets no verdict: no shortfall, no share.
        const share = r.open || !r.due ? null : Math.round((r.total / r.due) * 100)
        const tone = share == null ? C.faint : share >= 90 ? C.green : share >= 60 ? C.yellow : C.red
        return (
          <div key={r.day} style={{
            display: 'grid', gridTemplateColumns: 'minmax(96px, 1.4fr) 52px 52px 68px minmax(70px, 1fr)',
            gap: 8, alignItems: 'center', padding: '5px 2px',
            borderTop: `1px solid ${C.border}`,
          }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: C.text }}>{fmtDay(r.day)}</span>
            <span style={{ fontSize: 13, fontWeight: 700, textAlign: 'right', color: r.due ? C.tl : C.faint, fontVariantNumeric: 'tabular-nums' }}>
              {r.due || '—'}
            </span>
            <span style={{ fontSize: 13.5, fontWeight: 800, textAlign: 'right', color: r.total ? C.text : C.faint, fontVariantNumeric: 'tabular-nums' }}>
              {r.total}
            </span>
            <span
              title={r.open ? (hi ? 'दिन बाकी है' : 'the day is not over') : undefined}
              style={{ fontSize: 13.5, fontWeight: 800, textAlign: 'right', color: r.missed ? C.red : C.faint, fontVariantNumeric: 'tabular-nums' }}
            >
              {r.open ? '—' : (r.missed || 0)}
            </span>
            {/* the bar is the whole day owed; the fill is what happened */}
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
              <span style={{ flex: 1, height: 7, borderRadius: 999, background: C.cardAlt, overflow: 'hidden', minWidth: 0 }}>
                <span style={{
                  display: 'block', height: '100%', borderRadius: 999, background: tone,
                  // The same fraction as the figure beside it — done against what
                  // THIS day owed. It used to divide by the busiest day's due, so a
                  // quiet day that finished everything drew a short bar next to
                  // "100%".
                  width: `${share == null ? 0 : Math.min(100, share)}%`,
                }} />
              </span>
              <span style={{ fontSize: 11, fontWeight: 700, color: tone, minWidth: 30, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                {share == null ? '' : `${share}%`}
              </span>
            </span>
          </div>
        )
      })}
    </div>
  )
}

// --- who did what, on which day ----------------------------------------------
// People down, days across, work done in the cell. Every figure here was already
// being fetched by analytics_person_day and discarded — the page has loaded that
// RPC all along and never drawn it.
export function PersonDayGrid({ C, lang, days, people }) {
  const hi = lang === 'hi'
  if (!days.length || !people.length) return null
  const peak = Math.max(1, ...people.flatMap((p) => days.map((d) => p.byDay[d] || 0)))
  const label = (iso) => {
    const d = new Date(`${iso}T00:00:00`)
    return { d: d.toLocaleDateString(hi ? 'hi-IN' : 'en-GB', { day: '2-digit' }),
             m: d.toLocaleDateString(hi ? 'hi-IN' : 'en-GB', { weekday: 'narrow' }) }
  }
  const cols = `minmax(120px, 1.6fr) repeat(${days.length}, minmax(24px, 1fr)) 46px`

  return (
    <div style={{ overflowX: 'auto' }} className="no-bar">
      <div style={{ minWidth: 120 + days.length * 26 + 46 }}>
        <div style={{ display: 'grid', gridTemplateColumns: cols, gap: 2, alignItems: 'end', paddingBottom: 6 }}>
          <span />
          {days.map((d) => {
            const l = label(d)
            return (
              <span key={d} style={{ textAlign: 'center', fontSize: 9, fontWeight: 700, color: C.faint, lineHeight: 1.15 }}>
                {l.m}<br />{l.d}
              </span>
            )
          })}
          <span style={{ textAlign: 'right', fontSize: 9, fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', color: C.faint }}>
            {hi ? 'कुल' : 'Total'}
          </span>
        </div>

        {people.map((p) => (
          <div key={p.id} style={{ display: 'grid', gridTemplateColumns: cols, gap: 2, alignItems: 'center', padding: '3px 0', borderTop: `1px solid ${C.border}` }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {p.name}
            </span>
            {days.map((d) => {
              const n = p.byDay[d] || 0
              // Empty stays empty: a printed 0 in every cell makes a quiet row
              // look as busy as a working one.
              return (
                <span key={d} title={n ? `${p.name} · ${d} · ${n}` : undefined} style={{
                  height: 22, borderRadius: 4, display: 'grid', placeItems: 'center',
                  fontSize: 10.5, fontWeight: 800, fontVariantNumeric: 'tabular-nums',
                  background: n ? `${C.green}${Math.max(2, Math.round((n / peak) * 9))}0` : C.cardAlt,
                  color: n ? C.text : 'transparent',
                }}>
                  {n || 0}
                </span>
              )
            })}
            <span style={{ textAlign: 'right', fontSize: 12.5, fontWeight: 800, color: p.total ? C.text : C.faint, fontVariantNumeric: 'tabular-nums' }}>
              {p.total}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

// --- one area of the app -----------------------------------------------------
// Icon, a headline figure with a sentence saying what it counts, then the
// exceptions worth acting on. The sentence is the point: a bare "12" is what the
// page was being criticised for.
export function AreaCard({ C, icon, tone, title, lead, leadNote, rows = [] }) {
  return (
    <Card style={{ padding: 14, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 10 }}>
        <span style={{
          width: 30, height: 30, borderRadius: 9, flexShrink: 0,
          background: `${tone}1F`, display: 'grid', placeItems: 'center',
        }}>
          <Icon name={icon} size={16} color={tone} />
        </span>
        <span style={{ fontSize: 13.5, fontWeight: 800, color: C.text }}>{title}</span>
      </div>

      <div style={{ display: 'flex', alignItems: 'baseline', gap: 7, flexWrap: 'wrap' }}>
        <span style={{
          fontSize: 24, fontWeight: 800, lineHeight: 1, letterSpacing: '-0.02em',
          fontVariantNumeric: 'tabular-nums', color: C.text,
        }}>
          {lead}
        </span>
        <span style={{ fontSize: 11.5, color: C.tl, lineHeight: 1.4 }}>{leadNote}</span>
      </div>

      {rows.length > 0 && (
        <div style={{ display: 'grid', gap: 5, marginTop: 11, paddingTop: 10, borderTop: `1px solid ${C.border}` }}>
          {rows.map((r) => (
            <div key={r.label} style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10 }}>
              <span style={{ fontSize: 11.5, color: C.tl, lineHeight: 1.4 }}>{r.label}</span>
              <span style={{
                fontSize: 14, fontWeight: 800, flexShrink: 0,
                fontVariantNumeric: 'tabular-nums',
                color: r.value ? (r.tone || C.text) : C.faint,
              }}>
                {r.value}
              </span>
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

// --- chart inks ---------------------------------------------------------------
// Two series only, validated as a pair (CVD and normal-vision separation, 3:1 on
// the card) in both themes: done is blue, not done is orange — the same orange
// the board uses for overdue. Every mark also carries a legend and a number, so
// colour never works alone.
export function chartInk(theme) {
  return theme === 'dark'
    ? { done: '#3B82F6', missed: '#EA580C' }
    : { done: '#2563EB', missed: '#EA580C' }
}

// A tooltip that follows the pointer, one per chart. Fixed to the viewport and
// flipped near the right and bottom edges so it never runs off a phone.
function useTip(C) {
  const [tip, setTip] = useState(null)
  const bind = (lines) => ({
    onMouseMove: (e) => setTip({ x: e.clientX, y: e.clientY, lines }),
    onMouseLeave: () => setTip(null),
    // a tap shows it on a phone; the next tap elsewhere replaces it
    onClick: (e) => setTip({ x: e.clientX, y: e.clientY, lines }),
  })
  const el = tip && (
    <div style={{
      position: 'fixed', zIndex: 1000, pointerEvents: 'none',
      left: tip.x + 12, top: tip.y + 12, maxWidth: 240,
      transform: `${tip.x > window.innerWidth - 260 ? 'translateX(calc(-100% - 24px))' : ''} ${tip.y > window.innerHeight - 110 ? 'translateY(calc(-100% - 24px))' : ''}`,
      background: '#0F172A', color: '#fff', borderRadius: 8, padding: '6px 10px',
      fontSize: 12, lineHeight: 1.45, boxShadow: C.shadowLg, fontVariantNumeric: 'tabular-nums',
    }}>
      {tip.lines.map((l, i) => (
        <div key={i} style={i === 0 ? { fontWeight: 700 } : { color: '#CBD5E1' }}>{l}</div>
      ))}
    </div>
  )
  return [el, bind]
}

// A trend line for a tile: no axes, just the shape. Fewer than five points, or a
// flat line, says nothing — so it draws nothing.
function Spark({ values, tone }) {
  const v = (values || []).map((x) => x || 0)
  if (v.length < 5 || Math.max(...v) === Math.min(...v)) return null
  const max = Math.max(...v) || 1
  const pts = v.map((x, i) => `${((i / (v.length - 1)) * 100).toFixed(1)},${(28 - (x / max) * 24).toFixed(1)}`).join(' ')
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true" style={{ display: 'block', width: '100%', height: 30 }}>
      <polygon points={`0,30 ${pts} 100,30`} fill={tone} fillOpacity="0.12" />
      <polyline points={pts} fill="none" stroke={tone} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

// Change against the previous period of the same length. `pts` for a rate — a
// move from 80% to 84% is 4 points, not "5% better".
function Delta({ C, lang, cur, prev, kind }) {
  const hi = lang === 'hi'
  if (prev == null) return null
  let diff
  let text
  if (kind === 'pts') {
    diff = Math.round(cur - prev)
    text = `${diff > 0 ? '+' : ''}${diff} ${hi ? 'अंक' : 'pts'}`
  } else {
    if (!prev) return cur ? <span style={{ fontSize: 11, fontWeight: 700, color: C.faint }}>{hi ? 'पिछली बार कुछ नहीं' : 'none last time'}</span> : null
    diff = Math.round(((cur - prev) / prev) * 100)
    text = `${diff > 0 ? '+' : ''}${diff}%`
  }
  if (diff === 0) return <span style={{ fontSize: 11, fontWeight: 700, color: C.faint }}>{hi ? 'पिछली बार जितना' : 'same as last time'}</span>
  return (
    <span title={hi ? 'इतनी ही लंबी पिछली अवधि से' : 'vs the previous period of the same length'}
      style={{ fontSize: 12, fontWeight: 800, whiteSpace: 'nowrap', color: diff > 0 ? C.green : C.red }}>
      {diff > 0 ? '▲' : '▼'} {text}
    </span>
  )
}

// One headline figure: icon and name, the number, a trend, and one line saying
// what it is measured against.
export function StatTile({ C, lang, icon, tone, label, value, sub, delta, spark, onClick, valueTone }) {
  const dim = value === 0 || value === '—'
  return (
    <Card onClick={onClick} style={{ padding: 14, minWidth: 0, cursor: onClick ? 'pointer' : 'default' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{
          width: 30, height: 30, borderRadius: 9, flexShrink: 0,
          background: `${tone}1F`, display: 'grid', placeItems: 'center',
        }}>
          <Icon name={icon} size={16} color={tone} />
        </span>
        <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 700, color: C.text, lineHeight: 1.25 }}>{label}</span>
        {onClick && <Icon name="chevronRight" size={14} color={C.faint} />}
      </div>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 8, marginTop: 10 }}>
        <span style={{
          fontSize: 27, fontWeight: 800, lineHeight: 1, letterSpacing: '-0.02em', flexShrink: 0,
          fontVariantNumeric: 'tabular-nums', color: dim ? C.faint : (valueTone || C.text),
        }}>
          {value}
        </span>
        {spark && <span style={{ flex: 1, minWidth: 0, maxWidth: 84 }}><Spark values={spark} tone={tone} /></span>}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginTop: 7, flexWrap: 'wrap', minHeight: 17 }}>
        {delta && <Delta C={C} lang={lang} {...delta} />}
        {sub && <span style={{ fontSize: 11.5, color: C.tl, lineHeight: 1.35 }}>{sub}</span>}
      </div>
    </Card>
  )
}

// A named part of the page: icon, the question it answers, one line under it.
export function Block({ C, icon, title, sub, right, children }) {
  return (
    <section style={{ marginTop: 24, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, minWidth: 0 }}>
          {icon && (
            <span style={{
              width: 34, height: 34, borderRadius: 10, flexShrink: 0,
              background: C.brandBg, display: 'grid', placeItems: 'center',
            }}>
              <Icon name={icon} size={17} color="#fff" />
            </span>
          )}
          <div style={{ minWidth: 0 }}>
            <h3 style={{ fontSize: 17.5, fontWeight: 800, color: C.text, letterSpacing: '-0.01em', lineHeight: 1.2 }}>{title}</h3>
            {sub && <p style={{ fontSize: 12.5, color: C.tl, marginTop: 2, lineHeight: 1.45 }}>{sub}</p>}
          </div>
        </div>
        {right}
      </div>
      {children}
    </section>
  )
}

// A card with a title. The body is whatever chart or list goes in it.
export function Panel({ C, title, sub, right, children, style }) {
  return (
    <Card style={{ padding: 16, minWidth: 0, ...style }}>
      {(title || right) && (
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, marginBottom: 12 }}>
          <div style={{ minWidth: 0 }}>
            {title && <div style={{ fontSize: 14.5, fontWeight: 800, color: C.text }}>{title}</div>}
            {sub && <div style={{ fontSize: 11.5, color: C.tl, marginTop: 2, lineHeight: 1.45 }}>{sub}</div>}
          </div>
          {right}
        </div>
      )}
      {children}
    </Card>
  )
}

export function Legend({ C, items }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', fontSize: 11.5, color: C.tl }}>
      {items.map((s) => (
        <span key={s.name} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 10, height: 10, borderRadius: 3, background: s.color, ...(s.style || null) }} />
          {s.name}
        </span>
      ))}
    </div>
  )
}

// Days up to a month, then weeks. Each bucket sums its days; an unfinished day
// (today) has its due counted but no shortfall, the same rule as the table.
function bucketDays(days, lang) {
  const hi = lang === 'hi'
  const loc = hi ? 'hi-IN' : 'en-GB'
  const short = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString(loc, { day: 'numeric', month: 'short' })
  const size = days.length <= 31 ? 1 : 7
  const out = []
  for (let i = 0; i < days.length; i += size) {
    const chunk = days.slice(i, i + size)
    const first = chunk[0].day
    const last = chunk[chunk.length - 1].day
    out.push({
      key: first,
      label: size === 1 ? short(first) : `${short(first)}–${short(last)}`,
      tick: size === 1
        ? new Date(`${first}T00:00:00`).toLocaleDateString(loc, { day: 'numeric' })
        : short(first),
      due: chunk.reduce((n, d) => n + d.due, 0),
      done: chunk.reduce((n, d) => n + d.total, 0),
      missed: chunk.reduce((n, d) => n + (d.missed || 0), 0),
      open: chunk.some((d) => d.open),
    })
  }
  return { unit: size === 1 ? 'day' : 'week', list: out }
}

// Work due against work done, over time. The grey column is what was owed, the
// blue one inside it is what got done — so a short blue column in a tall grey
// one is a bad day without reading a number.
export function DueDoneChart({ C, lang, theme, days, height = 170 }) {
  const hi = lang === 'hi'
  const ink = chartInk(theme)
  const [tipEl, bind] = useTip(C)
  const { list } = useMemo(() => bucketDays(days, lang), [days, lang])
  if (!list.length || list.every((b) => !b.due && !b.done)) {
    return <p style={{ padding: '30px 0', textAlign: 'center', fontSize: 12.5, color: C.faint }}>{hi ? 'इस अवधि में कुछ नहीं' : 'Nothing in this period'}</p>
  }
  const max = Math.max(1, ...list.map((b) => Math.max(b.due, b.done)))
  // label every bar while they fit, otherwise every nth
  const every = Math.ceil(list.length / 12)
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 10, flexWrap: 'wrap' }}>
        <Legend C={C} items={[
          { name: hi ? 'आना था' : 'Due', color: C.borderStrong },
          { name: hi ? 'हुआ' : 'Done', color: ink.done },
        ]} />
        <span style={{ fontSize: 11, color: C.faint }}>{hi ? 'सबसे ऊँचा' : 'Peak'} {max}</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: list.length > 20 ? 2 : 5, height, borderBottom: `1px solid ${C.border}` }}>
        {list.map((b) => {
          const share = b.due ? Math.round((b.done / b.due) * 100) : null
          const lines = [
            b.label,
            `${hi ? 'आना था' : 'Due'}: ${b.due}`,
            `${hi ? 'हुआ' : 'Done'}: ${b.done}${share != null ? ` (${Math.min(share, 100)}%)` : ''}`,
            b.open
              ? (hi ? 'आज का दिन अभी बाकी है' : 'today is not over yet')
              : `${hi ? 'नहीं हुआ' : 'Not done'}: ${b.missed}`,
          ]
          return (
            <div key={b.key} {...bind(lines)} style={{
              flex: 1, minWidth: 0, height: '100%', position: 'relative', cursor: 'default',
            }}>
              <span style={{
                position: 'absolute', left: 0, right: 0, bottom: 0,
                height: `${(b.due / max) * 100}%`, background: C.borderStrong, borderRadius: '4px 4px 0 0',
              }} />
              <span style={{
                position: 'absolute', left: '18%', right: '18%', bottom: 0,
                height: `${(Math.min(b.done, max) / max) * 100}%`, background: ink.done,
                borderRadius: '4px 4px 0 0', opacity: b.open ? 0.55 : 1,
              }} />
            </div>
          )
        })}
      </div>
      <div style={{ display: 'flex', gap: list.length > 20 ? 2 : 5, marginTop: 5 }}>
        {list.map((b, i) => (
          <span key={b.key} style={{
            flex: 1, minWidth: 0, textAlign: 'center', fontSize: 9.5, color: C.faint,
            whiteSpace: 'nowrap', overflow: 'visible',
          }}>
            {i % every === 0 ? b.tick : ''}
          </span>
        ))}
      </div>
      {tipEl}
    </div>
  )
}

// Due work per person, ranked by what was missed: one bar each, done in blue and
// not done in orange, the two figures written beside it. Tapping a row opens that
// person's breakdown.
export function PeopleBars({ C, lang, theme, rows, onOpen, limit = 8 }) {
  const hi = lang === 'hi'
  const ink = chartInk(theme)
  const [all, setAll] = useState(false)
  const items = rows.filter((r) => r.due > 0)
  if (!items.length) {
    return <p style={{ padding: '30px 0', textAlign: 'center', fontSize: 12.5, color: C.faint }}>{hi ? 'इस अवधि में किसी का कोई काम नहीं आया' : 'No recurring work was due for anyone'}</p>
  }
  const max = Math.max(1, ...items.map((r) => r.due))
  const shown = all ? items : items.slice(0, limit)
  return (
    <div>
      <div style={{ marginBottom: 10 }}>
        <Legend C={C} items={[
          { name: hi ? 'हुआ' : 'Done', color: ink.done },
          { name: hi ? 'नहीं हुआ' : 'Not done', color: ink.missed },
        ]} />
      </div>
      <div style={{ display: 'grid', gap: 9 }}>
        {shown.map((r) => {
          return (
            <button key={r.id} type="button" onClick={() => onOpen?.(r)}
              title={`${r.name} · ${hi ? 'आना था' : 'due'} ${r.due} · ${hi ? 'हुआ' : 'done'} ${r.done} · ${hi ? 'नहीं हुआ' : 'not done'} ${r.missed}`}
              style={{
                display: 'grid', gridTemplateColumns: 'minmax(84px, 140px) minmax(0, 1fr) auto', alignItems: 'center',
                gap: 10, background: 'transparent', border: 'none', padding: 0, textAlign: 'left', cursor: 'pointer', width: '100%',
              }}>
              <span style={{ fontSize: 12.5, fontWeight: 600, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
              <span style={{ display: 'flex', height: 12, gap: 2, minWidth: 0 }}>
                <span style={{ width: `${(r.done / max) * 100}%`, background: ink.done, borderRadius: r.missed ? '4px 0 0 4px' : 4, display: r.done ? 'block' : 'none' }} />
                <span style={{ width: `${(r.missed / max) * 100}%`, background: ink.missed, borderRadius: r.done ? '0 4px 4px 0' : 4, display: r.missed ? 'block' : 'none' }} />
              </span>
              <span style={{ fontSize: 12, fontWeight: 700, color: C.tl, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                {r.done}/{r.due}
                {r.missed > 0 && <span style={{ color: C.text, fontWeight: 800 }}> · {r.missed} {hi ? 'छूटे' : 'missed'}</span>}
              </span>
            </button>
          )
        })}
      </div>
      {items.length > limit && (
        <button type="button" onClick={() => setAll((v) => !v)} style={{
          marginTop: 10, background: 'transparent', color: C.maroon, fontSize: 12.5, fontWeight: 700, padding: '4px 2px',
        }}>
          {all ? (hi ? 'कम दिखाएँ' : 'Show fewer') : (hi ? `सभी ${items.length} दिखाएँ` : `Show all ${items.length}`)}
        </button>
      )}
    </div>
  )
}


// --- the at-a-glance parts ------------------------------------------------------
// The page is read in a few seconds: one score, one word for how it is going,
// then where it went wrong. Every coloured mark carries its number and a word,
// so the colour never has to be read on its own.

// Bands for a done-rate, shared by the ring, the columns and the bars. The same
// 85 / 60 cut as rateTone and StatusChip.
export function rateBand(C, lang, rate) {
  const hi = lang === 'hi'
  if (rate >= 85) return { tone: C.green, bg: C.gBg, icon: 'check', label: hi ? 'अच्छा चल रहा है' : 'On track' }
  if (rate >= 60) return { tone: C.yellow, bg: C.yBg, icon: 'clock', label: hi ? 'ध्यान दें' : 'Needs a push' }
  return { tone: C.red, bg: C.rBg, icon: 'warning', label: hi ? 'पीछे है' : 'Behind' }
}

export function BandLegend({ C, lang }) {
  const hi = lang === 'hi'
  return (
    <Legend C={C} items={[
      { name: hi ? '85%+ अच्छा' : '85%+ good', color: C.green },
      { name: hi ? '60–84% ठीक' : '60–84% fair', color: C.yellow },
      { name: hi ? '60% से कम' : 'under 60%', color: C.red },
    ]} />
  )
}

// A ring, the whole of it the work that was due, the arc what got done.
function ScoreRing({ C, rate, tone, size = 132 }) {
  const stroke = 13
  const r = (size - stroke) / 2
  const len = 2 * Math.PI * r
  const shown = rate == null ? 0 : Math.max(0, Math.min(100, rate))
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={rate == null ? '—' : `${rate}%`} style={{ flexShrink: 0 }}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={C.cardAlt} strokeWidth={stroke} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={C.border} strokeWidth={1} />
      {shown > 0 && (
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none" stroke={tone} strokeWidth={stroke}
          strokeLinecap="round" strokeDasharray={`${(shown / 100) * len} ${len}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      )}
      <text x="50%" y="50%" textAnchor="middle" dominantBaseline="central"
        style={{ fontSize: 30, fontWeight: 800, fill: rate == null ? C.faint : C.text, letterSpacing: '-0.03em' }}>
        {rate == null ? '—' : `${rate}%`}
      </text>
    </svg>
  )
}

// The one card the page is opened for: how much of the work that was due got
// done, in a number, a ring, a word and a sentence.
export function ScoreCard({ C, lang, totals, periodLabel, scopeLabel }) {
  const hi = lang === 'hi'
  const has = totals.due > 0
  const band = has ? rateBand(C, lang, totals.doneRate) : null
  const missed = Math.max(0, totals.due - totals.kept)
  return (
    <Card style={{ padding: 18, display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap' }}>
      <ScoreRing C={C} rate={has ? totals.doneRate : null} tone={band?.tone || C.faint} />
      <div style={{ flex: '1 1 220px', minWidth: 0 }}>
        {band && (
          <span style={{
            display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 11px', borderRadius: 999,
            background: band.bg, color: band.tone, fontSize: 13, fontWeight: 800,
          }}>
            <Icon name={band.icon} size={14} color={band.tone} /> {band.label}
          </span>
        )}
        <div style={{ fontSize: 18, fontWeight: 800, color: C.text, marginTop: band ? 10 : 0, lineHeight: 1.35 }}>
          {has
            ? (hi
              ? `${periodLabel} जो काम आना था, उसका ${totals.doneRate}% हुआ`
              : `${totals.doneRate}% of the work due ${periodLabel.toLowerCase()} got done`)
            : (hi ? 'अभी आँकने के लिए कुछ नहीं' : 'Nothing to score yet')}
        </div>
        <div style={{ fontSize: 13, color: C.tl, marginTop: 5, lineHeight: 1.5 }}>
          {has
            ? (hi
              ? `${totals.due} में से ${totals.kept} हुए · ${missed} छूटे · ${scopeLabel}`
              : `${totals.kept} of ${totals.due} done · ${missed} missed · ${scopeLabel}`)
            : (hi
              ? 'किसी दिन का हिसाब उसके ख़त्म होने पर लगता है — लंबी अवधि चुनें।'
              : 'A day is scored once it is over — pick a longer range.')}
        </div>
      </div>
    </Card>
  )
}

// Share done, day by day (weeks past a month). Each column is coloured by its
// band and, while there is room, labelled with its figure. Today is left out:
// it has no verdict until it is over.
export function RateColumns({ C, lang, days, height = 150 }) {
  const hi = lang === 'hi'
  const [tipEl, bind] = useTip(C)
  const scored = days.filter((d) => !d.open && d.due > 0)
  if (!scored.length) {
    return <p style={{ padding: '36px 0', textAlign: 'center', fontSize: 12.5, color: C.faint }}>{hi ? 'अभी कोई पूरा दिन नहीं बीता' : 'No finished day in this period yet'}</p>
  }
  const loc = hi ? 'hi-IN' : 'en-GB'
  const short = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString(loc, { day: 'numeric', month: 'short' })
  const size = scored.length <= 31 ? 1 : 7
  const list = []
  for (let i = 0; i < scored.length; i += size) {
    const chunk = scored.slice(i, i + size)
    const due = chunk.reduce((n, d) => n + d.due, 0)
    const done = chunk.reduce((n, d) => n + Math.min(d.total, d.due), 0)
    const first = chunk[0].day
    const last = chunk[chunk.length - 1].day
    list.push({
      key: first,
      label: size === 1
        ? new Date(`${first}T00:00:00`).toLocaleDateString(loc, { weekday: 'short', day: 'numeric', month: 'short' })
        : `${short(first)}–${short(last)}`,
      tick: size === 1 ? new Date(`${first}T00:00:00`).toLocaleDateString(loc, { day: 'numeric' }) : short(first),
      due, done, rate: Math.round((done / due) * 100),
    })
  }
  const labelled = list.length <= 16
  const every = Math.ceil(list.length / 12)
  const gap = list.length > 20 ? 2 : 6
  return (
    <div>
      <div style={{ marginBottom: 10 }}><BandLegend C={C} lang={lang} /></div>
      <div style={{ position: 'relative', height, display: 'flex', alignItems: 'flex-end', gap, borderBottom: `1px solid ${C.border}`, paddingTop: labelled ? 16 : 0 }}>
        {/* the 85% line: above it is a good day */}
        <span style={{ position: 'absolute', left: 0, right: 0, bottom: `${0.85 * (height - (labelled ? 16 : 0))}px`, borderTop: `1px dashed ${C.borderStrong}` }} />
        {list.map((b) => {
          const band = rateBand(C, lang, b.rate)
          const lines = [b.label, `${b.rate}% · ${band.label}`, hi ? `${b.due} में से ${b.done} हुए` : `${b.done} of ${b.due} done`]
          return (
            <div key={b.key} {...bind(lines)} style={{ flex: 1, minWidth: 0, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center' }}>
              {labelled && (
                <span style={{ fontSize: 10, fontWeight: 800, color: C.text, marginBottom: 3, fontVariantNumeric: 'tabular-nums' }}>{b.rate}%</span>
              )}
              <span style={{
                width: '100%', maxWidth: 34, height: `${Math.max(2, b.rate)}%`, background: band.tone,
                borderRadius: '4px 4px 0 0',
              }} />
            </div>
          )
        })}
      </div>
      <div style={{ display: 'flex', gap, marginTop: 5 }}>
        {list.map((b, i) => (
          <span key={b.key} style={{ flex: 1, minWidth: 0, textAlign: 'center', fontSize: 9.5, color: C.faint, whiteSpace: 'nowrap' }}>
            {i % every === 0 ? b.tick : ''}
          </span>
        ))}
      </div>
      <div style={{ fontSize: 11, color: C.faint, marginTop: 8 }}>
        {hi ? 'आज का दिन शामिल नहीं — उसका हिसाब रात को लगेगा · डैश लाइन = 85%' : 'Today is not included until it is over · dashed line = 85%'}
      </div>
      {tipEl}
    </div>
  )
}

// Share done per group (venue or department), worst first, so the one to chase
// is at the top. Number and "x of y" beside every bar.
export function RateBars({ C, lang, items, onPick }) {
  const hi = lang === 'hi'
  const rows = items.filter((r) => r.due > 0)
    .map((r) => ({ ...r, rate: Math.round((r.done / r.due) * 100) }))
    .sort((a, b) => a.rate - b.rate || b.due - a.due)
  if (!rows.length) {
    return <p style={{ padding: '36px 0', textAlign: 'center', fontSize: 12.5, color: C.faint }}>{hi ? 'इस अवधि में कुछ नहीं आया' : 'Nothing was due in this period'}</p>
  }
  return (
    <div>
      <div style={{ marginBottom: 12 }}><BandLegend C={C} lang={lang} /></div>
      <div style={{ display: 'grid', gap: 12 }}>
        {rows.map((r) => {
          const band = rateBand(C, lang, r.rate)
          const Tag = onPick ? 'button' : 'div'
          return (
            <Tag key={r.key} type={onPick ? 'button' : undefined} onClick={onPick ? () => onPick(r.key) : undefined}
              style={{ display: 'grid', gap: 5, background: 'transparent', border: 'none', padding: 0, textAlign: 'left', width: '100%', cursor: onPick ? 'pointer' : 'default' }}>
              <span style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'baseline' }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.label}</span>
                <span style={{ fontSize: 12, color: C.tl, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                  <b style={{ color: C.text, fontSize: 14 }}>{r.rate}%</b> · {r.done}/{r.due}
                </span>
              </span>
              <span style={{ height: 10, borderRadius: 999, background: C.cardAlt, overflow: 'hidden', display: 'block' }}>
                <span style={{ display: 'block', height: '100%', width: `${Math.max(2, r.rate)}%`, background: band.tone, borderRadius: 999 }} />
              </span>
            </Tag>
          )
        })}
      </div>
    </div>
  )
}

export function StatusChip({ C, lang, rate }) {
  const hi = lang === 'hi'
  const s = rate >= 85
    ? { tone: C.green, bg: C.gBg, icon: 'check', label: hi ? 'ठीक चल रहा' : 'On track' }
    : rate >= 60
      ? { tone: C.yellow, bg: C.yBg, icon: 'clock', label: hi ? 'ध्यान दें' : 'Watch' }
      : { tone: C.red, bg: C.rBg, icon: 'warning', label: hi ? 'पीछे है' : 'Behind' }
  return (
    <span
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 9px',
        borderRadius: 999, background: s.bg, color: s.tone, fontSize: 11.5, fontWeight: 700,
      }}
    >
      <Icon name={s.icon} size={12} color={s.tone} /> {s.label}
    </span>
  )
}

// --- what each number actually means ----------------------------------------
export function MetricGuide({ C, lang }) {
  const [open, setOpen] = useState(false)
  const hi = lang === 'hi'
  const items = hi
    ? [
      ['काम हुआ', 'दोहराने वाले काम में से जितना आना था, उसमें कितना हुआ। आज का दिन और गैरहाज़िर दिन नहीं गिने जाते।'],
      ['समय पर', 'पूरे हुए टास्क में से कितने ड्यू डेट तक मंज़ूर हुए।'],
      ['टास्क पूरे', 'इस अवधि में मंज़ूर हुए सारे टास्क — एक बार वाले भी।'],
      ['मरम्मत बंद', 'इस अवधि में बंद हुई मरम्मत की रिक्वेस्ट।'],
      ['बाकी / ओवरड्यू', 'अभी की स्थिति — चुनी हुई अवधि से बंधी नहीं।'],
      ['▲ / ▼', 'इतनी ही लंबी पिछली अवधि से तुलना।'],
    ]
    : [
      ['Work done', 'Of the recurring work that was due, how much happened. Today and absent days are not scored.'],
      ['On time', 'Of the tasks completed, how many were approved on or before their due date.'],
      ['Tasks completed', 'Every task approved in the period, one-off tasks included.'],
      ['Repairs closed', 'Repair requests closed in the period.'],
      ['Open / Overdue', 'Live right now — these two are not tied to the selected period.'],
      ['▲ / ▼', 'Change against the previous period of the same length.'],
    ]

  return (
    <div style={{ marginTop: 18 }}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        style={{
          background: 'transparent', color: C.tl, fontSize: 12.5, fontWeight: 600,
          display: 'inline-flex', alignItems: 'center', gap: 6, padding: 0,
        }}
      >
        <Icon name="info" size={14} color={C.tl} />
        {hi ? 'इन आँकड़ों का मतलब' : 'What these numbers mean'}
      </button>
      {open && (
        <div style={{ marginTop: 8, display: 'grid', gap: 6 }}>
          {items.map(([term, desc]) => (
            <div key={term} style={{ fontSize: 12.5, color: C.tl, lineHeight: 1.5 }}>
              <b style={{ color: C.text }}>{term}</b> — {desc}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
