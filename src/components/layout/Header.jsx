import { useNavigate, useLocation } from 'react-router-dom'
import { useColors, useTheme } from '../../context/ThemeContext'
import { useT, useLang } from '../../context/LangContext'
import { useAuth } from '../../context/AuthContext'
import { PROPERTY_MAP, propName, personName } from '../../constants/org'
import NotificationBell from './NotificationBell'
import Icon from '../common/Icon'
import BrandMark from '../common/BrandMark'
import { initials, avatarTint } from '../../lib/avatar'
import { useIsMobile } from '../../hooks/useMediaQuery'

export default function Header({ showBrand, onMenu }) {
  const C = useColors()
  const { theme, toggle } = useTheme()
  const t = useT()
  const { lang } = useLang()
  const { user } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const isMobile = useIsMobile()

  const prop = propName(user?.property, lang) || ''
  const onAccount = location.pathname === '/account'
  // toggle: open My Account, or if already there, close it (go back)
  const toggleAccount = () => (onAccount ? navigate(-1) : navigate('/account'))

  return (
    <header
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 400,
        background: C.headerBg,
        backdropFilter: 'saturate(180%) blur(8px)',
        WebkitBackdropFilter: 'saturate(180%) blur(8px)',
        borderBottom: `1px solid ${C.border}`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        // the same side padding as the page below it, so edges line up
        padding: isMobile ? '8px 12px' : '10px 16px',
        gap: isMobile ? 10 : 12,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 11, minWidth: 0 }}>
        {onMenu && (
          <button onClick={onMenu} aria-label={t.menu} style={iconBtn(C)}>
            <Icon name="menu" size={20} />
          </button>
        )}
        {showBrand && <BrandMark size={32} radius={9} />}
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 16, color: C.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', letterSpacing: '-0.01em' }}>
            {personName(user, lang) || t.appName}
          </div>
          {prop && <div style={{ fontSize: 13.5, color: C.tl }}>{prop}</div>}
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {/* Shows what pressing it gives you, not what you are already in — a moon
            means "go dark". The other way round reads as a status light. */}
        <button
          onClick={toggle}
          title={theme === 'dark' ? t.themeLight : t.themeDark}
          aria-label={theme === 'dark' ? t.themeLight : t.themeDark}
          style={{ ...iconBtn(C), cursor: 'pointer' }}
        >
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={18} color={C.tl} />
        </button>
        <NotificationBell />
        <button
          onClick={toggleAccount}
          title={t.myAccount || 'My Account'}
          aria-label={t.myAccount || 'My Account'}
          style={{
            ...avatar(C),
            ...avatarTint(user?.id || user?.name, C),
            cursor: 'pointer',
            ...(onAccount ? { background: C.brandBg, color: '#fff' } : {}),
          }}
        >{initials(user?.name)}</button>
      </div>
    </header>
  )
}


const iconBtn = (C) => ({
  width: 38, height: 38, borderRadius: 10, background: C.card,
  border: `1px solid ${C.border}`, color: C.tl, display: 'grid', placeItems: 'center',
})

const avatar = (C) => ({
  width: 38, height: 38, borderRadius: '50%', background: C.maroonSoft, color: C.maroon,
  display: 'grid', placeItems: 'center', fontSize: 14.5, fontWeight: 700, border: `1px solid ${C.border}`,
})
