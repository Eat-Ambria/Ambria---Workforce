import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { esc, openPrintable } from '../../lib/printable'

import { supabase } from '../../lib/supabase'
import { loadAbsences, absenceKey } from '../../lib/absences'
import { todayISO, fmtDate } from '../../lib/time'
import { statusColors } from '../../constants/status'
import { useColors, useTheme } from '../../context/ThemeContext'
import { useT, useLang } from '../../context/LangContext'
import {
  MEASURED_ROLES, roleTag, expectedOccurrences, isAdminRole, canSeeAllProperties, scopedDepartment, DEPARTMENTS,
  PROPERTY_MAP, propName, PROPERTIES, DEPARTMENT_MAP, deptName, personName, TASK_STATUS,
  FREQUENCY_MAP, frequencyLabel, taskFrequency,
} from '../../constants/org'
import { Card, Loader, EmptyState, Button, SectionTitle, inputStyle, filterStyle, FilterField, Avatar } from '../../components/common/UI'
import Modal from '../../components/common/Modal'
import Icon from '../../components/common/Icon'
import { pct, avgOf, sumBy, rateTone } from './analyticsUtils'
import {
  AreaCard, Block, DayReport, DueDoneChart, MetricGuide, Panel, PeopleBars, PersonDayGrid, RateBars, RateColumns, ScoreCard, StatTile,
} from './AnalyticsParts'
import MissedWork, { MissedByFrequency } from './MissedWork'

// Missed work's own colour, matching the overdue accent the dashboard and the
// task board already use for the same idea.
const TR_ORANGE = '#EA580C'

// Below this many scores, an average rating says more about who happened to be
// rated than about the work. Three ratings move a whole point when a fourth
// arrives, and a number that unstable should not be printed as a fact.
const MIN_RATINGS = 5

// What makes a job that job, to a completion record. The roster also keys on
// area and time_block; task_completions carries neither, so two jobs differing
// only in those merge here. Losing that distinction costs far less than losing
// the history of every row that has ever been rewritten.
// Identity of a job FOR ONE PERSON. The assignee belongs in the key: twenty jobs
// on this roster are held by two or three people at the same venue, and without it
// every holder claimed the same completion dates — 48 occurrences credited against
// 42 that existed, and whoever actually did the work, all of them got the credit.
//
// Still not the row id: rows are deleted and rewritten in bulk when the roster is
// cleaned, and history pointing at a dead id would read as work that never
// happened. task_completions carries assigned_to, so both sides can key on it.
const jobKey = (r) => [r.assigned_to, r.property, r.department, r.category, (r.title || '').trim()].join('|')

// --- period windows ----------------------------------------------------------
// All windows are half-open [from, to) in local time, converted to ISO for the
// query. "Week" starts Monday, matching how the weekly task reset works.
// The calendar day an instant falls on HERE. toISOString() answers that in UTC,
// and IST is far enough ahead that midnight local is the previous day there — which
// is exactly how every period on this page came to start a day early.
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

function periodRange(key, custom) {
  const now = new Date()
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
  let from
  let to = startOfDay(now)
  to.setDate(to.getDate() + 1) // through the end of today

  // Chosen dates. Parsed by parts, not by passing the string to Date(), which
  // reads 'YYYY-MM-DD' as UTC and can shift the day. `to` is exclusive, so one
  // day means from that date to the next — which is how a single day is picked.
  if (key === 'custom') {
    const parse = (iso) => {
      const [y, m, d] = String(iso || '').split('-').map(Number)
      return y ? new Date(y, m - 1, d) : null
    }
    const a = parse(custom?.from)
    const b = parse(custom?.to) || a
    if (a && b) {
      const end = new Date(b)
      end.setDate(end.getDate() + 1)
      return { from: a.toISOString(), to: end.toISOString() }
    }
    // incomplete dates: fall back to today rather than querying all of time
    from = startOfDay(now)
    return { from: from.toISOString(), to: to.toISOString() }
  }

  if (key === 'week') {
    from = startOfDay(now)
    from.setDate(from.getDate() - ((now.getDay() + 6) % 7)) // back to Monday
  } else if (key === 'month') {
    from = new Date(now.getFullYear(), now.getMonth(), 1)
  } else if (key === 'last_month') {
    from = new Date(now.getFullYear(), now.getMonth() - 1, 1)
    to = new Date(now.getFullYear(), now.getMonth(), 1)
  } else if (key === 'today') {
    from = startOfDay(now)
  } else { // 'quarter' — the last 90 days
    from = startOfDay(now)
    from.setDate(from.getDate() - 89)
  }
  return { from: from.toISOString(), to: to.toISOString() }
}

// The same-length window immediately before the selected one, so every figure
// can be read as "better or worse than last time".
function previousRange({ from, to }) {
  const a = new Date(from).getTime()
  const b = new Date(to).getTime()
  return { from: new Date(a - (b - a)).toISOString(), to: from }
}

// The super admin's own PICK is exact: choosing Exotica shows people whose
// property IS Exotica — not the all-property admins who merely oversee it.
function inViewScope(row, scope) {
  if (scope.property && row.property !== scope.property) return false
  if (scope.department && row.department !== scope.department) return false
  return true
}

// The venue report, built from the same values the page renders — so a printed
// sheet can never disagree with the screen it came from.
function printReport({ lang, scopeLabel, periodLabel, totals, dayRows, staffRows }) {
  const hi = lang === 'hi'
  const pctOf = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—')

  const kpis = [
    [hi ? 'जो आना था, हुआ' : 'Of work that was due', totals.due ? `${totals.doneRate}%` : '—',
      totals.due ? `${totals.kept} / ${totals.due}` : ''],
    [hi ? 'समय पर' : 'On time', totals.completed ? `${totals.onTimeRate}%` : '—', ''],
    [hi ? 'टास्क पूरे' : 'Tasks completed', totals.completed, ''],
    [hi ? 'मरम्मत बंद' : 'Repairs closed', totals.repairs, ''],
    [hi ? 'अभी बाकी' : 'Open now', totals.openNow, ''],
    [hi ? 'अभी ओवरड्यू' : 'Overdue now', totals.overdueNow, ''],
  ].map(([l, v, sub2]) => `<div class="kpi"><b>${esc(v)}</b><span>${esc(l)}${sub2 ? ` · ${esc(sub2)}` : ''}</span></div>`).join('')

  const dayTable = dayRows.length ? `
    <h2>${hi ? 'दिन-ब-दिन' : 'Day by day'}</h2>
    <table>
      <thead><tr>
        <th>${hi ? 'दिन' : 'Day'}</th>
        <th class="num">${hi ? 'होने चाहिए थे' : 'Due'}</th>
        <th class="num">${hi ? 'हुए' : 'Done'}</th>
        <th class="num">${hi ? 'नहीं हुए' : 'Not done'}</th>
        <th class="num">${hi ? 'कितना' : 'Share'}</th>
      </tr></thead>
      <tbody>${dayRows.map((r) => `<tr>
        <td>${esc(r.day)}</td>
        <td class="num">${esc(r.due || '—')}</td>
        <td class="num">${esc(r.total)}</td>
        <td class="num">${r.open ? '—' : `<span class="${r.missed ? 'miss' : ''}">${esc(r.missed || 0)}</span>`}</td>
        <td class="num">${r.open ? '—' : esc(pctOf(r.total, r.due))}</td>
      </tr>`).join('')}</tbody>
    </table>
    <p class="note">${hi
      ? 'आज का दिन नहीं आँका जाता — हिसाब दिन ख़त्म होने पर लगता है।'
      : 'Today is not scored — a day can only be judged once it is over.'}</p>` : ''

  const staffTable = staffRows.length ? `
    <h2>${hi ? 'हर व्यक्ति का काम' : "Each person's work"}</h2>
    <table>
      <thead><tr>
        <th>${hi ? 'नाम' : 'Name'}</th><th>${hi ? 'जगह' : 'Venue'}</th>
        <th class="num">${hi ? 'हुए' : 'Done'}</th>
        <th class="num">${hi ? 'समय पर' : 'On time'}</th>
        <th class="num">${hi ? 'बाकी' : 'Open'}</th>
        <th class="num">${hi ? 'ओवरड्यू' : 'Overdue'}</th>
        <th class="num">${hi ? 'नहीं हुए' : 'Not done'}</th>
        <th class="num">${hi ? 'गैरहाज़िर' : 'Absent'}</th>
      </tr></thead>
      <tbody>${staffRows.map((s) => `<tr>
        <td>${esc(personName(s, lang))}</td>
        <td>${esc(propName(s.property, lang))}${s.department ? ` · ${esc(deptName(s.department, lang))}` : ''}</td>
        <td class="num">${esc(s.completed)}</td>
        <td class="num">${esc(s.completed ? `${s.onTimeRate}%` : '—')}</td>
        <td class="num">${esc(s.openNow)}</td>
        <td class="num">${esc(s.overdueNow)}</td>
        <td class="num"><span class="${s.missed ? 'miss' : ''}">${esc(s.missed)}</span></td>
        <td class="num">${esc(s.absentDays || '—')}</td>
      </tr>`).join('')}</tbody>
    </table>
    <p class="note">${hi
      ? 'बाकी और ओवरड्यू इस वक़्त के आँकड़े हैं, अवधि के नहीं।'
      : 'Open and Overdue are live figures, not period ones.'}</p>` : ''

  return openPrintable({
    title: 'Ambria Analytics',
    heading: hi ? 'विश्लेषण' : 'Analytics',
    subtitle: `${periodLabel} · ${scopeLabel}`,
    body: `<div class="kpis">${kpis}</div>${dayTable}${staffTable}`,
  })
}

// One person's report — the sheet that actually gets printed and handed over.
function printPerson({ lang, person, periodLabel, jobs, perDay }) {
  const hi = lang === 'hi'
  const due = jobs.reduce((n, r) => n + r.expected, 0)
  const done = jobs.reduce((n, r) => n + r.done, 0)

  const kpis = [
    [hi ? 'काम सौंपे' : 'Jobs assigned', jobs.length],
    [hi ? 'होने चाहिए थे' : 'Should have happened', due],
    [hi ? 'हुए' : 'Actually done', done],
    [hi ? 'नहीं हुए' : 'Not done', Math.max(0, due - done)],
    [hi ? 'अभी बाकी' : 'Open right now', person.openNow || 0],
    [hi ? 'अभी ओवरड्यू' : 'Overdue right now', person.overdueNow || 0],
  ].map(([l, v]) => `<div class="kpi"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join('')

  const dayTable = perDay.length ? `
    <h2>${hi ? 'दिन के हिसाब से' : 'By day'}</h2>
    <table>
      <thead><tr><th>${hi ? 'दिन' : 'Day'}</th>
        <th class="num">${hi ? 'होने चाहिए थे' : 'Due'}</th>
        <th class="num">${hi ? 'हुए' : 'Done'}</th>
        <th class="num">${hi ? 'बचे' : 'Left'}</th></tr></thead>
      <tbody>${perDay.map((d) => `<tr>
        <td>${esc(d.day)}${d.absent ? ` — ${esc(hi ? 'गैरहाज़िर' : 'absent')}` : ''}</td>
        <td class="num">${esc(d.absent ? '—' : (d.due || '—'))}</td>
        <td class="num">${esc(d.done)}</td>
        <td class="num"><span class="${!d.absent && d.due - d.done > 0 ? 'miss' : ''}">${esc(d.absent ? '—' : Math.max(0, d.due - d.done))}</span></td>
      </tr>`).join('')}</tbody>
    </table>` : ''

  const jobTable = jobs.length ? `
    <h2>${hi ? 'काम' : 'Jobs'}</h2>
    <table>
      <thead><tr><th>${hi ? 'काम' : 'Job'}</th><th>${hi ? 'कितनी बार' : 'Frequency'}</th>
        <th>${hi ? 'जगह' : 'Venue'}</th>
        <th class="num">${hi ? 'हुए / आना था' : 'Done / due'}</th></tr></thead>
      <tbody>${jobs.map(({ task, expected, done: d, missed }) => `<tr>
        <td>${esc(hi && task.title_hi ? task.title_hi : task.title)}</td>
        <td>${esc(frequencyLabel(taskFrequency(task), lang))}</td>
        <td>${esc(propName(task.property, lang))}</td>
        <td class="num"><span class="${missed > 0 ? 'miss' : 'ok'}">${esc(d)} / ${esc(expected)}</span></td>
      </tr>`).join('')}</tbody>
    </table>
    <p class="note">${hi
      ? 'दोहराने वाला काम हर बार गिना जाता है जब वो आना था।'
      : 'Recurring work counts each time it came due.'}</p>` : ''

  return openPrintable({
    title: `Ambria — ${personName(person, lang)}`,
    heading: personName(person, lang),
    subtitle: `${periodLabel}${person.property ? ` · ${propName(person.property, lang)}` : ''}`,
    body: `<div class="kpis">${kpis}</div>${dayTable}${jobTable}`,
  })
}

export default function Analytics() {
  const C = useColors()
  const { theme } = useTheme()
  const t = useT()
  const { lang } = useLang()

  // Not "is this a phone" but "do six labels fit on one line" — they do from
  // about 560px up.
  const roomy = useMediaQuery('(min-width: 560px)')
  const [period, setPeriod] = useState('week')
  // custom range; `to` blank means a single day
  const [customFrom, setCustomFrom] = useState(todayISO())
  const [customTo, setCustomTo] = useState('')
  // three levels of narrowing, each one feeding the next
  const [propFilter, setPropFilter] = useState('all')
  const [deptFilter, setDeptFilter] = useState('all')
  const [personFilter, setPersonFilter] = useState('all')   // 'all' | user id
  const [missedFor, setMissedFor] = useState(null)          // staff row, for the Not-done list
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [data, setData] = useState(null)
  const [taskList, setTaskList] = useState(null)  // 'overdue' | 'open' — drill-down modal
  // Every figure here is read once, on load. Until this was shown, nothing on
  // the page admitted that what you are reading might be an hour old.
  const [loadedAt, setLoadedAt] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    setErr('')
    const { from, to } = periodRange(period, { from: customFrom, to: customTo })
    const args = { p_from: from, p_to: to }
    // analytics_by_day and analytics_person_day take `date`, not `timestamptz`,
    // and BETWEEN is inclusive at both ends — so the last day is `to` minus one,
    // `to` being exclusive here. Passing the timestamps let Postgres cast them,
    // which shifted both ends back a day.
    const lastDay = new Date(to)
    lastDay.setDate(lastDay.getDate() - 1)
    const dayArgs = { p_from: ymd(new Date(from)), p_to: ymd(lastDay) }
    const prev = previousRange({ from, to })
    const prevArgs = { p_from: prev.from, p_to: prev.to }
    try {
      // every figure is aggregated server-side; these responses are one row per
      // person (or per property+department), never one row per task
      const [users, byAssignee, repairs, open, prevAssignee, prevRepairs, personDay, allTasks, comps,
             videos, trainDone, fire, wifi, chem, absent] = await Promise.all([
        supabase.from('users')
          .select('id, name, name_hi, role, property, department, designation')
          .eq('is_active', true).order('name'),
        supabase.rpc('analytics_by_assignee', args),
        supabase.rpc('analytics_repairs', args),
        supabase.rpc('analytics_open'),
        supabase.rpc('analytics_by_assignee', prevArgs),
        supabase.rpc('analytics_repairs', prevArgs),
        supabase.rpc('analytics_person_day', dayArgs),
        // recurring work and the completions it earned — everything else on this
        // page comes from completions alone, which cannot show an absence
        supabase.from('tasks')
          .select('id, title, title_hi, category, week_day, week_days, skip_sunday, month_week, property, department, assigned_to, assignee_name')
          .limit(2000),
        supabase.from('task_completions')
          // the job's own identity, so a completion is still findable after the
          // row that produced it has been deleted and rewritten
          .select('task_id, task_date, title, property, department, category, assigned_to')
          // the same correction: task_date is a date, and slicing the UTC string
          // was reading the day before
          .gte('task_date', dayArgs.p_from)
          .lte('task_date', dayArgs.p_to)
          .limit(20000),
        // The rest of the app. Narrow reads: only what gets counted.
        supabase.from('training_videos').select('id, department').eq('is_active', true),
        supabase.from('training_progress').select('video_key, completed'),
        // Not period-filtered: an extinguisher that expired in March is expired
        // today. Its state now is the only useful question.
        supabase.from('fire_extinguishers').select('id, property, expiry_date'),
        supabase.from('wifi_services').select('id, property, due_date'),
        supabase.from('chemical_usage').select('id, property, usage_date')
          .gte('usage_date', dayArgs.p_from)
          .lte('usage_date', dayArgs.p_to),
        // The days people were not here. Every "due" figure below is a schedule
        // walked day by day; these are the days it must skip.
        loadAbsences(dayArgs.p_from, dayArgs.p_to),
      ])
      const firstError = [users, byAssignee, repairs, open].find((r) => r.error)
      if (firstError) throw firstError.error
      setData({
        users: users.data || [],
        byAssignee: byAssignee.data || [],
        repairs: repairs.data || [],
        open: open.data || [],
        prevAssignee: prevAssignee.data || [],
        prevRepairs: prevRepairs.data || [],
        // day-by-day is additive: an install that has not run the new function
        // yet still gets every other figure instead of an error page
        personDay: personDay.error ? [] : (personDay.data || []),
        allTasks: allTasks.error ? [] : (allTasks.data || []),
        comps: comps.error ? [] : (comps.data || []),
        // Additive: an install missing one of these tables gets
        // every other figure instead of an error page.
        videos: videos.error ? [] : (videos.data || []),
        trainDone: trainDone.error ? [] : (trainDone.data || []),
        fire: fire.error ? [] : (fire.data || []),
        wifi: wifi.error ? [] : (wifi.data || []),
        chem: chem.error ? [] : (chem.data || []),
        // Already a Set, and already empty rather than throwing if the table is
        // not there — loadAbsences swallows that on purpose, so an install
        // without the migration reads exactly as this page read before it.
        absent,
        range: { from, to },
      })
      // Here rather than in the finally below: that runs on failure too, and a
      // load that threw would still have claimed a fresh reading.
      setLoadedAt(new Date())
    } catch (e) {
      // these are created by SUPABASE-MIGRATION-TASK-HISTORY.sql
      const msg = e?.message || ''
      setErr(/task_completions|analytics_by_assignee|analytics_open|does not exist|schema cache/i.test(msg)
        ? 'missing-table'
        : (msg || 'Could not load analytics'))
    } finally {
      setLoading(false)
    }
  }, [period, customFrom, customTo])

  useEffect(() => { load() }, [load])

  // ---- what the property + department pickers narrow to ----------------------
  const viewScope = useMemo(() => ({
    property: propFilter === 'all' ? null : propFilter,
    department: deptFilter === 'all' ? null : deptFilter,
  }), [propFilter, deptFilter])

  // One row per day: how much of each kind of work was closed, and how much of
  // it on time. Filtered here rather than in the query, so changing venue or
  // department costs no round trip.
  // What was OWED on each day of the range, job by job. expectedOccurrences
  // walks a range a day at a time, so a range of one day answers "was this owed
  // then" — which is the only way to get a per-day denominator out of recurring
  // schedules. Roughly 170 tasks across 31 days, once per load.
  // The ids with at least one day off in this range. `owedOverRange` checks this
  // before walking anything, so a period in which nobody was absent costs one
  // Set lookup per job rather than a second pass over every day.
  const absentPeople = useMemo(() => {
    const out = new Set()
    ;(data?.absent || new Set()).forEach((k) => out.add(k.slice(0, k.lastIndexOf('|'))))
    return out
  }, [data])

  // Days off per person over the loaded range — the number the staff table
  // shows. Built from the same keys, so it cannot drift from what the
  // denominators skipped.
  const absentCount = useMemo(() => {
    const out = new Map()
    ;(data?.absent || new Set()).forEach((k) => {
      const id = k.slice(0, k.lastIndexOf('|'))
      out.set(id, (out.get(id) || 0) + 1)
    })
    return out
  }, [data])

  // The roster rows the three pickers leave. Every due figure, every done
  // figure and every miss on the page is counted over exactly these rows.
  const scopedTasks = useMemo(() => (data?.allTasks || []).filter((task) => inViewScope(task, viewScope)
    && (personFilter === 'all' || task.assigned_to === personFilter)), [data, viewScope, personFilter])

  // The dates each job was completed on, keyed on the job rather than the row
  // (see jobKey).
  const doneByJob = useMemo(() => {
    const by = new Map()
    ;(data?.comps || []).forEach((c) => {
      const k = jobKey(c)
      if (!by.has(k)) by.set(k, new Set())
      by.get(k).add(c.task_date)
    })
    return by
  }, [data])

  // One row per day: what the roster owed that day, and how many of those same
  // jobs were completed that day. Both sides come from the roster in scope, so
  // the day table, the chart and the headline count the same work.
  //
  // It used to take "done" from analytics_by_day — every completion on record,
  // one-off tasks and long-deleted jobs included, and never narrowed to the
  // chosen person — against a due that was. So a day could read 140% done, and
  // picking one person showed the whole venue's work against their schedule.
  // A weekly job finished a day late is credited on the day it was done, which
  // is also how missedRows credits it.
  const dayRows = useMemo(() => {
    if (!data?.range) return []
    const absent = data.absent || new Set()
    const end = new Date(data.range.to)
    end.setDate(end.getDate() - 1)   // `to` is exclusive
    const today = todayISO()
    const rows = []
    for (const d = new Date(data.range.from); d <= end; d.setDate(d.getDate() + 1)) {
      const key = dayKey(d)
      let due = 0
      let done = 0
      scopedTasks.forEach((task) => {
        if (doneByJob.get(jobKey(task))?.has(key)) done += 1
        // Nothing was owed by somebody who was not here.
        if (task.assigned_to && absent.has(absenceKey(task.assigned_to, key))) return
        due += expectedOccurrences(task, d, d)
      })
      // Today is not over: its shortfall would read 109 at breakfast and 4 at
      // closing time, so it gets no verdict.
      const open = key >= today
      rows.push({ day: key, due, total: done, open, missed: open ? null : Math.max(0, due - done) })
    }
    return rows.reverse()   // newest first, for the table
  }, [data, scopedTasks, doneByJob])

  // Owed vs credited, per recurring job. Anything with a shortfall is a miss —
  // and a job with zero completions and a real expectation is the loudest kind.
  const missedRows = useMemo(() => {
    if (!data?.range) return []
    const from = new Date(data.range.from)
    const to = new Date(data.range.to)
    // Two separate corrections, and only the first was here before:
    //   1. `to` is exclusive in periodRange, so step back onto the last day;
    //   2. a day can only be scored once it is over, so never go past yesterday.
    // Without (2) every job due today counted as missed the moment the page was
    // opened — "29 missed of 29 due" at eleven in the morning.
    to.setDate(to.getDate() - 1)
    const yesterday = new Date()
    yesterday.setHours(0, 0, 0, 0)
    yesterday.setDate(yesterday.getDate() - 1)
    if (to > yesterday) to.setTime(yesterday.getTime())
    if (to < from) return []

    // Keyed on the job, not the row. A task row that was deleted and rewritten
    // — three hundred of them were, cleaning up duplicates — takes its id with
    // it, and every completion pointing at that id would read as work that
    // never happened.
    const lastKey = dayKey(to)

    return scopedTasks
      .map((task) => {
        // The one correction that carries the page: every other missed figure —
        // each person's "Not done", the org's done-rate, the bands inside the
        // drill-down — is a sum of these rows.
        const expected = owedOverRange(task, from, to, data.absent || new Set(), absentPeople)
        // distinct DATES, not rows: a task completed twice on one day was still
        // only owed once that day
        const dates = doneByJob.get(jobKey(task)) || new Set()
        // Only completions up to the last scored day. The fetch runs through
        // today, and a job missed yesterday but done this morning was being
        // credited against yesterday.
        let scored = 0
        dates.forEach((day) => { if (day <= lastKey) scored += 1 })
        const done = Math.min(scored, expected)
        // The dates themselves travel with the row so the per-day view can count
        // the same completions this figure counts. Without them the day table was
        // reading raw history and disagreeing with its own total.
        return { task, expected, done, missed: expected - done, dates }
      })
      .filter((r) => r.expected > 0)
      // Most missed first, then least done — the order the page is read in. It was
      // alphabetical, which put "nothing recorded" above the person who missed 44.
      .sort((a, b) => b.missed - a.missed
        || (a.task.title || '').localeCompare(b.task.title || ''))
  }, [data, scopedTasks, doneByJob, absentPeople])

  // the tab counts JOBS that fell short, not every recurring row
  const missedCount = useMemo(
    () => missedRows.filter((r) => r.missed > 0).length,
    [missedRows]
  )

  // Staff and admins inside the current property/department selection. Admins
  // are measured because they are given tasks and close repairs; the super admin
  // is not, since this is their own report to read (see MEASURED_ROLES).
  // Everyone the property and department pickers leave. This is what the person
  // picker offers — narrowing it by itself would leave the picker unable to
  // offer anybody but the person already chosen.
  const staffInScope = useMemo(() => (
    data ? data.users.filter((u) => MEASURED_ROLES.includes(u.role) && inViewScope(u, viewScope)) : []
  ), [data, viewScope])

  // ...and what the rest of the page counts, once a person is chosen.
  const scopedStaff = useMemo(() => (
    personFilter === 'all' ? staffInScope : staffInScope.filter((u) => u.id === personFilter)
  ), [staffInScope, personFilter])

  const personOptions = useMemo(
    () => [...staffInScope].sort((a, b) => (a.name || '').localeCompare(b.name || '')),
    [staffInScope]
  )

  // A person the property/department pickers have just filtered out cannot stay
  // selected, or the page would show one person's name above nobody's numbers.
  useEffect(() => {
    if (personFilter !== 'all' && staffInScope.length && !staffInScope.some((u) => u.id === personFilter)) {
      setPersonFilter('all')
    }
  }, [staffInScope, personFilter])

  // The department picker.
  //
  // It used to list only departments that had someone in them, which had it
  // backwards both ways: a live department with nobody posted to it yet (Admin,
  // and Kitchen until recently) vanished from the filter, while retired codes
  // that people still carry (HR, Technology) appeared as if they were current.
  //
  // So: the live departments are always offered, in their own order — and any
  // other code that real people still hold is appended after them, because
  // hiding it would make those people unreachable through this filter.
  const deptOptions = useMemo(() => {
    const live = DEPARTMENTS.map((d) => ({ code: d.code, name: deptName(d.code, lang), retired: false }))
    if (!data) return live
    const liveCodes = new Set(DEPARTMENTS.map((d) => d.code))
    const stragglers = [...new Set(
      data.users
        .filter((u) => MEASURED_ROLES.includes(u.role) && inViewScope(u, { property: viewScope.property, department: null }))
        .map((u) => u.department)
        .filter((c) => c && !liveCodes.has(c))
    )].map((code) => ({ code, name: deptName(code, lang), retired: true }))
      .sort((a, b) => a.name.localeCompare(b.name))
    return [...live, ...stragglers]
  }, [data, viewScope.property, lang])

  // What each person was owed and did not deliver. Straight off missedRows,
  // which already worked it out job by job — grouped here by whoever holds the
  // row, so the staff table can carry it.
  const missedByPerson = useMemo(() => {
    const by = new Map()
    missedRows.forEach((r) => {
      if (r.missed <= 0) return
      const id = r.task.assigned_to
      if (!id) return                       // nobody's to miss
      if (!by.has(id)) by.set(id, { total: 0, rows: [] })
      const p = by.get(id)
      p.total += r.missed
      p.rows.push(r)
    })
    // worst first inside a person, so the modal opens on what matters
    by.forEach((p) => p.rows.sort((a, b) => b.missed - a.missed))
    return by
  }, [missedRows])

  // Every job with a real expectation, per person — misses AND completions.
  // missedByPerson above drops anything with missed <= 0, which is right for the
  // "what keeps slipping" list and useless for "what did he actually do".
  const jobsByPerson = useMemo(() => {
    const by = new Map()
    missedRows.forEach((r) => {
      const id = r.task.assigned_to
      if (!id) return
      if (!by.has(id)) by.set(id, [])
      by.get(id).push(r)
    })
    return by
  }, [missedRows])

  // ---- per-staff roll-up -----------------------------------------------------
  // Sorted by what the page is opened for — most missed first, then least done.
  // Alphabetical put "Akash, nothing recorded" above the person who missed 44.
  const staffRows = useMemo(() => {
    if (!data) return []
    return scopedStaff
      .map((s) => {
        const c = data.byAssignee.find((r) => r.assigned_to === s.id)
        const open = data.open.filter((o) => o.assigned_to === s.id)
        const completed = Number(c?.completed || 0)
        const miss = missedByPerson.get(s.id)
        return {
          ...s,
          completed,
          onTimeRate: pct(Number(c?.on_time || 0), completed),
          openNow: sumBy(open, 'open_n'),
          overdueNow: sumBy(open, 'overdue_n'),
          missed: miss?.total || 0,
          // Counted, not inferred from the missing work: a person with no jobs
          // at all was still absent, and the number is the reason their other
          // figures are lower than usual.
          absentDays: absentCount.get(s.id) || 0,
          jobs: jobsByPerson.get(s.id) || [],
          missedRows: miss?.rows || [],
        }
      })
      // Most missed first, then most done — the order the note above the table
      // promises. It was sorting by completed alone.
      .sort((a, b) => b.missed - a.missed || b.completed - a.completed)
  }, [data, scopedStaff, missedByPerson, jobsByPerson, absentCount])

  // ---- the head filter narrows the whole page, KPIs included -----------------
  // Heads offered in the picker. With no department chosen: everyone who covers
  // the selected property (all-property heads qualify, since they oversee it).
  // With a department chosen: ONLY the head OF that department — matched on the
  // admin's own `department`, so the Finance head never appears under Housekeeping.
  // a department that the newly chosen property does not have falls back to All
  useEffect(() => {
    if (deptFilter !== 'all' && deptOptions.length && !deptOptions.some((d) => d.code === deptFilter)) {
      setDeptFilter('all')
    }
  }, [deptOptions, deptFilter])

  // ---- summary: whole organisation, or just the selected head's scope --------
  const totals = useMemo(() => {
    if (!data) return null
    // the same slice, one period earlier — drives every "vs previous" delta
    const prevOf = (ids) => {
      const rows = data.prevAssignee.filter((c) => ids.has(c.assigned_to))
      const done = sumBy(rows, 'completed')
      return {
        completed: done,
        onTimeRate: pct(sumBy(rows, 'on_time'), done),
      }
    }

    // roll up whatever the property/department filters left
    const staffIds = new Set(scopedStaff.map((s) => s.id))
    const comps = data.byAssignee.filter((c) => staffIds.has(c.assigned_to))
    // Scoped by the task's own venue and department, and by the chosen person —
    // the same predicate TaskListModal queries with, so the tile and the list it
    // opens can never disagree. It used to skip the person filter, which left
    // "Overdue" showing the whole venue beside one person's numbers.
    const openRows = data.open
      .filter((o) => inViewScope(o, viewScope))
      .filter((o) => personFilter === 'all' || o.assigned_to === personFilter)
    const repairRows = data.repairs.filter((r) => inViewScope(r, viewScope))

    const completed = sumBy(comps, 'completed')
    const prevRepairRows = data.prevRepairs.filter((r) => inViewScope(r, viewScope))

    // How much of the work that was DUE actually happened. missedRows already
    // works this out job by job for the "Not done" tab — expected occurrences
    // against distinct days completed — so it only needs adding up. This is the
    // question the page is opened with; on-time rate answers a later one.
    const due = missedRows.reduce((n, r) => n + r.expected, 0)
    const kept = missedRows.reduce((n, r) => n + r.done, 0)

    // Ratings are averaged only once there are enough to average. Three scores
    // across forty repairs is a number that moves a whole point when one more
    // arrives, and reads as fact.
    const ratingN = sumBy(repairRows, 'rating_n')

    return {
      prev: { ...prevOf(staffIds), repairs: sumBy(prevRepairRows, 'done') },
      completed,
      due,
      kept,
      doneRate: pct(kept, due),
      onTimeRate: pct(sumBy(comps, 'on_time'), completed),
      repairs: sumBy(repairRows, 'done'),
      ratingN,
      avgRating: ratingN >= MIN_RATINGS ? avgOf(sumBy(repairRows, 'rating_sum'), ratingN) : null,
      overdueNow: sumBy(openRows, 'overdue_n'),
      openNow: sumBy(openRows, 'open_n'),
    }
  }, [data, scopedStaff, viewScope, missedRows])

  // Per person, per day, counted the way the headline counts: only completions
  // whose job is still on the roster. analytics_person_day gives raw history,
  // which is a different — larger — number, and having both on one screen is what
  // made the modal contradict itself.
  const matchedByPersonDay = useMemo(() => {
    const by = new Map()
    missedRows.forEach(({ task, dates }) => {
      const id = task.assigned_to
      if (!id || !dates) return
      if (!by.has(id)) by.set(id, {})
      const d = by.get(id)
      dates.forEach((day) => { d[day] = (d[day] || 0) + 1 })
    })
    return by
  }, [missedRows])

  // analytics_person_day, finally drawn. Only people who did something: on a
  // venue with 32 accounts, five of them named test1..test5, listing everyone puts
  // twenty empty rows above the four that matter.
  const personGrid = useMemo(() => {
    if (!data) return { days: [], people: [] }
    const days = dayRows.filter((r) => r.due || r.total).map((r) => r.day).sort()

    const byPerson = new Map()
    ;(data.personDay || [])
      .filter((r) => inViewScope(r, viewScope)
        && (personFilter === 'all' || r.assigned_to === personFilter))
      .forEach((r) => {
        if (!byPerson.has(r.assigned_to)) {
          const u = data.users.find((x) => x.id === r.assigned_to)
          byPerson.set(r.assigned_to, {
            id: r.assigned_to,
            name: (u && personName(u, lang)) || r.assignee_name || '—',
            byDay: {}, total: 0,
          })
        }
        const p = byPerson.get(r.assigned_to)
        p.byDay[r.day] = (p.byDay[r.day] || 0) + r.done
        p.total += r.done
      })

    return {
      days,
      people: [...byPerson.values()].filter((x) => x.total > 0).sort((a, b) => b.total - a.total),
    }
  }, [data, viewScope, personFilter, lang, dayRows])

  // Who has nothing on them at all this period. "Did nothing" is a finding, so
  // they are kept — just not as the first twenty of twenty-five rows.
  const [showQuiet, setShowQuiet] = useState(false)
  const [showDayTable, setShowDayTable] = useState(false)
  const [showGrid, setShowGrid] = useState(false)
  const [showDetails, setShowDetails] = useState(false)
  const busyStaff = useMemo(
    // absentDays is in the test: somebody out the whole period now has nothing
    // in any other column, which would fold the one fact about them into "the
    // quiet ones" and hide it behind a toggle.
    () => staffRows.filter((r) => r.completed || r.missed || r.openNow || r.overdueNow || r.absentDays),
    [staffRows],
  )
  const quietCount = staffRows.length - busyStaff.length

  // The four areas of the app that had no figures on this page at all. All live
  // state except the chemical log, which is a count of entries in the period.
  const appWide = useMemo(() => {
    if (!data) return null
    const today = todayISO()
    const soon = ymd(new Date(Date.now() + 30 * 86400000))
    const inScope = (r) => !viewScope.property || r.property === viewScope.property

    const fire = (data.fire || []).filter(inScope)
    const wifi = (data.wifi || []).filter(inScope)
    const dated = (rows) => rows.filter((r) => r.due_date || r.expiry_date)
    const dateOf = (r) => r.expiry_date || r.due_date

    const expired = dated(fire).filter((r) => dateOf(r) < today).length
    const expiring = dated(fire).filter((r) => dateOf(r) >= today && dateOf(r) <= soon).length

    const wifiOver = dated(wifi).filter((r) => dateOf(r) < today).length
    const wifiSoon = dated(wifi).filter((r) => dateOf(r) >= today && dateOf(r) <= soon).length

    return {
      videos: (data.videos || []).length,
      trainDone: (data.trainDone || []).filter((r) => r.completed).length,
      fireTotal: fire.length,
      fireOk: fire.length - expired - expiring,
      fireExpiring: expiring,
      fireExpired: expired,
      wifiTotal: wifi.length,
      wifiSoon,
      wifiOver,
      chem: (data.chem || []).filter(inScope).length,
    }
  }, [data, viewScope])

  // Oldest first, for the charts; the table keeps only the days
  // that had something due or done.
  const chartDays = useMemo(() => [...dayRows].reverse(), [dayRows])
  const tableDays = useMemo(() => dayRows.filter((r) => r.due || r.total), [dayRows])
  // Due work per person, for the ranked bars — the same job rows the staff
  // table and "What keeps slipping" are built from.
  const peopleBars = useMemo(() => staffRows
    .map((s) => ({
      id: s.id,
      name: personName(s, lang),
      due: s.jobs.reduce((n, r) => n + r.expected, 0),
      done: s.jobs.reduce((n, r) => n + r.done, 0),
      missed: s.missed,
    }))
    .sort((a, b) => b.missed - a.missed || b.due - a.due), [staffRows, lang])

  // Only the people with something missed, for "Who needs a nudge".
  const behindPeople = useMemo(() => peopleBars.filter((r) => r.missed > 0), [peopleBars])

  // Share done per venue, or per department once a venue is picked — from the
  // same job rows as the score, so the bars add up to it. Tapping one narrows
  // the page to it.
  const groupRates = useMemo(() => {
    const byVenue = propFilter === 'all'
    const by = new Map()
    missedRows.forEach((r) => {
      const key = byVenue ? r.task.property : r.task.department
      if (!key) return
      if (!by.has(key)) by.set(key, { key, label: byVenue ? propName(key, lang) : deptName(key, lang), due: 0, done: 0 })
      const g = by.get(key)
      g.due += r.expected
      g.done += r.done
    })
    return {
      title: byVenue
        ? (lang === 'hi' ? 'प्रॉपर्टी के हिसाब से' : 'By venue')
        : (lang === 'hi' ? 'डिपार्टमेंट के हिसाब से' : 'By department'),
      items: deptFilter !== 'all' && !byVenue ? [] : [...by.values()],
      pick: byVenue ? setPropFilter : setDeptFilter,
    }
  }, [missedRows, propFilter, deptFilter, lang])

  // Every period needs an entry here. The Headline reads this straight into a
  // sentence, so a missing key is not a missing label — it is undefined, and
  // .toLowerCase() on it takes the page down. The fallback makes the next one
  // somebody forgets a wrong word instead of a white screen.
  const periodLabel = {
    today: lang === 'hi' ? 'आज' : 'Today',
    week: lang === 'hi' ? 'इस हफ़्ते' : 'This week',
    month: lang === 'hi' ? 'इस महीने' : 'This month',
    last_month: lang === 'hi' ? 'पिछले महीने' : 'Last month',
    quarter: lang === 'hi' ? 'पिछले 90 दिनों में' : 'Last 90 days',
    custom: customTo && customTo !== customFrom
      ? `${fmtDate(customFrom)} – ${fmtDate(customTo)}`
      : fmtDate(customFrom),
  }[period] || (lang === 'hi' ? 'इस अवधि में' : 'this period')

  const scopeLabel = viewScope.property
    ? propName(viewScope.property, lang)
    : (lang === 'hi' ? 'सभी प्रॉपर्टी' : 'all properties')

  // `short` is used below 560px. Each one drops only the word the bar already
  // supplies: under a control that is plainly about time, "This" and "Days" say
  // nothing that Week and 90d do not.
  const periods = [
    { key: 'today', label: lang === 'hi' ? 'आज' : 'Today', short: lang === 'hi' ? 'आज' : 'Today' },
    { key: 'week', label: lang === 'hi' ? 'यह हफ़्ता' : 'This Week', short: lang === 'hi' ? 'हफ़्ता' : 'Week' },
    { key: 'month', label: lang === 'hi' ? 'यह महीना' : 'This Month', short: lang === 'hi' ? 'महीना' : 'Month' },
    { key: 'last_month', label: lang === 'hi' ? 'पिछला महीना' : 'Last Month', short: lang === 'hi' ? 'पिछला' : 'Last mo' },
    { key: 'quarter', label: lang === 'hi' ? '90 दिन' : 'Last 90 Days', short: lang === 'hi' ? '90 दिन' : '90d' },
    { key: 'custom', label: lang === 'hi' ? 'तारीख़ चुनें' : 'Pick dates', short: lang === 'hi' ? 'तारीख़' : 'Dates' },
  ]

  return (
    <div>
      {/* the subtitle makes it obvious the figures below are scoped to one head */}
      <SectionTitle
        subtitle={lang === 'hi'
          ? `स्टाफ़ का प्रदर्शन · ${staffInScope.length} लोग · ${PROPERTIES.length} प्रॉपर्टी`
          : `Staff performance · ${staffInScope.length} people · ${PROPERTIES.length} venues`}
        right={(
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Button
              variant="ghost"
              disabled={loading || !!err}
              onClick={() => {
                const ok = printReport({ lang, scopeLabel, periodLabel, totals, dayRows, staffRows })
                if (!ok) setErr(lang === 'hi'
                  ? 'प्रिंट विंडो ब्लॉक हो गई — पॉप-अप की अनुमति दें।'
                  : 'The print window was blocked — allow pop-ups for this site.')
              }}
              style={{ padding: '8px 13px', fontSize: 13 }}
            >
              <Icon name="download" size={15} color={C.tl} style={{ marginRight: 5 }} />
              {lang === 'hi' ? 'प्रिंट PDF' : 'Print PDF'}
            </Button>
            {/* The only action on the page; it was a ghost beside another ghost. */}
            <Button variant="primary" onClick={() => load()} disabled={loading} style={{ padding: '8px 13px', fontSize: 13 }}>
              <Icon name="refresh" size={15} color="#fff" style={{ marginRight: 5 }} />
              {lang === 'hi' ? 'ताज़ा करें' : 'Refresh'}
            </Button>
          </span>
        )}
      >
        {lang === 'hi' ? 'विश्लेषण' : 'Analytics'}
      </SectionTitle>

      {/* One setting with six values, drawn as one object rather than six pills
          stretched edge to edge. Made to fit rather than made to scroll: at full
          size these come to about 590px against a 336px phone, and the three that
          fell off the edge had a hidden scrollbar to announce them. overflow stays
          as a backstop for a longer translation, with the bar hidden. */}
      <div className="no-bar" style={{
        display: 'flex', gap: 2, marginBottom: 16, padding: 3,
        background: C.cardAlt, border: `1px solid ${C.border}`, borderRadius: 12,
        overflowX: 'auto', WebkitOverflowScrolling: 'touch',
      }}>
        {periods.map((p) => {
          const on = period === p.key
          return (
            <button
              key={p.key}
              onClick={() => setPeriod(p.key)}
              aria-pressed={on}
              className={`seg-opt${on ? ' is-on' : ''}`}
              style={{
                flex: '1 1 auto', minWidth: 0, whiteSpace: 'nowrap',
                padding: roomy ? '8px 16px' : '7px 5px', borderRadius: 9,
                fontSize: roomy ? 13.5 : 11.5, fontWeight: on ? 700 : 600,
                ...(on ? { background: C.card, color: C.maroon } : null),
                '--seg-ink': C.tl, '--seg-hover': C.card, '--seg-hover-ink': C.text,
                border: 'none',
                boxShadow: on ? C.shadow : 'none',
                cursor: 'pointer',
              }}
            >
              {roomy ? p.label : p.short}
            </button>
          )
        })}
      </div>

      {/* Chosen dates. Leaving "to" empty means that single day — which is the
          usual question once the day-by-day table exists. */}
      {period === 'custom' && (
        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 16 }}>
          <div style={{ flex: '1 1 150px', minWidth: 140 }}>
            <div style={{ fontSize: 11.5, fontWeight: 600, color: C.tl, marginBottom: 4 }}>
              {lang === 'hi' ? 'तारीख़ / से' : 'Date / from'}
            </div>
            <input
              type="date"
              max={todayISO()}
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              style={{ ...inputStyle(C), padding: '9px 11px', fontSize: 13 }}
            />
          </div>
          <div style={{ flex: '1 1 150px', minWidth: 140 }}>
            <div style={{ fontSize: 11.5, fontWeight: 600, color: C.tl, marginBottom: 4 }}>
              {lang === 'hi' ? 'तक (वैकल्पिक)' : 'To (optional)'}
            </div>
            <input
              type="date"
              min={customFrom}
              max={todayISO()}
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              style={{ ...inputStyle(C), padding: '9px 11px', fontSize: 13 }}
            />
          </div>
          <div style={{ fontSize: 11.5, color: C.faint, flex: '1 1 190px', paddingBottom: 9, lineHeight: 1.5 }}>
            {lang === 'hi'
              ? 'सिर्फ़ एक दिन देखना हो तो "तक" खाली छोड़ दें।'
              : 'Leave "to" empty to look at a single day.'}
          </div>
        </div>
      )}

      {/* property -> department -> person. Each picker narrows the one to its
          right, and all three narrow everything below: the summary, the staff
          table, the day breakdown, the person grid and the missed work. */}
      {!loading && !err && (
        <div style={{ display: 'grid', gap: 10, marginBottom: 16 }}>
          <div style={{
            display: 'grid', gap: 8,
            gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          }}>
            <FilterField label={t.properties}>
              <select
                style={filterStyle(C)}
                value={propFilter}
                onChange={(e) => { setPropFilter(e.target.value) }}
              >
                <option value="all">{t.all}</option>
                {PROPERTIES.map((pr) => <option key={pr.code} value={pr.code}>{propName(pr.code, lang)}</option>)}
              </select>
            </FilterField>
            <FilterField label={t.department}>
              <select
                style={filterStyle(C)}
                value={deptFilter}
                onChange={(e) => { setDeptFilter(e.target.value) }}
              >
                <option value="all">{t.all}</option>
                {deptOptions.map((d) => (
                  <option key={d.code} value={d.code}>{d.name}{d.retired ? ' · ⊖' : ''}</option>
                ))}
              </select>
            </FilterField>
            {/* One person, and the whole page reads as theirs. Only the people
                the two pickers above have left, so it can never offer somebody
                whose numbers would come back empty. */}
            <FilterField label={lang === 'hi' ? 'स्टाफ़' : 'Staff'}>
              <select
                style={filterStyle(C)}
                value={personFilter}
                onChange={(e) => { setPersonFilter(e.target.value) }}
              >
                <option value="all">{t.all} ({personOptions.length})</option>
                {personOptions.map((u) => (
                  <option key={u.id} value={u.id}>{personName(u, lang)}</option>
                ))}
              </select>
            </FilterField>
          </div>

        </div>
      )}

      {err === 'missing-table' ? (
        <Card style={{ borderLeft: `4px solid ${C.yellow}` }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, color: C.yellow, marginBottom: 6 }}>
            <Icon name="warning" size={17} color={C.yellow} /> Analytics is not switched on yet
          </div>
          <div style={{ fontSize: 13.5, color: C.tl, lineHeight: 1.6 }}>
            Run <b>SUPABASE-MIGRATION-TASK-HISTORY.sql</b> in the Supabase SQL Editor.
            It creates the <code>task_completions</code> table that records every approved
            task. The nightly reset erases completion data from the task itself, so history
            has to be captured separately — figures build up from the day you run it.
          </div>
        </Card>
      ) : err ? (
        <Card style={{ borderLeft: `4px solid ${C.red}` }}>
          <div style={{ color: C.red, fontSize: 13.5 }}>{err}</div>
        </Card>
      ) : loading ? (
        <Loader label={t.loading} />
      ) : (
        <>
          {/* At a glance: one score, one word for how it is going, four live
              figures. Everything else waits behind "Full details". */}
          <div style={{ display: 'grid', gap: 12 }}>
            <ScoreCard C={C} lang={lang} totals={totals} periodLabel={periodLabel} scopeLabel={scopeLabel} />
            <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
              <StatTile
                C={C} lang={lang} icon="clock" tone={C.blue}
                label={lang === 'hi' ? 'समय पर' : 'On time'}
                value={totals.completed ? `${totals.onTimeRate}%` : '—'}
                valueTone={rateTone(totals.onTimeRate, C, totals.completed)}
                delta={totals.completed && totals.prev.completed
                  ? { cur: totals.onTimeRate, prev: totals.prev.onTimeRate, kind: 'pts' } : null}
                sub={lang === 'hi' ? 'पूरे हुए टास्क में से' : 'of tasks completed'}
              />
              <StatTile
                C={C} lang={lang} icon="taskBoard" tone={C.purple}
                label={lang === 'hi' ? 'मरम्मत बंद' : 'Repairs closed'}
                value={totals.repairs}
                delta={{ cur: totals.repairs, prev: totals.prev.repairs }}
                sub={totals.avgRating != null ? `★ ${totals.avgRating.toFixed(1)}` : null}
              />
              <StatTile
                C={C} lang={lang} icon="inbox" tone={C.yellow}
                label={lang === 'hi' ? 'अभी बाकी' : 'Open now'}
                value={totals.openNow}
                sub={lang === 'hi' ? 'इस वक़्त · तारीख़ से नहीं बदलता' : 'live · not tied to the dates'}
                onClick={totals.openNow ? () => setTaskList('open') : undefined}
              />
              <StatTile
                C={C} lang={lang} icon="warning" tone={totals.overdueNow ? C.red : C.tl}
                label={lang === 'hi' ? 'अभी ओवरड्यू' : 'Overdue now'}
                value={totals.overdueNow}
                valueTone={totals.overdueNow ? C.red : undefined}
                sub={lang === 'hi' ? 'इस वक़्त · तारीख़ से नहीं बदलता' : 'live · not tied to the dates'}
                onClick={totals.overdueNow ? () => setTaskList('overdue') : undefined}
              />
            </div>
          </div>

          {/* Two graphs: when it went wrong, and where. */}
          <div style={{ display: 'grid', gap: 12, marginTop: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 330px), 1fr))' }}>
            <Panel
              C={C}
              title={lang === 'hi' ? 'हर दिन कितना काम हुआ' : 'How each day went'}
              sub={lang === 'hi' ? 'जो काम आना था, उसका कितना % हुआ' : 'Share of the due work that got done'}
            >
              <RateColumns C={C} lang={lang} days={chartDays} />
            </Panel>
            {groupRates.items.length > 1 && (
              <Panel
                C={C}
                title={groupRates.title}
                sub={lang === 'hi' ? 'सबसे पीछे वाला ऊपर · टैप करके उसी को देखें' : 'Furthest behind first · tap one to look at it alone'}
              >
                <RateBars C={C} lang={lang} items={groupRates.items} onPick={groupRates.pick} />
              </Panel>
            )}
          </div>

          {/* What kind of work went missing: daily, alternate, weekly, monthly. */}
          <Panel
            C={C}
            style={{ marginTop: 12 }}
            title={lang === 'hi' ? 'किस तरह का काम कितना छूटा' : 'Missed, by kind of work'}
            sub={lang === 'hi' ? 'रोज़ का, एक दिन छोड़कर, हफ़्ते का और महीने का काम — अलग-अलग' : 'Daily, alternate-day, weekly and monthly work, each counted on its own'}
          >
            <MissedByFrequency lang={lang} rows={missedRows} />
          </Panel>

          {/* Who to talk to. */}
          <Panel
            C={C}
            style={{ marginTop: 12 }}
            title={lang === 'hi' ? 'किस पर ध्यान देना है' : 'Who needs a nudge'}
            sub={lang === 'hi' ? 'जिनका सबसे ज़्यादा काम छूटा · नाम पर टैप करें' : 'Most missed work first · tap a name for the details'}
          >
            {behindPeople.length
              ? (
                <PeopleBars
                  C={C} lang={lang} theme={theme} rows={behindPeople} limit={5}
                  onOpen={(r) => setMissedFor(staffRows.find((s) => s.id === r.id) || null)}
                />
              )
              : (
                <EmptyState
                  icon={null}
                  title={missedRows.length
                    ? (lang === 'hi' ? 'किसी का कोई काम नहीं छूटा' : 'Nobody missed anything')
                    : (lang === 'hi' ? 'अभी आँकने के लिए कुछ नहीं' : 'Nothing to judge yet')}
                />
              )}
          </Panel>

          {/* Everything a manager digs into, folded away so the top stays quick. */}
          <button
            type="button"
            onClick={() => setShowDetails((v) => !v)}
            aria-expanded={showDetails}
            style={{
              marginTop: 18, width: '100%', padding: '12px 14px', borderRadius: 12,
              background: C.cardAlt, border: `1px solid ${C.border}`, color: C.text,
              fontSize: 14, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, cursor: 'pointer',
            }}
          >
            {showDetails
              ? (lang === 'hi' ? 'पूरी डिटेल छिपाएँ' : 'Hide full details')
              : (lang === 'hi' ? 'पूरी डिटेल देखें — हर व्यक्ति, हर दिन, हर काम' : 'Full details — every person, every day, every job')}
            <Icon name="chevronRight" size={15} color={C.tl} style={{ transform: showDetails ? 'rotate(-90deg)' : 'rotate(90deg)' }} />
          </button>

          {showDetails && (
            <Block
              C={C} icon="team"
              title={lang === 'hi' ? 'पूरी डिटेल' : 'Full details'}
              sub={`${periodLabel} · ${scopeLabel}`}
            >
              <div style={{ display: 'grid', gap: 12 }}>
                <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))' }}>
              <StatTile
                C={C} lang={lang} icon="check" tone={C.indigo}
                label={lang === 'hi' ? 'टास्क पूरे' : 'Tasks completed'}
                value={totals.completed}
                delta={{ cur: totals.completed, prev: totals.prev.completed }}
              />
                </div>
            <Panel
              C={C}
              right={tableDays.length > 0 && (
                <button type="button" onClick={() => setShowDayTable((v) => !v)} style={{
                  background: 'transparent', color: C.maroon, fontSize: 12.5, fontWeight: 700, padding: '2px 0', whiteSpace: 'nowrap',
                }}>
                  {showDayTable
                    ? (lang === 'hi' ? 'टेबल छिपाएँ' : 'Hide table')
                    : (lang === 'hi' ? 'टेबल देखें' : 'Show table')}
                </button>
              )}
              title={lang === 'hi' ? 'आना था बनाम हुआ' : 'Due vs done'}
            >
              <DueDoneChart C={C} lang={lang} theme={theme} days={chartDays} />
              {showDayTable && (
                <div style={{ marginTop: 16 }}>
                  <DayReport C={C} lang={lang} rows={tableDays} />
                </div>
              )}
            </Panel>
              <Panel
                C={C}
                title={lang === 'hi' ? 'हर व्यक्ति का काम' : "Each person's work"}
                sub={lang === 'hi'
                  ? 'हुए · समय पर · बाकी · ओवरड्यू · नहीं हुए · गैरहाज़िर — बाकी और ओवरड्यू इस वक़्त के हैं'
                  : 'Done · On time · Open · Overdue · Not done · Absent — Open and Overdue are live figures'}
              >
                {staffRows.length === 0 ? <EmptyState icon={null} title={t.noData} /> : (
                  <div>
                    <StaffHeader C={C} lang={lang} />
                    <div style={{ display: 'grid', gap: 8 }}>
                      {(showQuiet ? staffRows : busyStaff).map((sr) => (
                        <StaffRow
                          key={sr.id} C={C} lang={lang} s={sr}
                          onOpenMissed={setMissedFor}
                          onOpen={() => setMissedFor(sr)}
                        />
                      ))}
                    </div>
                    {/* Folded away, not dropped: the count says they exist. */}
                    {quietCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowQuiet((v) => !v)}
                        style={{
                          marginTop: 10, background: 'transparent', color: C.maroon,
                          fontSize: 12.5, fontWeight: 700, padding: '4px 2px',
                        }}
                      >
                        {showQuiet
                          ? (lang === 'hi' ? 'खाली पंक्तियाँ छिपाएँ' : 'Hide the quiet ones')
                          : (lang === 'hi'
                            ? `${quietCount} और — इस अवधि में कुछ नहीं`
                            : `${quietCount} more with nothing recorded`)}
                      </button>
                    )}
                  </div>
                )}
              </Panel>

              <Panel
                C={C}
                title={lang === 'hi' ? 'कौन-सा काम छूट रहा है' : 'What keeps slipping'}
                sub={missedCount
                  ? (lang === 'hi' ? `${missedCount} काम जो जितनी बार आने थे उतनी बार नहीं हुए` : `${missedCount} jobs done fewer times than they were due`)
                  : null}
              >
                {missedCount === 0
                  ? (missedRows.length === 0
                    ? <EmptyState icon={null}
                        title={lang === 'hi' ? 'अभी आँकने के लिए कुछ नहीं' : 'Nothing to judge yet'}
                        hint={lang === 'hi'
                          ? 'किसी दिन का हिसाब उसके ख़त्म होने पर ही लगता है — इस अवधि में अभी कोई पूरा दिन नहीं बीता।'
                          : 'A day can only be scored once it is over, and this period has not completed one yet. Pick a longer range.'} />
                    : <EmptyState icon={null} title={lang === 'hi' ? 'सब कुछ समय पर हुआ' : 'Nothing was missed'}
                        hint={lang === 'hi'
                          ? 'इस अवधि में हर दोहराने वाला काम अपनी बार पूरा हुआ।'
                          : 'Every recurring job was completed as often as it was due in this period.'} />)
                  : <MissedWork lang={lang} t={t} rows={missedRows} periodLabel={periodLabel} />}
              </Panel>

              {personGrid.people.length > 0 && (
                <Panel
                  C={C}
                  title={lang === 'hi' ? 'किसने किस दिन काम किया' : 'Who worked on which day'}
                  sub={lang === 'hi' ? 'हर दिन पूरे हुए टास्क, एक बार वाले भी' : 'Tasks completed each day, one-off tasks included'}
                  right={(
                    <button type="button" onClick={() => setShowGrid((v) => !v)} style={{
                      background: 'transparent', color: C.maroon, fontSize: 12.5, fontWeight: 700, padding: '2px 0', whiteSpace: 'nowrap',
                    }}>
                      {showGrid ? (lang === 'hi' ? 'छिपाएँ' : 'Hide') : (lang === 'hi' ? 'देखें' : 'Show')}
                    </button>
                  )}
                >
                  {showGrid && <PersonDayGrid C={C} lang={lang} days={personGrid.days} people={personGrid.people} />}
                </Panel>
              )}
              </div>
            </Block>
          )}

          {missedFor && (
            <PersonMissedModal
              C={C} lang={lang} t={t} person={missedFor}
              range={data?.range}
              periodLabel={periodLabel}
              doneByDay={matchedByPersonDay.get(missedFor.id) || {}}
              days={personGrid.days}
              absent={data?.absent || new Set()}
              onClose={() => setMissedFor(null)}
            />
          )}

          {taskList && (
            <TaskListModal
              C={C} lang={lang} t={t} mode={taskList}
              scope={viewScope}
              person={personFilter}
              people={scopedStaff}
              onClose={() => setTaskList(null)}
            />
          )}

          {/* Live state, not period figures — said so in the heading, because
              everything above it IS a period figure. */}
          {appWide && (
            <Block
              C={C} icon="fire"
              title={lang === 'hi' ? 'सुरक्षा और रखरखाव' : 'Safety & upkeep'}
              sub={lang === 'hi' ? 'इस वक़्त की स्थिति — केमिकल को छोड़कर, जो चुनी अवधि का है' : 'As things stand right now — except chemicals, which count the selected period'}
            >
              <div style={{
                display: 'grid', gap: 10,
                gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
              }}>
                <AreaCard
                  C={C} icon="fire" tone={appWide.fireExpired ? C.red : C.green}
                  title={lang === 'hi' ? 'अग्नि सुरक्षा' : 'Fire safety'}
                  lead={`${appWide.fireOk}/${appWide.fireTotal}`}
                  leadNote={lang === 'hi' ? 'सिलेंडर चालू हालत में' : 'extinguishers in date'}
                  rows={[
                    { label: lang === 'hi' ? '30 दिन में ख़त्म' : 'expiring in 30 days',
                      value: appWide.fireExpiring, tone: appWide.fireExpiring ? C.yellow : undefined },
                    { label: lang === 'hi' ? 'ख़त्म हो चुके' : 'already expired',
                      value: appWide.fireExpired, tone: appWide.fireExpired ? C.red : undefined },
                  ]}
                />
                <AreaCard
                  C={C} icon="globe" tone={appWide.wifiOver ? C.red : C.blue}
                  title={lang === 'hi' ? 'वाई-फ़ाई' : 'WiFi'}
                  lead={String(appWide.wifiTotal)}
                  leadNote={lang === 'hi' ? 'कनेक्शन दर्ज' : 'connections on record'}
                  rows={[
                    { label: lang === 'hi' ? '30 दिन में देय' : 'renewal due in 30 days',
                      value: appWide.wifiSoon, tone: appWide.wifiSoon ? C.yellow : undefined },
                    { label: lang === 'hi' ? 'तारीख़ निकल गई' : 'past its date',
                      value: appWide.wifiOver, tone: appWide.wifiOver ? C.red : undefined },
                  ]}
                />
                <AreaCard
                  C={C} icon="training" tone={C.indigo}
                  title={lang === 'hi' ? 'ट्रेनिंग' : 'Training'}
                  lead={String(appWide.videos)}
                  leadNote={lang === 'hi' ? 'वीडियो चालू' : 'videos active'}
                  rows={[
                    { label: lang === 'hi' ? 'स्टाफ़ ने पूरे किए' : 'completions by staff',
                      value: appWide.trainDone },
                  ]}
                />
                <AreaCard
                  C={C} icon="flask" tone={C.cyan}
                  title={lang === 'hi' ? 'केमिकल' : 'Chemicals'}
                  lead={String(appWide.chem)}
                  leadNote={lang === 'hi' ? `${periodLabel} में दर्ज` : `logged ${periodLabel.toLowerCase()}`}
                  rows={[]}
                />
              </div>
            </Block>
          )}

          {/* When these figures were read. They do not refresh themselves. */}
          {loadedAt && (
            <div style={{
              display: 'flex', justifyContent: 'flex-end',
              fontSize: 11.5, color: C.faint, marginBottom: 10,
            }}>
              {lang === 'hi' ? 'आँकड़े पढ़े गए: ' : 'Figures read at '}
              {loadedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </div>
          )}

          <MetricGuide C={C} lang={lang} />

         
        </>
      )}
    </div>
  )
}

// The roster is written by frequency, so the record of it reads the same way.
const DAY_COLS = ['daily', 'alternate', 'weekly', 'monthly']

// The columns, named once. Kept beside the row that fills them so the two
// cannot drift — a header that says "Open" above a column of Overdue is worse
// than no header.
// One day at a time, as a string, matching the keys dayRows and perDay build.
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/**
 * What a job was OWED over a range, minus the days the person holding it was
 * not here.
 *
 * `expectedOccurrences` answers the whole range in one call, which is why it
 * cannot simply be corrected afterwards: a daily job over 30 days returns 30,
 * and there is nothing in that number saying which 30 days they were. So the
 * days off are walked separately and subtracted — each one asking the schedule
 * whether it would have fired on exactly that day, because a Monday-only job is
 * owed nothing by somebody who was out on a Wednesday.
 *
 * The two early returns matter more than they look: almost nobody is absent on
 * almost any day, so the common path is one call and a Set lookup, not a walk.
 */
export function owedOverRange(task, from, to, absent, absentPeople) {
  const base = expectedOccurrences(task, from, to)
  if (!base || !task.assigned_to) return base
  if (!absentPeople.has(task.assigned_to)) return base
  let off = 0
  for (const d = new Date(from); d <= to; d.setDate(d.getDate() + 1)) {
    if (!absent.has(absenceKey(task.assigned_to, dayKey(d)))) continue
    off += expectedOccurrences(task, d, d)
  }
  return Math.max(0, base - off)
}

export const STAFF_COLS = (hi) => [
  { key: 'completed', label: hi ? 'पूरे' : 'Done' },
  { key: 'onTimeRate', label: hi ? 'समय पर' : 'On time' },
  { key: 'openNow', label: hi ? 'बाकी' : 'Open' },
  { key: 'overdueNow', label: hi ? 'ओवरड्यू' : 'Overdue' },
  { key: 'missed', label: hi ? 'नहीं हुआ' : 'Not done' },
  { key: 'absentDays', label: hi ? 'गैरहाज़िर' : 'Absent' },
]
const STAFF_GRID = 'minmax(0, 1fr) repeat(6, 68px)'

export function StaffHeader({ C, lang }) {
  // Below 560px the rows carry their own captions, so this would be the same
  // words a second time — and it could not line up with them anyway.
  const roomy = useMediaQuery('(min-width: 560px)')
  if (!roomy) return null
  return (
    <div style={{
      display: 'grid', gridTemplateColumns: STAFF_GRID, gap: 10,
      padding: '0 14px 8px', alignItems: 'end',
    }}>
      <span />
      {STAFF_COLS(lang === 'hi').map((c) => (
        <span key={c.key} style={{
          fontSize: 10.5, fontWeight: 800, letterSpacing: '0.05em',
          textTransform: 'uppercase', color: C.faint, textAlign: 'right',
        }}>
          {c.label}
        </span>
      ))}
    </div>
  )
}

function StaffRow({ C, lang, s, compact, onOpenMissed, onOpen }) {
  const hi = lang === 'hi'
  const roomy = useMediaQuery('(min-width: 560px)')
  // Grey unless there is something to judge — a person with nothing recorded is
  // not a person scoring zero.
  const tone = rateTone(s.onTimeRate, C, s.completed)
  const figures = [
    { key: 'completed', label: hi ? 'पूरे' : 'Done', el: <Num C={C} value={s.completed} /> },
    { key: 'onTimeRate', label: hi ? 'समय पर' : 'On time',
      el: <Num C={C} value={s.completed ? `${s.onTimeRate}%` : '—'} tone={tone} muted={!s.completed} /> },
    { key: 'openNow', label: hi ? 'बाकी' : 'Open', el: <Num C={C} value={s.openNow} /> },
    { key: 'overdueNow', label: hi ? 'ओवरड्यू' : 'Overdue',
      el: <Num C={C} value={s.overdueNow} tone={s.overdueNow > 0 ? C.red : undefined} /> },
    { key: 'missed', label: hi ? 'नहीं हुआ' : 'Not done',
      el: <Num C={C} value={s.missed} tone={s.missed > 0 ? TR_ORANGE : undefined}
               onClick={s.missed > 0 && onOpenMissed ? () => onOpenMissed(s) : undefined} /> },
    // Not toned red. A day off is not a failure, and colouring it like one would
    // undo the point of recording it. A dash when there are none, so the eye
    // stops only where there is something.
    { key: 'absentDays', label: hi ? 'गैरहाज़िर' : 'Absent',
      el: <Num C={C} value={s.absentDays || '—'} muted={!s.absentDays} /> },
  ]

  const nameBlock = (
      <div style={{ minWidth: 0, display: 'flex', alignItems: 'center', gap: 10 }}>
        {/* The same circle, and the same colour for the same person, as the task
            board and User Management. That is the point of deriving it from the
            id rather than picking one per screen. */}
        {roomy && !compact && <Avatar name={personName(s, lang)} seed={s.id} size={34} />}
        <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 700, fontSize: 14 }}>{personName(s, lang)}</span>
          {/* an admin doing fieldwork is now in this list; say so */}
          {/* Its department's colour. Every badge was maroon, so ADMIN, SECURITY
              and HOUSEKEEPING read as one label repeated — and the department is
              colour-coded everywhere else in the app. */}
          {roleTag(s.role, lang) && (() => {
            const dc = DEPARTMENT_MAP[s.department]?.color || C.maroon
            return (
              <span style={{
                fontSize: 10, fontWeight: 700, letterSpacing: '0.04em',
                textTransform: 'uppercase', whiteSpace: 'nowrap',
                color: dc, background: `${dc}1F`, borderRadius: 999, padding: '2px 7px',
              }}>
                {roleTag(s.role, lang)}
              </span>
            )
          })()}
        </div>
        <div style={{ fontSize: 11.5, color: C.faint, marginTop: 2 }}>
          {propName(s.property, lang)}
          {s.department ? ` · ${deptName(s.department, lang)}` : ''}
        </div>
        </div>
      </div>
  )

  // "Avg" is gone with the tile it matched — it averaged the gap between tapping
  // Start and Complete, half of which are under a minute.
  const body = roomy ? (
    <div style={{ display: 'grid', gridTemplateColumns: STAFF_GRID, gap: 10, alignItems: 'center' }}>
      {nameBlock}
      {figures.map((f) => <Fragment key={f.key}>{f.el}</Fragment>)}
    </div>
  ) : (
    <div style={{ display: 'grid', gap: 10 }}>
      {nameBlock}
      {/* Each figure captioned in place. Five to a row still fits a 336px screen
          once the caption is 9.5px and the columns share the width evenly. */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 4 }}>
        {figures.map((f) => (
          <div key={f.key} style={{ display: 'grid', gap: 1, justifyItems: 'center' }}>
            <span style={{
              fontSize: 9.5, fontWeight: 800, letterSpacing: '0.03em',
              textTransform: 'uppercase', color: C.faint, textAlign: 'center', lineHeight: 1.15,
            }}>
              {f.label}
            </span>
            {f.el}
          </div>
        ))}
      </div>
    </div>
  )
  // The whole row opens the person. The "Not done" figure was the only way in,
  // which left the other four columns looking like dead text.
  return compact
    ? <div style={{ padding: '6px 2px' }}>{body}</div>
    : <Card onClick={onOpen} style={{ padding: 14, cursor: onOpen ? 'pointer' : 'default' }}>{body}</Card>
}

// One figure in the staff table. Right-aligned and tabular so the column reads
// as a column; grey at zero so the eye lands on the rows that have something.
// Underlined when it opens something, because a number that does nothing and a
// number that does look identical otherwise.
function Num({ C, value, tone, muted, onClick }) {
  const dim = muted || value === 0 || value === '0'
  const style = {
    textAlign: 'right', fontSize: 15, fontWeight: 800,
    fontVariantNumeric: 'tabular-nums',
    color: dim ? C.faint : (tone || C.text),
  }
  if (!onClick) return <span style={style}>{value}</span>
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onClick() }}
      style={{
        ...style, background: 'transparent', border: 'none', padding: 0,
        cursor: 'pointer', textDecoration: 'underline', textUnderlineOffset: 3,
        textDecorationThickness: 1.5,
      }}
    >
      {value}
    </button>
  )
}

// What one person was owed and did not deliver. The rows are already computed —
// this only has to say them plainly: the job, how often it came round, and how
// much of it is outstanding.
function PersonMissedModal({ C, lang, t, person, range, periodLabel = '', days = [], doneByDay = {}, absent = new Set(), onClose }) {
  const hi = lang === 'hi'
  const jobs = person.jobs || person.missedRows || []

  // What is actually in the "open" figure. Read once when the modal opens, because
  // a number nobody can open is a claim you have to take on trust — and this is the
  // one people query.
  const [openRows, setOpenRows] = useState(null)
  const [showOpen, setShowOpen] = useState(false)
  const [showMissed, setShowMissed] = useState(false)
  useEffect(() => {
    let alive = true
    supabase
      .from('tasks')
      .select('id, title, title_hi, category, week_day, week_days, skip_sunday, month_week, status, due_date, property, department')
      .eq('assigned_to', person.id)
      .neq('status', TASK_STATUS.COMPLETED)
      .order('category')
      .then(({ data }) => { if (alive) setOpenRows(data || []) })
    return () => { alive = false }
  }, [person.id])

  // Owed per day, for this person only: expectedOccurrences one day at a time over
  // their own jobs. Same arithmetic as dueByDay, narrowed — and done here because
  // it is only ever wanted for the row that was clicked.
  // The days actually being scored — the same window missedRows uses, so the day
  // rows below add up to the totals above. It used to run to the end of the range
  // while the totals stopped at yesterday, which put today in the list with a due
  // figure that was in no total.
  const scored = useMemo(() => {
    if (!range) return null
    const start = new Date(range.from)
    const end = new Date(range.to)
    end.setDate(end.getDate() - 1)          // `to` is exclusive
    const yesterday = new Date()
    yesterday.setHours(0, 0, 0, 0)
    yesterday.setDate(yesterday.getDate() - 1)
    if (end > yesterday) end.setTime(yesterday.getTime())
    return end < start ? null : { start, end }
  }, [range])

  const perDay = useMemo(() => {
    if (!scored) return []
    const { start, end } = scored
    const out = []
    for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      // Out that day: nothing was owed, and the row says so rather than showing
      // a due figure the totals above no longer contain. The modal contradicting
      // the row that opened it is a bug this file already carries scars from.
      const off = absent.has(absenceKey(person.id, key))
      let due = 0
      if (!off) jobs.forEach(({ task }) => { due += expectedOccurrences(task, d, d) })
      out.push({ day: key, due, done: doneByDay[key] || 0, absent: off })
    }
    return out.reverse()                    // newest first, like the day report
  }, [scored, jobs, doneByDay, absent, person.id])

  // Grouped under their band, each with the band's own totals — "which daily ones
  // did he do" should not be a scan of a list sorted by miss count.
  const bands = useMemo(() => {
    const by = new Map()
    jobs.forEach((r) => {
      const fk = taskFrequency(r.task)
      if (!by.has(fk)) by.set(fk, { fk, rows: [], due: 0, done: 0 })
      const b = by.get(fk)
      b.rows.push(r)
      b.due += r.expected
      b.done += r.done
    })
    by.forEach((b) => b.rows.sort((a, z) => z.missed - a.missed))
    return [...by.values()].sort((a, z) => z.due - a.due)
  }, [jobs])

  const totalDue = jobs.reduce((n, r) => n + r.expected, 0)
  const totalDone = jobs.reduce((n, r) => n + r.done, 0)
  const fmtDay = (iso) => new Date(`${iso}T00:00:00`)
    .toLocaleDateString(hi ? 'hi-IN' : 'en-GB', { day: '2-digit', month: 'short', weekday: 'short' })

  return (
    <Modal
      open
      onClose={onClose}
      maxWidth={640}
      title={personName(person, lang)}
      footer={(
        <>
          {/* The report people actually print and hand over. */}
          <Button
            variant="ghost"
            onClick={() => printPerson({ lang, person, periodLabel, jobs, perDay })}
            style={{ flex: 1, whiteSpace: 'nowrap' }}
          >
            <Icon name="download" size={15} color={C.tl} style={{ marginRight: 5 }} />
            {hi ? 'प्रिंट PDF' : 'Print PDF'}
          </Button>
          <Button variant="ghost" onClick={onClose} style={{ flex: 1 }}>{t.close}</Button>
        </>
      )}
    >
      {/* A bar and a sentence, not two matching grids. Six numbers in identical
          blocks invited the reader to reconcile them, and no note was going to beat
          the layout saying they should. */}
      {(() => {
        const fmtShort = (d) => d.toLocaleDateString(hi ? 'hi-IN' : 'en-GB', { day: '2-digit', month: 'short' })
        const span = scored
          ? (fmtShort(scored.start) === fmtShort(scored.end)
            ? fmtShort(scored.start)
            : `${fmtShort(scored.start)} – ${fmtShort(scored.end)}`)
          : null
        const missed = Math.max(0, totalDue - totalDone)
        const share = totalDue ? Math.round((totalDone / totalDue) * 100) : null
        return (
          <div style={{ marginBottom: 16 }}>
            <div style={{
              display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap',
              fontSize: 10.5, fontWeight: 800, letterSpacing: '0.05em',
              textTransform: 'uppercase', color: C.faint, marginBottom: 8,
            }}>
              <span>{hi ? 'इस अवधि में' : 'In this period'}</span>
              {/* Printed, because "11 of 11" only made sense once you knew a single
                  day was being scored — and nothing said so. */}
              {span && <span style={{ letterSpacing: 0, textTransform: 'none', fontWeight: 600 }}>{span}</span>}
            </div>

            {totalDue === 0 ? (
              <div style={{ fontSize: 13.5, color: C.tl, lineHeight: 1.6 }}>
                {hi
                  ? 'इस अवधि में इनका कोई काम आना नहीं था।'
                  : 'None of their work came due in this period.'}
              </div>
            ) : (
              <>
                <div style={{ height: 10, borderRadius: 999, background: C.cardAlt, overflow: 'hidden', marginBottom: 8 }}>
                  <div style={{
                    height: '100%', borderRadius: 999,
                    width: `${share}%`,
                    background: share >= 90 ? C.green : share >= 60 ? C.yellow : C.red,
                  }} />
                </div>
                <div style={{ fontSize: 15, fontWeight: 700, color: C.text, lineHeight: 1.5 }}>
                  {hi
                    ? `${totalDue} में से ${totalDone} काम हुए`
                    : `${totalDone} of ${totalDue} jobs done`}
                  {missed > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowMissed((v) => !v)}
                      title={hi ? 'कौन से?' : 'which ones?'}
                      style={{
                        background: 'transparent', padding: 0, color: C.red,
                        font: 'inherit', textDecoration: 'underline',
                        textDecorationStyle: 'dotted', textUnderlineOffset: 3,
                      }}
                    >
                      {hi ? `, ${missed} नहीं हुए` : `, ${missed} not done`}
                    </button>
                  )}
                </div>
                <div style={{ fontSize: 12, color: C.faint, marginTop: 3 }}>
                  {hi
                    ? `${jobs.length} अलग-अलग काम · दोहराने वाला काम हर बार गिना जाता है`
                    : `across ${jobs.length} different jobs · recurring work counts each time it came due`}
                </div>

                {/* Just the shortfalls. They are in the band lists below too, but
                    finding them there means scanning every job for a red mark. */}
                {showMissed && (
                  <div style={{ display: 'grid', gap: 5, marginTop: 10 }}>
                    {jobs.filter((r) => r.missed > 0).map(({ task, expected, done, missed: n }) => {
                      const fk = taskFrequency(task)
                      const f = FREQUENCY_MAP[fk] || {}
                      return (
                        <div key={task.id} style={{
                          display: 'flex', alignItems: 'center', gap: 9,
                          padding: '7px 10px', borderRadius: 8,
                          border: `1px solid ${C.red}33`,
                        }}>
                          <span style={{
                            fontSize: 9.5, fontWeight: 800, letterSpacing: '0.04em',
                            textTransform: 'uppercase', whiteSpace: 'nowrap', flexShrink: 0,
                            color: f.ink || C.tl, background: f.tint || C.cardAlt,
                            borderRadius: 999, padding: '2px 7px',
                          }}>
                            {frequencyLabel(fk, lang)}
                          </span>
                          <span style={{ minWidth: 0, flex: 1, fontSize: 12.5, color: C.text }}>
                            {hi && task.title_hi ? task.title_hi : task.title}
                            <span style={{ display: 'block', fontSize: 10.5, color: C.faint, marginTop: 1 }}>
                              {propName(task.property, lang)}
                              {task.department ? ` · ${deptName(task.department, lang)}` : ''}
                            </span>
                          </span>
                          <span
                            title={hi ? `${expected} बार आना था, ${done} बार हुआ` : `came due ${expected}, done ${done}`}
                            style={{ fontSize: 12, fontWeight: 800, color: C.red, whiteSpace: 'nowrap', flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}
                          >
                            {n} {hi ? 'बार नहीं' : n === 1 ? 'time missed' : 'times missed'}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                )}
              </>
            )}

            {/* Right now, as one line. Not a second grid to compare against. */}
            <div style={{ marginTop: 14, paddingTop: 12, borderTop: `1px solid ${C.border}` }}>
              <div style={{
                fontSize: 10.5, fontWeight: 800, letterSpacing: '0.05em',
                textTransform: 'uppercase', color: C.faint, marginBottom: 6,
              }}>
                {hi ? 'इस वक़्त' : 'Right now'}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 14, color: C.text, lineHeight: 1.5 }}>
                  <b style={{ fontSize: 17 }}>{person.openNow || 0}</b>
                  {hi ? ' काम अभी बाकी हैं' : ' jobs still on their list'}
                  {person.overdueNow > 0
                    ? <span style={{ color: C.red }}>{hi ? `, ${person.overdueNow} की तारीख़ निकल गई` : `, ${person.overdueNow} past its date`}</span>
                    : <span style={{ color: C.faint }}>{hi ? ', कोई देरी से नहीं' : ', none past its date'}</span>}
                </span>
                {!!person.openNow && (
                  <button
                    type="button"
                    onClick={() => setShowOpen((v) => !v)}
                    style={{ background: 'transparent', color: C.maroon, fontSize: 12.5, fontWeight: 700, padding: '2px 0' }}
                  >
                    {showOpen ? (hi ? 'छिपाएँ' : 'hide') : (hi ? 'कौन से?' : 'which ones?')}
                  </button>
                )}
              </div>

              {/* Recurring work reopens, which is the only reason these two
                  sections cannot be added together. Said once, here, where the
                  question arises. */}
              <div style={{ fontSize: 11, color: C.faint, marginTop: 5, lineHeight: 1.5 }}>
                {hi
                  ? 'दोहराने वाला काम फिर आता है — सोमवार का पूरा हुआ रोज़ का काम आज दोबारा बाकी है।'
                  : 'Recurring work comes back — a daily job finished on Monday is on the list again today.'}
              </div>

              {showOpen && (
                openRows === null
                  ? <div style={{ padding: '8px 2px' }}><Loader label={t.loading} /></div>
                  : (
                    <div style={{ display: 'grid', gap: 5, marginTop: 8 }}>
                      {(() => {
                        const dueIds = new Set(jobs.map((r) => r.task.id))
                        const both = openRows.filter((r) => dueIds.has(r.id)).length
                        const other = openRows.length - both
                        if (!openRows.length) return null
                        return (
                          <div style={{ fontSize: 11, color: C.tl, lineHeight: 1.55, marginBottom: 3 }}>
                            {hi
                              ? `${both} इस अवधि में भी आने थे · ${other} किसी और शेड्यूल पर`
                              : `${both} also came due in this period · ${other} on a different schedule`}
                          </div>
                        )
                      })()}
                      {openRows.map((task) => {
                        const fk = taskFrequency(task)
                        const f = FREQUENCY_MAP[fk] || {}
                        const alsoDue = jobs.some((r) => r.task.id === task.id)
                        const late = task.due_date && task.due_date < todayISO()
                        return (
                          <div key={task.id} style={{
                            display: 'flex', alignItems: 'center', gap: 9,
                            padding: '7px 10px', borderRadius: 8,
                            border: `1px solid ${late ? `${C.red}33` : C.border}`,
                          }}>
                            <span style={{
                              fontSize: 9.5, fontWeight: 800, letterSpacing: '0.04em',
                              textTransform: 'uppercase', whiteSpace: 'nowrap', flexShrink: 0,
                              color: f.ink || C.tl, background: f.tint || C.cardAlt,
                              borderRadius: 999, padding: '2px 7px',
                            }}>
                              {frequencyLabel(fk, lang)}
                            </span>
                            <span style={{ minWidth: 0, flex: 1, fontSize: 12.5, color: C.text }}>
                              {hi && task.title_hi ? task.title_hi : task.title}
                              <span style={{ display: 'block', fontSize: 10.5, color: C.faint, marginTop: 1 }}>
                                {propName(task.property, lang)}
                                {task.due_date ? ` · ${hi ? 'तारीख़' : 'due'} ${fmtDate(task.due_date)}` : ''}
                              </span>
                            </span>
                            {!alsoDue && (
                              <span
                                title={hi ? 'इस अवधि में आना ही नहीं था' : 'was not due in this period'}
                                style={{ fontSize: 9.5, fontWeight: 800, color: C.faint, whiteSpace: 'nowrap', flexShrink: 0 }}
                              >
                                {hi ? 'अवधि से बाहर' : 'not due here'}
                              </span>
                            )}
                            {late && (
                              <span style={{ fontSize: 10, fontWeight: 800, color: C.red, whiteSpace: 'nowrap', flexShrink: 0 }}>
                                {hi ? 'देरी' : 'late'}
                              </span>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )
              )}
            </div>
          </div>
        )
      })()}

      {/* Their own days: how many jobs came due on each, and how many landed. */}
      {perDay.length > 0 && (
        <div style={{ marginBottom: 18 }}>
          <div style={{
            fontSize: 10.5, fontWeight: 800, letterSpacing: '0.05em',
            textTransform: 'uppercase', color: C.faint, marginBottom: 6,
          }}>
            {hi ? 'दिन के हिसाब से' : 'By day'}
          </div>
          {perDay.map((d) => (
            <div key={d.day} style={{
              display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 52px 52px 56px',
              gap: 8, alignItems: 'center', padding: '5px 2px', borderTop: `1px solid ${C.border}`,
            }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: d.absent ? C.faint : C.text }}>{fmtDay(d.day)}</span>
              <span style={{ fontSize: 12.5, textAlign: 'right', color: d.due ? C.tl : C.faint, fontVariantNumeric: 'tabular-nums' }}>
                {d.due || '—'}
              </span>
              <span style={{ fontSize: 13, fontWeight: 800, textAlign: 'right', color: d.done ? C.green : C.faint, fontVariantNumeric: 'tabular-nums' }}>
                {d.done}
              </span>
              <span style={{ fontSize: 11.5, fontWeight: 700, textAlign: 'right', color: C.faint }}>
                {/* "0 due" on a day off is true but says nothing. The word is
                    what stops the blank row reading as a day with no roster. */}
                {d.absent
                  ? (hi ? 'गैरहाज़िर' : 'absent')
                  : (d.due ? `${Math.max(0, d.due - d.done)} ${hi ? 'बचा' : 'left'}` : '')}
              </span>
            </div>
          ))}
          <div style={{ fontSize: 10.5, color: C.faint, marginTop: 6, lineHeight: 1.5 }}>
            {hi
              ? 'होने चाहिए थे · हुए · बचे'
              : 'should have happened · actually done · left'}
          </div>
        </div>
      )}

      {/* The convention, stated once. "3/4" is unreadable unless you already know
          it, and the reader of this page did not write it. */}
      {bands.length > 0 && (
        <div style={{
          fontSize: 11.5, color: C.tl, lineHeight: 1.6, marginBottom: 10,
          padding: '8px 11px', background: C.cardAlt, borderRadius: 9,
        }}>
          {hi
            ? 'हर काम पर "हुआ / आना था" — इस अवधि में कितनी बार आना था और कितनी बार हुआ।'
            : 'Each job shows times done / times it came due in this period.'}
          <span style={{ display: 'block', marginTop: 3, color: C.faint }}>
            {hi
              ? '✕ एक बार भी नहीं · ◔ कुछ बार · ✓ हर बार'
              : '✕ not once · ◔ some of the time · ✓ every time'}
          </span>
        </div>
      )}

      {/* Every job under its band, with the band's own score on the header. */}
      {bands.map((b) => {
        const f = FREQUENCY_MAP[b.fk] || {}
        return (
          <div key={b.fk} style={{ marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 7, flexWrap: 'wrap' }}>
              <span style={{
                fontSize: 10.5, fontWeight: 800, letterSpacing: '0.04em',
                textTransform: 'uppercase', whiteSpace: 'nowrap',
                color: f.ink || C.tl, background: f.tint || C.cardAlt,
                borderRadius: 999, padding: '2px 8px',
              }}>
                {frequencyLabel(b.fk, lang)}
              </span>
              <span style={{ fontSize: 12, color: C.tl }}>
                {b.done}/{b.due} {hi ? 'बार हुआ' : 'done of due'} · {b.rows.length} {hi ? 'काम' : 'jobs'}
              </span>
            </div>

            <div style={{ display: 'grid', gap: 6 }}>
              {b.rows.map(({ task, expected, done, missed }) => (
                <div key={task.id} style={{
                  display: 'flex', alignItems: 'center', gap: 10,
                  padding: '8px 11px', borderRadius: 9,
                  border: `1px solid ${missed > 0 ? `${C.red}33` : C.border}`,
                  background: missed > 0 ? undefined : C.cardAlt,
                }}>
                  {/* done / partly / not at all, before the numbers */}
                  <Icon
                    name={missed === 0 ? 'check' : done > 0 ? 'clock' : 'close'}
                    size={14}
                    color={missed === 0 ? C.green : done > 0 ? C.yellow : C.red}
                  />
                  <span style={{ minWidth: 0, flex: 1, fontSize: 13, fontWeight: 600, color: C.text }}>
                    {hi && task.title_hi ? task.title_hi : task.title}
                    <span style={{ display: 'block', fontSize: 11, color: C.faint, marginTop: 2 }}>
                      {propName(task.property, lang)}
                      {task.department ? ` · ${deptName(task.department, lang)}` : ''}
                    </span>
                  </span>
                  <span
                    title={hi
                      ? `${expected} बार आना था, ${done} बार हुआ`
                      : `came due ${expected} time${expected === 1 ? '' : 's'}, done ${done}`}
                    style={{
                      fontSize: 12.5, fontWeight: 800, flexShrink: 0,
                      fontVariantNumeric: 'tabular-nums',
                      color: missed > 0 ? C.red : C.green,
                    }}
                  >
                    {done}/{expected}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )
      })}

      {jobs.length === 0 && (
        <EmptyState icon={null} title={hi ? 'इस अवधि में कुछ आना नहीं था' : 'Nothing came due in this period'} />
      )}
    </Modal>
  )
}

// Drill-down behind the "Overdue now" / "Open now" tiles. Those two are live
// snapshots rather than period figures, so this fetches the actual rows on open
// instead of reusing the aggregates.
function TaskListModal({ C, lang, t, mode, scope, person, people, onClose }) {
  const hi = lang === 'hi'
  const overdue = mode === 'overdue'
  const [rows, setRows] = useState(null)
  const [err, setErr] = useState('')

  useEffect(() => {
    const today = todayISO()
    // By the task's venue and department, not by a list of people — see the note
    // on openRows in the parent. Querying a person list dropped whatever was
    // assigned to somebody that list leaves out, while the tile still counted it.
    let q = supabase
      .from('tasks')
      .select('id, title, title_hi, assigned_to, assignee_name, property, department, due_date, status, priority')
      .neq('status', TASK_STATUS.COMPLETED)
      .not('assigned_to', 'is', null)
      .order('due_date', { ascending: true, nullsFirst: false })
      .limit(200)
    if (scope?.property) q = q.eq('property', scope.property)
    if (scope?.department) q = q.eq('department', scope.department)
    if (person && person !== 'all') q = q.eq('assigned_to', person)
    if (overdue) q = q.lt('due_date', today)
    q.then(({ data, error }) => { setErr(error?.message || ''); setRows(data || []) })
  }, [scope?.property, scope?.department, person, overdue])

  // resolve the assignee's Hindi name from the people list we already hold
  const nameOf = (r) => {
    const m = people.find((p) => p.id === r.assigned_to)
    return (m && personName(m, lang)) || r.assignee_name || '—'
  }
  const daysLate = (due) => Math.max(0, Math.round((Date.now() - new Date(due).getTime()) / 86400000))

  return (
    <Modal
      open onClose={onClose}
      title={overdue
        ? (hi ? 'अभी ओवरड्यू टास्क' : 'Overdue tasks')
        : (hi ? 'अभी बाकी टास्क' : 'Open tasks')}
      footer={<Button variant="ghost" onClick={onClose} full>{t.close}</Button>}
    >
      {err && <div style={{ color: C.red, fontSize: 13, marginBottom: 10 }}>{err}</div>}
      {rows === null ? (
        <Loader label={t.loading} />
      ) : rows.length === 0 ? (
        <EmptyState icon={null} title={t.noData} />
      ) : (
        <div style={{ display: 'grid', gap: 8 }}>
          {rows.map((r) => {
            const sc = statusColors(r.status, C)
            return (
              <div
                key={r.id}
                style={{
                  border: `1px solid ${C.border}`, borderLeft: `3px solid ${overdue ? C.red : sc.color}`,
                  borderRadius: 10, padding: '9px 11px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 700, color: C.text }}>
                      {(hi && r.title_hi) || r.title}
                    </div>
                    <div style={{ fontSize: 12, color: C.tl, marginTop: 2 }}>
                      {nameOf(r)} · {propName(r.property, lang)}
                      {r.department ? ` · ${deptName(r.department, lang)}` : ''}
                    </div>
                  </div>
                  <span style={{ fontSize: 11, fontWeight: 700, color: sc.color, background: sc.bg, padding: '2px 8px', borderRadius: 999, whiteSpace: 'nowrap', flexShrink: 0 }}>
                    {t[sc.key]}
                  </span>
                </div>
                {r.due_date && (
                  <div style={{ fontSize: 11.5, marginTop: 4, color: overdue ? C.red : C.faint, fontWeight: overdue ? 700 : 500 }}>
                    {overdue
                      ? `${hi ? 'ड्यू' : 'Due'} ${fmtDate(r.due_date)} · ${daysLate(r.due_date)} ${hi ? 'दिन देर' : 'days late'}`
                      : `${t.dueDate}: ${fmtDate(r.due_date)}`}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </Modal>
  )
}
