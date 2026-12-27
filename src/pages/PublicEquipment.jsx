import { useColors, useTheme } from '../context/ThemeContext'
import { useLang } from '../context/LangContext'
import Equipment from './admin/Equipment'
import Icon from '../components/common/Icon'
import BrandMark from '../components/common/BrandMark'
import PoweredBy from '../components/common/PoweredBy'

// PUBLIC, no-login, VIEW-ONLY Equipment sheet (/equipment-view), for the
// link on the hub. The same sheet the admins edit, with readOnly on: no cell
// can be changed, nothing added or removed, and the Ops pull never runs.
// Renders outside AppLayout and never needs a signed-in user.
export default function PublicEquipment() {
  const C = useColors()
  const { lang, toggle: toggleLang } = useLang()
  const { theme, toggle: toggleTheme } = useTheme()
  const hi = lang === 'hi'
  const themeLabel = theme === 'dark' ? (hi ? 'लाइट थीम' : 'Light theme') : (hi ? 'डार्क थीम' : 'Dark theme')
  const pill = {
    minHeight: 38, borderRadius: 10, border: `1px solid ${C.border}`, background: C.card, color: C.text,
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
  }

  return (
    <div style={{ minHeight: '100vh', background: C.bg, color: C.text }}>
      <header style={{
        position: 'sticky', top: 0, zIndex: 5, display: 'flex', alignItems: 'center', gap: 12,
        padding: '12px 20px', background: C.headerBg || C.card, backdropFilter: 'blur(10px)',
        borderBottom: `1px solid ${C.border}`,
      }}>
        <BrandMark size={34} radius={10} />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 800, fontSize: 16, letterSpacing: '-0.02em' }}>Ambria</div>
          <div style={{ fontSize: 12.5, color: C.tl, fontWeight: 600 }}>
            {hi ? 'किचन उपकरण · सिर्फ़ देखने के लिए' : 'Kitchen equipment · view only'}
          </div>
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          <button type="button" onClick={toggleTheme} title={themeLabel} aria-label={themeLabel} style={{ ...pill, width: 38 }}>
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={17} />
          </button>
          <button type="button" onClick={toggleLang} style={{ ...pill, padding: '0 14px', fontSize: 14.5, fontWeight: 600 }}>
            {hi ? 'English' : 'हिंदी'}
          </button>
        </div>
      </header>

      <main style={{ maxWidth: 1400, margin: '0 auto', padding: '20px clamp(12px, 3vw, 28px) 8px' }}>
        <Equipment readOnly />
        <PoweredBy style={{ paddingTop: 22, paddingBottom: 12 }} />
      </main>
    </div>
  )
}
