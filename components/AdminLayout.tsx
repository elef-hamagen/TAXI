import React, { ReactNode, useState } from 'react';
import { NavLink, Link, useLocation, useNavigate } from 'react-router-dom';
import { LayoutDashboard, Settings, LogOut, UserPlus, Menu, X, ChevronLeft, BarChart3, Megaphone, Send } from 'lucide-react';
import { logoutAdmin } from '../services/adminApi';
import { AdminThemeToggle } from './AdminThemeToggle';

interface AdminLayoutProps {
  children: ReactNode;
  onLogout: () => void;
  isDarkTheme: boolean;
  onToggleTheme: () => void;
}

export const AdminLayout: React.FC<AdminLayoutProps> = ({ children, onLogout, isDarkTheme, onToggleTheme }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const pageTitles: Record<string, string> = {
    '/dashboard': 'לוח בקרה',
    '/analytics': 'אנליטיקה',
    '/marketing': 'שיווק',
    '/publish': 'פרסום',
    '/settings': 'הגדרות',
    '/manual-add-driver': 'הוספת נהג',
  };
  const pageTitle = pageTitles[location.pathname] || (location.pathname.startsWith('/driver/') ? 'פרטי נהג' : 'ניהול תחנה');

  const handleLogoutClick = async () => {
    await logoutAdmin();
    onLogout();
    navigate('/login');
  };

  const NavItem = ({ to, icon: Icon, label }: { to: string, icon: React.ElementType, label: string }) => (
    <NavLink
      to={to}
      title={label}
      onClick={() => setIsMobileMenuOpen(false)}
      className={({ isActive }) =>
        `admin-nav-link flex min-h-11 items-center gap-3 px-4 py-2 rounded-md transition-colors font-medium text-sm ${isActive
          ? 'bg-gold-500/10 text-gold-300 border border-gold-500/45'
          : 'text-text-secondary hover:bg-midnight-800 hover:text-text-primary'
        }`
      }
    >
      <Icon size={19} />
      {!isCollapsed && <span>{label}</span>}
    </NavLink>
  );

  const SidebarContent = ({ mobile = false }: { mobile?: boolean }) => (
    <>
      <div className="admin-brand p-5 border-b border-white/10">
        <Link
          to="/dashboard"
          className="flex items-center gap-3"
          onClick={() => setIsMobileMenuOpen(false)}
        >
          <div className="w-10 h-10 bg-gold-500 rounded-md flex items-center justify-center text-midnight-950 font-semibold text-base">
            TX
          </div>
          {(!isCollapsed || mobile) && (
            <div>
              <span className="font-semibold text-lg text-text-primary block leading-tight">TAXIPRO</span>
              <span className="text-xs text-text-muted font-normal">מרכזיית מוניות</span>
            </div>
          )}
        </Link>
      </div>

      <nav aria-label="ניווט ראשי" className="flex-1 px-3 py-6 space-y-1 overflow-y-auto">
        <NavItem to="/dashboard" icon={LayoutDashboard} label="לוח בקרה" />
        <NavItem to="/analytics" icon={BarChart3} label="אנליטיקה וגרפים" />
        <NavItem to="/marketing" icon={Megaphone} label="שיווק" />
        <NavItem to="/publish" icon={Send} label="פרסום" />
        <NavItem to="/settings" icon={Settings} label="הגדרות" />
        <NavItem to="/manual-add-driver" icon={UserPlus} label="הוספת נהג" />
      </nav>
    </>
  );

  return (
    <div className="flex min-h-screen admin-shell bg-slate-50" dir="rtl">
      {/* Desktop Sidebar */}
      <aside className={`
        ${isCollapsed ? 'w-[72px]' : 'w-[240px]'}
        admin-sidebar border-l bg-midnight-900
        hidden md:flex flex-col 
        sticky top-0 h-screen
        transition-[width] duration-200
      `}>
        <SidebarContent />

        {/* Collapse Toggle */}
        <button
          type="button"
          onClick={() => setIsCollapsed(!isCollapsed)}
          className="admin-icon-button absolute -left-[22px] top-20 min-h-11 min-w-11 bg-midnight-800 border border-white/10 rounded-full flex items-center justify-center text-text-secondary hover:text-text-primary transition-colors"
          aria-label={isCollapsed ? 'הרחבת סרגל הניווט' : 'צמצום סרגל הניווט'}
        >
          <ChevronLeft size={14} className={`transition-transform ${isCollapsed ? 'rotate-180' : ''}`} />
        </button>
      </aside>

      {/* Mobile Header */}
      <div className="md:hidden fixed top-0 w-full z-50 safe-top">
        <div className="admin-mobile-header bg-midnight-900/95 backdrop-blur-xl border-b border-white/10 flex items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 bg-gold-500 rounded-md flex items-center justify-center text-midnight-950 font-semibold text-sm">
              TX
            </div>
            <div className="min-w-0">
              <span className="block font-semibold text-base leading-tight text-text-primary">TAXIPRO</span>
              <span className="block max-w-[36vw] truncate text-xs text-text-muted">{pageTitle}</span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <AdminThemeToggle isDark={isDarkTheme} onToggle={onToggleTheme} />
            <button
              type="button"
              onClick={handleLogoutClick}
              className="admin-logout-button admin-logout-icon-button"
              title="התנתקות ממערכת הניהול"
              aria-label="התנתקות ממערכת הניהול"
            >
              <LogOut size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setIsMobileMenuOpen(true)}
              className="min-h-11 min-w-11 p-2 text-text-secondary hover:bg-midnight-800 rounded-md transition-colors"
              aria-label="פתיחת תפריט"
            >
              <Menu size={24} />
            </button>
          </div>
        </div>
      </div>

      {/* Mobile Drawer */}
      {isMobileMenuOpen && (
        <div className="fixed inset-0 z-[60] md:hidden">
          {/* Backdrop */}
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-sm animate-fade-in"
            onClick={() => setIsMobileMenuOpen(false)}
          />

          {/* Drawer */}
          <aside className="absolute top-0 right-0 w-[86vw] max-w-[320px] h-full admin-sidebar border-l flex flex-col animate-slide-down">
            <button
              type="button"
              onClick={() => setIsMobileMenuOpen(false)}
              className="absolute top-4 left-4 min-h-11 min-w-11 p-2 text-text-secondary hover:text-text-primary hover:bg-midnight-800 rounded-md transition-colors"
              aria-label="סגירת תפריט"
            >
              <X size={20} />
            </button>
            <SidebarContent mobile />
          </aside>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto min-h-screen pt-16 md:pt-0 safe-bottom">
        <header className="admin-top-header hidden md:flex h-16 sticky top-0 z-30 items-center justify-between px-6 lg:px-8 border-b border-white/10 bg-midnight-950/95 backdrop-blur">
          <div>
            <p className="text-xs font-medium text-slate-500">TAXIPRO / מערכת ניהול</p>
            <h1 className="text-base font-bold text-text-primary">{pageTitle}</h1>
          </div>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={handleLogoutClick}
              className="admin-logout-button inline-flex min-h-11 items-center gap-2"
              title="התנתקות ממערכת הניהול"
              aria-label="התנתקות ממערכת הניהול"
            >
              <LogOut size={17} aria-hidden="true" />
              <span>התנתקות</span>
            </button>
            <AdminThemeToggle isDark={isDarkTheme} onToggle={onToggleTheme} />
            <span className="admin-user-chip inline-flex items-center gap-2 text-sm text-text-muted">
              <span className="admin-user-avatar">מ</span>
              מנהל מערכת
            </span>
          </div>
        </header>
        <div className="admin-content container-responsive py-6 md:py-8">
          {children}
        </div>
      </main>
    </div>
  );
};
