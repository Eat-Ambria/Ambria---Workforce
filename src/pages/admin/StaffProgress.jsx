import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useColors } from '../../context/ThemeContext'
import { useT, useLang } from '../../context/LangContext'
import {
  TASK_STATUS, DEPARTMENTS, DEPARTMENT_MAP, deptName, personName, isDueToday, taskFrequency,
  frequencyLabel, FREQUENCY_MAP, PROPERTIES, propName,
} from '../../constants/org'
import { Card, ProgressBar, Loader, EmptyState, Button, CountPill } from '../../components/common/UI'
import Icon from '../../components/common/Icon'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { todayISO } from '../../lib/time'
import { loadAbsentOn, markAbsent, clearAbsent } from '../../lib/absences'

// Where the day stands, person by person.
//
// The task list answers "what is outstanding"; it cannot answer "is Ramu nearly
// done, or has he not started". That is a different shape of question — a count
// per person against their own total — and it belongs on the same screen,
// because the answer usually decides what the admin does next.
//
// The denominator is TODAY'S work, not the whole roster. A gardener with 33 jobs
// in the roster has 8 today; scoring him out of 33 would say he is failing every
// single day.
// `onOpenTask` is what replaced the card list below this table: a job is still
// one tap away, just from inside the person it belongs to.
export default function StaffProgress({ user, members, propFilter, deptFilter, memberFilter, catFilter = 'all', prioFilter = 'all', onOpenTask }) {
  const C = useColors()
  const t = useT()
  const { lang } = useLang()
  // Same breakpoint AdminTasks gates its cards on, so the two halves of this
  // screen change shape together rather than one at a time.
  const wide = useMediaQuery('(min-width: 900px)')

  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [openId, setOpenId] = useState(null)
  // Who is out today. Ids only — the names and counts come from the task rows,
  // the same place every other name on this board comes from.
  const [absentIds, setAbsentIds] = useState(() => new Set())
  const [absentBusy, setAbsentBusy] = useState(null)
  const today = todayISO()

  const load = useCallback(async () => {
    const absents = await loadAbsentOn(today)
    setAbsentIds(new Set(absents.map((a) => a.user_id)))
    let q = supabase
      .from('tasks')
      .select('id, title, title_hi, category, week_day, week_days, skip_sunday, month_week, time_block, status, assigned_to, assignee_name, property, department')
      .limit(2000)
    if (propFilter !== 'all') q = q.eq('property', propFilter)
    if (deptFilter !== 'all') q = q.eq('department', deptFilter)
    // every filter above this table narrows it — otherwise the header says
    // "12 / 40" while the filters claim you are looking at one department
    if (catFilter !== 'all') q = q.eq('category', catFilter)
    if (prioFilter !== 'all') q = q.eq('priority', prioFilter)
    const { data } = await q
    setRows(data || [])
    setLoading(false)
  }, [propFilter, deptFilter, catFilter, prioFilter, today])

  // Recorded, then reload — the person's whole row moves between the two lists
  // and the header totals change with it, so half of this screen is now wrong
  // until the data comes back.
  const setAbsent = useCallback(async (id, out) => {
    setAbsentBusy(id)
    if (out) await markAbsent(id, today, { by: user?.id })
    else await clearAbsent(id, today)
    await load()
    setAbsentBusy(null)
  }, [today, user, load])

  useEffect(() => { load() }, [load])

  // refresh with the rest of the page — a progress bar that lags is worse than none
  useEffect(() => {
    const id = setInterval(load, 30000)
    const onFocus = () => load()
    window.addEventListener('focus', onFocus)
    return () => { clearInterval(id); window.removeEventListener('focus', onFocus) }
  }, [load])

  const { people, benched, totals } = useMemo(() => {
    // Only work that has somebody's name on it. This board answers "how far
    // along is each person today", and a job nobody holds has no answer to give
    // — it is not a slow start, it is an empty slot.
    //
    // It used to be listed here, in a block of its own under the names. That
    // came off: the Roster says the same thing per job, in the place where it
    // can be acted on, and thirty-nine jobs restated under a progress table
    // buried the thing the table is for. Counted out of the totals as well, so
    // the header still adds up to the rows below it.
    const due = rows.filter((r) => isDueToday(r) && r.assigned_to)
    const by = new Map()
    const sum = { total: 0, done: 0, doing: 0, todo: 0 }

    due.forEach((r) => {
      const key = r.assigned_to
      if (!by.has(key)) {
        // `members` is the ACTIVE staff. Not finding the assignee there means
        // the account has been switched off while its roster work stayed on it —
        // the tasks are still served every morning and nobody can open them,
        // because that login no longer works.
        //
        // Worth saying out loud on the row. Two accounts have been created for
        // the same person before, one later deactivated, and the board then
        // showed the name twice with nothing to tell them apart: same name, same
        // team, two different sets of numbers.
        const member = members.find((m) => m.id === r.assigned_to)
        by.set(key, {
          id: key,
          // The live user first, so a rename shows here; the name stored on the
          // task next, for somebody no longer on the list; the id last, which is
          // ugly but is never a blank row.
          name: personName(member || {}, lang) || r.assignee_name || r.assigned_to,
          inactive: !member,
          department: r.department,
          total: 0, done: 0, doing: 0, todo: 0, tasks: [],
        })
      }
      const p = by.get(key)
      p.tasks.push(r)
      p.total += 1
      if (r.status === TASK_STATUS.COMPLETED) p.done += 1
      else if (r.status === TASK_STATUS.IN_PROGRESS) p.doing += 1
      else p.todo += 1

      // Out today: the row is still built, because the strip above the names
      // has to say how much was set aside and offer the way back. It is the
      // TOTALS it stays out of — scoring somebody out of work they were not
      // here to do is the whole reason this exists.
      if (absentIds.has(key)) return
      sum.total += 1
      if (r.status === TASK_STATUS.COMPLETED) sum.done += 1
      else if (r.status === TASK_STATUS.IN_PROGRESS) sum.doing += 1
      else sum.todo += 1
    })

    // Department first, then who is furthest behind inside it.
    //
    // The list used to be one flat run ordered only by how far behind somebody
    // was, so Security, Housekeeping and Horticulture were interleaved and the
    // reader had to check the small grey line under each name to know whose team
    // they were reading. Grouped, the teams read as blocks.
    //
    // The order is DEPARTMENTS' own — Admin, Horticulture, Housekeeping,
    // Security, Kitchen, then the trades — rather than a second list here that
    // would drift from it. Admin comes first because it already does there.
    //
    // Furthest-behind is not lost, only scoped: it still decides the order
    // WITHIN a team, which is the comparison that means something. Two people on
    // different teams with different job counts were never really ranked against
    // each other anyway.
    //
    // A department filter makes this a no-op — everyone left is in one team — so
    // it needs no condition of its own.
    const deptRank = (code) => {
      const i = DEPARTMENTS.findIndex((d) => d.code === code)
      return i === -1 ? DEPARTMENTS.length : i   // retired or blank codes last
    }

    const list = [...by.values()].sort((a, b) => {
      const ad = deptRank(a.department)
      const bd = deptRank(b.department)
      if (ad !== bd) return ad - bd                                     // Admin, then the rest
      const ap = a.total ? a.done / a.total : 0
      const bp = b.total ? b.done / b.total : 0
      if (ap !== bp) return ap - bp                                     // furthest behind first
      return a.name.localeCompare(b.name)
    })
    const mine = (l) => (memberFilter === 'all' ? l : l.filter((p) => p.id === memberFilter))
    return {
      people: mine(list.filter((p) => !absentIds.has(p.id))),
      // Not a list of tasks — a list of people, with a number. The work itself
      // stays hidden, which is what was asked for; that it was set aside does
      // not, because a day of jobs quietly vanishing off the board is how you
      // find out in a week that nobody watered anything.
      benched: mine(list.filter((p) => absentIds.has(p.id))),
      totals: sum,
    }
  }, [rows, members, lang, memberFilter, absentIds])

  // This table IS the page now — silently rendering nothing when a filter
  // matches no work would look like a broken screen, not an empty one.
  if (loading) return <Loader label={t.loading} />
  // Everyone being out is not an empty screen: the strip is the answer to "why
  // is there nothing here", and without it there would be no way back either.
  if (totals.total === 0 && benched.length === 0) {
    return (
      <Card style={{ marginBottom: 14 }}>
        <EmptyState icon={null} title={t.noData} />
      </Card>
    )
  }

  const pct = (n, of) => (of ? Math.round((n / of) * 100) : 0)
  const donePct = pct(totals.done, totals.total)

  return (
    <Card style={{ padding: 0, overflow: 'hidden', marginBottom: 14 }}>
      {/* the day in one line, before any names */}
      <div style={{ padding: '16px 16px 15px', background: C.cardAlt, borderBottom: `2px solid ${C.borderStrong}` }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 11 }}>
          <span style={{ fontSize: 13, fontWeight: 800, letterSpacing: '0.09em', textTransform: 'uppercase', color: C.maroon }}>
            {t.todayProgress}
          </span>
          <span style={{ fontSize: 15.5, color: C.tl, fontVariantNumeric: 'tabular-nums' }}>
            <b style={{ color: donePct === 100 ? C.green : C.maroon, fontSize: 20 }}>{totals.done}</b>
            {' / '}{totals.total}{'  ·  '}{donePct}%
          </span>
        </div>
        <ProgressBar value={donePct} tone={donePct === 100 ? C.green : C.maroon} height={9} />
        <div style={{ display: 'flex', gap: 9, flexWrap: 'wrap', marginTop: 12 }}>
          <Tally size="lg" state="done"  label={t.completed}  n={totals.done} />
          <Tally size="lg" state="doing" label={t.inProgress} n={totals.doing} />
          <Tally size="lg" state="todo"  label={t.pending}    n={totals.todo} />
        </div>
      </div>

      {/* Who is out, and how much went with them.
          One line each, no task list: the work is hidden, the fact that it was
          set aside is not. It is also the only way back — an absent person has
          no row among the names to undo it from. */}
      {benched.length > 0 && (
        <div style={{ padding: '11px 16px 12px', background: C.yBg, borderBottom: `1px solid ${C.border}` }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 8 }}>
            <Icon name="user" size={14} color={C.tl} />
            <span style={{ fontSize: 13, fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: C.tl }}>
              {t.absentToday}
            </span>
          </div>
          <div style={{ display: 'grid', gap: 7 }}>
            {benched.map((p) => (
              <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 15.5, fontWeight: 700, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {p.name}
                </span>
                <span style={{ fontSize: 14, color: C.tl, fontVariantNumeric: 'tabular-nums' }}>
                  {p.total} {t.jobsSetAside}
                </span>
                <Button
                  variant="ghost"
                  disabled={absentBusy === p.id}
                  onClick={() => setAbsent(p.id, false)}
                  style={{ marginLeft: 'auto', minHeight: 40, padding: '6px 14px', fontSize: 14.5 }}
                >
                  {t.markPresent}
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* one row per person — tap to see exactly which jobs */}
      {people.map((p, i) => {
        const open = openId === p.id
        const dp = pct(p.done, p.total)
        const tone = dp === 100 ? C.green : C.maroon
        // A band at the top of each team. The rows were already grouped by the
        // sort, but the only thing naming the team was the small grey line under
        // each person — so the grouping was there and had to be worked out.
        //
        const prev = people[i - 1]
        const groupKey = p.department || '_blank'
        const prevKey = !prev ? null : (prev.department || '_blank')
        const newGroup = groupKey !== prevKey
        const dept = DEPARTMENT_MAP[p.department]
        return (
          <div key={p.id}>
            {newGroup && (
              <div style={{
                display: 'flex', alignItems: 'center', gap: 8,
                padding: '8px 16px 7px',
                background: C.cardAlt,
                borderTop: `1px solid ${C.borderStrong}`,
                borderBottom: `1px solid ${C.border}`,
              }}>
                {/* A filled chip in the department's own colour, white text on
                    it. This was `ink` as plain text, which is MEASURED wrong in
                    dark: ink is chosen to read on a PALE TINT of itself, and on
                    the dark cardAlt every department fell under 4.5:1 — Admin
                    1.54, Horticulture 2.20, Carpenter 1.07, which is invisible.
                    White on `color` clears 4.5 for all nine in both themes (5.02
                    at worst, Horticulture), and org.js says that is what `color`
                    is for. The chip also carries the dot's job, so the separate
                    dot is gone. */}
                <span style={{
                  display: 'inline-flex', alignItems: 'center',
                  padding: '3px 9px', borderRadius: 6,
                  fontSize: 12.5, fontWeight: 800, letterSpacing: '0.07em',
                  textTransform: 'uppercase', whiteSpace: 'nowrap',
                  color: '#fff', background: dept?.color || C.tl,
                }}>
                  {deptName(p.department, lang)}
                </span>
                {/* how many people are in this team today, so a one-person team
                    is visibly a one-person team */}
                <span style={{ fontSize: 11.5, fontWeight: 700, color: C.faint, fontVariantNumeric: 'tabular-nums' }}>
                  {people.filter((x) => (x.department || '_blank') === groupKey).length}
                </span>
              </div>
            )}
          <div style={{ borderTop: newGroup ? 'none' : `1px solid ${C.border}` }}>
            <div
              role="button"
              tabIndex={0}
              onClick={() => setOpenId(open ? null : p.id)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenId(open ? null : p.id) } }}
              aria-expanded={open}
              style={{
                width: '100%', textAlign: 'left',
                background: open ? C.cardAlt : 'transparent', padding: '13px 16px 14px', cursor: 'pointer',
              }}
            >
              {/* who, and how far along — the line an admin scans down */}
              <div style={{ display: 'flex', alignItems: 'center', gap: wide ? 14 : 10 }}>
                <span style={{ minWidth: 0, flex: 1 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {p.department && (
                      <span style={{ width: 8, height: 8, borderRadius: '50%', flexShrink: 0, background: DEPARTMENT_MAP[p.department]?.color || C.tl }} />
                    )}
                    <span style={{ fontSize: 16, fontWeight: 700, color: p.inactive ? C.tl : C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {p.name}
                    </span>
                    {/* Their login is closed but the work is still on them, so
                        the row has to stay — it is real outstanding work. The
                        chip is what stops it reading as a second live person. */}
                    {p.inactive && (
                      <span style={{
                        fontSize: 11.5, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase',
                        color: C.red, background: C.rBg, border: `1px solid ${C.red}33`,
                        borderRadius: 999, padding: '1px 7px', whiteSpace: 'nowrap', flexShrink: 0,
                      }}>
                        {t.inactive}
                      </span>
                    )}
                  </span>
                  {/* No department line under the name: the team band above
                      the group already says it, once, for everyone in it. */}
                </span>

                {/* Wide: the three counts and the bar move up onto the name line,
                    so one person is one row and a screen of them is scannable.
                    Narrow keeps them stacked underneath, which is the only way
                    they fit. */}
                {wide && (
                  <>
                    <span style={{ display: 'flex', gap: 7, flexShrink: 0 }}>
                      <CountPill icon="check" n={p.done}  tone="green" />
                      <CountPill icon="clock" n={p.doing} tone="yellow" />
                      <CountPill icon="inbox" n={p.todo}  tone="tl" />
                    </span>
                    <span style={{ flex: '1 1 120px', minWidth: 80 }}>
                      <StackedBar C={C} done={p.done} doing={p.doing} todo={p.todo} total={p.total} />
                    </span>
                  </>
                )}

                <span style={{ fontSize: 16, fontWeight: 800, color: tone, fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
                  {p.done}/{p.total}
                </span>
                <Icon name="chevronRight" size={16} color={C.faint} style={{ flexShrink: 0, transform: open ? 'rotate(90deg)' : 'none' }} />
              </div>

              {!wide && (
                <>
                  {/* Bar and its three counts on one line. The words are in the
                      summary at the top, against the same three icons — said
                      again under every name they were a line of repetition each. */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 10 }}>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <StackedBar C={C} done={p.done} doing={p.doing} todo={p.todo} total={p.total} />
                    </span>
                    <span style={{ display: 'flex', gap: 11, flexShrink: 0 }}>
                      <Leg state="done"  label={t.completed}  n={p.done} compact />
                      <Leg state="doing" label={t.inProgress} n={p.doing} compact />
                      <Leg state="todo"  label={t.pending}    n={p.todo} compact />
                    </span>
                  </div>
                </>
              )}
            </div>

            {open && (
              <div style={{ padding: '2px 16px 14px', display: 'grid', gap: 14 }}>
                {/* Not on the scan row. Marking somebody absent takes their
                    whole day off the board, so it belongs one tap in — behind
                    the same tap the admin already makes when a 0/7 makes them
                    ask what is going on. */}
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
                  padding: '9px 11px', borderRadius: 10,
                  background: C.bg, border: `1px solid ${C.border}`,
                }}>
                  <span style={{ fontSize: 13.5, color: C.tl, flex: 1, minWidth: 150, lineHeight: 1.45 }}>
                    {t.absentNote}
                  </span>
                  <Button
                    variant="ghost"
                    disabled={absentBusy === p.id}
                    onClick={() => setAbsent(p.id, true)}
                    style={{ minHeight: 40, padding: '6px 14px', fontSize: 14.5, whiteSpace: 'nowrap' }}
                  >
                    {t.markAbsent}
                  </Button>
                </div>
                {(() => {
                  // Bands with nothing left in them go too — a WEEKLY heading
                  // over no jobs reads as a list that failed to load.
                  const shown = groupByBand(p.tasks)
                    .map(({ band, tasks }) => ({ band, jobs: jobsStillShown(tasks) }))
                    .filter(({ jobs }) => jobs.length > 0)
                  if (shown.length === 0) {
                    return (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14.5, color: C.green, fontWeight: 700 }}>
                        <Icon name="check" size={15} color={C.green} />
                        {lang === 'hi' ? 'आज का सारा काम हो गया' : 'Everything due today is done'}
                      </div>
                    )
                  }
                  return shown.map(({ band, jobs }) => (
                  <div key={band} style={{ display: 'grid', gap: wide ? 0 : 2 }}>
                    <div style={{
                      display: 'flex', alignItems: 'center', gap: 7,
                      fontSize: 12.5, fontWeight: 800, letterSpacing: '0.05em',
                      textTransform: 'uppercase', color: (FREQUENCY_MAP[band] || {}).ink || C.tl,
                      marginBottom: wide ? 4 : 0,
                    }}>
                      {frequencyLabel(band, lang)}
                      {/* what is listed under it, not what the band held */}
                      <span style={{ fontWeight: 700, color: C.faint }}>{jobs.reduce((n, j) => n + j.rows.length, 0)}</span>
                    </div>
                    {jobs.map(({ key, rows }, i) => {
                      // Wide: hairline-separated rows running the full width of
                      // the panel, rather than free-floating lines with a gap.
                      // Eleven daily jobs is a list, and a list reads better
                      // ruled than spaced. The negative margin takes the rules
                      // out to the card's own edges; the first row has none, so
                      // there is no double line under the band heading.
                      const ruled = wide
                        ? {
                          borderTop: i === 0 ? 'none' : `1px solid ${C.border}`,
                          padding: '9px 16px', margin: '0 -16px',
                        }
                        : undefined
                      return (
                        <div key={key} style={ruled}>
                          {rows.length === 1
                            // A grouped line for a job that exists once would be
                            // a heading and one chip where a line already says it.
                            ? <TaskLine C={C} t={t} lang={lang} task={rows[0]} onOpen={onOpenTask} wide={wide} />
                            : <TaskLineGroup C={C} t={t} lang={lang} rows={rows} onOpen={onOpenTask} wide={wide} />}
                        </div>
                      )
                    })}
                  </div>
                  ))
                })()}
              </div>
            )}
          </div>
          </div>
        )
      })}

    </Card>
  )
}

// The three states, as three different WEIGHTS of chip — filled, tinted,
// outlined — each with its own icon. Hue is the last of the three signals here,
// not the only one: green and slate ink are near-identical to a colour-blind eye.
const stateStyles = (C) => ({
  done:  { icon: 'check', bg: C.successBg, ink: '#FFFFFF', border: C.successBg },
  doing: { icon: 'clock', bg: C.yBg, ink: C.yellow, border: `${C.yellow}55` },
  todo:  { icon: 'inbox', bg: 'transparent', ink: C.tl, border: C.borderStrong },
})

// One track, three states, in proportion. A person is behind or not behind at
// a glance, before any number is read.
function StackedBar({ C, done, doing, todo, total }) {
  const seg = (n, bg) => (n > 0 ? { flex: n, background: bg } : null)
  const parts = [
    seg(done, C.successBg),
    // the chip's amber is an ink meant for text; a 9px band of it reads muddy
    seg(doing, C.yellow),
    seg(todo, C.borderStrong),
  ].filter(Boolean)
  if (!total) return null
  // Three hues cannot all clear 3:1 against each other in one light bar — the
  // best possible weakest pair is 1.57:1. So the boundary is not carried by hue:
  // the gap lets the row's own background through as a hard edge between
  // segments, which works whatever the two neighbouring colours are.
  return (
    <div style={{ display: 'flex', height: 9, gap: 3, background: 'transparent' }}>
      {parts.map((st, i) => <div key={i} style={{ ...st, borderRadius: 999 }} />)}
    </div>
  )
}

// The legend under a person's bar. Deliberately NOT the pill used in the
// summary — same information, different object, so the two never blur together.
// `compact` drops the word and keeps it as the tooltip / spoken label.
function Leg({ state, label, n, compact }) {
  const C = useColors()
  const st = stateStyles(C)[state]
  const muted = n === 0
  return (
    // 0.5 rather than 0.45: a muted zero should still be readable, and the same
    // fraction bites harder on light text over a dark ground than the other way.
    <span
      title={compact ? label : undefined}
      aria-label={compact ? `${label}: ${n}` : undefined}
      style={{ display: 'inline-flex', alignItems: 'center', gap: compact ? 4 : 6, opacity: muted ? 0.5 : 1 }}
    >
      <Icon name={st.icon} size={14} color={st.ink === '#FFFFFF' ? st.bg : st.ink} />
      <b style={{ fontSize: 16, fontWeight: 800, color: C.text, fontVariantNumeric: 'tabular-nums' }}>{n}</b>
      {!compact && <span style={{ fontSize: 14, color: C.tl }}>{label}</span>}
    </span>
  )
}

function Tally({ state, label, n, size = 'md' }) {
  const C = useColors()
  const st = stateStyles(C)[state]
  const big = size === 'lg'
  return (
    <span
      style={{
        display: 'inline-flex', alignItems: 'center', gap: big ? 7 : 6,
        padding: big ? '6px 12px' : '4px 9px',
        borderRadius: 999,
        background: st.bg,
        color: st.ink,
        border: '1px solid ' + st.border,
        fontSize: big ? 15 : 14,
        fontWeight: 600,
        lineHeight: 1.2,
        whiteSpace: 'nowrap',
      }}
    >
      <Icon name={st.icon} size={big ? 15 : 13} color={st.ink} />
      <b style={{ fontSize: big ? 16 : 15.5, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{n}</b>
      {label}
    </span>
  )
}

// A person's jobs, split by how often each one runs and kept in the band order
// the rest of the app uses — daily first, the monthly audit last, which is the
// order the work arrives in. Bands nobody has work in are left out.
//
// Within a band, by time. Jobs with no window sort after the timed ones rather
// than to the top, where a blank would push a 6 AM round down the list.
const BANDS = ['daily', 'dailyMS', 'alternate', 'alternateMS', 'weekly', 'sunday', 'monthly']

// Weekly and monthly work leaves the list the moment it is done.
//
// A daily round done at nine is back tomorrow, so seeing it ticked for the rest
// of the day is the record of today. A weekly deep-clean done on Wednesday is
// not back until next Wednesday, and a monthly job not until next month — left
// on the list, ticked, it sat there for days as clutter between the jobs still
// to do. Hidden from the LIST only: the person's "4/7" and the header totals
// still count it, because it was done and the score has to say so.
//
// Category, not taskFrequency, so Sunday-only work (weekly with day 7) goes the
// same way as any other weekly job.
const leavesWhenDone = (task) => task?.category === 'weekly' || task?.category === 'monthly'

// A job — one title, grouped across venues — is gone once EVERY venue of it is
// done. Half-done, it stays, with the ticked venues still ticked, because
// "2 of 3 venues" is the useful thing to see about it.
export function jobsStillShown(tasks) {
  return groupByJob(tasks).filter(({ rows, finished }) => !(leavesWhenDone(rows[0]) && finished))
}

function groupByBand(tasks) {
  const by = new Map()
  for (const task of tasks || []) {
    const band = taskFrequency(task)
    if (!by.has(band)) by.set(band, [])
    by.get(band).push(task)
  }
  return BANDS
    .filter((band) => by.has(band))
    .map((band) => ({
      band,
      tasks: by.get(band).sort((a, b) => (a.time_block || 'zz').localeCompare(b.time_block || 'zz')),
    }))
}

// The same job at several venues is one job. Vipul's fourteen lines are six
// pieces of work: two of them exist at all five venues, and the list repeated
// each one five times with only the venue differing — which the line did not
// even show, so the five reads as the same row printed five times.
//
// Keyed on title and time window. Frequency is not in the key because the band
// above already IS the frequency, and property is deliberately out of it —
// that is the thing being collapsed.
//
// PROPERTIES order rather than the order they arrive in, so a venue turning
// green never moves the chips around under the reader.
const propRank = (code) => {
  const i = PROPERTIES.findIndex((p) => p.code === code)
  return i === -1 ? PROPERTIES.length : i
}
// time_block is free text, and not all of it is a time. "As needed" means the
// job has no window — the same thing an empty one means — so the two must key
// alike. They did not, and it split Vicky Arya's "Villa Guest/Booking
// Coordination" into two entries on the same screen: two venues in one, the
// third on its own line, one job appearing twice.
//
// A window has digits in it. Every one of the twenty in this database does, and
// "As needed" is the only value that does not.
const windowKey = (tb) => {
  const s = (tb || '').trim().toLowerCase()
  return /\d/.test(s) ? s : ''
}

// Rows of one job gathered by venue, keeping the order they arrived in — which
// groupByJob has already sorted into property order.
function byVenue(rows) {
  const by = new Map()
  for (const task of rows) {
    if (!by.has(task.property)) by.set(task.property, [])
    by.get(task.property).push(task)
  }
  return [...by.entries()].map(([property, tasks]) => ({ property, tasks }))
}

function groupByJob(tasks) {
  const by = new Map()
  const order = []
  for (const task of tasks || []) {
    const key = `${(task.title || '').trim().toLowerCase()}|${windowKey(task.time_block)}`
    if (!by.has(key)) { by.set(key, []); order.push(key) }
    by.get(key).push(task)
  }
  return order
    .map((key, seq) => {
      const rows = by.get(key).sort((a, b) => propRank(a.property) - propRank(b.property))
      return {
        key,
        rows,
        // A group is finished only when every venue is. A 3/5 still has work in
        // it and belongs with the work.
        finished: rows.every((r) => r.status === TASK_STATUS.COMPLETED),
        seq,
      }
    })
    // Done at the bottom. What is left is what the reader is here for, and a
    // struck-through line in the middle of the list is something the eye has to
    // step over on the way to the next real one.
    //
    // `seq` breaks the tie, so within each half the band's existing sort by time
    // survives — a group holds the position of its first member.
    .sort((a, b) => (Number(a.finished) - Number(b.finished)) || (a.seq - b.seq))
}

const timeOf = (rows) => (rows.find((r) => (r.time_block || '').trim()) || {}).time_block || ''

// One job, several venues: the title and its time stated once, then a chip per
// venue carrying that venue's own state and its own way in.
function TaskLineGroup({ C, t, lang, rows, onOpen, wide }) {
  const first = rows[0]
  const done = rows.filter((r) => r.status === TASK_STATUS.COMPLETED).length
  const doing = rows.some((r) => r.status === TASK_STATUS.IN_PROGRESS)
  const allDone = done === rows.length
  const tone = allDone ? C.green : doing ? C.yellow : C.tl

  return (
    // Narrow: the same vertical room a single line's tap padding gives it, so
    // the two kinds of line sit on one rhythm down the list.
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 15.5, lineHeight: 1.45, padding: wide ? 0 : '8px 0' }}>
      {/* The same three icons a single line uses, read across the set: every
          venue done, someone mid-job, or nothing started. */}
      <span style={{ marginTop: 1, flexShrink: 0 }}>
        <Icon name={allDone ? 'check' : doing ? 'clock' : 'inbox'} size={16} color={tone} />
      </span>

      <span style={{ minWidth: 0, flex: 1 }}>
        <span style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ color: allDone ? C.tl : C.text, textDecoration: allDone ? 'line-through' : 'none' }}>
            {lang === 'hi' && first.title_hi ? first.title_hi : first.title}
          </span>
          {/* How far through the set, before reading which venues. */}
          <span style={{
            fontSize: 13.5, fontWeight: 800, whiteSpace: 'nowrap',
            color: allDone ? C.green : C.tl, fontVariantNumeric: 'tabular-nums',
          }}>
            {done}/{rows.length}
          </span>
        </span>

        {/* Not first.time_block: the rows are ordered by venue, so the first one
            may be the one with no window while another says "As needed" — which
            is worth keeping rather than dropping because of chip order. Two
            different real windows cannot be here; that would be two groups. */}
        {timeOf(rows) && !wide && (
          <span style={{ display: 'block', marginTop: 2, fontSize: 13.5, color: C.tl }}>
            {timeOf(rows)}
          </span>
        )}

        {/* One chip per VENUE, not per row. A row is one job at one venue for
            one PERSON, so somebody carrying the same job at two venues has two
            rows — and the chip says only where. Collapsed by venue so a venue
            holding more than one of their rows still draws once, and the chip
            opens the first of them that is not finished. */}
        <span style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 5 }}>
          {/* Wide: the window rides in front of the chips rather than taking a
              line of its own above them — same reasoning as the single line. */}
          {wide && timeOf(rows) && (
            <span style={{ fontSize: 13.5, color: C.tl, marginRight: 3, whiteSpace: 'nowrap' }}>
              {timeOf(rows)}
            </span>
          )}
          {byVenue(rows).map(({ property, tasks }) => {
            const doneN = tasks.filter((x) => x.status === TASK_STATUS.COMPLETED).length
            const isDone = doneN === tasks.length
            const isDoing = !isDone && tasks.some((x) => x.status === TASK_STATUS.IN_PROGRESS)
            const ink = isDone ? C.green : isDoing ? C.yellow : C.tl
            const task = tasks.find((x) => x.status !== TASK_STATUS.COMPLETED) || tasks[0]
            return (
              <button
                key={property}
                type="button"
                onClick={onOpen ? (e) => { e.stopPropagation(); onOpen(task) } : undefined}
                disabled={!onOpen}
                title={`${propName(property, lang)} · ${doneN}/${tasks.length} · ${isDone ? t.completed : isDoing ? t.inProgress : t.pending}`}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 5,
                  // a phone taps these; a mouse does not need the height
                  ...(wide ? { padding: '3px 9px 3px 5px' } : { padding: '6px 12px 6px 8px', minHeight: 36 }),
                  borderRadius: 999,
                  background: isDone ? `${C.green}14` : 'transparent',
                  border: `1px solid ${isDone ? C.green : isDoing ? `${C.yellow}88` : C.border}`,
                  cursor: onOpen ? 'pointer' : 'default', whiteSpace: 'nowrap',
                }}
              >
                {/* Filled once that venue is done, hollow while it is not —
                    the eye finds the ones that are NOT ticked. */}
                <span style={{
                  width: 14, height: 14, borderRadius: '50%', flexShrink: 0,
                  display: 'grid', placeItems: 'center',
                  background: isDone ? C.green : 'transparent',
                  border: `1.5px solid ${isDone ? C.green : isDoing ? C.yellow : C.borderStrong}`,
                }}>
                  {isDone && <Icon name="check" size={9} color="#fff" />}
                </span>
                <span style={{ fontSize: 13.5, fontWeight: 700, color: ink }}>
                  {propName(property, lang)}
                </span>
              </button>
            )
          })}
        </span>
      </span>
      {/* The chips are the way in — each opens its own venue — but without this
          a ruled row sitting between two rows that HAVE a chevron reads as the
          one you cannot open. It opens the first venue still outstanding, which
          is what the row is about. */}
      {onOpen && wide && (
        <Icon name="chevronRight" size={15} color={C.faint} style={{ flexShrink: 0, marginTop: 2 }} />
      )}
    </div>
  )
}

// One job, and whether it is done. A tick beats the word "completed" repeated
// down a list — the eye finds the ones that are NOT ticked.
function TaskLine({ C, t, lang, task, onOpen, wide }) {
  const done = task.status === TASK_STATUS.COMPLETED
  const doing = task.status === TASK_STATUS.IN_PROGRESS
  const tone = done ? C.green : doing ? C.yellow : C.tl
  return (
    <div
      role={onOpen ? 'button' : undefined}
      tabIndex={onOpen ? 0 : undefined}
      onClick={onOpen ? () => onOpen(task) : undefined}
      onKeyDown={onOpen ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(task) } } : undefined}
      style={{
        display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 15.5, lineHeight: 1.45,
        cursor: onOpen ? 'pointer' : 'default',
        // a real tap target on a phone, without a border round every line. On
        // wide the ruled wrapper around this row already provides it, so adding
        // it here would pad the row twice.
        // 9px top and bottom: a 40px line, the minimum a thumb hits reliably
        padding: onOpen && !wide ? '9px 8px' : 0,
        margin: onOpen && !wide ? '0 -8px' : 0,
        borderRadius: 8,
        textAlign: 'left',
      }}
    >
      <span style={{ marginTop: 1, flexShrink: 0 }}>
        <Icon name={done ? 'check' : doing ? 'clock' : 'inbox'} size={16} color={tone} />
      </span>
      <span style={{ minWidth: 0 }}>
        <span style={{ color: done ? C.tl : C.text, textDecoration: done ? 'line-through' : 'none' }}>
          {lang === 'hi' && task.title_hi ? task.title_hi : task.title}
        </span>
        {/* No frequency here any more — the heading above the group says it,
            and repeating it on every line was the only thing on most of them. */}
        {/* Wide: on the same line as the job, greyed. A window is a detail OF
            the job — given its own line it read as a second fact, and a list of
            eleven of them was twenty-two lines. Narrow keeps it underneath,
            where there is no room to sit beside a wrapping title. */}
        {(task.time_block || doing) && (
          <span style={wide
            ? { marginLeft: 9, fontSize: 13.5, color: C.tl, whiteSpace: 'nowrap' }
            : { display: 'flex', gap: 9, flexWrap: 'wrap', marginTop: 2, fontSize: 13.5, color: C.tl }}>
            {task.time_block && <span>{task.time_block}</span>}
            {doing && <span style={{ color: C.yellow, fontWeight: 700, marginLeft: wide ? 9 : 0 }}>{t.inProgress}</span>}
          </span>
        )}
      </span>
      {onOpen && (
        <Icon name="chevronRight" size={15} color={C.faint} style={{ marginLeft: 'auto', flexShrink: 0, marginTop: 2 }} />
      )}
    </div>
  )
}
