import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { getPushState, enablePush, disablePush } from '../lib/push'
import { useColors } from '../context/ThemeContext'
import { useT, useLang } from '../context/LangContext'
import { useAuth } from '../context/AuthContext'
import { ROLES, PROPERTY_MAP, propName, personName } from '../constants/org'
import { normalizePhone, typedPhone, isValidPhone } from '../lib/phone'
import { Card, Button, SectionTitle, Field, Avatar, inputStyle } from '../components/common/UI'
import Icon from '../components/common/Icon'

const roleLabels = (t) => ({ [ROLES.SUPER_ADMIN]: t.roleSuperAdmin, [ROLES.ADMIN]: t.roleAdmin, [ROLES.EMPLOYEE]: t.roleEmployee })
const isPin = (v) => /^\d{4}$/.test(v)

export default function Account() {
  const C = useColors()
  const t = useT()
  const { lang } = useLang()
  const { user, updateUser, logout } = useAuth()

  const [phone, setPhone] = useState(user?.phone || '')
  const [pin, setPin] = useState('')
  const [pin2, setPin2] = useState('')
  const [showPin, setShowPin] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [ok, setOk] = useState(false)

  // Web Push toggle state for this device
  const [pushState, setPushState] = useState('off') // unsupported | unconfigured | denied | on | off
  const [pushBusy, setPushBusy] = useState(false)
  useEffect(() => { getPushState().then(setPushState) }, [])

  async function togglePush() {
    setPushBusy(true)
    try {
      if (pushState === 'on') { await disablePush(); setPushState('off') }
      else { await enablePush(user.id); setPushState('on') }
    } catch (e) {
      setPushState(e.message === 'denied' ? 'denied' : await getPushState())
    } finally {
      setPushBusy(false)
    }
  }

  const normPhone = normalizePhone(phone)
  const phoneChanged = normPhone !== (user?.phone || '')

  async function save() {
    setErr(''); setOk(false)

    // build only the fields that actually changed (phone stored normalized)
    const patch = {}
    if (phoneChanged) patch.phone = normPhone || null

    if (phone.trim() && !isValidPhone(phone)) { setErr(t.phoneRule); return }

    if (pin || pin2) {
      if (!isPin(pin)) { setErr(t.pinRule || 'PIN must be exactly 4 digits'); return }
      if (pin !== pin2) { setErr(t.pinMismatch || 'PINs do not match'); return }
      patch.password = pin
    }

    if (Object.keys(patch).length === 0) { setErr(t.nothingToSave || 'Nothing to update'); return }

    setBusy(true)
    // friendly pre-check so a taken phone shows a clear message
    if (patch.phone) {
      const { data: clash } = await supabase
        .from('users').select('id').eq('phone', patch.phone).neq('id', user.id).limit(1)
      if (clash && clash.length) { setBusy(false); setErr(t.phoneInUse || 'That phone number is already in use'); return }
    }

    const { error } = await supabase.from('users').update(patch).eq('id', user.id)
    setBusy(false)
    if (error) {
      setErr(/duplicate|unique/i.test(error.message) ? (t.phoneInUse || 'That phone number is already in use') : error.message)
      return
    }
    if (patch.phone !== undefined) updateUser({ phone: patch.phone })
    setPin(''); setPin2(''); setOk(true)
  }

  const prop = propName(user?.property, lang)

  // 16px in the boxes: anything smaller and iOS zooms the page on focus
  const box = { ...inputStyle(C), fontSize: 16, minHeight: 46 }
  const subhead = { fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: C.faint, marginBottom: 10 }

  return (
    // One column a phone's width even on desktop: a PIN box stretched across
    // a 1500px screen reads as a banner, not a field.
    <div style={{ maxWidth: 560 }}>
      <SectionTitle>{t.myAccount || 'My Account'}</SectionTitle>
      <div style={{ display: 'grid', gap: 12 }}>

      {/* who you are, first: name, role and venue, then how you sign in */}
      <Card style={{ padding: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Avatar name={personName(user, lang)} seed={user?.id} size={48} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontWeight: 800, fontSize: 16.5, color: C.text, overflowWrap: 'anywhere', lineHeight: 1.25 }}>{personName(user, lang)}</div>
            <div style={{ fontSize: 13, color: C.tl, marginTop: 2 }}>{roleLabels(t)[user?.role] || user?.role}{prop ? ` · ${prop}` : ''}</div>
          </div>
        </div>
        <div style={{ borderTop: `1px solid ${C.border}`, marginTop: 12, paddingTop: 10 }}>
          <div style={{ fontSize: 13.5, color: C.tl, overflowWrap: 'anywhere' }}>
            {t.username}: <b style={{ color: C.text }}>@{user?.username}</b>
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 12.5, color: C.tl, marginTop: 6, lineHeight: 1.4 }}>
            <Icon name="info" size={14} color={C.faint} style={{ marginTop: 2, flexShrink: 0 }} />
            <span>{t.loginIdHint || 'You can sign in with your username or your phone number.'}</span>
          </div>
        </div>
      </Card>

      {/* push notifications for this device */}
      {pushState !== 'unsupported' && pushState !== 'unconfigured' && (
        <Card style={{ padding: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <span style={{ width: 40, height: 40, borderRadius: 11, background: C.maroonSoft, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
              <Icon name="bell" size={20} color={C.maroon} />
            </span>
            <div style={{ flex: '1 1 160px', minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 14.5, color: C.text }}>{t.pushTitle || 'Push notifications'}</div>
              <div style={{ fontSize: 12.5, color: pushState === 'denied' ? C.red : C.tl, marginTop: 1, lineHeight: 1.4 }}>
                {pushState === 'denied'
                  ? (t.pushDenied || 'Blocked in browser settings — allow notifications to enable.')
                  : (t.pushHint || 'Get alerts on this device even when the app is closed.')}
              </div>
            </div>
            <Button
              variant={pushState === 'on' ? 'ghost' : 'primary'}
              onClick={togglePush}
              disabled={pushBusy || pushState === 'denied'}
              style={{ flexShrink: 0, minHeight: 42, marginLeft: 'auto' }}
            >
              {pushState === 'on' ? (t.pushOff || 'Turn off') : (t.pushOn || 'Enable')}
            </Button>
          </div>
        </Card>
      )}

      {/* the things you can change: phone, then PIN, one Save */}
      <Card style={{ padding: 14 }}>
        <Field label={t.phoneLoginLabel || 'Phone (you can log in with this)'}>
          <input
            style={box}
            value={phone}
            type="tel"
            inputMode="numeric"
            maxLength={10}
            autoComplete="tel"
            placeholder={t.phonePlaceholder}
            onChange={(e) => { setPhone(typedPhone(e.target.value)); setOk(false) }}
          />
        </Field>

        <div style={{ borderTop: `1px solid ${C.border}`, margin: '2px 0 12px' }} />
        <div style={subhead}>{t.changePin || 'Change PIN'}</div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
          <Field label={t.newPin || 'New PIN'}>
            <input
              style={{ ...box, letterSpacing: pin && !showPin ? '0.2em' : undefined }} value={pin} type={showPin ? 'text' : 'password'}
              inputMode="numeric" maxLength={4} placeholder="••••" autoComplete="new-password"
              onChange={(e) => { setPin(e.target.value.replace(/\D/g, '').slice(0, 4)); setOk(false) }}
            />
          </Field>
          <Field label={t.confirmPin || 'Confirm PIN'}>
            <input
              style={{ ...box, letterSpacing: pin2 && !showPin ? '0.2em' : undefined }} value={pin2} type={showPin ? 'text' : 'password'}
              inputMode="numeric" maxLength={4} placeholder="••••" autoComplete="new-password"
              onChange={(e) => { setPin2(e.target.value.replace(/\D/g, '').slice(0, 4)); setOk(false) }}
            />
          </Field>
        </div>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13.5, color: C.tl, minHeight: 40, marginTop: -8, cursor: 'pointer' }}>
          <input type="checkbox" checked={showPin} onChange={(e) => setShowPin(e.target.checked)} style={{ accentColor: C.maroon, width: 18, height: 18 }} />
          {t.showPin || 'Show PIN'}
        </label>
        <div style={{ fontSize: 12, color: C.faint, marginBottom: 12 }}>{t.pinKeepHint || 'Leave the PIN fields blank to keep your current PIN.'}</div>

        {err && (
          <div style={{ background: C.rBg, color: C.red, borderRadius: 10, padding: '9px 12px', fontSize: 13.5, marginBottom: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Icon name="warning" size={16} color={C.red} style={{ flexShrink: 0 }} /> {err}
          </div>
        )}
        {ok && (
          <div style={{ background: C.gBg, color: C.green, borderRadius: 10, padding: '9px 12px', fontSize: 13.5, fontWeight: 600, marginBottom: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
            <Icon name="check" size={16} color={C.green} /> {t.saved || 'Saved'}
          </div>
        )}

        <Button variant="primary" onClick={save} disabled={busy} full style={{ minHeight: 46 }}>{t.save}</Button>
      </Card>

      {/* logout lives here, under My Account — compact and centred so it reads
          as a deliberate action rather than the page's main button */}
      <div style={{ display: 'flex', justifyContent: 'center', marginTop: 6 }}>
        <Button variant="danger" onClick={logout} style={{ padding: '10px 28px', minHeight: 44 }}>
          <Icon name="power" size={16} color="#fff" /> {t.logout}
        </Button>
      </div>
      </div>
    </div>
  )
}
