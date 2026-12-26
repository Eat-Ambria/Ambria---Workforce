// @vitest-environment jsdom
//
// The 15-day valet plan: venues down the side, dates across. What matters is
// that a booked event is not listed twice, an unbooked one is marked, and a
// venue-locked admin never sees another venue's functions.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import ValetPlan, { planDates, slotKey } from './ValetPlan'
import { light } from '../../constants/colors'
import { VALET_MATRIX } from '../../constants/valetMatrix'
import { ThemeProvider } from '../../context/ThemeContext'
import { LangProvider } from '../../context/LangContext'

afterEach(cleanup)

const TODAY = '2026-12-19'
const PP = { code: 'pp' }
const EX = { code: 'ex' }

const booking = {
  id: 'b1', property: 'pp', event_date: '2026-12-20', event_time: '19:00',
  customer_name: 'Sharma', guests: 350, staff_total: 12, function_type: 'Wedding',
}
// rows as fnbFp.js shapes them from the F&B app's Function Plans list
const functions = [
  // the same function as the booking (F&B time edited to the minute): must not show twice
  { id: 'f1', date: '2026-12-20', time: '19:03', guest: 'SHARMA', venue: 'Ambria Pushpanjali', code: 'pp', pax: 350, paxFrom: 'lms', fpReady: true, valetStart: '07:00 PM', valetEnd: '01:00 AM' },
  // an Exotica function with no booking, FP already sent to kitchen
  { id: 'f2', date: '2026-12-21', time: '12:30', guest: 'Gupta', venue: 'Ambria Exotica', code: 'ex', pax: 200, paxFrom: 'lms', fnType: 'Sangeet', fpReady: true, valetStart: '05:00 PM', valetEnd: '' },
  // outdoor catering: its own row, all-venue admins only
  { id: 'f3', date: '2026-12-22', time: '18:30', guest: 'Kapoor', venue: 'Outdoor Catering (ODC)', code: null, pax: 30, paxFrom: 'fnb', fpReady: false, valetStart: '', valetEnd: '' },
  // past the 15 days: left out
  { id: 'f4', date: '2027-01-10', time: '19:00', guest: 'Late', venue: 'Ambria Exotica', code: 'ex', pax: 90, fpReady: false },
]

const renderPlan = (props = {}) => render(
  <ThemeProvider><LangProvider><ValetPlan
    C={light} lang="en" today={TODAY} maxDate="2027-12-19"
    visibleProps={[PP, EX]} scopeAll bookings={[booking]} loading={false}
    functions={functions} fnLoading={false} fnError="" matrix={VALET_MATRIX}
    onEditBooking={vi.fn()} onCreate={vi.fn()}
    {...props}
  /></LangProvider></ThemeProvider>,
)

describe('ValetPlan', () => {
  it('covers fifteen days from today', () => {
    const d = planDates(TODAY)
    expect(d).toHaveLength(15)
    expect(d[0]).toBe(TODAY)
    expect(d[14]).toBe('2027-01-02')
  })

  it('matches a booking to its LMS event however the time is written', () => {
    expect(slotKey('Sharma ', '19:00')).toBe(slotKey('sharma', '07:00 PM'))
  })

  it('shows the booking once, and the unbooked functions as such', () => {
    renderPlan()
    expect(screen.getByText(/Pushpanjali/)).toBeTruthy()
    // outdoor catering is not a venue: no valet, not shown
    expect(screen.queryByText('Outdoor / other')).toBeNull()
    expect(screen.queryByTitle('Kapoor')).toBeNull()
    // each box: pax, then the valet time from the FP
    expect(screen.getByTitle('Sharma').textContent.replace(/\s+/g, ' ')).toBe('350PAXfrom 7 PM✓ Booked')
    expect(screen.getByTitle('Gupta').textContent.replace(/\s+/g, ' ')).toBe('200PAXSangeetfrom 5 PM')
    // the booked F&B function is not listed a second time; past 15 days is left out
    expect(screen.queryAllByTitle('SHARMA')).toHaveLength(0)
    expect(screen.queryByTitle('Late')).toBeNull()
  })

  it('sums the fortnight at the top', () => {
    renderPlan()
    expect(screen.getByText('Functions in the next 15 days').previousSibling.textContent).toBe('2')
    expect(screen.getByText('Valet booked', { selector: 'span[style*="display: block"]' }).previousSibling.textContent).toBe('1')
    expect(screen.getByText('Valet still to book').previousSibling.textContent).toBe('1')
  })

  it('tapping a function shows its details, and Book valet opens the form prefilled', () => {
    const onCreate = vi.fn()
    renderPlan({ onCreate })
    fireEvent.click(screen.getByTitle('Gupta'))
    expect(screen.getByText('Valet not booked yet', { selector: 'div' })).toBeTruthy()
    expect(screen.getByText('Sent to kitchen')).toBeTruthy()
    expect(screen.getAllByText('Sangeet')).toHaveLength(2)   // the box, and the Function row
    expect(screen.getByText('from 5 PM')).toBeTruthy()   // the detail window (the box splits it to wrap)
    fireEvent.click(screen.getByText('Book valet'))
    expect(onCreate).toHaveBeenCalledWith('2026-12-21', expect.objectContaining({ property: 'ex', guests: 200, customer_name: 'Gupta', event_time: '12:30' }))
  })

  it('tapping a booking offers to edit it', () => {
    const onEditBooking = vi.fn()
    renderPlan({ onEditBooking })
    fireEvent.click(screen.getByTitle('Sharma'))
    expect(screen.getByText('12')).toBeTruthy()
    fireEvent.click(screen.getByText('Edit booking'))
    expect(onEditBooking).toHaveBeenCalledWith(booking)
  })

  it('a booking can be cancelled from its detail window', async () => {
    const onCancelBooking = vi.fn().mockResolvedValue(true)
    renderPlan({ onCancelBooking })
    fireEvent.click(screen.getByTitle('Sharma'))
    fireEvent.click(screen.getByText('Cancel booking'))
    expect(onCancelBooking).toHaveBeenCalledWith(booking)
    // the window closes once the booking is gone
    await screen.findByTitle('Sharma')
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByText('Cancel booking')).toBeNull()
  })

  it('prints the plan with pax, and without', () => {
    const doc = { write: vi.fn(), close: vi.fn() }
    const open = vi.spyOn(window, 'open').mockReturnValue({ document: doc, focus: vi.fn(), print: vi.fn() })
    renderPlan()
    fireEvent.click(screen.getByText('PDF with pax'))
    const withPax = doc.write.mock.calls[0][0]
    expect(withPax).not.toContain('Gupta')   // no guest names on paper
    // one line on top: the dates and the day count; no title, no "Printed"
    expect(withPax).toContain('<span>15 days</span>')
    expect(withPax).not.toContain('Printed')
    expect(withPax.split('</head>')[1]).not.toContain('Valet plan —')   // only the tab title keeps it
    expect(withPax).toContain('200 pax')
    expect(withPax).toMatch(/from 7\u00a0PM/)   // valet start only
    expect(withPax).not.toContain('1 AM')
    expect(withPax).toContain('✓ Booked')
    fireEvent.click(screen.getByText('PDF without pax'))
    const noPax = doc.write.mock.calls[1][0]
    expect(noPax).not.toContain('Gupta')
    expect(noPax).toMatch(/from 5\u00a0PM/)
    expect(noPax).not.toMatch(/\d pax/)
    open.mockRestore()
  })

  it('steps between fortnights and opens past dates to look at, not to book', () => {
    const onStartChange = vi.fn()
    const past = { id: 'p1', date: '2026-12-10', time: '19:00', guest: 'Old', venue: 'Ambria Exotica', code: 'ex', pax: 120, paxFrom: 'lms', valetStart: '07:00 PM', valetEnd: '11:00 PM' }
    renderPlan({ start: '2026-12-04', onStartChange, onSaveStaff: vi.fn(), functions: [...functions, past] })
    expect(screen.getByText('Functions in these 15 days')).toBeTruthy()
    expect(screen.getByText(/past dates — no new bookings/)).toBeTruthy()
    // staff numbers on a past date can still be changed
    fireEvent.doubleClick(within(screen.getByTitle('Old').parentElement).getByText('Driver'))
    expect(screen.getByText('Valet staff')).toBeTruthy()
    fireEvent.click(screen.getByText('Cancel'))
    // the past function is there, and opens, but offers no booking
    fireEvent.click(screen.getByTitle('Old'))
    expect(screen.getByText('Valet not booked yet', { selector: 'div' })).toBeTruthy()
    expect(screen.queryByText('Book valet')).toBeNull()
    fireEvent.click(screen.getByText('Close'))
    // no "+" on past days
    expect(screen.queryAllByLabelText('Add booking')).toHaveLength(0)
    fireEvent.click(screen.getByLabelText('Next 15 days'))
    expect(onStartChange).toHaveBeenLastCalledWith('2026-12-19')
    fireEvent.click(screen.getByText('Today'))
    expect(onStartChange).toHaveBeenLastCalledWith(TODAY)
  })

  it('takes a custom date frame: From/To, 7/15/30 chips, arrows step by its length', () => {
    const onStartChange = vi.fn()
    const onDaysChange = vi.fn()
    renderPlan({ start: TODAY, onStartChange, days: 7, onDaysChange })
    expect(planDates(TODAY, 7)).toHaveLength(7)
    expect(screen.getByText('Functions in the next 7 days')).toBeTruthy()
    const end = screen.getByRole('button', { name: 'End date' })
    expect(end.dataset.value).toBe('2026-12-25')
    fireEvent.click(screen.getByText('30 days'))
    expect(onDaysChange).toHaveBeenLastCalledWith(30)
    // our own calendar: open it, pick the 28th
    fireEvent.click(end)
    const cal = screen.getByRole('dialog', { name: 'End date' })
    expect(cal.querySelector('[data-day="2026-12-18"]').disabled).toBe(true)   // before From
    fireEvent.click(cal.querySelector('[data-day="2026-12-28"]'))
    expect(onDaysChange).toHaveBeenLastCalledWith(10)
    fireEvent.click(screen.getByLabelText('Next 7 days'))
    expect(onStartChange).toHaveBeenLastCalledWith('2026-12-26')
  })

  it('Key Man / Driver / Guard: a double-click opens a pop-up to change them', async () => {
    const onSaveStaff = vi.fn(async () => true)
    const onCreate = vi.fn()
    const b = { ...booking, staff_breakdown: [{ role: 'Key Man', count: 2 }, { role: 'Driver', count: 8 }, { role: 'Guard', count: 2 }] }
    renderPlan({ bookings: [b], onSaveStaff, onCreate, planStaff: {} })
    // a booking: its saved counts
    fireEvent.doubleClick(screen.getByLabelText('Driver: 8'))
    expect(screen.getByText('Valet staff')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Driver'), { target: { value: '10' } })
    fireEvent.click(screen.getByLabelText('Guard +1'))
    expect(screen.getByText('Total staff').nextSibling.textContent).toBe('15')
    fireEvent.click(screen.getByText('Save'))
    await vi.waitFor(() => expect(onSaveStaff).toHaveBeenLastCalledWith(expect.objectContaining({ booking: b }), [
      { role: 'Key Man', count: 2 }, { role: 'Driver', count: 10 }, { role: 'Guard', count: 3 },
    ]))
    await vi.waitFor(() => expect(screen.queryByText('Valet staff')).toBeNull())
    // Gupta at Exotica is not booked: the same pop-up, no booking form
    const gupta = screen.getByTitle('Gupta').parentElement
    fireEvent.doubleClick(within(gupta).getByText('Guard'))
    fireEvent.change(screen.getByLabelText('Guard'), { target: { value: '3' } })
    fireEvent.click(screen.getByText('Save'))
    await vi.waitFor(() => expect(onSaveStaff).toHaveBeenCalledTimes(2))
    const [entry, list] = onSaveStaff.mock.calls[1]
    expect(entry.fn.id).toBe('f2')
    expect(list.find((y) => y.role === 'Guard').count).toBe(3)
    expect(onCreate).not.toHaveBeenCalled()
  })

  it('shows counts typed into an unbooked box, and prints them', () => {
    const doc = { write: vi.fn(), close: vi.fn() }
    const open = vi.spyOn(window, 'open').mockReturnValue({ document: doc, focus: vi.fn(), print: vi.fn() })
    renderPlan({ planStaff: { f2: { fn_id: 'f2', key_man: 1, driver: 5, guard: 2 } } })
    const gupta = screen.getByTitle('Gupta').parentElement
    expect(within(gupta).getByLabelText('Driver: 5')).toBeTruthy()
    fireEvent.click(screen.getByText('PDF without pax'))
    const html = doc.write.mock.calls[0][0]
    // full names, not K / D / G (by request)
    expect(html).toContain('<i>Key Man</i><b>1</b>')
    expect(html).toContain('<i>Driver</i><b>5</b>')
    expect(html).toContain('<i>Guard</i><b>2</b>')
    expect(html).not.toContain('K = Key Man')
    open.mockRestore()
  })

  it('a function with no valet time in its FP: Add time saves one, and it shows', async () => {
    const mehra = { id: 'f5', date: '2026-12-22', time: '18:30', guest: 'Mehra', venue: 'Ambria Exotica', code: 'ex', pax: 40, paxFrom: 'fnb', fpReady: false, valetStart: '', valetEnd: '' }
    const onSaveTime = vi.fn().mockResolvedValue(true)
    const { unmount } = renderPlan({ functions: [...functions, mehra], onSaveTime })
    // FP time already there: no Add time on that box
    expect(within(screen.getByTitle('Gupta').parentElement).queryByText('Add time')).toBeNull()
    fireEvent.click(within(screen.getByTitle('Mehra').parentElement).getByText('Add time'))
    // our own picker: tap 6 (PM is the default), then :15, then back to :00
    fireEvent.click(screen.getByLabelText('6 PM'))
    fireEvent.click(screen.getByLabelText(':15'))
    expect(screen.getByText('6:15 PM')).toBeTruthy()
    fireEvent.click(screen.getByLabelText(':00'))
    fireEvent.click(screen.getByText('Save'))
    await vi.waitFor(() => expect(onSaveTime).toHaveBeenCalled())
    expect(onSaveTime.mock.calls[0][0].fn.id).toBe('f5')
    expect(onSaveTime.mock.calls[0][1]).toBe('18:00')
    unmount()
    // once saved, the box shows it, staff stays the chart's suggestion, and the PDF prints it
    const doc = { write: vi.fn(), close: vi.fn() }
    const open = vi.spyOn(window, 'open').mockReturnValue({ document: doc, focus: vi.fn(), print: vi.fn() })
    renderPlan({ functions: [...functions, mehra], onSaveTime, planStaff: { f5: { fn_id: 'f5', valet_start: '18:00', key_man: null, driver: null, guard: null } } })
    const box = screen.getByTitle('Mehra').parentElement
    expect(screen.getByTitle('Mehra').textContent.replace(/\s+/g, ' ')).toBe('40PAXfrom 6 PM')
    expect(within(box).getByText('Edit time')).toBeTruthy()
    expect(within(box).getByLabelText(/^Driver: \d+$/)).toBeTruthy()
    fireEvent.click(screen.getByText('PDF without pax'))
    expect(doc.write.mock.calls[0][0]).toMatch(/from 6\u00a0PM/)
    open.mockRestore()
  })

  it('on a phone: compact stats, no "+" boxes, pax-only venue labels', () => {
    const mm = window.matchMedia
    window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} })
    try {
      renderPlan()
      expect(screen.getByText('To book').previousSibling.textContent).toBe('1')
      expect(screen.queryAllByLabelText('Add booking')).toHaveLength(0)
      // the venue label is just its pax, without the function count
      expect(screen.queryByText(/function/)).toBeNull()
    } finally {
      window.matchMedia = mm
    }
  })

  it('leaves outdoor catering out, and says where a pax came from', () => {
    const mehra = { id: 'f5', date: '2026-12-22', time: '18:30', guest: 'Mehra', venue: 'Ambria Exotica', code: 'ex', pax: 40, paxFrom: 'fnb', fpReady: false, valetStart: '', valetEnd: '' }
    renderPlan({ functions: [...functions, mehra] })
    expect(screen.queryByTitle('Kapoor')).toBeNull()
    fireEvent.click(screen.getByTitle('Mehra'))
    expect(screen.getByText(/from F&B — not found in LMS/)).toBeTruthy()
  })

  it('PDF: a busy day is one summary card, its functions listed on their own page', () => {
    const many = [0, 1, 2, 3].map((i) => ({ id: `m${i}`, date: '2026-12-24', time: '19:00', guest: `M${i}`, venue: 'Ambria Exotica', code: 'ex', pax: 100, paxFrom: 'lms', valetStart: '07:00 PM' }))
    const doc = { write: vi.fn(), close: vi.fn() }
    const open = vi.spyOn(window, 'open').mockReturnValue({ document: doc, focus: vi.fn(), print: vi.fn() })
    renderPlan({ functions: [...functions, ...many] })
    fireEvent.click(screen.getByText('PDF with pax'))
    const html = doc.write.mock.calls[0][0]
    expect(html).toContain('<b>4</b> functions')
    expect(html).toContain('see list 1 below')
    expect(html).toMatch(/1\. Thu, 24 Dec · Exotica — 4 functions · 400 pax|1\. Thu 24 Dec · Exotica — 4 functions · 400 pax/)
    expect((html.match(/<tr><td>\d<\/td>/g) || []).length).toBe(4)
    expect(html).toContain('id="fit"')   // the grid shrinks to one page if it must
    open.mockRestore()
  })

  it('Remarks: blank lines in the PDF when empty, the typed note when written', () => {
    localStorage.removeItem('valetPlanRemarks')
    const doc = { write: vi.fn(), close: vi.fn() }
    const open = vi.spyOn(window, 'open').mockReturnValue({ document: doc, focus: vi.fn(), print: vi.fn() })
    renderPlan()
    fireEvent.click(screen.getByText('PDF without pax'))
    // empty: one slim "Remarks: ____" line
    expect(doc.write.mock.calls[0][0]).toContain('<span class="rem-h">Remarks:</span><span class="rem-l"></span>')
    expect(doc.write.mock.calls[0][0].match(/class="rem-l"/g)).toHaveLength(1)
    fireEvent.click(screen.getByText('Remarks'))
    fireEvent.change(screen.getByLabelText('Remarks', { selector: 'textarea' }), { target: { value: 'Send 2 extra <drivers>\non 25 Dec' } })
    fireEvent.click(screen.getByText('Save'))
    fireEvent.click(screen.getByText('PDF with pax'))
    const html = doc.write.mock.calls[1][0]
    expect(html).toContain('Send 2 extra &lt;drivers&gt;<br>on 25 Dec')
    expect(html).not.toContain('class="rem-l"')
    expect(localStorage.getItem('valetPlanRemarks')).toBe('Send 2 extra <drivers>\non 25 Dec')
    localStorage.removeItem('valetPlanRemarks')
    open.mockRestore()
  })

  it('leaves Janakpuri off the plan', () => {
    const jpFn = { id: 'f6', date: '2026-12-22', time: '19:00', guest: 'Bansal', venue: 'Ambria Janakpuri', code: 'jp', pax: 80, paxFrom: 'lms', valetStart: '07:00 PM' }
    renderPlan({ visibleProps: [PP, EX, { code: 'jp' }], functions: [...functions, jpFn] })
    expect(screen.queryByText(/Janakpuri/)).toBeNull()
    expect(screen.queryByTitle('Bansal')).toBeNull()
  })

  it('shows a venue-locked admin their own venue only', () => {
    renderPlan({ visibleProps: [PP], scopeAll: false })
    expect(screen.queryByTitle('Gupta')).toBeNull()
    expect(screen.queryByTitle('Kapoor')).toBeNull()
    expect(screen.queryByText('No valet yet')).toBeNull()
  })
})

describe('fpVenueCode', () => {
  it('maps F&B venue names onto this app\'s venues', async () => {
    const { fpVenueCode } = await import('../../lib/fnbFp')
    expect(fpVenueCode('Ambria Pushpanjali')).toBe('pp')
    expect(fpVenueCode('Ambria Exotica')).toBe('ex')
    expect(fpVenueCode('Manaktala Farm')).toBe('mk')
    expect(fpVenueCode('Ambria Restro')).toBe('rs')
    expect(fpVenueCode('Outdoor Catering (ODC)')).toBeNull()
  })
})

describe('withLmsPax', () => {
  it('takes pax from the LMS contract matched on entry + date, nearest time first', async () => {
    const { withLmsPax, lmsRef } = await import('../../lib/fnbFp')
    const { lmsDateToIso } = await import('../../lib/lms')
    const { to24h } = await import('../../lib/time')
    const fns = [
      { id: 'LMS-V-00631-2026-12-20', time: '19:05', fpPax: 999, lms: lmsRef('LMS-V-00631-2026-12-20') },
      { id: 'LMS-V-00631-2026-12-20', time: '10:00', fpPax: 999, lms: lmsRef('LMS-V-00631-2026-12-20') },
      { id: 'LMS-C-00060-2026-12-20', time: '18:30', fpPax: 30, lms: lmsRef('LMS-C-00060-2026-12-20') },
    ]
    const contracts = [
      { entryNo: '00631', date: '20-12-2026', time: '10:00 AM', guests: 150 },
      { entryNo: '00631', date: '20-12-2026', time: '07:00 PM', guests: 300 },
    ]
    const out = withLmsPax(fns, contracts, lmsDateToIso, to24h)
    expect(out.map((f) => [f.pax, f.paxFrom])).toEqual([[300, 'lms'], [150, 'lms'], [30, 'fnb']])
  })
})

describe('niceName', () => {
  it('title-cases names however they were typed', async () => {
    const { niceName } = await import('./ValetPlan')
    expect(niceName('BHARAT JAIN')).toBe('Bharat Jain')
    expect(niceName('sandeep')).toBe('Sandeep')
    expect(niceName('YUKTI BHANDARI / ADITYA')).toBe('Yukti Bhandari / Aditya')
    expect(niceName('mr. nitin c/o mrs. shweta')).toBe('Mr. Nitin C/O Mrs. Shweta')
  })
})
