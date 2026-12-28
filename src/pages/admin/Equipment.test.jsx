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
  // pulled from Ops: hidden until "See Ops items" is ticked
  { id: 6, property: 'ex', name: 'Gas Boiler', size: null, qty: 3, status: 'not_marked', remarks: null, handled_by: null, sort: 4, ops_item_id: 900, ops_category: 'Cooking Equipment' },
]

const updates = []
const inserts = []
vi.mock('../../lib/supabase', () => {
  const chain = {
    select: () => chain, order: () => chain, eq: () => chain, limit: () => chain,
    update: (v) => { updates.push(v); return chain },
    insert: (v) => {
      inserts.push(v)
      const list = (Array.isArray(v) ? v : [v]).map((x, i) => ({ ...x, id: 100 + inserts.length * 10 + i }))
      return { select: () => Object.assign(Promise.resolve({ data: list, error: null }), { single: () => Promise.resolve({ data: list[0], error: null }) }) }
    },
    then: (ok) => Promise.resolve({ data: ROWS, error: null }).then(ok),
  }
  return { supabase: { from: () => chain } }
})
// Translation is faked: a test never calls Google.
vi.mock('../../lib/translate', () => ({
  translateToHindi: async (s) => `हि ${s}`,
  transliterateToHindi: async (s) => `नाम ${s}`,
}))
// Never reach the real Ops project from a test (the local .env has its key).
vi.mock('../../lib/opsSupabase', () => ({ opsSupabase: null }))
vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', role: 'sa', property: 'all' } }),
}))

const { default: Equipment } = await import('./Equipment')
const { ThemeProvider } = await import('../../context/ThemeContext')
const { LangProvider } = await import('../../context/LangContext')
const { ConfirmProvider } = await import('../../components/common/ConfirmDialog')

beforeEach(() => { updates.length = 0; inserts.length = 0 })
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
    expect(tabs.map((b) => b.textContent.replace(/\d+$/, ''))).toEqual(['Pushpanjali', 'Exotica', 'Manaktala', 'Restro', 'Janakpuri'])
    expect(screen.queryByRole('tab', { name: /^All/ })).toBeNull()
    expect(names()).toEqual(['Hot bain marie', 'Pulverizer', 'Microwave'])
    // the Excel's columns
    for (const h of ['Equipment', 'Size / type', 'Qty', 'Status', 'Remarks', 'Handled by']) {
      expect(screen.getByRole('columnheader', { name: h })).toBeTruthy()
    }
    // units, not rows: two pulverizers are two machines down
    expect(tile('Not working').textContent).toMatch(/^Not working2units$/)
    // four statuses; an old 'fixed' row (the bain maries) counts as working
    expect(screen.getAllByRole('button', { pressed: false }).filter((b) => b.hasAttribute('aria-pressed')).map((b) => b.textContent.replace(/\d+units?$/, '')))
      .toEqual(['Working', 'Working but unused', 'Not working', 'Not checked'])
    expect(tile('Working').textContent).toMatch(/^Working3units$/)
    expect(screen.queryByText('Recently fixed')).toBeNull()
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
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Working', 'Working but unused', 'Not working', 'Not checked'])
    fireEvent.click(screen.getByRole('option', { name: 'Working but unused' }))
    await waitFor(() => expect(updates.some((u) => u.status === 'unused')).toBe(true))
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

  it('shows only manual rows until "See Ops items" is ticked', async () => {
    draw()
    await screen.findAllByRole('tab')
    expect(names()).toEqual(['Hot bain marie', 'Pulverizer', 'Microwave'])
    expect(screen.getByRole('tab', { name: /Exotica/ }).textContent).toBe('Exotica3')
    const box = screen.getByRole('checkbox', { name: /See Ops items/ })
    expect(box.checked).toBe(false)
    expect(box.closest('label').textContent).toBe('See Ops items1')
    const order = () => screen.getAllByRole('tab').map((b) => b.textContent.replace(/\d+$/, ''))
    const before = order()
    fireEvent.click(box)
    expect(order()).toEqual(before)   // the tabs never move
    expect(screen.getByRole('tab', { name: /Exotica/ }).getAttribute('aria-selected')).toBe('true')
    expect(names()).toEqual(['Hot bain marie', 'Pulverizer', 'Microwave', 'Gas Boiler'])
    expect(screen.getByText('Ops inventory')).toBeTruthy()
    expect(tile('Not checked').textContent).toMatch(/^Not checked3units$/)
    fireEvent.click(box)
    expect(names()).toEqual(['Hot bain marie', 'Pulverizer', 'Microwave'])
  })

  it('the public view (readOnly) shows the same sheet with nothing to change', async () => {
    render(<ThemeProvider><LangProvider><ConfirmProvider><Equipment readOnly /></ConfirmProvider></LangProvider></ThemeProvider>)
    await screen.findAllByRole('tab')
    expect(screen.getByText('Kitchen machines at each venue — view only')).toBeTruthy()
    // the rows, as text: no inputs, no dropdown, no bin, no blank add-row, no Add button
    expect(screen.getAllByLabelText('Equipment').map((el) => el.textContent)).toEqual(['Hot bain marie', 'Pulverizer', 'Microwave'])
    expect(document.querySelectorAll('td input, td textarea').length).toBe(0)
    expect(screen.queryByRole('button', { name: 'Status' })).toBeNull()
    expect(screen.getAllByLabelText('Status').map((el) => el.textContent)).toEqual(['Working', 'Not working', 'Working'])
    expect(screen.queryByLabelText('Remove')).toBeNull()
    expect(screen.queryByLabelText('New equipment')).toBeNull()
    expect(screen.queryByRole('button', { name: /Add equipment/ })).toBeNull()
    expect(screen.queryByText(/saves as soon as you leave it/)).toBeNull()
    // looking around still works: tiles, search, Ops tick, venue tabs
    fireEvent.click(tile('Not working'))
    expect(screen.getAllByLabelText('Equipment').map((el) => el.textContent)).toEqual(['Pulverizer'])
    fireEvent.click(tile('Not working'))
    fireEvent.click(screen.getByRole('checkbox', { name: /See Ops items/ }))
    expect(screen.getAllByLabelText('Equipment').map((el) => el.textContent)).toContain('Gas Boiler')
    fireEvent.click(screen.getByRole('tab', { name: /Manaktala/ }))
    expect(screen.getAllByLabelText('Equipment').map((el) => el.textContent)).toEqual(['Walk-in', 'Deep fridge'])
    expect(updates).toHaveLength(0)
  })

  it('the public view on a phone lists each machine as a card, no sideways table', async () => {
    const mm = window.matchMedia
    window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} })
    try {
      render(<ThemeProvider><LangProvider><ConfirmProvider><Equipment readOnly /></ConfirmProvider></LangProvider></ThemeProvider>)
      await screen.findAllByRole('tab')
      expect(document.querySelector('table')).toBeNull()
      const cards = screen.getAllByRole('listitem')
      expect(cards.map((c) => within(c).getByLabelText('Equipment').textContent)).toEqual(['Hot bain marie', 'Pulverizer', 'Microwave'])
      const pulv = cards[1]
      expect(within(pulv).getByLabelText('Qty').textContent).toBe('×2')
      expect(within(cards[2]).queryByLabelText('Qty')).toBeNull()   // Microwave, one: no ×1
      expect(within(pulv).getByLabelText('Status').textContent).toBe('Not working')
      expect(within(pulv).getByLabelText('Size / type').textContent).toBe('1.5 kW')
      expect(within(pulv).getByLabelText('Handled by').textContent).toBe('Karan')
      expect(within(cards[0]).getByLabelText('Remarks').textContent).toBe('Both working')
      fireEvent.change(screen.getByLabelText('Search equipment'), { target: { value: 'tandoor' } })
      expect(screen.getByText('No equipment matches "tandoor"')).toBeTruthy()
    } finally {
      window.matchMedia = mm
    }
  })

  it('on a phone the status tiles hide behind one Status button until tapped', async () => {
    const mm = window.matchMedia
    window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} })
    try {
      draw()
      await screen.findAllByRole('tab')
      const btn = screen.getByRole('button', { name: 'Status counts' })
      expect(btn.textContent).toBe('Status')   // no counts on it
      expect(screen.queryByText('Not working', { selector: 'button[aria-pressed] span' })).toBeNull()
      fireEvent.click(btn)
      expect(btn.getAttribute('aria-expanded')).toBe('true')
      fireEvent.click(tile('Not working'))
      expect(names()).toEqual(['Pulverizer'])
      fireEvent.click(btn)
      expect(screen.queryByText('Not working', { selector: 'button[aria-pressed] span' })).toBeNull()
      expect(btn.textContent).toBe('Not working')   // a filter that is on still shows
    } finally {
      window.matchMedia = mm
    }
  })

  it('a manual row given a qty over 1 splits into that many rows of one', async () => {
    draw()
    await screen.findAllByRole('tab')
    const qty = screen.getAllByLabelText('Qty')[2]   // Microwave, qty 1
    fireEvent.focus(qty)
    fireEvent.change(qty, { target: { value: '3' } })
    fireEvent.blur(qty)
    await waitFor(() => expect(names()).toEqual(['Hot bain marie', 'Pulverizer', 'Microwave', 'Microwave', 'Microwave']))
    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toHaveLength(2)
    expect(inserts[0][0]).toMatchObject({ property: 'ex', name: 'Microwave', qty: 1, status: 'working', sort: 3 })
    expect(updates.some((u) => u.qty != null)).toBe(false)   // the original stays at 1
    expect(screen.getAllByLabelText('Qty').map((el) => el.value)).toEqual(['2', '2', '1', '1', '1'])
  })

  it('the public view in Hindi shows translated names and Devanagari people; the admin sheet stays English', async () => {
    localStorage.setItem('ambria_lang', 'hi')
    try {
      render(<ThemeProvider><LangProvider><ConfirmProvider><Equipment readOnly /></ConfirmProvider></LangProvider></ThemeProvider>)
      await screen.findAllByRole('tab')
      await waitFor(() => expect(screen.getAllByLabelText('उपकरण').map((el) => el.textContent)).toEqual(['हि Hot bain marie', 'हि Pulverizer', 'हि Microwave']))
      await waitFor(() => expect(screen.getAllByLabelText('देखरेख')[0].textContent).toBe('नाम Karan'))
      expect(screen.getAllByLabelText('टिप्पणी')[0].textContent).toBe('हि Both working')
      expect(screen.getAllByLabelText('साइज़ / प्रकार')[1].textContent).toBe('1.5 kW')   // no word to translate
      cleanup()
      // the editable sheet never shows (or saves) a translation
      draw()
      await screen.findAllByRole('tab')
      expect(screen.getAllByLabelText('उपकरण').map((el) => el.value)).toEqual(['Hot bain marie', 'Pulverizer', 'Microwave'])
    } finally {
      localStorage.removeItem('ambria_lang')
    }
  })
})
