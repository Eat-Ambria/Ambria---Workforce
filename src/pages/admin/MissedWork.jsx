import { useMemo, useState } from 'react'
import { useColors } from '../../context/ThemeContext'
import {
  DEPARTMENT_MAP, deptName, propName, taskFrequency, frequencyLabel, FREQUENCY_MAP,
  scheduleText,
} from '../../constants/org'
import { Card, ProgressBar } from '../../components/common/UI'
import Icon from '../../components/common/Icon'

// What did NOT get done, split the way the roster is written.
//
// Every other figure on this page is built from task_completions, which gains a
// row only when work is finished — so the page could say what happened and never
// what did not. The gap has to be computed: what a job was OWED over the period
// (its own schedule) against what it was CREDITED. The difference is this.
//
// Grouped by frequency first, because a missed daily round and a missed monthly
// audit are not the same failure and should not be ranked against each other in
// one list. Then by person, because "who" is the part an admin can act on.
export const BANDS = [
  { key: 'daily', match: (fk) => fk === 'daily' || fk === 'dailyMS' || fk === 'sunday' },
  { key: 'alternate', match: (fk) => fk === 'alternate' || fk === 'alternateMS' },
  { key: 'weekly', match: (fk) => fk === 'weekly' },
  { key: 'monthly', match: (fk) => fk === 'monthly' },
]

export default function MissedWork({ lang, t, rows, periodLabel }) {
  const C = useColors()
  const hi = lang === 'hi'
  const [openKey, setOpenKey] = useState(null)

  // Rows with nothing missed are kept in `rows` on purpose — the job lens has to
  // list everyone on a job, including whoever did their share.
  const missedOnly = useMemo(() => rows.filter((r) => r.missed > 0), [rows])

  // The By Person lens is a list of people to go and talk to. Work nobody was
  // ever put on is a real gap, but it is not a conversation with a person — it
  // showed up here as a card named "Nobody assigned yet", sorted to the bottom
  // however many jobs it held, and it read as a member of staff with the worst
  // record in the building. It has its place: the Roster names the actual empty
  // slot. Excluded here at the source, not just hidden from the list — its jobs
  // and its missed count are left out of `mine` so the band header above the
  // names adds up to exactly the people under it.
  const assignedOnly = useMemo(() => missedOnly.filter((r) => r.task.assignee_name), [missedOnly])

  const groups = useMemo(() => BANDS.map((band) => {
    const mine = assignedOnly.filter((r) => band.match(taskFrequency(r.task)))
    // by person: one person missing six rounds is one conversation
    const byPerson = new Map()
    mine.forEach((r) => {
      const key = r.task.assignee_name
      if (!byPerson.has(key)) {
        byPerson.set(key, {
          key, name: key, department: r.task.department,
          expected: 0, done: 0, missed: 0, tasks: [],
        })
      }
      const p = byPerson.get(key)
      p.expected += r.expected; p.done += r.done; p.missed += r.missed
      p.tasks.push(r)
    })
    const people = [...byPerson.values()].sort((a, b) => b.missed - a.missed || a.name.localeCompare(b.name))
    return {
      key: band.key,
      people,
      expected: mine.reduce((n, r) => n + r.expected, 0),
      missed: mine.reduce((n, r) => n + r.missed, 0),
      jobs: mine.length,
    }
  }).filter((g) => g.jobs > 0), [assignedOnly])

  // The headline adds up to the people listed under it — unassigned work is
  // left out here (the Roster names those empty slots).
  const source = assignedOnly
  const totalMissed = source.reduce((n, r) => n + r.missed, 0)
  const totalOwed = source.reduce((n, r) => n + r.expected, 0)

  return (
    <div>
      {/* the period is doing a lot of work in these numbers; name it */}
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
        <span style={{ fontSize: 22, fontWeight: 800, color: totalMissed ? C.red : C.green, fontVariantNumeric: 'tabular-nums' }}>
          {totalMissed}
        </span>
        <span style={{ fontSize: 13, color: C.tl }}>
          {hi
            ? `बार काम नहीं हुआ — ${totalOwed} बार होना था, ${source.length} अलग काम, ${periodLabel}`
            : `missed of ${totalOwed} due · ${source.length} different jobs · ${periodLabel}`}
        </span>
      </div>

      <div style={{ display: 'grid', gap: 16 }}>
        {groups.map((g) => {
          const ink = FREQUENCY_MAP[g.key].ink
          return (
            <Card key={g.key} style={{ padding: 0, overflow: 'hidden' }}>
              <div style={{ padding: '12px 14px', borderBottom: `1px solid ${C.border}`, boxShadow: `inset 3px 0 0 ${ink}` }}>
                <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '0.1em', textTransform: 'uppercase', color: ink }}>
                    {frequencyLabel(g.key, lang)}
                  </span>
                  <span style={{ fontSize: 12.5, color: C.tl, fontVariantNumeric: 'tabular-nums' }}>
                    {hi
                      ? `${g.expected} में से `
                      : `${g.expected} due · `}
                    <b style={{ color: C.red, fontSize: 14 }}>{g.missed}</b>
                    {hi ? ' नहीं हुए' : ' missed'}
                  </span>
                </div>
              </div>

              {/* header row, so the numbers below have names */}
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 92px 76px 20px', gap: 10, padding: '8px 14px', background: C.cardAlt, fontSize: 9.5, fontWeight: 700, color: C.faint, textTransform: 'uppercase', letterSpacing: '0.09em' }}>
                <span>{hi ? 'किसका काम' : 'Whose work'}</span>
                <span style={{ textAlign: 'center' }}>{hi ? 'हुए' : 'Done'}</span>
                <span style={{ textAlign: 'right' }}>{hi ? 'नहीं हुए' : 'Missed'}</span>
                <span />
              </div>

              {g.people.map((p) => {
                const rowKey = `${g.key}:${p.key}`
                const open = openKey === rowKey
                const donePct = p.expected ? Math.round((p.done / p.expected) * 100) : 0
                return (
                  <div key={rowKey} style={{ borderTop: `1px solid ${C.border}` }}>
                    <button
                      type="button"
                      onClick={() => setOpenKey(open ? null : rowKey)}
                      aria-expanded={open}
                      style={{
                        display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 92px 76px 20px',
                        gap: 10, alignItems: 'center', width: '100%', textAlign: 'left',
                        background: open ? C.cardAlt : 'transparent', padding: '11px 14px', cursor: 'pointer',
                      }}
                    >
                      <span style={{ minWidth: 0 }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                          {p.department && (
                            <span style={{ width: 7, height: 7, borderRadius: '50%', flexShrink: 0, background: DEPARTMENT_MAP[p.department]?.color || C.tl }} />
                          )}
                          <span style={{ fontSize: 13.5, fontWeight: 700, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {p.name}
                          </span>
                        </span>
                        {/* The indent lines this up under the name, past the
                            department dot. No dot on the unassigned row, so no
                            indent either — otherwise it sits adrift of the name
                            above it. */}
                        <span style={{ display: 'block', fontSize: 11, color: C.faint, marginTop: 2, paddingLeft: p.department ? 14 : 0 }}>
                          {p.tasks.length} {hi ? 'काम' : (p.tasks.length === 1 ? 'job' : 'jobs')}
                          {p.department ? ` · ${deptName(p.department, lang)}` : ''}
                        </span>
                      </span>
                      <span style={{ textAlign: 'center' }}>
                        <span style={{ display: 'block', fontSize: 12.5, color: C.tl, fontVariantNumeric: 'tabular-nums', marginBottom: 4 }}>
                          {p.done}/{p.expected}
                        </span>
                        <ProgressBar value={donePct} tone={donePct === 0 ? C.red : C.yellow} height={5} />
                      </span>
                      <span style={{ fontSize: 15, fontWeight: 800, color: C.red, fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>
                        {p.missed}
                      </span>
                      <Icon name="chevronRight" size={15} color={C.faint} style={{ transform: open ? 'rotate(90deg)' : 'none' }} />
                    </button>

                    {open && (
                      <div style={{ padding: '2px 14px 12px', display: 'grid', gap: 7 }}>
                        {p.tasks.map((r) => (
                          <div key={r.task.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 12.5, lineHeight: 1.45 }}>
                            <span style={{ minWidth: 0 }}>
                              <span style={{ color: C.text }}>
                                {hi && r.task.title_hi ? r.task.title_hi : r.task.title}
                              </span>
                              <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 11, color: C.faint, marginTop: 1 }}>
                                <span>{propName(r.task.property, lang)}</span>
                                {scheduleText(r.task, lang) && <span>{scheduleText(r.task, lang)}</span>}
                              </span>
                            </span>
                            <span style={{ flexShrink: 0, fontSize: 11.5, color: C.red, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                              {r.missed} {hi ? 'बार' : 'x'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </Card>
          )
        })}

      </div>
    </div>
  )
}

// How much of each KIND of work went missing: daily, alternate-day, weekly,
// monthly. One card each — the number missed large, what was due and done
// under it, and a bar of the share done. Built from every job row, unassigned
// ones included, so the four cards add up to the score at the top of the page.
export function MissedByFrequency({ lang, rows }) {
  const C = useColors()
  const hi = lang === 'hi'
  const bands = BANDS.map((band) => {
    const mine = rows.filter((r) => band.match(taskFrequency(r.task)))
    const due = mine.reduce((n, r) => n + r.expected, 0)
    const done = mine.reduce((n, r) => n + r.done, 0)
    return {
      key: band.key, due, done, missed: due - done,
      jobs: mine.filter((r) => r.missed > 0).length,
    }
  }).filter((b) => b.due > 0)

  if (!bands.length) {
    return <p style={{ padding: '24px 0', textAlign: 'center', fontSize: 12.5, color: C.faint }}>{hi ? 'इस अवधि में कुछ नहीं आया' : 'Nothing was due in this period'}</p>
  }
  return (
    <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
      {bands.map((b) => {
        const ink = FREQUENCY_MAP[b.key].ink
        const rate = Math.round((b.done / b.due) * 100)
        const tone = rate >= 85 ? C.green : rate >= 60 ? C.yellow : C.red
        return (
          <div key={b.key} style={{
            border: `1px solid ${C.border}`, borderRadius: 12, padding: '12px 13px',
            boxShadow: `inset 3px 0 0 ${ink}`, background: C.card, minWidth: 0,
          }}>
            <div style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: ink }}>
              {frequencyLabel(b.key, lang)}
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginTop: 8 }}>
              <span style={{ fontSize: 28, fontWeight: 800, lineHeight: 1, fontVariantNumeric: 'tabular-nums', color: b.missed ? C.red : C.green }}>
                {b.missed}
              </span>
              <span style={{ fontSize: 12.5, fontWeight: 700, color: C.tl }}>{hi ? 'बार छूटा' : 'missed'}</span>
            </div>
            <div style={{ fontSize: 12, color: C.tl, marginTop: 6, fontVariantNumeric: 'tabular-nums' }}>
              {hi ? `${b.due} में से ${b.done} हुए` : `${b.done} of ${b.due} done`}
              {b.jobs > 0 && <span style={{ color: C.faint }}>{hi ? ` · ${b.jobs} काम` : ` · ${b.jobs} ${b.jobs === 1 ? 'job' : 'jobs'}`}</span>}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginTop: 8 }}>
              <span style={{ flex: 1 }}><ProgressBar value={rate} tone={tone} height={6} /></span>
              <span style={{ fontSize: 11.5, fontWeight: 800, color: C.text, fontVariantNumeric: 'tabular-nums' }}>{rate}%</span>
            </div>
          </div>
        )
      })}
    </div>
  )
}
