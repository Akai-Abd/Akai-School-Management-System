import { useCallback, useEffect, useState } from 'react';
import { apiGet, clearApiCache, setCsrfToken, writeApi } from './lib/api';
import { AdminLoginPage } from './pages/AdminLoginPage';
import {
  CustomersSection,
  LicensesSection,
  OrdersSection,
  OverviewSection,
  PlansCouponsSection,
  ReportsAuditSection,
  UpiConfigSection,
  WhatsAppSection,
} from './pages/AdminConsoleSections';

type SectionKey = 'overview' | 'customers' | 'plans' | 'upi' | 'orders' | 'licenses' | 'whatsapp' | 'reports';

const NAV_ITEMS: Array<{ key: SectionKey; label: string; icon: string }> = [
  { key: 'overview', label: 'Overview', icon: 'bi-speedometer2' },
  { key: 'orders', label: 'Orders & UTR Verify', icon: 'bi-receipt-cutoff' },
  { key: 'licenses', label: 'Licenses & Transfers', icon: 'bi-key' },
  { key: 'whatsapp', label: 'WhatsApp Automation', icon: 'bi-whatsapp' },
  { key: 'plans', label: 'Plans & Coupons', icon: 'bi-tags' },
  { key: 'upi', label: 'UPI & Bank Settings', icon: 'bi-qr-code' },
  { key: 'customers', label: 'Customers', icon: 'bi-people' },
  { key: 'reports', label: 'Reports & Audit Log', icon: 'bi-bar-chart' },
];

interface MeResponse {
  user: { id: string; name: string; email: string };
  platformRole: string | null;
  activeSchoolId: string | null;
  csrfToken: string;
}

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => (localStorage.getItem('akai-admin-theme') === 'dark' ? 'dark' : 'light'));
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [section, setSection] = useState<SectionKey>('overview');
  const [toast, setToast] = useState<{ msg: string; tone: 'info' | 'danger' } | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileNavOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mobileNavOpen]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.bsTheme = theme;
    localStorage.setItem('akai-admin-theme', theme);
  }, [theme]);

  const loadSession = useCallback(() => {
    setLoading(true);
    apiGet<MeResponse>('/api/v1/auth/me')
      .then((res) => {
        const isPlatform = (res.platformRole === 'super_admin' || res.platformRole === 'platform_admin') && !res.activeSchoolId;
        if (isPlatform) {
          setMe(res);
          setCsrfToken(res.csrfToken);
        } else {
          setMe(null);
        }
      })
      .catch(() => setMe(null))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { loadSession(); }, [loadSession]);

  const showToast = useCallback((msg: string, tone: 'info' | 'danger' = 'info') => {
    setToast({ msg, tone });
  }, []);

  async function logout() {
    await writeApi('/api/v1/auth/logout').catch(() => undefined);
    clearApiCache();
    setCsrfToken(null);
    setMe(null);
  }

  if (loading) return <div className="login-shell">Loading Super Admin SaaS Console…</div>;
  if (!me) {
    return (
      <AdminLoginPage
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
        onAuthenticated={loadSession}
      />
    );
  }

  return (
    <div className="admin-frame">
      {mobileNavOpen && <div className="sidebar-backdrop" onClick={() => setMobileNavOpen(false)} aria-hidden="true" />}
      <aside className={`sidebar ${mobileNavOpen ? 'open' : ''}`}>
        <div className="brand-row">
          <span className="brand-mark">A</span>
          <div>
            <div>Akai SaaS</div>
            <div className="small text-secondary fw-normal" style={{ fontSize: 11 }}>Super Admin Control</div>
          </div>
          <button
            type="button"
            className="mobile-nav-close ms-auto"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close navigation menu"
          >
            <i className="bi bi-x-lg" />
          </button>
        </div>
        <nav className="nav-list">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.key}
              className={`nav-item ${section === item.key ? 'active' : ''}`}
              onClick={() => { setToast(null); setSection(item.key); setMobileNavOpen(false); }}
            >
              <i className={`bi ${item.icon}`} />
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
        <div className="mt-auto pt-3 border-top">
          <div className="small fw-bold">{me.user.name}</div>
          <div className="small text-secondary mb-2">{me.user.email}</div>
          <button className="btn btn-sm btn-outline-secondary w-100" onClick={() => void logout()}>
            <i className="bi bi-box-arrow-right me-1" /> Sign Out
          </button>
        </div>
      </aside>
      <main className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="mobile-menu-btn"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={mobileNavOpen}
            >
              <i className="bi bi-list" />
            </button>
            <div className="fw-bold text-truncate">{NAV_ITEMS.find((n) => n.key === section)?.label}</div>
          </div>
          <div className="d-flex align-items-center gap-2 flex-shrink-0">
            <span className="badge-pill badge-info admin-role-badge">{me.platformRole?.replace('_', ' ')}</span>
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary"
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
            >
              <i className={`bi ${theme === 'light' ? 'bi-moon-stars' : 'bi-sun'}`} />
            </button>
          </div>
        </header>
        <div className="content-pad">
          {toast && (
            <div className={`alert alert-${toast.tone === 'danger' ? 'danger' : 'info'} d-flex justify-content-between align-items-center`}>
              <span>{toast.msg}</span>
              <button type="button" className="btn-close" onClick={() => setToast(null)} />
            </div>
          )}
          {section === 'overview' && <OverviewSection onToast={showToast} />}
          {section === 'customers' && <CustomersSection onToast={showToast} />}
          {section === 'plans' && <PlansCouponsSection onToast={showToast} />}
          {section === 'upi' && <UpiConfigSection onToast={showToast} />}
          {section === 'orders' && <OrdersSection onToast={showToast} />}
          {section === 'licenses' && <LicensesSection onToast={showToast} />}
          {section === 'whatsapp' && <WhatsAppSection onToast={showToast} />}
          {section === 'reports' && <ReportsAuditSection onToast={showToast} />}
        </div>
      </main>
    </div>
  );
}
