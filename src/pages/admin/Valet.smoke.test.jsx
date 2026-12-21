// @vitest-environment jsdom
//
// Renders the whole Valet page and opens the 15-Day Plan tab. A page that
// builds cleanly and throws on render is this codebase's recurring failure —
// on 2026-12-19 the plan's pax line read the LMS list a few lines above where
// it was declared, and every visit to Valet hit the error screen. Lint and the
// build said nothing; this would have.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

// any table, any filter: an empty list
function query() {
  const q = {}
  ;['select', 'eq', 'gte', 'lte', 'ilike', 'order', 'limit', 'in'].forEach((m) => { q[m] = () => q })
  q.then = (res, rej) => Promise.resolve({ data: [], error: null }).then(res, rej)
  return q
}
vi.mock('../../lib/supabase', () => ({
  supabase: { from: () => query(), rpc: () => Promise.resolve({ data: [], error: null }) },
}))

vi.mock('../../lib/lms', async (orig) => ({
  ...(await orig()),
  lmsVenueContracts: vi.fn(async () => [
    { rowId: 'c1', entryNo: '00762', date: '20-12-2026', time: '07:00 PM', customer: 'Gupta', guests: 260, venueId: 19 },
  ]),
  lmsContractsAge: () => 0,
}))

vi.mock('../../lib/fnbFp', async (orig) => ({
  ...(await orig()),
  loadFnbFunctions: vi.fn(async () => [{
    id: 'LMS-V-00762-2026-12-20', date: '2026-12-20', time: '19:00', guest: 'Gupta',
    venue: 'Ambria Exotica', code: 'ex', fpPax: 250, fpReady: true,
    valetStart: '07:00 PM', valetEnd: '01:00 AM', lms: { kind: 'V', entry: 762, date: '2026-12-20' },
  }]),
}))

// a fixed "today", so the function above sits inside the fifteen days
vi.mock('../../lib/time', async (orig) => ({ ...(await orig()), todayISO: () => '2026-12-19' }))

import Valet from './Valet'
import { ThemeProvider } from '../../context/ThemeContext'
import { LangProvider } from '../../context/LangContext'
import { AuthProvider, useAuth } from '../../context/AuthContext'
import { ConfirmProvider } from '../../components/common/ConfirmDialog'

// The app's route guard waits for the restored login before rendering a page;
// so does this.
function Gate() {
  const { user } = useAuth()
  return user ? <Valet /> : null
}

afterEach(() => { cleanup(); localStorage.removeItem('ambria_user') })

const draw = () => {
  localStorage.setItem('ambria_user', JSON.stringify({ id: 'u_sa', name: 'SA', role: 'sa', property: 'all' }))
  return render(
    <ThemeProvider><LangProvider><AuthProvider><ConfirmProvider>
      <Gate />
    </ConfirmProvider></AuthProvider></LangProvider></ThemeProvider>,
  )
}

describe('Valet page', () => {
  it('renders, and the 15-Day Plan shows FP valet time and LMS pax', async () => {
    draw()
    fireEvent.click(await screen.findByText('15-Day Plan'))
    // valet window from the FP, pax from LMS (260, not the F&B 250)
    const chip = await screen.findByTitle('Gupta')
    expect(chip.textContent.replace(/\s+/g, ' ')).toMatch(/^260\s*paxfrom 7 PM$/)
    expect(screen.queryByText('250')).toBeNull()
  })
})
