// Our own time picker: the browser's spinning columns are small and hard to
// hit. A big readout, AM/PM, twelve hour buttons and the minutes in fives.
// value / onChange speak 24-hour "HH:MM" ('' = nothing picked yet).

const pad = (n) => String(n).padStart(2, '0')

function split(v) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(v || ''))
  if (!m) return null
  const h24 = Number(m[1])
  return { h12: h24 % 12 || 12, min: Number(m[2]), pm: h24 >= 12 }
}
const join = (h12, min, pm) => `${pad((h12 % 12) + (pm ? 12 : 0))}:${pad(min)}`

const HOURS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5)

export default function TimePicker({ C, hi, value, onChange, defaultPm = true, label }) {
  const cur = split(value)
  // until a time is picked, a tap on an hour lands on :00 in the evening —
  // valet is almost always an evening thing
  const pm = cur ? cur.pm : defaultPm
  const set = (patch) => {
    const base = cur || { h12: 7, min: 0, pm }
    const n = { ...base, ...patch }
    onChange(join(n.h12, n.min, n.pm))
  }

  const cell = (on) => ({
    height: 42, borderRadius: 10, fontSize: 16, fontWeight: on ? 800 : 600, fontVariantNumeric: 'tabular-nums',
    background: on ? C.brandBg : C.cardAlt, color: on ? '#fff' : C.text,
    border: `1px solid ${on ? C.brandBg : C.border}`, cursor: 'pointer',
  })
  const head = { fontSize: 12.5, fontWeight: 800, color: C.faint, textTransform: 'uppercase', letterSpacing: '0.05em', margin: '0 0 6px' }

  return (
    <div role="group" aria-label={label}>
      {/* the readout, and AM / PM beside it */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
        <div aria-live="polite" style={{
          flex: 1, height: 54, borderRadius: 14, display: 'flex', alignItems: 'center', justifyContent: 'center',
          border: `1.5px solid ${cur ? C.maroon : C.borderStrong}`, background: C.card,
          fontSize: 28, fontWeight: 800, letterSpacing: '-0.01em', fontVariantNumeric: 'tabular-nums',
          color: cur ? C.text : C.faint,
        }}>
          {cur ? `${cur.h12}:${pad(cur.min)} ${cur.pm ? 'PM' : 'AM'}` : (hi ? 'समय चुनें' : 'Pick a time')}
        </div>
        <div style={{ display: 'grid', gap: 4, padding: 3, borderRadius: 12, background: C.cardAlt, border: `1px solid ${C.border}` }}>
          {[false, true].map((p) => {
            const on = pm === p
            return (
              <button key={String(p)} type="button" aria-pressed={on} onClick={() => set({ pm: p })}
                style={{
                  width: 56, height: 22, borderRadius: 8, fontSize: 13, fontWeight: 800,
                  background: on ? C.card : 'transparent', color: on ? C.maroon : C.tl,
                  border: `1px solid ${on ? C.border : 'transparent'}`, boxShadow: on ? C.shadow : 'none', cursor: 'pointer',
                }}>
                {p ? 'PM' : 'AM'}
              </button>
            )
          })}
        </div>
      </div>

      <div style={head}>{hi ? 'घंटा' : 'Hour'}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 6, marginBottom: 14 }}>
        {HOURS.map((h) => (
          <button key={h} type="button" aria-label={`${h} ${pm ? 'PM' : 'AM'}`} aria-pressed={cur?.h12 === h}
            onClick={() => set({ h12: h, ...(cur ? {} : { min: 0 }) })} style={cell(cur?.h12 === h)}>
            {h}
          </button>
        ))}
      </div>

      <div style={head}>{hi ? 'मिनट' : 'Minute'}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 6 }}>
        {MINUTES.map((m) => (
          <button key={m} type="button" aria-label={`:${pad(m)}`} aria-pressed={cur?.min === m}
            onClick={() => set({ min: m })} style={{ ...cell(cur?.min === m), height: 38, fontSize: 15 }}>
            :{pad(m)}
          </button>
        ))}
      </div>
    </div>
  )
}
