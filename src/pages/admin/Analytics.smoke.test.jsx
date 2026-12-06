// @vitest-environment jsdom
//
// A render smoke test for Analytics, plus the one sum the page is opened for:
// the day table's "done" counts the same roster jobs as its "due". It used to
// read every completion on record, so a day could show more done than due.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { todayISO } from '../../lib/time'

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d) }

const USERS = [
  { id: 'u1', name: 'Asha', role: 'e', property: 'pp', department: 'housekeeping' },
  { id: 'u2', name: 'Ravi', role: 'e', property: 'pp', department: 'housekeeping' },
]
const TASKS = [
  { id: 't1', title: 'Sweep lobby', category: 'daily', property: 'pp', department: 'housekeeping', assigned_to: 'u1' },
  { id: 't2', title: 'Mop hall', category: 'daily', property: 'pp', department: 'housekeeping', assigned_to: 'u2' },
]
const job = (t, day) => ({ task_id: t.id, task_date: day, title: t.title, property: t.property, department: t.department, category: t.category, assigned_to: t.assigned_to })
// Yesterday: Asha did hers, Ravi did not. A one-off completion by someone off
// the roster must not show up as "done" against roster work.
const COMPS = [
  job(TASKS[0], daysAgo(1)),
  { task_id: 'x', task_date: daysAgo(1), title: 'One-off', property: 'pp', department: 'housekeeping', category: 'daily', assigned_to: 'nobody' },
]

const TABLES = {
  users: USERS, tasks: TASKS, task_completions: COMPS,
  training_videos: [], training_progress: [], fire_extinguishers: [], wifi_services: [], chemical_usage: [],
  staff_absences: [],
}
const RPCS = {
  analytics_by_assignee: [{ assigned_to: 'u1', completed: 3, on_time: 2 }],
  analytics_repairs: [],
  analytics_open: [],
  analytics_person_day: [{ assigned_to: 'u1', day: daysAgo(1), done: 2, property: 'pp', department: 'housekeeping' }],
}

// Every builder method returns the builder; awaiting it gives the table's rows.
function query(rows) {
  const q = {}
  ;['select', 'eq', 'gte', 'lte', 'lt', 'gt', 'in', 'order', 'limit', 'range', 'neq', 'is'].forEach((m) => { q[m] = () => q })
  q.then = (res, rej) => Promise.resolve({ data: rows, error: null }).then(res, rej)
  return q
}
vi.mock('../../lib/supabase', () => ({
  supabase: {
    from: (t) => query(TABLES[t] || []),
    rpc: (name) => Promise.resolve({ data: RPCS[name] || [], error: null }),
  },
}))

import Analytics from './Analytics'
import { LangProvider } from '../../context/LangContext'
import { ThemeProvider } from '../../context/ThemeContext'

afterEach(cleanup)

describe('Analytics', () => {
  it('renders the glance view, and the details behind their button', async () => {
    render(<ThemeProvider><LangProvider><Analytics /></LangProvider></ThemeProvider>)
    expect(await screen.findByText('How each day went')).toBeTruthy()
    expect(screen.getByText('Who needs a nudge')).toBeTruthy()
    expect(screen.getByText('Missed, by kind of work')).toBeTruthy()
    expect(screen.getByText('Safety & upkeep')).toBeTruthy()
    // the "By job" lens is gone
    expect(screen.queryByText('By job')).toBeNull()
    expect(screen.queryByText('Due vs done')).toBeNull()
    fireEvent.click(screen.getByText(/^Full details/))
    expect(screen.getByText('Due vs done')).toBeTruthy()
    expect(screen.getByText("Each person's work")).toBeTruthy()
  })

  it('counts done against the same roster as due', async () => {
    // a weekday-agnostic check: yesterday had two daily jobs due, one done
    if (daysAgo(1) >= todayISO()) return
    render(<ThemeProvider><LangProvider><Analytics /></LangProvider></ThemeProvider>)
    await screen.findByText('How each day went')
    // the week so far may start today (Monday) — then nothing is scored yet
    const monday = new Date().getDay() === 1
    if (monday) return
    // the score over the scored days: Asha 1 of n, Ravi 0 of n — never above 50%
    const sentence = screen.getByText(/of the work due .* got done/)
    expect(Number(sentence.textContent.match(/(\d+)%/)[1])).toBeLessThanOrEqual(50)
    // Ravi missed, so he ranks first in the bars
    // (inside the bars panel — the staff picker lists them alphabetically)
    let panel = screen.getByText('Who needs a nudge')
    while (panel && !panel.querySelector('button')) panel = panel.parentElement
    const names = within(panel).getAllByText(/^(Asha|Ravi)$/).map((n) => n.textContent)
    expect(names[0]).toBe('Ravi')
  })
})
