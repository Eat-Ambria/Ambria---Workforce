import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Icon from './Icon'

// Our own date picker: the browser's calendar can't be styled. A button that
// shows the date, and a month grid in a popover fixed to it (portalled, so a
// scroll box can't clip it). Optional rangeStart/rangeEnd tint the days in
// between, so a From/To pair reads as one frame. Dates are ISO yyyy-mm-dd.

const pad = (n) => String(n).padStart(2, '0')
const iso = (y, m, d) => {
  const x = new Date(y, m, d)
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`
}
const parts = (s) => s.split('-').map(Number)
const todayIso = () => { const d = new Date(); return iso(d.getFullYear(), d.getMonth(), d.getDate()) }

export default function DatePicker({
  C, hi, value, onChange, min, max, label, rangeStart, rangeEnd, style,
}) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState(null)
  const [view, setView] = useState(() => { const [y, m] = parts(value || todayIso()); return { y, m: m - 1 } })
  const [focusDay, setFocusDay] = useState(value || todayIso())
  const btn = useRef(null)
  const pop = useRef(null)
  const loc = hi ? 'hi-IN' : 'en-GB'
  const today = todayIso()

  const allowed = (d) => (!min || d >= min) && (!max || d <= max)

  const place = useCallback(() => {
    const b = btn.current?.getBoundingClientRect()
    if (!b) return
    const W = 304, H = 360
    const below = window.innerHeight - b.bottom > H + 8 || b.top < H + 8
    setPos({ left: Math.max(8, Math.min(b.left, window.innerWidth - W - 8)), top: below ? b.bottom + 6 : b.top - H - 6, width: W })
  }, [])

  const show = () => {
    const v = value || today
    const [y, m] = parts(v)
    setView({ y, m: m - 1 }); setFocusDay(v); place(); setOpen(true)
  }
  const close = (focus = true) => { setOpen(false); if (focus) btn.current?.focus() }
  const pick = (d) => { if (!allowed(d)) return; close(); if (d !== value) onChange(d) }

  useEffect(() => {
    if (!open) return undefined
    const away = (e) => { if (!pop.current?.contains(e.target) && !btn.current?.contains(e.target)) close(false) }
    const move = (e) => { if (!pop.current?.contains(e.target)) close(false) }
    document.addEventListener('mousedown', away)
    document.addEventListener('touchstart', away)
    window.addEventListener('scroll', move, true)
    window.addEventListener('resize', close)
    pop.current?.focus()
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('touchstart', away)
      window.removeEventListener('scroll', move, true)
      window.removeEventListener('resize', close)
    }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const step = (n) => setView(({ y, m }) => { const d = new Date(y, m + n, 1); return { y: d.getFullYear(), m: d.getMonth() } })

  // keyboard: arrows move a day / a week, PageUp/PageDown a month, Enter picks
  const onKey = (e) => {
    const [y, m, d] = parts(focusDay)
    const go = (n) => {
      e.preventDefault()
      const next = iso(y, m - 1, d + n)
      const [ny, nm] = parts(next)
      setFocusDay(next); setView({ y: ny, m: nm - 1 })
    }
    if (e.key === 'Escape') { e.preventDefault(); close() }
    else if (e.key === 'ArrowLeft') go(-1)
    else if (e.key === 'ArrowRight') go(1)
    else if (e.key === 'ArrowUp') go(-7)
    else if (e.key === 'ArrowDown') go(7)
    else if (e.key === 'PageUp') { e.preventDefault(); step(-1) }
    else if (e.key === 'PageDown') { e.preventDefault(); step(1) }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(focusDay) }
  }

  // six rows, Monday first
  const first = new Date(view.y, view.m, 1)
  const lead = (first.getDay() + 6) % 7
  const cells = Array.from({ length: 42 }, (_, i) => iso(view.y, view.m, 1 - lead + i))
  const weekdays = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(loc, { weekday: 'short' }))
  const monthTitle = first.toLocaleDateString(loc, { month: 'long', year: 'numeric' })
  const shown = value ? new Date(`${value}T00:00:00`).toLocaleDateString(loc, { day: 'numeric', month: 'short', year: 'numeric' }) : '—'

  const navBtn = {
    width: 34, height: 34, borderRadius: 9, display: 'grid', placeItems: 'center',
    background: 'transparent', border: `1px solid ${C.border}`, color: C.text, cursor: 'pointer',
  }

  return (
    <>
      <button
        ref={btn} type="button" aria-label={label} aria-haspopup="dialog" aria-expanded={open} data-value={value || ''}
        onClick={() => (open ? close() : show())}
        style={{
          display: 'inline-flex', alignItems: 'center', gap: 8, padding: '7px 12px', minHeight: 40, borderRadius: 11,
          border: `1px solid ${open ? C.maroon : C.border}`, background: C.card, color: C.text,
          fontSize: 15.5, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer', whiteSpace: 'nowrap',
          boxShadow: open ? `0 0 0 3px ${C.maroon}22` : 'none', ...style,
        }}
      >
        <Icon name="calendar" size={16} color={C.maroon} />
        {shown}
      </button>
      {open && pos && createPortal(
        <div
          ref={pop} role="dialog" aria-label={label} tabIndex={-1} onKeyDown={onKey}
          style={{
            position: 'fixed', top: pos.top, left: pos.left, width: pos.width, zIndex: 1000, padding: 14,
            background: C.card, color: C.text, border: `1px solid ${C.border}`, borderRadius: 16, outline: 'none',
            boxShadow: C.shadowLg || '0 18px 40px rgba(0,0,0,0.18)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <button type="button" style={navBtn} onClick={() => step(-1)} aria-label={hi ? 'पिछला महीना' : 'Previous month'}>
              <svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true"><path d="M7.5 3 4.5 6l3 3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
            <div style={{ flex: 1, textAlign: 'center', fontSize: 16, fontWeight: 800, letterSpacing: '-0.01em' }}>{monthTitle}</div>
            <button type="button" style={navBtn} onClick={() => step(1)} aria-label={hi ? 'अगला महीना' : 'Next month'}>
              <svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 3 7.5 6l-3 3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', rowGap: 2 }}>
            {weekdays.map((w, i) => (
              <div key={w} style={{ textAlign: 'center', fontSize: 12, fontWeight: 700, color: i >= 5 ? C.maroon : C.faint, padding: '4px 0 6px', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                {w.slice(0, 2)}
              </div>
            ))}
            {cells.map((d) => {
              const [, m, day] = parts(d)
              const inMonth = m - 1 === view.m
              const sel = d === value
              const ok = allowed(d)
              const inRange = rangeStart && rangeEnd && d >= rangeStart && d <= rangeEnd
              const edge = d === rangeStart || d === rangeEnd
              const isToday = d === today
              const focused = d === focusDay
              return (
                <div key={d} style={{
                  background: inRange && !sel ? C.maroonSoft : 'transparent',
                  borderRadius: inRange ? `${d === rangeStart ? 10 : 0}px ${d === rangeEnd ? 10 : 0}px ${d === rangeEnd ? 10 : 0}px ${d === rangeStart ? 10 : 0}px` : 0,
                }}>
                  <button
                    type="button" disabled={!ok} aria-label={new Date(`${d}T00:00:00`).toLocaleDateString(loc, { day: 'numeric', month: 'long', year: 'numeric' })}
                    aria-pressed={sel} data-day={d}
                    onClick={() => pick(d)} onMouseEnter={() => ok && setFocusDay(d)}
                    style={{
                      width: '100%', height: 36, borderRadius: 10, fontSize: 14.5, fontVariantNumeric: 'tabular-nums',
                      fontWeight: sel || isToday || edge ? 800 : 500,
                      color: sel ? '#fff' : !ok ? C.border : !inMonth ? C.faint : edge || isToday ? C.maroon : C.text,
                      background: sel ? C.brandBg : focused && ok ? C.cardAlt : 'transparent',
                      border: `1px solid ${isToday && !sel ? C.maroon : 'transparent'}`,
                      cursor: ok ? 'pointer' : 'not-allowed', opacity: !ok ? 0.55 : 1,
                    }}
                  >
                    {day}
                  </button>
                </div>
              )
            })}
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, paddingTop: 10, borderTop: `1px solid ${C.border}` }}>
            <span style={{ fontSize: 12.5, color: C.faint }}>{hi ? 'तारीख़ चुनें' : 'Pick a date'}</span>
            <button type="button" disabled={!allowed(today)} onClick={() => pick(today)}
              style={{ padding: '6px 14px', borderRadius: 9, fontSize: 14, fontWeight: 700, background: C.maroonSoft, color: C.maroon, border: 'none', cursor: 'pointer' }}>
              {hi ? 'आज' : 'Today'}
            </button>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
