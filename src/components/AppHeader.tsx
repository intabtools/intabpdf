// Top application header coordinating sidebar toggles, breadcrumb navigation, search, and theme switching.
import type { ReactNode } from 'react';
import { ChevronLeft, Menu, Moon, Search, Sun } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { getPlatformType } from '../platform';
import Logo from './Logo';

interface AppHeaderProps {
  onToggleSidebar: () => void;
  onOpenPalette: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
  subTitle?: string;
  isSidebarCollapsed: boolean;
  isDrawerOpen: boolean;
  onSwitchToWeb?: () => void;
}

export default function AppHeader({
  onToggleSidebar,
  onOpenPalette,
  isDark,
  onToggleTheme,
  subTitle,
  isSidebarCollapsed,
  isDrawerOpen,
  onSwitchToWeb,
}: AppHeaderProps): ReactNode {
  const location = useLocation();
  const navigate = useNavigate();
  const isSubPage = location.pathname !== '/';
  const isViewerPage = location.pathname.startsWith('/viewer');

  const headerClasses = ['hdr', isSubPage ? 'sub' : '', isViewerPage ? 'hdr-viewer' : '']
    .filter(Boolean)
    .join(' ');

  return (
    <header className={headerClasses}>
      {!isViewerPage && (
        <button
          type="button"
          className="ib mn"
          onClick={onToggleSidebar}
          aria-label={
            isDrawerOpen
              ? 'Close menu'
              : isSidebarCollapsed
                ? 'Expand sidebar'
                : 'Collapse sidebar'
          }
          title={
            isSidebarCollapsed
              ? 'Expand sidebar (Ctrl B)'
              : 'Collapse sidebar (Ctrl B)'
          }
          aria-controls="drawer"
          aria-expanded={!isSidebarCollapsed}
        >
          <Menu size={22} strokeWidth={1.8} />
        </button>
      )}

      {isSubPage && (
        <button
          type="button"
          className="ib bk"
          onClick={() => navigate(-1)}
          aria-label="Back to previous page"
          title="Back to previous page"
        >
          <ChevronLeft size={24} strokeWidth={1.8} />
        </button>
      )}

      <div className="t1">
        <Link to="/" className="hb" aria-label="InTab PDF home">
          <Logo size={28} />
          <b>InTab</b>
          <em>PDF</em>
        </Link>
        {subTitle && <span className="hc">{subTitle}</span>}
      </div>

      <button
        type="button"
        className="hs"
        onClick={onOpenPalette}
        aria-label="Search tools (Ctrl+K)"
        title="Search tools (Ctrl+K)"
      >
        <Search size={18} strokeWidth={1.8} />
        <span>Search tools</span>
        <kbd>Ctrl K</kbd>
      </button>

      <button
        type="button"
        className="ib hsi"
        onClick={onOpenPalette}
        aria-label="Search tools"
        title="Search tools"
      >
        <Search size={22} strokeWidth={1.8} />
      </button>

      {Boolean(import.meta.env.DEV) &&
        (getPlatformType() === 'electron' ? (
          <span
            style={{
              opacity: 0.85,
              color: 'var(--text-muted)',
              fontSize: '12px',
              fontWeight: 500,
              padding: '4px 8px',
              whiteSpace: 'nowrap',
            }}
            title="Isolated Electron verification build"
          >
            Verification build
          </span>
        ) : (
          onSwitchToWeb && (
            <button
              type="button"
              className="hdr-dev-switch"
              onClick={onSwitchToWeb}
              style={{
                opacity: 0.85,
                color: 'var(--accent)',
                cursor: 'pointer',
                fontSize: '12px',
                background: 'none',
                border: 0,
                padding: '4px 8px',
              }}
              title="Switch to Website view"
            >
              Website view
            </button>
          )
        ))}

      <button
        type="button"
        className="ib theme-toggle"
        onClick={onToggleTheme}
        aria-label="Toggle theme"
        title="Toggle light/dark theme"
      >
        {isDark ? <Sun size={22} strokeWidth={1.8} /> : <Moon size={22} strokeWidth={1.8} />}
      </button>
    </header>
  );
}
