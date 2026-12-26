// @vitest-environment jsdom
//
// The Equipment sheet: one venue at a time (no "All"), the Excel's columns in
// its order, units counted by status, and cells that save where they stand.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const ROWS = [
  { id: 1, property: 'mk', name: 'Walk-in', size: null, qty: 1, status: 'working', remarks: null, handled_by: null, sort: 1 },
  { id: 2, property: 'mk', name: 'Deep fridge', size: '400 L', qty: 1, status: 'not_marked', remarks: 'No status mark in the notes', handled_by: null, sort: 2 },
  { id: 3, property: 'ex', name: 'Hot bain marie', size: null, qty: 2, status: 'fixed', remarks: 'Both working', handled_by: 'Karan', sort: 1 },
  { id: 4, property: 'ex', name: 'Pulverizer', size: '1.5 kW', qty: 2, status: 'not_working', remarks: null, handled_by: 'Karan', sort: 2 },
  { id: 5, property: 'ex', name: 'Microwave', size: null, qty: 1, status: 'working', remarks: null, handled_by: null, sort: 3 },
]

const updates = []
vi.mock('../../lib/supabase', () => {
  const chain = {
    select: () => chain, order: () => chain, eq: () => chain, limit: () => chain,
    update: (v) => { updates.push(v); return chain },
    then: (ok) => Promise.resolve({ data: ROWS, error: null }).then(ok),
  }
  return { supabase: { from: () => chain } }
})
// Never reach the real Ops project from a test (the local .env has its key).
vi.mock('../../lib/opsSupabase', () => ({ opsSupabase: null }))
vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', role: 'sa', property: 'all' } }),
}))

const { default: Equipment } = await import('./Equipment')
const { ThemeProvider } = await import('../../context/ThemeContext')
const { LangProvider } = await import('../../context/LangContext')
const { ConfirmProvider } = await import('../../components/common/ConfirmDialog')

beforeEach(() => { updates.length = 0 })
afterEach(cleanup)

const draw = () => render(
  <ThemeProvider><LangProvider><ConfirmProvider><Equipment /></ConfirmProvider></LangProvider></ThemeProvider>,
)
const tile = (label) => screen.getByText(label, { selector: 'button[aria-pressed] span' }).closest('button')
const names = () => screen.getAllByLabelText('Equipment').map((el) => el.value)

describe('Equipment sheet', () => {
  it('opens on a venue, with no "All", and lists its rows in sheet order', async () => {
    draw()
    const tabs = await screen.findAllByRole('tab')
    expect(tabs.map((b) => b.textContent.replace(/\d+$/, ''))).toEqual(['Exotica', 'Manaktala', 'Pushpanjali', 'Restro', 'Janakpuri'])
    expect(screen.queryByRole('tab', { name: /^All/ })).toBeNull()
    expect(names()).toEqual(['Hot bain marie', 'Pulverizer', 'Microwave'])
    // the Excel's columns
    for (const h of ['Equipment', 'Size / type', 'Qty', 'Status', 'Remarks', 'Handled by']) {
      expect(screen.getByRole('columnheader', { name: h })).toBeTruthy()
    }
    // units, not rows: two pulverizers are two machines down
    expect(tile('Not working').textContent).toMatch(/^Not working2units$/)
    expect(tile('Recently fixed').textContent).toMatch(/^Recently fixed2units$/)
    expect(tile('Working').textContent).toMatch(/^Working1unit$/)
  })

  it('switches venue with the tabs', async () => {
    draw()
    fireEvent.click(await screen.findByRole('tab', { name: /Manaktala/ }))
    expect(names()).toEqual(['Walk-in', 'Deep fridge'])
    expect(screen.getByDisplayValue('400 L')).toBeTruthy()
  })

  it('saves a cell when you leave it, and a status straight away', async () => {
    draw()
    await screen.findAllByRole('tab')
    const handled = screen.getAllByLabelText('Handled by')[2]   // Microwave
    fireEvent.focus(handled)
    fireEvent.change(handled, { target: { value: '  Ramesh ' } })
    fireEvent.blur(handled)
    await waitFor(() => expect(updates.some((u) => u.handled_by === 'Ramesh')).toBe(true))

    const row = screen.getByDisplayValue('Pulverizer').closest('tr')
    fireEvent.click(within(row).getByLabelText('Status'))
    fireEvent.click(screen.getByRole('option', { name: 'Recently fixed' }))
    await waitFor(() => expect(updates.some((u) => u.status === 'fixed')).toBe(true))
  })

  it('a status tile filters the sheet', async () => {
    draw()
    await screen.findAllByRole('tab')
    fireEvent.click(tile('Not working'))
    expect(names()).toEqual(['Pulverizer'])
  })

  it('"Add equipment" clears a filter and puts the cursor in the new row', async () => {
    Element.prototype.scrollIntoView = () => {}
    draw()
    await screen.findAllByRole('tab')
    fireEvent.click(tile('Not working'))
    expect(screen.queryByLabelText('New equipment')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Add equipment/ }))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('New equipment')))
  })

  it('the search box narrows the sheet by any words, in name, size, remarks or handled-by', async () => {
    draw()
    await screen.findAllByRole('tab')
    const box = screen.getByLabelText('Search equipment')
    fireEvent.change(box, { target: { value: 'pulv' } })
    expect(names()).toEqual(['Pulverizer'])
    expect(screen.getByText('1 found')).toBeTruthy()
    expect(screen.queryByLabelText('New equipment')).toBeNull()   // no blank row while searching
    fireEvent.change(box, { target: { value: 'karan' } })          // handled by
    expect(names()).toEqual(['Hot bain marie', 'Pulverizer'])
    fireEvent.change(box, { target: { value: '1.5 pulverizer' } })  // words in any order, size too
    expect(names()).toEqual(['Pulverizer'])
    fireEvent.change(box, { target: { value: 'tandoor' } })
    expect(screen.getByText('No equipment matches "tandoor"')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('Clear search'))
    expect(names()).toEqual(['Hot bain marie', 'Pulverizer', 'Microwave'])
    // a search is kept when the venue changes
    fireEvent.change(box, { target: { value: 'fridge' } })
    fireEvent.click(screen.getByRole('tab', { name: /Manaktala/ }))
    expect(names()).toEqual(['Deep fridge'])
  })
})
