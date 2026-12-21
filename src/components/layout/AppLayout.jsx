import { Suspense, useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useColors } from '../../context/ThemeContext'
import { useLang } from '../../context/LangContext'
import { useAuth } from '../../context/AuthContext'
import { useIsMobile } from '../../hooks/useMediaQuery'
import Sidebar from './Sidebar'
import Header from './Header'
import PullToRefresh from './PullToRefresh'
import PoweredBy from '../common/PoweredBy'
import Icon from '../common/Icon'
import { Loader } from '../common/UI'

// Almost every page here is a table, a board, or a grid of cards, and all three
// use whatever width they are given. So width is the default and narrow is the
// exception — the other way round, this was a list of exceptions long enough to
// be a default in disguise.
//
// Account is the one real form: a column of labelled fields, where a text input
// stretched to 1560px is harder to fill in, not easier. That is the case the
// 1100px cap was written for, and the only one left.
const NARROW_ROUTES = ['/account']

// Pages that can usefully give up the navigation. Analytics is a report — two
// tables of figures side by side — and the sidebar plus the width cap are the two
// things between it and being readable. A list or a form gains nothing from losing
// its navigation, so nothing else is offered it.
const WIDE_MODE_ROUTES = ['/analytics']

export default function AppLayout() {
  const C = useColors()
  const isMobile = useIsMobile()
  const { lang } = useLang()
  const { user } = useAuth()
  const location = useLocation()
  const [drawerOpen, setDrawerOpen] = useState(false)
  // Desktop only: on a phone the sidebar is already a drawer, so there is nothing
  // to reclaim and the button would be a control that does nothing.
  const canGoWide = !isMobile && WIDE_MODE_ROUTES.includes(location.pathname)
  const [wideMode, setWideMode] = useState(false)
  // Leaving the page must not leave the navigation hidden on the next one.
  useEffect(() => { setWideMode(false) }, [location.pathname])
  // A control that hides the navigation needs an exit that does not require
  // finding that control again.
  useEffect(() => {
    if (!wideMode) return undefined
    const onKey = (e) => { if (e.key === 'Escape') setWideMode(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [wideMode])

  // keep the user's language in the DB so server-sent push can be localized
  useEffect(() => {
    if (user?.id) supabase.from('users').update({ lang }).eq('id', user.id).then(() => {})
  }, [lang, user?.id])

  // close the mobile drawer whenever the route changes
  useEffect(() => { setDrawerOpen(false) }, [location.pathname])
  // a new page opens at its top, not wherever the last one was scrolled to
  useEffect(() => { window.scrollTo(0, 0) }, [location.pathname])

  return (
    <div style={{ display: 'flex', minHeight: '100vh', background: C.bg, color: C.text }}>
      {/* touch only by nature: nothing happens without a finger on the screen */}
      <PullToRefresh />
      {!isMobile && !wideMode && <Sidebar />}

      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <Header
          showBrand={isMobile || wideMode}
          onMenu={isMobile ? () => setDrawerOpen(true) : undefined}
        />

        {/* The switch sits with the navigation it collapses, not inside the page.
            Sticky, because in wide mode it is the only way back other than Esc. */}
        {canGoWide && (
          <div style={{
            position: 'sticky', top: 0, zIndex: 390,
            display: 'flex', justifyContent: 'flex-end',
            padding: '8px 16px 0', pointerEvents: 'none',
          }}>
            <button
              type="button"
              onClick={() => setWideMode((v) => !v)}
              title={wideMode
                ? (lang === 'hi' ? 'मेन्यू दिखाएँ (Esc)' : 'Show menu (Esc)')
                : (lang === 'hi' ? 'पूरी चौड़ाई' : 'Full width')}
              style={{
                pointerEvents: 'auto',
                display: 'inline-flex', alignItems: 'center', gap: 6,
                padding: '6px 11px', borderRadius: 999,
                background: C.card, border: `1px solid ${C.borderStrong}`,
                color: C.tl, fontSize: 12.5, fontWeight: 600, boxShadow: C.shadow,
              }}
            >
              <Icon name={wideMode ? 'minimize' : 'maximize'} size={14} color={C.tl} />
              {wideMode
                ? (lang === 'hi' ? 'मेन्यू दिखाएँ' : 'Show menu')
                : (lang === 'hi' ? 'पूरी चौड़ाई' : 'Full width')}
            </button>
          </div>
        )}
        <main
          className="no-scrollbar"
          style={{
            flex: 1,
            // 12 on a phone: every pixel of width counts there
            padding: isMobile ? 12 : 16,
            paddingBottom: isMobile ? 'calc(16px + env(safe-area-inset-bottom, 0px))' : 20,
            // wide mode drops the cap entirely — the report is two tables of
            // figures and uses every pixel it is given
            maxWidth: wideMode
              ? '100%'
              : (NARROW_ROUTES.includes(location.pathname) ? 1100 : 1560),
            width: '100%',
            margin: '0 auto',
          }}
        >
          {/* Loading stays INSIDE the layout: the sidebar and header never
              blank out while a page downloads. Keyed on the path so each page
              fades in once as it arrives (opacity only: a transform here would
              trap position:fixed dialogs for the length of the animation). */}
          <Suspense fallback={<Loader />}>
            <div key={location.pathname} className="page-in">
              <Outlet />
            </div>
          </Suspense>
        </main>
        <PoweredBy />
      </div>

      {/* mobile slide-out sidebar drawer (replaces the bottom tab bar) */}
      {isMobile && (
        <>
          <div
            onClick={() => setDrawerOpen(false)}
            style={{
              position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 600,
              opacity: drawerOpen ? 1 : 0, pointerEvents: drawerOpen ? 'auto' : 'none',
              transition: 'opacity .2s ease',
            }}
          />
          <div
            style={{
              position: 'fixed', top: 0, left: 0, bottom: 0, width: '80%', maxWidth: 300, zIndex: 700,
              transform: drawerOpen ? 'translateX(0)' : 'translateX(-100%)',
              transition: 'transform .25s ease',
              boxShadow: drawerOpen ? C.shadowLg : 'none',
            }}
          >
            <Sidebar mobile onNavigate={() => setDrawerOpen(false)} />
          </div>
        </>
      )}
    </div>
  )
}
