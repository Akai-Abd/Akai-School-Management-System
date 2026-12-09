import { useCallback, useEffect, useState } from 'react';
import './workspaces.css';
import './saas.css';
import { apiGet, setCsrfToken, writeApi } from './lib/api';
import { seedAllDemoData } from './lib/demo-data';
import { formatCurrency } from './lib/format';
import { pathToTab, tabToPath } from './lib/routes';
import { AcademicsPage } from './pages/AcademicsPage';
import { AttendancePage } from './pages/AttendancePage';
import { CustomerPortal } from './pages/CustomerPortal';
import { FeesPage } from './pages/FeesPage';
import { HelpPage } from './pages/HelpPage';
import { ImportExportPage } from './pages/ImportExportPage';
import { LoginPage } from './pages/LoginPage';
import { ModuleWorkspace } from './pages/ModuleWorkspace';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';
import { StatCard } from './pages/StatCard';
import { StudentsPage } from './pages/StudentsPage';
import type { Dashboard, Me, Student, WorkspaceKey } from './types';

const modules = [
  ['Overview', 'bi-grid-1x2'],
  ['Students', 'bi-people'],
  ['Staff', 'bi-person-badge'],
  ['Academics', 'bi-mortarboard'],
  ['Attendance', 'bi-calendar2-check'],
  ['Timetable', 'bi-calendar3'],
  ['Examinations', 'bi-journal-check'],
  ['Homework', 'bi-journal-text'],
  ['Fees', 'bi-receipt'],
  ['Accounting', 'bi-calculator'],
  ['Library', 'bi-book'],
  ['Transport', 'bi-bus-front'],
  ['Hostel', 'bi-building'],
  ['Messages', 'bi-chat-left-text'],
  ['Reports', 'bi-bar-chart'],
  ['Website', 'bi-globe2'],
  ['Import & export', 'bi-arrow-left-right'],
  ['Settings', 'bi-gear'],
] as const;

function formatDayLabel(timezone: string) {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: timezone || 'Asia/Kolkata',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date());
  } catch {
    return new Date().toDateString();
  }
}

function workspaceKey(label: string): WorkspaceKey {
  const keys: Record<string, WorkspaceKey> = {
    Staff: 'staff',
    Timetable: 'timetable',
    Examinations: 'examinations',
    Homework: 'homework',
    Accounting: 'accounting',
    Library: 'library',
    Transport: 'transport',
    Hostel: 'hostel',
    Messages: 'messages',
    Website: 'website',
  };
  return keys[label] || 'staff';
}

function Quick({ icon, label, onClick }: { icon: string; label: string; onClick: () => void }) {
  return (
    <button className="quick-action" onClick={onClick}>
      <span><i className={`bi ${icon}`} /></span>
      <b>{label}</b>
      <i className="bi bi-arrow-up-right ms-auto" />
    </button>
  );
}

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => (localStorage.getItem('akai-theme') === 'dark' ? 'dark' : 'light'));
  const [me, setMe] = useState<Me | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [active, setActive] = useState(() => pathToTab(window.location.pathname));
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [schoolMenuOpen, setSchoolMenuOpen] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const [seedingDemo, setSeedingDemo] = useState(false);
  const [demoNotice, setDemoNotice] = useState('');
  const [currency, setCurrency] = useState('INR');
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.bsTheme = theme;
    localStorage.setItem('akai-theme', theme);
  }, [theme]);

  const navigate = useCallback((tab: string) => {
    const path = tabToPath(tab);
    if (window.location.pathname !== path) window.history.pushState({}, '', path);
    setActive(tab);
    setMobileNavOpen(false);
  }, []);

  useEffect(() => {
    const onPopState = () => setActive(pathToTab(window.location.pathname));
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    document.title = me && active !== 'Overview' ? `${active} — Akai` : 'Akai — School management';
  }, [me, active]);

  const toggleTheme = () => setTheme((current) => (current === 'light' ? 'dark' : 'light'));

  const loadMe = useCallback(async () => {
    try {
      const r = await fetch('/api/v1/auth/me', { credentials: 'include' });
      const value = r.ok ? ((await r.json()) as Me) : null;
      setMe(value);
      setCsrfToken(value?.csrfToken ?? null);
    } catch {
      setMe(null);
      setCsrfToken(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMe();
  }, [loadMe]);

  const loadOverview = useCallback(async (activeSchoolId: string | null) => {
    if (!activeSchoolId) return;
    setError('');
    try {
      const [studentsRes, dashRes] = await Promise.all([
        apiGet<{ data: Student[] }>('/api/v1/students?pageSize=5'),
        apiGet<{ data: Dashboard }>('/api/v1/school/dashboard'),
      ]);
      setStudents(studentsRes.data || []);
      setDashboard(dashRes.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load school overview.');
    }
  }, []);

  useEffect(() => {
    if (active === 'Overview') void loadOverview(me?.activeSchoolId ?? null);
  }, [active, me?.activeSchoolId, loadOverview]);

  useEffect(() => {
    if (!me?.activeSchoolId) return;
    apiGet<{ data: { currency?: string; timezone?: string } }>('/api/v1/school/settings')
      .then((res) => {
        if (res.data?.currency) setCurrency(res.data.currency.trim());
        if (res.data?.timezone) setTimezone(res.data.timezone);
      })
      .catch(() => undefined);
  }, [me?.activeSchoolId]);

  async function handleSeedAllDemo() {
    setSeedingDemo(true);
    setError('');
    setDemoNotice('');
    try {
      const result = await seedAllDemoData();
      await loadOverview(me?.activeSchoolId ?? null);
      setDemoNotice(
        `Demo data loaded: ${result.studentsCreated} students, ${result.attendanceMarked} attendance marks, ${result.invoicesCreated} invoices, ${result.workspaceRecordsCreated} workspace records.`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load demo data.');
    } finally {
      setSeedingDemo(false);
    }
  }

  async function switchSchool(schoolId: string) {
    setSchoolMenuOpen(false);
    try {
      const res = await writeApi<{ activeSchoolId: string; role: string; csrfToken: string }>('/api/v1/auth/switch-school', { schoolId });
      setCsrfToken(res.csrfToken);
      setMe((prev) => (prev ? { ...prev, activeSchoolId: res.activeSchoolId, role: res.role } : prev));
      navigate('Overview');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not switch school.');
    }
  }

  useEffect(() => {
    if (!profileMenuOpen && !calendarOpen && !mobileNavOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setProfileMenuOpen(false);
        setCalendarOpen(false);
        setMobileNavOpen(false);
      }
    };
    const onMouseDown = (e: MouseEvent) => {
      if (!(e.target instanceof Element)) return;
      if (!e.target.closest('.profile-wrap')) setProfileMenuOpen(false);
      if (!e.target.closest('.date-wrap')) setCalendarOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [profileMenuOpen, calendarOpen, mobileNavOpen]);

  async function exitToBillingPortal() {
    setLogoutError('');
    try {
      const res = await writeApi<{ csrfToken?: string }>('/api/v1/customer/school/exit', {});
      if (res.csrfToken) setCsrfToken(res.csrfToken);
      setProfileMenuOpen(false);
      setStudents([]);
      setDashboard(null);
      window.history.replaceState({}, '', '/portal');
      setActive('Overview');
      await loadMe();
    } catch (err) {
      setLogoutError(err instanceof Error ? err.message : 'Could not return to billing portal.');
    }
  }

  async function logout() {
    setLogoutError('');
    try {
      await writeApi('/api/v1/auth/logout');
      setProfileMenuOpen(false);
      setStudents([]);
      setDashboard(null);
      setCsrfToken(null);
      setMe(null);
      window.history.replaceState({}, '', '/');
      setActive('Overview');
    } catch (err) {
      setLogoutError(err instanceof Error ? err.message : 'Could not sign out. Please try again.');
    }
  }

  if (loading) {
    return (
      <div className="boot">
        <span className="spinner-border spinner-border-sm me-2" />
        Loading Akai…
      </div>
    );
  }
  if (!me) return <LoginPage theme={theme} onToggleTheme={toggleTheme} />;
  if (!me.activeSchoolId && (me.platformRole === 'customer' || me.customer)) {
    return (
      <CustomerPortal
        theme={theme}
        onToggleTheme={toggleTheme}
        onLogout={() => void logout()}
        onOpenDashboard={async () => {
          window.history.replaceState({}, '', '/');
          setActive('Overview');
          await loadMe();
        }}
      />
    );
  }
  if (!me.activeSchoolId && (me.platformRole === 'super_admin' || me.platformRole === 'platform_admin')) {
    return (
      <div className="login-shell">
        <div className="login-card text-center">
          <h1 className="h5 fw-bold mb-2">Super Admin SaaS Session Active</h1>
          <p className="small text-secondary mb-3">Open the separate Super Admin SaaS console subdomain/build to manage plans, UPI billing, WhatsApp, and licenses.</p>
          <button className="btn btn-light btn-sm" onClick={() => void logout()}>Sign out</button>
        </div>
      </div>
    );
  }

  const school = me.schools.find((item) => item.id === me.activeSchoolId);
  const canSwitchSchool = me.schools.length > 1;
  const day = formatDayLabel(timezone);
  const upcomingEvents = dashboard?.upcomingEvents ?? [];

  return (
    <div className="app-frame">
      {mobileNavOpen && <div className="sidebar-backdrop" onClick={() => setMobileNavOpen(false)} aria-hidden="true" />}
      <aside className={`sidebar ${mobileNavOpen ? 'open' : ''}`}>
        <div className="brand">
          <span className="brand-mark">a</span>
          <span>akai<span className="brand-dot">.</span><small> SCHOOL OS</small></span>
          <button
            type="button"
            className="mobile-nav-close"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close navigation menu"
          >
            <i className="bi bi-x-lg" />
          </button>
        </div>
        <div className="school-switch-wrap">
          <button
            type="button"
            className="school-switch"
            disabled={!canSwitchSchool}
            aria-expanded={canSwitchSchool ? schoolMenuOpen : undefined}
            onClick={() => canSwitchSchool && setSchoolMenuOpen((open) => !open)}
          >
            <span className="school-monogram">{school?.name?.slice(0, 1) || 'A'}</span>
            <span className="school-copy">
              <b>{school?.name || 'Choose a school'}</b>
              <small>School workspace</small>
            </span>
            {canSwitchSchool && <i className="bi bi-chevron-expand ms-auto" />}
          </button>
          {schoolMenuOpen && canSwitchSchool && (
            <div className="school-menu">
              {me.schools.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  className={item.id === me.activeSchoolId ? 'active' : undefined}
                  onClick={() => void switchSchool(item.id)}
                >
                  {item.name}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="side-label">WORKSPACE</div>
        <nav className="module-nav" aria-label="Main navigation">
          {modules.map(([name, icon]) => (
            <button key={name} onClick={() => navigate(name)} className={`nav-link ${active === name ? 'selected' : ''}`}>
              <i className={`bi ${icon}`} />
              <span>{name}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card">
            <div className="help-icon"><i className="bi bi-compass" /></div>
            <b>Need a hand?</b>
            <p>Get started with Akai School.</p>
            <button type="button" onClick={() => navigate('Help')}>
              Open help centre <i className="bi bi-arrow-up-right" />
            </button>
          </div>
          <div className="profile-wrap">
            <button
              className="profile"
              type="button"
              aria-expanded={profileMenuOpen}
              onClick={() => { setProfileMenuOpen((open) => !open); setLogoutError(''); }}
            >
              <span className="avatar">{me.user.name.slice(0, 1).toUpperCase()}</span>
              <span>
                <b>{me.user.name}</b>
                <small>{me.role?.replace('_', ' ') || 'Member'}</small>
              </span>
              <i className="bi bi-three-dots ms-auto" />
            </button>
            {profileMenuOpen && (
              <div className="profile-menu">
                <div className="profile-menu-copy">
                  <b>{me.user.name}</b>
                  <span>{me.user.email}</span>
                </div>
                {logoutError && <div className="profile-menu-error" role="alert">{logoutError}</div>}
                {(me.platformRole === 'customer' || me.customer) && (
                  <button type="button" onClick={() => void exitToBillingPortal()}>
                    <i className="bi bi-credit-card" />Back to Billing Portal
                  </button>
                )}
                <button type="button" onClick={() => void logout()}>
                  <i className="bi bi-box-arrow-right" />Sign out
                </button>
              </div>
            )}
          </div>
        </div>
      </aside>
      <main className="main-content">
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
            <div className="breadcrumb">
              <button type="button" className="breadcrumb-link" onClick={() => navigate('Overview')}>School</button>
              <i className="bi bi-chevron-right" />
              <b>{active}</b>
            </div>
          </div>
          <div className="top-actions">
            <div className="date-wrap">
              <button
                type="button"
                className="date-label date-button"
                aria-expanded={calendarOpen}
                aria-label="Open school calendar and upcoming events"
                onClick={() => {
                  const next = !calendarOpen;
                  setCalendarOpen(next);
                  if (next && !dashboard) void loadOverview(me?.activeSchoolId ?? null);
                }}
              >
                <i className="bi bi-calendar3" /> <span className="date-text">{day}</span>
              </button>
              {calendarOpen && (
                <div className="calendar-menu" role="dialog" aria-label="School calendar">
                  <div className="calendar-menu-head">
                    <b>{day}</b>
                    <small>{timezone}</small>
                  </div>
                  {upcomingEvents.length ? (
                    <div className="calendar-menu-list">
                      {upcomingEvents.map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          className="calendar-menu-item"
                          onClick={() => { setCalendarOpen(false); navigate(ev.tab); }}
                        >
                          <span>
                            <b>{ev.title}</b>
                            <small>{ev.label} · {ev.date}</small>
                          </span>
                          <i className="bi bi-arrow-right" />
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="calendar-menu-empty">No upcoming dated events yet.</p>
                  )}
                  <button
                    type="button"
                    className="btn btn-light btn-sm w-100 mt-2"
                    onClick={() => { setCalendarOpen(false); navigate('Examinations'); }}
                  >
                    Plan in Examinations
                  </button>
                </div>
              )}
            </div>
            <button
              className="theme-toggle"
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
              title={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
            >
              <i className={`bi ${theme === 'light' ? 'bi-moon-stars' : 'bi-sun'}`} />
              <span>{theme === 'light' ? 'Dark' : 'Light'}</span>
            </button>
          </div>
        </header>
        <div className="page-wrap">
          {active === 'Overview' ? (
            <>
              <div className="welcome-row">
                <div>
                  <div className="eyebrow">{day.toLocaleUpperCase('en-IN')}</div>
                  <h1>Good morning, {me.user.name.split(' ')[0]} <span>✦</span></h1>
                  <p>Here’s what’s happening at your school today.</p>
                </div>
                {me.role === 'school_admin' && dashboard && dashboard.students === 0 && dashboard.classes === 0 && (
                  <button className="btn btn-primary invite-btn" type="button" disabled={seedingDemo} onClick={() => void handleSeedAllDemo()}>
                    {seedingDemo ? 'Loading demo data…' : 'Load demo school data'}
                  </button>
                )}
              </div>
              {demoNotice && <div className="alert alert-info">{demoNotice}</div>}
              {error && <div className="alert alert-warning">{error}</div>}
              <div className="stat-grid">
                <StatCard icon="bi-people" label="Total students" value={dashboard ? dashboard.students.toLocaleString('en-IN') : '…'} foot={`${dashboard?.classes ?? '—'} active classes`} tone="lavender" />
                <StatCard
                  icon="bi-person-check"
                  label="Attendance today"
                  value={dashboard?.attendance.percentage == null ? '—' : `${dashboard.attendance.percentage}%`}
                  foot={dashboard?.attendance.totalMarked ? `${dashboard.attendance.present} of ${dashboard.attendance.totalMarked} marked present` : 'No attendance submitted yet'}
                  tone="mint"
                />
                <StatCard
                  icon="bi-cash-stack"
                  label="Fees collected"
                  value={!dashboard ? '…' : dashboard.feesToday == null ? '—' : formatCurrency(dashboard.feesToday, currency)}
                  foot={dashboard?.feesToday == null ? 'Visible to admin & accounts' : 'Recorded offline today'}
                  tone="peach"
                />
                <StatCard icon="bi-clipboard2-check" label="Pending approvals" value="—" foot="Approval tracking not configured" tone="blue" />
              </div>
              <div className="content-grid">
                <section className="panel roster-panel">
                  <div className="panel-heading">
                    <div>
                      <h2>Recently added students</h2>
                      <p>Your latest student records</p>
                    </div>
                    <button onClick={() => navigate('Students')} className="text-button">
                      View all <i className="bi bi-arrow-right ms-1" />
                    </button>
                  </div>
                  <div className="table-responsive">
                    <table className="table align-middle">
                      <thead>
                        <tr>
                          <th>STUDENT</th>
                          <th>ADMISSION NO.</th>
                          <th>CLASS</th>
                          <th>STATUS</th>
                        </tr>
                      </thead>
                      <tbody>
                        {students.length ? (
                          students.map((student, i) => (
                            <tr key={student.id}>
                              <td>
                                <div className="student-cell">
                                  <span className={`student-avatar hue-${i % 4}`}>{student.firstName.slice(0, 1)}</span>
                                  <span>
                                    <b>{student.firstName} {student.lastName}</b>
                                    <small>Student</small>
                                  </span>
                                </div>
                              </td>
                              <td>{student.admissionNumber}</td>
                              <td>{student.section?.class.name} · {student.section?.name}</td>
                              <td><span className="status-pill">Active</span></td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan={4} className="empty-row">No student records to show yet.</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                  <div className="table-footer">
                    Showing {students.length} recent records
                    <button onClick={() => navigate('Students')}>
                      Manage students <i className="bi bi-arrow-right ms-1" />
                    </button>
                  </div>
                </section>
                <section className="panel attendance-panel">
                  <div className="panel-heading">
                    <div>
                      <h2>Today’s attendance</h2>
                      <p>Daily class overview</p>
                    </div>
                  </div>
                  <div className="attendance-empty">
                    <div className="calendar-art">
                      <i className="bi bi-calendar2-check" />
                      <span><i className="bi bi-check-lg" /></span>
                    </div>
                    <b>
                      {dashboard?.attendance.totalMarked
                        ? `${dashboard.attendance.percentage}% present today`
                        : 'Attendance is ready'}
                    </b>
                    <p>
                      {dashboard?.attendance.totalMarked
                        ? `${dashboard.attendance.present} of ${dashboard.attendance.totalMarked} marked present in today’s register.`
                        : 'Class attendance summaries will appear here once teachers mark today’s register.'}
                    </p>
                    <button onClick={() => navigate('Attendance')} className="btn btn-outline-primary">
                      Open attendance <i className="bi bi-arrow-right ms-1" />
                    </button>
                  </div>
                </section>
              </div>
              <div className="bottom-grid">
                <section className="panel simple-panel">
                  <div className="panel-heading">
                    <div>
                      <h2>Upcoming events</h2>
                      <p>What’s on your school calendar</p>
                    </div>
                    {upcomingEvents.length > 0 && (
                      <button onClick={() => navigate('Examinations')} className="text-button">
                        Plan <i className="bi bi-arrow-right ms-1" />
                      </button>
                    )}
                  </div>
                  {upcomingEvents.length ? (
                    <div className="event-list">
                      {upcomingEvents.map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          className="event-row"
                          onClick={() => navigate(ev.tab)}
                        >
                          <span className="event-icon"><i className="bi bi-calendar-event" /></span>
                          <span className="event-copy">
                            <b>{ev.title}</b>
                            <small>{ev.label} · {ev.date}</small>
                          </span>
                          <i className="bi bi-arrow-up-right ms-auto" />
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="event-empty">
                      <span className="event-icon"><i className="bi bi-calendar-event" /></span>
                      <span>
                        <b>Nothing planned just yet</b>
                        <small>Add dates in Examinations, Homework, or Messages.</small>
                      </span>
                    </div>
                  )}
                </section>
                <section className="panel simple-panel">
                  <div className="panel-heading">
                    <div>
                      <h2>Quick actions</h2>
                      <p>Common tasks, right at hand</p>
                    </div>
                  </div>
                  <div className="quick-actions">
                    <Quick icon="bi-person-plus" label="Add student" onClick={() => navigate('Students')} />
                    <Quick icon="bi-calendar2-plus" label="Take attendance" onClick={() => navigate('Attendance')} />
                    <Quick icon="bi-receipt" label="Record fee" onClick={() => navigate('Fees')} />
                    <Quick icon="bi-megaphone" label="Draft notice" onClick={() => navigate('Messages')} />
                  </div>
                </section>
              </div>
            </>
          ) : (
            <div className="module-page">
              <div className="eyebrow">SCHOOL WORKSPACE</div>
              <h1>{active}</h1>
              <p className="module-subtitle">{school?.name || 'Your school'} workspace</p>
              {active === 'Students' ? (
                <StudentsPage />
              ) : active === 'Attendance' ? (
                <AttendancePage />
              ) : active === 'Fees' ? (
                <FeesPage currency={currency} />
              ) : active === 'Academics' ? (
                <AcademicsPage />
              ) : active === 'Reports' ? (
                <ReportsPage currency={currency} />
              ) : active === 'Import & export' ? (
                <ImportExportPage />
              ) : active === 'Settings' ? (
                <SettingsPage
                  onSettingsSaved={({ name, currency: nextCurrency, timezone: nextTimezone }) => {
                    setCurrency(nextCurrency);
                    setTimezone(nextTimezone);
                    setMe((prev) =>
                      prev
                        ? {
                            ...prev,
                            schools: prev.schools.map((item) => (item.id === prev.activeSchoolId ? { ...item, name } : item)),
                          }
                        : prev,
                    );
                  }}
                />
              ) : active === 'Help' ? (
                <HelpPage onNavigate={navigate} />
              ) : (
                <ModuleWorkspace moduleKey={workspaceKey(active)} currency={currency} />
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
