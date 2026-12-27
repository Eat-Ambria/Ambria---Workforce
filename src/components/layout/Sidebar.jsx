import { useState } from 'react'
import { NavLink } from 'react-router-dom'
import { useColors } from '../../context/ThemeContext'
import { useT, useLang } from '../../context/LangContext'
import { useAuth } from '../../context/AuthContext'
import { navForUser } from '../../constants/nav'
import { ROLES, DEPARTMENT_MAP, deptName, isAdminRole, personName } from '../../constants/org'
import { useFixRequestCount } from '../../hooks/useFixRequestCount'
import { initials, avatarTint } from '../../lib/avatar'
import Icon from '../common/Icon'
import BrandMark from '../common/BrandMark'

const roleLabels = (t) => ({ [ROLES.SUPER_ADMIN]: t.roleSuperAdmin, [ROLES.ADMIN]: t.roleAdmin, [ROLES.EMPLOYEE]: t.roleEmployee })

// Desktop only: the sidebar folds to an icon rail. The choice is kept on this
// device, so it stays folded after a reload. The phone drawer never folds.
const FOLD_KEY = 'aw-sidebar-collapsed'
// Until someone presses the button, a narrow screen (a tablet, a small
// laptop) opens folded so the page gets the room; a wide one opens open.
const NARROW = 1100
const readFold = () => {
  let saved = null
  try { saved = localStorage.getItem(FOLD_KEY) } catch { /* private mode */ }
  if (saved === '1' || saved === '0') return saved === '1'
  return typeof window !== 'undefined' && window.innerWidth < NARROW
}

export default function Sidebar({ mobile = false, onNavigate }) {
  const C = useColors()
  const t = useT()
  const { toggle: toggleLang, lang } = useLang()
  const { user, logout } = useAuth()
  const items = navForUser(user)
  const fixCount = useFixRequestCount()
  const [folded, setFolded] = useState(() => !mobile && readFold())
  const mini = !mobile && folded
  const toggleFold = () => setFolded((f) => {
    try { localStorage.setItem(FOLD_KEY, f ? '0' : '1') } catch { /* private mode */ }
    return !f
  })
  const foldLabel = mini ? (lang === 'hi' ? 'साइडबार खोलें' : 'Expand sidebar') : (lang === 'hi' ? 'साइडबार छोटा करें' : 'Collapse sidebar')

  return (
    <aside
      className={[mobile ? 'no-scrollbar' : '', mini ? 'side-mini' : ''].filter(Boolean).join(' ') || undefined}
      style={{
        width: mobile ? '100%' : mini ? 76 : 244,
        flexShrink: 0,
        transition: mobile ? undefined : 'width .2s ease',
        background: C.card,
        borderRight: mobile ? 'none' : `1px solid ${C.border}`,
        height: mobile ? '100%' : '100vh',
        position: mobile ? 'static' : 'sticky',
        top: 0,
        display: 'flex',
        flexDirection: 'column',
        padding: mini ? '20px 12px' : '20px 14px',
        overflowY: 'auto',
        overflowX: 'hidden',
        // Read by .side-link in index.css. Set here rather than on each row so
        // there is one place the hover colour comes from, and so it follows the
        // theme without any row knowing about it.
        '--side-ink': C.tl,
        '--side-hover': C.cardAlt,
        '--side-hover-ink': C.text,
      }}
    >
      <div style={{
        display: 'flex', alignItems: 'center', gap: 11,
        flexDirection: mini ? 'column' : 'row',
        padding: mini ? '2px 0 18px' : '2px 4px 22px 8px',
      }}>
        <BrandMark size={36} radius={10} />
        {!mini && (
          <div style={{ fontWeight: 800, fontSize: 16, color: C.text, letterSpacing: '-0.02em', whiteSpace: 'nowrap', flex: 1, minWidth: 0 }}>{t.appName}</div>
        )}
        {!mobile && (
          <button
            type="button"
            onClick={toggleFold}
            title={foldLabel}
            aria-label={foldLabel}
            aria-expanded={!mini}
            className="side-link side-fold"
            style={{
              flexShrink: 0, width: 32, height: 32, borderRadius: 9,
              display: 'grid', placeItems: 'center',
              border: `1px solid ${C.border}`, cursor: 'pointer',
            }}
          >
            <Icon name={mini ? 'chevronRight' : 'chevronLeft'} size={16} />
          </button>
        )}
      </div>

      <nav style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        {items.map((item) => (
          <NavLink
            key={item.path}
            to={item.path}
            onClick={onNavigate}
            title={mini ? (t[item.key] || item.key) : undefined}
            aria-label={mini ? (t[item.key] || item.key) : undefined}
            className={({ isActive }) => `side-link${isActive ? ' is-active' : ''}`}
            style={({ isActive }) => ({
              position: 'relative',
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              justifyContent: mini ? 'center' : undefined,
              padding: mini ? '11px 0' : '11px 13px',
              borderRadius: 11,
              fontSize: 16,
              fontWeight: isActive ? 700 : 600,
              whiteSpace: 'nowrap',
              // Filled, not tinted. The tint plus a separate left bar was two
              // markers saying one thing, and neither of them loudly.
              ...(isActive ? { color: '#fff', background: C.brandBg } : null),
              boxShadow: isActive ? C.shadow : 'none',
            })}
          >
            {({ isActive }) => (
              <>
                <Icon name={item.icon} size={20} />
                {/* Its own element so it can move with the icon on hover — a bare
                    text node cannot be transformed. */}
                {!mini && <span className="side-label">{t[item.key] || item.key}</span>}
                {/* folded: the count becomes a dot on the icon's corner */}
                {mini && item.path === '/task-board' && fixCount > 0 && (
                  <span aria-label={String(fixCount)} style={{
                    position: 'absolute', top: 6, right: 10, width: 10, height: 10, borderRadius: '50%',
                    background: isActive ? '#fff' : C.brandBg, border: `2px solid ${isActive ? C.brandBg : C.card}`,
                  }} />
                )}
                {!mini && item.path === '/task-board' && fixCount > 0 && (
                  <span style={{
                    marginLeft: 'auto', minWidth: 20, height: 20, padding: '0 6px', borderRadius: 10,
                    // On the filled row the brand background would be the same
                    // colour as the row it sits on, so the badge disappears.
                    background: isActive ? 'rgba(255,255,255,0.24)' : C.brandBg,
                    color: '#fff', fontSize: 13, fontWeight: 700,
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', lineHeight: 1,
                  }}>
                    {fixCount > 99 ? '99+' : fixCount}
                  </span>
                )}
              </>
            )}
          </NavLink>
        ))}
      </nav>

      <div style={{ marginTop: 'auto' }}>
        {/* language toggle */}
        <button
          onClick={toggleLang}
          className="side-link"
          title={mini ? (lang === 'en' ? 'हिंदी में देखें' : 'View in English') : undefined}
          aria-label={mini ? (lang === 'en' ? 'हिंदी में देखें' : 'View in English') : undefined}
          style={{
            display: 'flex', alignItems: 'center', gap: 12, width: '100%', textAlign: 'left',
            justifyContent: mini ? 'center' : undefined,
            padding: mini ? '11px 0' : '11px 13px', borderRadius: 11, fontSize: 16, fontWeight: 600, whiteSpace: 'nowrap',
            border: 'none', cursor: 'pointer',
          }}
        >
          <Icon name="globe" size={20} />
          {!mini && <span className="side-label">{lang === 'en' ? 'हिंदी में देखें' : 'View in English'}</span>}
        </button>

        {/* Who is signed in, and the way out. The way out used to be on the
            Account page only, which is two taps and a screen away from a
            question people ask at the door. */}
        <div style={{
          display: 'flex', alignItems: 'center', gap: 10,
          flexDirection: mini ? 'column' : 'row',
          padding: mini ? '13px 0 2px' : '13px 8px 2px', borderTop: `1px solid ${C.border}`,
        }}>
          <span title={mini ? personName(user, lang) : undefined} style={{
            width: 34, height: 34, borderRadius: '50%', flexShrink: 0,
            display: 'grid', placeItems: 'center', fontSize: 14, fontWeight: 800,
            ...avatarTint(user?.id || user?.name, C),
          }}>
            {initials(personName(user, lang) || user?.name)}
          </span>
          {!mini && <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{
              fontSize: 15, fontWeight: 700, color: C.text,
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            }}>
              {personName(user, lang)}
            </div>
            <div style={{ fontSize: 13.5, color: C.faint }}>{roleLabels(t)[user?.role] || ''}</div>
            {/* the team they head — repair requests for this department route to them */}
            {user?.department && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 3 }}>
                <span style={{
                  width: 6, height: 6, borderRadius: '50%', flexShrink: 0,
                  background: DEPARTMENT_MAP[user.department]?.color || C.brandBg,
                }} />
                <span style={{ fontSize: 13, fontWeight: 700, color: C.tl }}>
                  {deptName(user.department, lang)}
                  {isAdminRole(user?.role) ? ` · ${t.headLabel}` : ''}
                </span>
              </div>
            )}
          </div>}
          <button
            type="button"
            onClick={logout}
            title={t.logout}
            aria-label={t.logout}
            className="side-link"
            style={{
              flexShrink: 0, width: 32, height: 32, borderRadius: 9,
              display: 'grid', placeItems: 'center',
              border: `1px solid ${C.border}`, cursor: 'pointer',
            }}
          >
            <Icon name="power" size={16} />
          </button>
        </div>
      </div>
    </aside>
  )
}
