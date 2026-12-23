import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../../lib/supabase'
import { todayISO, fmtDate } from '../../../lib/time'
import { useColors } from '../../../context/ThemeContext'
import { useT, useLang } from '../../../context/LangContext'
import { useAuth } from '../../../context/AuthContext'
import { PROPERTY_MAP, propName, PROPERTIES, scopedProperty } from '../../../constants/org'
import { Card, Loader, EmptyState, Badge, Button, Field, FilterChip, inputStyle } from '../../../components/common/UI'
import Modal from '../../../components/common/Modal'
import MultiSelect from '../../../components/common/MultiSelect'
import Icon from '../../../components/common/Icon'
import { useConfirm } from '../../../components/common/ConfirmDialog'
import { useMediaQuery } from '../../../hooks/useMediaQuery'

const DAY = 86400000
const daysUntil = (d) => Math.ceil((new Date(d) - new Date(todayISO())) / DAY)
const addDays = (iso, n) => { const d = new Date(iso); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10) }

// common extinguisher types (size/kg and quantity are typed in manually)
const TYPE_OPTIONS = ['ABC Dry Powder', 'CO2', 'Water', 'Mechanical Foam', 'Clean Agent', 'Water Mist']

// refill/expiry status
function extStatus(e, hi) {
  if (!e.expiry_date) return { key: 'active', color: 'green', bg: 'gBg', label: 'OK' }
  const days = daysUntil(e.expiry_date)
  if (days < 0) return { key: 'expired', color: 'red', bg: 'rBg', label: hi ? 'एक्सपायर' : 'Expired' }
  if (days <= 15) return { key: 'expiring', color: 'yellow', bg: 'yBg', label: hi ? `${days} दिन बाकी` : `${days}d left` }
  return { key: 'ok', color: 'green', bg: 'gBg', label: 'OK' }
}

// periodic inspection status (based on next_inspection vs today)
function inspectStatus(e, hi) {
  if (!e.last_inspection && !e.next_inspection) return { color: 'tl', label: hi ? 'जाँच नहीं हुई' : 'Not inspected' }
  if (!e.next_inspection) return { color: 'tl', label: hi ? 'अगली तारीख तय नहीं' : 'No next date set' }
  const days = daysUntil(e.next_inspection)
  if (days < 0) return { color: 'red', label: hi ? `${Math.abs(days)} दिन देर` : `Overdue by ${Math.abs(days)}d` }   // past the due date, not inspected
  if (days <= 7) return { color: 'yellow', label: hi ? `${days} दिन में जाँच` : `Due in ${days}d` }
  return { color: 'green', label: hi ? 'जाँच समय पर' : 'Up to date' }                                  // inspected & within due date
}

export default function FireSafety() {
  const confirm = useConfirm()
  const C = useColors()
  const t = useT()
  const { lang } = useLang()
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [logging, setLogging] = useState(null) // extinguisher being inspected
  const [adding, setAdding] = useState(false)  // add-cylinder modal open
  const [editing, setEditing] = useState(null) // cylinder open for editing
  const [propSel, setPropSel] = useState([])   // property filter (multi-select)
  const { user } = useAuth()
  const propScope = scopedProperty(user)       // null = may see every venue
  // desktop has the room to show every venue at once; a dropdown there hides
  // the choices behind a click for no reason
  const wide = useMediaQuery('(min-width: 900px)')
  const hi = lang === 'hi'

  const load = useCallback(async () => {
    let q = supabase.from('fire_extinguishers').select('*').order('expiry_date')
    // null for the Super Admin and the named all-venue admins; everyone else is
    // pinned to their own venue
    if (propScope) q = q.eq('property', propScope)
    const { data } = await q
    setRows(data || [])
    setLoading(false)
  }, [propScope])

  useEffect(() => { load() }, [load])

  // permanently remove a cylinder from the register
  const removeExt = useCallback(async (e) => {
    if (!(await confirm({
      message: t.deleteCylinderConfirm,
      detail: `${e.location}${e.capacity ? ` · ${e.capacity}` : ''}`,
    }))) return
    await supabase.from('fire_extinguishers').delete().eq('id', e.id)
    load()
  }, [load, confirm, t])

  // only show properties that actually have extinguishers, as filter options
  const propOptions = useMemo(() => {
    const present = new Set(rows.map((e) => e.property))
    return PROPERTIES.filter((p) => present.has(p.code)).map((p) => ({ value: p.code, label: p.name }))
  }, [rows])

  const visible = useMemo(
    () => (propSel.length ? rows.filter((e) => propSel.includes(e.property)) : rows),
    [rows, propSel]
  )

  if (loading) return <Loader label={t.loading} />

  return (
    <div>
      {/* property filter + add cylinder */}
      <div style={{ display: 'flex', gap: 10, marginBottom: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        {!propScope && (wide ? (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <FilterChip active={propSel.length === 0} onClick={() => setPropSel([])}>{t.all}</FilterChip>
            {propOptions.map((o) => {
              const on = propSel.includes(o.value)
              return (
                <FilterChip
                  key={o.value}
                  active={on}
                  onClick={() => setPropSel((prev) => (on ? prev.filter((v) => v !== o.value) : [...prev, o.value]))}
                >
                  {propName(o.value, lang)}
                </FilterChip>
              )
            })}
          </div>
        ) : (
          <div style={{ flex: '1 1 180px', maxWidth: 260, minWidth: 0 }}>
            <MultiSelect C={C} placeholder={t.properties || 'All properties'} options={propOptions} selected={propSel} onChange={setPropSel} />
          </div>
        ))}
        <Button variant="primary" onClick={() => setAdding(true)} style={{ marginLeft: 'auto', minHeight: 42, flexShrink: 0 }}>
          <Icon name="plus" size={16} color="#fff" /> {t.addCylinder}
        </Button>
      </div>

      {rows.length === 0 || visible.length === 0 ? (
        <EmptyState icon={null} title={t.noData} />
      ) : (
        <div style={{ display: 'grid', gap: 10 }}>
          {visible.map((e) => {
            const st = extStatus(e, hi)
            const insp = inspectStatus(e, hi)
            return (
              <Card key={e.id} onClick={() => setEditing(e)} style={{ borderLeft: `4px solid ${C[st.color]}`, cursor: 'pointer', padding: '13px 14px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, fontSize: 16, color: C.text }}>
                      <Icon name="fire" size={16} color={C.red} style={{ flexShrink: 0 }} />
                      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{(lang === 'hi' && e.location_hi) || e.location}</span>
                    </div>
                    <div style={{ fontSize: 14.5, color: C.tl, marginTop: 3 }}>
                      {propName(e.property, lang)} · {e.type}{e.capacity ? ` · ${e.capacity}` : ''}{e.quantity > 1 ? ` · ×${e.quantity}` : ''}
                    </div>
                    <div style={{ fontSize: 14, color: C.tl, marginTop: 2 }}>
                      {hi ? 'एक्सपायरी' : 'Expiry'}: <b style={{ color: C.text, fontWeight: 600 }}>{fmtDate(e.expiry_date)}</b>
                    </div>
                  </div>
                  <Badge color={C[st.color]} bg={C[st.bg]}>{st.label}</Badge>
                </div>

                {/* inspection row — the status on the left, its two actions on
                    the right; on a phone the actions drop under it at full width */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginTop: 10, paddingTop: 10, borderTop: `1px solid ${C.border}` }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: '1 1 180px' }}>
                    <Icon name="check" size={15} color={C[insp.color]} style={{ flexShrink: 0 }} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 14, fontWeight: 700, color: C[insp.color] }}>{insp.label}</div>
                      <div style={{ fontSize: 13.5, color: C.tl }}>
                        {hi ? 'पिछली जाँच' : 'Last inspected'}: {e.last_inspection ? fmtDate(e.last_inspection) : '—'}
                        {e.next_inspection ? ` · ${hi ? 'अगली' : 'Due'}: ${fmtDate(e.next_inspection)}` : ''}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flex: '0 1 auto', marginLeft: 'auto' }}>
                    <Button variant="soft" onClick={(ev) => { ev.stopPropagation(); setLogging(e) }} style={{ padding: '8px 12px', minHeight: 40, fontSize: 14.5 }}>
                      <Icon name="check" size={15} color={C.maroon} /> {hi ? 'जाँच दर्ज करें' : 'Log inspection'}
                    </Button>
                    <Button variant="ghost" onClick={(ev) => { ev.stopPropagation(); removeExt(e) }} aria-label={t.deleteCylinder} title={t.deleteCylinder} style={{ padding: 0, width: 40, minHeight: 40, fontSize: 14.5 }}>
                      <Icon name="trash" size={15} color={C.red} />
                    </Button>
                  </div>
                </div>
              </Card>
            )
          })}
        </div>
      )}

      {logging && (
        <LogModal ext={logging} onClose={() => setLogging(null)} onSaved={() => { setLogging(null); load() }} />
      )}
      {(adding || editing) && (
        <AddModal
          record={editing}
          propScope={propScope}
          onClose={() => { setAdding(false); setEditing(null) }}
          onSaved={() => { setAdding(false); setEditing(null); load() }}
        />
      )}
    </div>
  )
}

// Admin registers a new cylinder: property, location, type, size (kg) + expiry.
function AddModal({ record, propScope, onClose, onSaved }) {
  const C = useColors()
  const t = useT()
  const { lang } = useLang()
  const [form, setForm] = useState({
    property: record?.property || propScope || PROPERTIES[0].code,
    location: record?.location || '',
    location_hi: record?.location_hi || '',
    type: record?.type || TYPE_OPTIONS[0],
    capacity: record?.capacity || '',
    quantity: String(record?.quantity ?? '1'),
    serial_number: record?.serial_number || '',
    install_date: record?.install_date || '',
    expiry_date: record?.expiry_date || '',
  })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))

  async function save() {
    if (!form.location.trim()) { setErr(`${t.location} ${t.isRequired}`); return }
    if (!form.expiry_date) { setErr(`${t.expiryRefill} ${t.isRequired}`); return }
    setBusy(true); setErr('')
    const payload = {
      property: form.property,
      location: form.location.trim(),
      location_hi: form.location_hi.trim() || null,
      type: form.type,
      capacity: form.capacity.trim() || null,
      quantity: Math.max(1, parseInt(form.quantity, 10) || 1),
      serial_number: form.serial_number.trim() || null,
      install_date: form.install_date || null,
      expiry_date: form.expiry_date,
    }
    const { error } = record
      ? await supabase.from('fire_extinguishers').update(payload).eq('id', record.id)
      : await supabase.from('fire_extinguishers').insert({ ...payload, status: 'active' })
    setBusy(false)
    if (error) { setErr(error.message); return }
    onSaved()
  }

  return (
    <Modal
      open onClose={onClose} title={record ? t.editCylinder : t.addCylinder}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} style={{ flex: 1 }}>{t.cancel}</Button>
          <Button variant="primary" onClick={save} disabled={busy} style={{ flex: 2 }}>{t.save}</Button>
        </>
      }
    >
      {/* a venue-locked admin has exactly one choice — show it, don't offer it */}
      {propScope ? (
        <Field label={t.propertyLabel}>
          <div style={{ ...inputStyle(C), display: 'flex', alignItems: 'center', color: C.tl, background: C.cardAlt }}>
            {propName(propScope, lang)}
          </div>
        </Field>
      ) : (
        <Field label={t.propertyLabel}>
          <select style={inputStyle(C)} value={form.property} onChange={set('property')}>
            {PROPERTIES.map((p) => <option key={p.code} value={p.code}>{propName(p.code, lang)}</option>)}
          </select>
        </Field>
      )}
      <Field label={t.location}>
        <input style={inputStyle(C)} value={form.location} onChange={set('location')} placeholder={t.cylinderLocationEg} />
      </Field>
      {/* typed by hand — venue area names ("Emerald Hall") don't survive machine translation */}
      <Field label={`${t.location} (हिंदी)`} hint={t.hindiOptionalHint}>
        <input style={inputStyle(C)} value={form.location_hi} onChange={set('location_hi')} placeholder="जैसे मुख्य लॉबी, किचन, गेट 2" />
      </Field>
      {/* Type on its own line: "ABC Dry Powder" was clipped at a third of a
          phone's width. Size and count are short and share the next one. */}
      <Field label={t.typeLabel}>
        <select style={inputStyle(C)} value={form.type} onChange={set('type')}>
          {TYPE_OPTIONS.map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
      </Field>
      <div style={{ display: 'flex', gap: 10 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <Field label={t.sizeKg}>
            <input style={inputStyle(C)} value={form.capacity} onChange={set('capacity')} placeholder="e.g. 6 kg" />
          </Field>
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <Field label={t.quantity}>
            <input type="number" min="1" style={inputStyle(C)} value={form.quantity} onChange={set('quantity')} placeholder={t.howManyCylinders} />
          </Field>
        </div>
      </div>
      <Field label={`${t.serialNo} (${t.optional})`}>
        <input style={inputStyle(C)} value={form.serial_number} onChange={set('serial_number')} />
      </Field>
      <div style={{ display: 'flex', gap: 10 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <Field label={`${t.installDate} (${t.optional})`}>
            <input type="date" max={todayISO()} style={inputStyle(C)} value={form.install_date} onChange={set('install_date')} />
          </Field>
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <Field label={t.expiryRefill}>
            <input type="date" style={inputStyle(C)} value={form.expiry_date} onChange={set('expiry_date')} />
          </Field>
        </div>
      </div>
      {err && <div style={{ color: C.red, fontSize: 14.5 }}>{err}</div>}
    </Modal>
  )
}

// Admin records an inspection: sets last inspection to a date and schedules the next.
function LogModal({ ext, onClose, onSaved }) {
  const C = useColors()
  const t = useT()
  const { lang } = useLang()
  const [date, setDate] = useState(todayISO())
  const [next, setNext] = useState(() => addDays(todayISO(), 90)) // default: quarterly
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  async function save() {
    if (!date) { setErr(`${t.inspectionDate} ${t.isRequired}`); return }
    if (next && next < date) { setErr(lang === 'hi' ? 'अगली जाँच, जाँच की तारीख के बाद होनी चाहिए' : 'Next inspection must be after the inspection date'); return }
    setBusy(true); setErr('')
    const { error } = await supabase
      .from('fire_extinguishers')
      .update({ last_inspection: date, next_inspection: next || null })
      .eq('id', ext.id)
    setBusy(false)
    if (error) { setErr(error.message); return }
    onSaved()
  }

  return (
    <Modal
      open onClose={onClose} title={`${lang === 'hi' ? 'जाँच दर्ज करें' : 'Log inspection'} — ${(lang === 'hi' && ext.location_hi) || ext.location}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} style={{ flex: 1 }}>{t.cancel}</Button>
          <Button variant="primary" onClick={save} disabled={busy} style={{ flex: 2 }}>{t.save}</Button>
        </>
      }
    >
      <div style={{ fontSize: 14.5, color: C.tl, marginBottom: 14 }}>
        {propName(ext.property, lang)} · {ext.type}{ext.capacity ? ` · ${ext.capacity}` : ''}{ext.quantity > 1 ? ` · ×${ext.quantity}` : ''}
      </div>
      <Field label={t.inspectionDate}>
        <input type="date" max={todayISO()} style={inputStyle(C)} value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <Field label={t.nextInspection} hint={lang === 'hi' ? 'अपने आप आज से 3 महीने बाद।' : 'Defaults to 3 months from today.'}>
        <input type="date" min={date} style={inputStyle(C)} value={next} onChange={(e) => setNext(e.target.value)} />
      </Field>
      {err && <div style={{ color: C.red, fontSize: 14.5 }}>{err}</div>}
    </Modal>
  )
}
