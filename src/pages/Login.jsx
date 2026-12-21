import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useColors, useTheme } from '../context/ThemeContext'
import { useLang, useT } from '../context/LangContext'
import { useAuth } from '../context/AuthContext'
import { useIsMobile } from '../hooks/useMediaQuery'
import { Spinner, inputStyle } from '../components/common/UI'
import PoweredBy from '../components/common/PoweredBy'
import Icon from '../components/common/Icon'

const LOGIN_MODE_KEY = 'ambria_login_keyboard'

export default function Login() {
  const C = useColors()
  const t = useT()
  const { lang, toggle: toggleLang } = useLang()
  const { theme, toggle: toggleTheme } = useTheme()
  const { login } = useAuth()
  const navigate = useNavigate()
  const isMobile = useIsMobile()
  const hi = lang === 'hi'

  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // This one field takes a username OR a phone number, so the rule has to be
  // conditional: all digits means they are entering a phone, and a phone here is
  // ten digits. A username like `test` must stay untouched — a blanket ten-digit
  // rule would lock out every non-numeric login.
  const looksLikePhone = /^\d+$/.test(username.trim())
  const phoneIncomplete = looksLikePhone && username.trim().length !== 10

  // Which keyboard this field asks for. Read ONCE, on mount, and never changed
  // while the page is open.
  //
  // It used to be derived from what had been typed so far — `looksLikePhone ?
  // 'numeric' : 'text'`. An empty field is not all digits, so it opened as text;
  // the first digit flipped it to numeric. Changing inputMode on a focused input
  // makes the phone tear the keyboard down and put a different one up, so the
  // keypad jumped under the finger after the first character and sometimes took
  // that character with it. Typing a letter later flipped it back and did it
  // again.
  //
  // Remembered per device instead of guessed, because the field takes a username
  // OR a phone and there is no keyboard that is right for both: staff log in with
  // ten digits and want the keypad, admins type a name and need letters. A device
  // does the same one nearly every time, so the answer is whatever worked here
  // last. Text until it knows — letters are a keypad away, but digits are not
  // reachable at all from a numeric keyboard.
  const [keyboard] = useState(() => {
    try {
      return localStorage.getItem(LOGIN_MODE_KEY) === 'numeric' ? 'numeric' : 'text'
    } catch {
      return 'text'
    }
  })
  const canSubmit = !!username && !!password && !phoneIncomplete && !busy
  const gradient = `linear-gradient(150deg, ${C.brandBg} 0%, ${C.maroonDark} 100%)`

  async function onSubmit(e) {
    e.preventDefault()
    setError('')
    setBusy(true)
    const res = await login(username, password)
    setBusy(false)
    if (res.ok) {
      // Learn for next time on this device. Only on success: a failed attempt
      // says nothing about how they meant to sign in.
      try {
        localStorage.setItem(LOGIN_MODE_KEY, looksLikePhone ? 'numeric' : 'text')
      } catch { /* private mode — the default is fine */ }
      navigate('/dashboard', { replace: true })
    }
    else if (res.reason === 'inactive') setError(t.accountInactive)
    else if (res.reason === 'error') setError(hi ? 'कनेक्शन त्रुटि। इंटरनेट/सर्वर जाँचें।' : 'Connection error. Check internet / Supabase config.')
    else setError(t.invalidLogin)
  }

  // 16px text and a 48px box: smaller and iOS zooms the page on focus, and this
  // is typed into on a phone more than anywhere else in the app
  const field = { ...inputStyle(C), paddingLeft: 42, fontSize: 16, minHeight: 48 }
  // the card is a touch wider on desktop so the page reads as one column
  const FORM_MAX = isMobile ? 400 : 440

  // always sits on the gradient band now, so it only needs the on-dark styling
  const langToggle = () => (
    <button
      type="button"
      onClick={toggleLang}
      style={{
        minHeight: 40,
        background: 'rgba(255,255,255,0.16)',
        border: '1px solid rgba(255,255,255,0.3)',
        color: '#fff',
        borderRadius: 10, padding: '8px 14px', fontSize: 13.5, fontWeight: 600, backdropFilter: 'blur(4px)',
      }}
    >
      {hi ? 'English' : 'हिंदी'}
    </button>
  )

  // Icon only, in the same translucent treatment: the band is the brand gradient
  // in both themes, so nothing here needs a theme-aware colour of its own.
  const themeToggle = () => (
    <button
      type="button"
      onClick={toggleTheme}
      title={theme === 'dark' ? (hi ? 'लाइट थीम' : 'Light theme') : (hi ? 'डार्क थीम' : 'Dark theme')}
      aria-label={theme === 'dark' ? (hi ? 'लाइट थीम' : 'Light theme') : (hi ? 'डार्क थीम' : 'Dark theme')}
      style={{
        background: 'rgba(255,255,255,0.16)',
        border: '1px solid rgba(255,255,255,0.3)',
        borderRadius: 10, padding: '8px 10px', backdropFilter: 'blur(4px)', minWidth: 40, minHeight: 40,
        display: 'grid', placeItems: 'center', lineHeight: 0,
      }}
    >
      <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={17} color="#fff" />
    </button>
  )

  // ---- the form itself (reused by both layouts) ----
  const form = (
    <form onSubmit={onSubmit} style={{ width: '100%', maxWidth: FORM_MAX }}>
      <div style={{ ...card(C), padding: isMobile ? 20 : 24 }}>
        <div style={{ marginBottom: 16 }}>
          <h2 style={{ fontSize: 20, fontWeight: 800, letterSpacing: '-0.01em' }}>{hi ? 'वापसी पर स्वागत है' : 'Welcome back'}</h2>
          <p style={{ fontSize: 13.5, color: C.tl, marginTop: 3 }}>{hi ? 'जारी रखने के लिए साइन इन करें' : 'Sign in to your account to continue'}</p>
        </div>

        <div style={{ marginBottom: 14 }}>
          <label htmlFor="login-id" style={fieldLabel(C)}>{t.usernameOrPhone || t.username}</label>
          <div style={{ position: 'relative' }}>
            <span style={leadIcon(C)}><Icon name="user" size={18} /></span>
            <input
              id="login-id"
              autoComplete="username"
              style={{ ...field, borderColor: phoneIncomplete ? C.red : field.borderColor }}
              placeholder={t.usernameOrPhone || t.username}
              value={username}
              autoCapitalize="none"
              autoCorrect="off"
              inputMode={keyboard}
              onChange={(e) => setUsername(e.target.value)}
            />
          </div>
          {/* Said as they type, not on submit. A wrong-length phone would
              otherwise cost a round trip and come back as "invalid login",
              which reads as a wrong PIN. */}
          {phoneIncomplete && (
            <div style={{ fontSize: 12, color: C.red, fontWeight: 600, marginTop: 5 }}>
              {t.phoneRule}
            </div>
          )}
        </div>

        <div style={{ marginBottom: 16 }}>
          <label htmlFor="login-pin" style={fieldLabel(C)}>{t.password}</label>
          <div style={{ position: 'relative' }}>
            <span style={leadIcon(C)}><Icon name="lock" size={18} /></span>
            <input
              id="login-pin"
              autoComplete="current-password"
              style={{ ...field, paddingRight: 48 }}
              type={show ? 'text' : 'password'}
              placeholder={t.password}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'} style={{ position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)', width: 40, height: 40, borderRadius: 9, background: 'transparent', border: 'none', color: C.tl, display: 'grid', placeItems: 'center', cursor: 'pointer' }}>
              <Icon name={show ? 'eye' : 'eyeOff'} size={18} />
            </button>
          </div>
        </div>

        {error && (
          <div style={{ background: C.rBg, color: C.red, borderRadius: 10, padding: '10px 12px', fontSize: 13.5, marginBottom: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Icon name="warning" size={16} color={C.red} style={{ flexShrink: 0 }} /> {error}
          </div>
        )}

        <button
          type="submit"
          disabled={!canSubmit}
          style={{
            width: '100%', background: C.brandBg, color: '#fff', border: 'none', borderRadius: 12,
            padding: '13px', minHeight: 50, fontSize: 15.5, fontWeight: 700, boxShadow: C.shadow,
            opacity: canSubmit ? 1 : 0.5, cursor: canSubmit ? 'pointer' : 'not-allowed',
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
          }}
        >
          {busy ? <Spinner size={18} color="#fff" /> : null}
          {t.signIn}
        </button>
      </div>

      <PoweredBy style={{ paddingTop: 14, paddingBottom: 2 }} />
    </form>
  )

  // ---------- ONE LAYOUT: brand band on top, form centred below ----------
  // No split screen. Desktop is the same stack as mobile, just larger — the
  // wordmark is a white transparent PNG, so it has to sit on the gradient band
  // rather than on the light page background where it would be invisible.
  return (
    <div style={{ minHeight: '100vh', background: C.bg, color: C.text, display: 'flex', flexDirection: 'column' }}>
      <div style={{ background: gradient, color: '#fff', padding: isMobile ? '12px 12px 26px' : '38px 24px 34px', position: 'relative', textAlign: 'center', overflow: 'hidden' }}>
        {/* subtle decorative glow */}
        <div style={{ position: 'absolute', top: -110, right: -60, width: 260, height: 260, borderRadius: '50%', background: 'rgba(255,255,255,0.06)' }} />
        <div style={{ position: 'absolute', bottom: -140, left: -40, width: 240, height: 240, borderRadius: '50%', background: 'rgba(255,255,255,0.05)' }} />
        {/* On a phone the two buttons get a row of their own above the logo.
            Pinned to the corner they sat on top of the wordmark at 360px. */}
        <div style={isMobile ? {
          position: 'relative', display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8, marginBottom: 6,
        } : {
          position: 'absolute', top: 22, right: 26,
          display: 'flex', alignItems: 'center', gap: 8,
        }}>
          {themeToggle()}
          {langToggle()}
        </div>
        {/* the wordmark with "Admin" centred beneath it, as one lockup */}
        <div style={{ position: 'relative', width: isMobile ? 156 : 196, margin: '0 auto' }}>
          <img src={`${import.meta.env.BASE_URL}icons/logo-wordmark.png`} alt="Ambria"
               style={{ width: '100%', display: 'block' }} />
          <h1 style={{ fontSize: isMobile ? 22 : 27, fontWeight: 800, letterSpacing: '-0.02em', marginTop: isMobile ? 14 : 18 }}>
            {t.loginTitle}
          </h1>
        </div>
      </div>
      <div style={{ flex: 1, display: 'flex', justifyContent: 'center', padding: isMobile ? '18px 14px 20px' : '28px 24px' }}>
        <div style={{ width: '100%', maxWidth: FORM_MAX }}>{form}</div>
      </div>
    </div>
  )
}

const card = (C) => ({
  background: C.card, borderRadius: 14, padding: 24, border: `1px solid ${C.border}`, boxShadow: C.shadowMd,
})

const fieldLabel = (C) => ({ display: 'block', fontSize: 12.5, fontWeight: 600, color: C.tl, marginBottom: 6 })

const leadIcon = (C) => ({ position: 'absolute', left: 13, top: '50%', transform: 'translateY(-50%)', color: C.faint, display: 'inline-flex' })
