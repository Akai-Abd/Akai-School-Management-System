import { useEffect, useState } from 'react';
import { getCsrfToken } from '../lib/api';
import { pathToPublicPage, publicPageToPath, type PublicPage } from '../lib/routes';
import { LoginInfoPages } from './LoginInfoPages';
import { PublicSite } from './PublicSite';

function toSlug(value: string) {
  return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
}

async function postAuth(url: string, body: unknown) {
  const csrf = await getCsrfToken(true);
  const response = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
    body: JSON.stringify(body),
  });
  const result = (await response.json().catch(() => ({}))) as { message?: string; code?: string; chooseSchool?: boolean; schools?: Array<{ id: string; name: string }> };
  return { response, result };
}

export function LoginPage({ theme, onToggleTheme }: { theme: 'light' | 'dark'; onToggleTheme: () => void }) {
  const initialToken = new URLSearchParams(window.location.hash.slice(1)).get('resetToken') || '';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [message, setMessage] = useState('');
  const [messageTone, setMessageTone] = useState<'danger' | 'info'>('danger');
  const [busy, setBusy] = useState(false);
  const [schools, setSchools] = useState<Array<{ id: string; name: string }>>([]);
  const [schoolId, setSchoolId] = useState('');
  const [schoolName, setSchoolName] = useState('');
  const [schoolSlug, setSchoolSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [adminName, setAdminName] = useState('');
  const [resetToken, setResetToken] = useState(initialToken);
  const [resetMode, setResetMode] = useState<'login' | 'request' | 'complete' | 'setup'>(initialToken ? 'complete' : 'login');
  const [setupRequired, setSetupRequired] = useState(false);
  const [publicPage, setPublicPage] = useState<PublicPage>(() => (initialToken ? 'login' : pathToPublicPage(window.location.pathname)));

  function navigatePublic(target: PublicPage) {
    const path = publicPageToPath(target);
    if (window.location.pathname !== path) window.history.pushState({}, '', path);
    setPublicPage(target);
  }

  useEffect(() => {
    const onPopState = () => setPublicPage(pathToPublicPage(window.location.pathname));
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    document.title =
      publicPage === 'guide'
        ? 'User Guide & Roles — Akai'
        : publicPage === 'faq'
          ? 'FAQ — Akai'
          : publicPage === 'landing' || publicPage === 'register'
            ? 'Akai — WhatsApp-Powered SaaS & License Platform'
            : 'Sign in — Akai';
  }, [publicPage]);

  useEffect(() => {
    if (initialToken) return;
    let cancelled = false;
    fetch('/api/v1/auth/setup', { credentials: 'include' })
      .then(async (r) => (r.ok ? ((await r.json()) as { setupRequired?: boolean }) : null))
      .then((data) => {
        if (!cancelled && data?.setupRequired) {
          setSetupRequired(true);
          setResetMode('setup');
        }
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [initialToken]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const { response, result } = await postAuth('/api/v1/auth/login', { email, password, ...(schoolId ? { schoolId } : {}) });
      if (!response.ok) throw new Error(result.message || 'Sign in failed.');
      if (result.chooseSchool) {
        setSchools(result.schools ?? []);
        setMessageTone('info');
        setMessage('Select the school you want to open, then sign in again.');
      } else {
        window.location.reload();
      }
    } catch (e) {
      setMessageTone('danger');
      setMessage(e instanceof Error ? e.message : 'Unable to sign in.');
    } finally {
      setBusy(false);
    }
  }

  async function submitSetup(event: React.FormEvent) {
    event.preventDefault();
    setMessage('');
    if (password !== confirmPassword) {
      setMessageTone('danger');
      setMessage('The passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const { response, result } = await postAuth('/api/v1/auth/setup', {
        schoolName,
        schoolSlug,
        adminName,
        adminEmail: email,
        adminPassword: password,
      });
      if (response.status === 409) {
        setResetMode('login');
        setPassword('');
        setConfirmPassword('');
        setMessageTone('info');
        setMessage('Initial setup is already complete. Sign in below.');
        return;
      }
      if (!response.ok) throw new Error(result.message || 'Could not complete initial setup.');
      window.location.reload();
    } catch (e) {
      setMessageTone('danger');
      setMessage(e instanceof Error ? e.message : 'Could not complete initial setup.');
    } finally {
      setBusy(false);
    }
  }

  async function requestReset(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const { response, result } = await postAuth('/api/v1/auth/password-reset/request', { email });
      if (!response.ok) throw new Error(result.message || 'Could not request a reset link.');
      setMessageTone('info');
      setMessage(result.message || 'If an active account uses that email, a reset link will be sent.');
    } catch (e) {
      setMessageTone('danger');
      setMessage(e instanceof Error ? e.message : 'Could not request a reset link.');
    } finally {
      setBusy(false);
    }
  }

  async function completeReset(event: React.FormEvent) {
    event.preventDefault();
    setMessage('');
    if (password !== confirmPassword) {
      setMessageTone('danger');
      setMessage('The passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const { response, result } = await postAuth('/api/v1/auth/password-reset/complete', { token: resetToken, password });
      if (!response.ok) throw new Error(result.message || 'Could not reset the password.');
      window.history.replaceState({}, '', window.location.pathname);
      setResetToken('');
      setPassword('');
      setConfirmPassword('');
      setResetMode('login');
      setMessageTone('info');
      setMessage(result.message || 'Your password has been reset. You can sign in now.');
    } catch (e) {
      setMessageTone('danger');
      setMessage(e instanceof Error ? e.message : 'Could not reset the password.');
    } finally {
      setBusy(false);
    }
  }

  function startResetRequest() {
    window.history.replaceState({}, '', window.location.pathname);
    setResetToken('');
    setResetMode('request');
    setMessage('');
    setPassword('');
    setConfirmPassword('');
  }

  const heading =
    resetMode === 'setup'
      ? 'Set up your school'
      : resetMode === 'request'
        ? 'Reset your password'
        : resetMode === 'complete'
          ? 'Choose a new password'
          : 'Sign in to Akai';

  if ((publicPage === 'landing' || publicPage === 'register') && resetMode !== 'setup' && !initialToken) {
    return (
      <PublicSite
        theme={theme}
        onToggleTheme={onToggleTheme}
        initialMode={publicPage}
        onNavigatePage={navigatePublic}
        onAuthSuccess={() => window.location.assign('/portal')}
      />
    );
  }

  return (
    <div className="login-shell">
      <button
        className="theme-toggle login-theme-toggle"
        type="button"
        onClick={onToggleTheme}
        aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
      >
        <i className={`bi ${theme === 'light' ? 'bi-moon-stars' : 'bi-sun'}`} />
        <span>{theme === 'light' ? 'Dark' : 'Light'} mode</span>
      </button>
      {publicPage === 'guide' || publicPage === 'faq' ? (
        <LoginInfoPages
          page={publicPage}
          backLabel={setupRequired ? 'Back to setup' : 'Back to sign in'}
          onNavigate={navigatePublic}
        />
      ) : (
      <div className="login-card">
        <div className="brand login-brand">
          <span className="brand-mark">a</span>
          <span>akai<span className="brand-dot">.</span></span>
        </div>
        <div className="eyebrow">{resetMode === 'login' ? 'WELCOME BACK' : resetMode === 'setup' ? 'FIRST-TIME SETUP' : 'ACCOUNT RECOVERY'}</div>
        <h1>{heading}</h1>
        <p>
          {resetMode === 'setup'
            ? 'Create your first school workspace and administrator account.'
            : resetMode === 'request'
              ? "We'll email a one-time link if an account matches."
              : resetMode === 'complete'
                ? 'Choose a new password for your account.'
                : 'Your school, thoughtfully organised.'}
        </p>
        {resetMode === 'setup' ? (
          <form onSubmit={(event) => void submitSetup(event)}>
            <label className="form-label" htmlFor="setup-school-name">School name</label>
            <input
              id="setup-school-name"
              className="form-control"
              type="text"
              minLength={2}
              maxLength={160}
              required
              value={schoolName}
              onChange={(e) => {
                const value = e.target.value;
                setSchoolName(value);
                if (!slugEdited) setSchoolSlug(toSlug(value));
              }}
            />
            <label className="form-label mt-3" htmlFor="setup-school-slug">School slug</label>
            <input
              id="setup-school-slug"
              className="form-control"
              type="text"
              pattern="^[a-z0-9]+(?:-[a-z0-9]+)*$"
              maxLength={80}
              required
              value={schoolSlug}
              onChange={(e) => {
                setSlugEdited(e.target.value.length > 0);
                setSchoolSlug(e.target.value.toLowerCase());
              }}
            />
            <small className="password-hint">Lowercase letters, numbers, and hyphens only.</small>
            <label className="form-label mt-3" htmlFor="setup-admin-name">Administrator name</label>
            <input id="setup-admin-name" className="form-control" type="text" autoComplete="name" minLength={2} maxLength={160} required value={adminName} onChange={(e) => setAdminName(e.target.value)} />
            <label className="form-label mt-3" htmlFor="setup-admin-email">Administrator email</label>
            <input id="setup-admin-email" className="form-control" type="email" autoComplete="email" maxLength={254} required value={email} onChange={(e) => setEmail(e.target.value)} />
            <label className="form-label mt-3" htmlFor="setup-admin-password">Password</label>
            <input id="setup-admin-password" className="form-control" type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={password} onChange={(e) => setPassword(e.target.value)} />
            <small className="password-hint">Use at least 8 characters.</small>
            <label className="form-label mt-3" htmlFor="setup-confirm-password">Confirm password</label>
            <input id="setup-confirm-password" className="form-control" type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
            {message && <div className={`alert alert-${messageTone} mt-3`} role="status">{message}</div>}
            <button className="btn btn-primary w-100 mt-4" disabled={busy}>{busy ? 'Creating workspace…' : 'Create school & sign in'}</button>
            <button className="login-text-button" type="button" onClick={() => { setResetMode('login'); setMessage(''); }}>Already set up? Sign in</button>
          </form>
        ) : resetMode === 'request' ? (
          <form onSubmit={(event) => void requestReset(event)}>
            <label className="form-label" htmlFor="reset-email">Email address</label>
            <input id="reset-email" className="form-control" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            {message && <div className={`alert alert-${messageTone} mt-3`} role="status">{message}</div>}
            <button className="btn btn-primary w-100 mt-4" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
            <button className="login-text-button" type="button" onClick={() => { setResetMode('login'); setMessage(''); }}>Back to sign in</button>
          </form>
        ) : resetMode === 'complete' ? (
          <form onSubmit={(event) => void completeReset(event)}>
            <label className="form-label" htmlFor="new-password">New password</label>
            <input id="new-password" className="form-control" type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={password} onChange={(e) => setPassword(e.target.value)} />
            <small className="password-hint">Use at least 8 characters.</small>
            <label className="form-label mt-3" htmlFor="confirm-password">Confirm new password</label>
            <input id="confirm-password" className="form-control" type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
            {message && <div className="alert alert-danger mt-3" role="alert">{message}</div>}
            <button className="btn btn-primary w-100 mt-4" disabled={busy}>{busy ? 'Saving…' : 'Set new password'}</button>
            <button className="login-text-button" type="button" onClick={startResetRequest}>Request a new reset link</button>
          </form>
        ) : (
          <form onSubmit={(event) => void submit(event)}>
            <label className="form-label" htmlFor="email">Email address</label>
            <input id="email" className="form-control" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
            <label className="form-label mt-3" htmlFor="password">Password</label>
            <input id="password" className="form-control" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            {schools.length > 1 && (
              <>
                <label className="form-label mt-3" htmlFor="school">School</label>
                <select id="school" className="form-select" required value={schoolId} onChange={(e) => setSchoolId(e.target.value)}>
                  <option value="">Choose a school</option>
                  {schools.map((school) => <option key={school.id} value={school.id}>{school.name}</option>)}
                </select>
              </>
            )}
            {message && <div className={`alert alert-${messageTone} mt-3`} role="status">{message}</div>}
            <button className="btn btn-primary w-100 mt-4" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'} <i className="bi bi-arrow-right ms-2" />
            </button>
            <button className="login-text-button" type="button" onClick={() => { setResetMode('request'); setMessage(''); setPassword(''); }}>
              Forgot password?
            </button>
            <button className="login-text-button" type="button" onClick={() => navigatePublic('register')}>
              Create a new account
            </button>
          </form>
        )}
        <div className="login-foot">
          <div>Secure access for your school community</div>
          <div className="login-doc-links">
            <button type="button" onClick={() => navigatePublic('landing')}>Website</button>
            <span aria-hidden="true">·</span>
            <button type="button" onClick={() => navigatePublic('guide')}>User Guide &amp; Roles</button>
            <span aria-hidden="true">·</span>
            <button type="button" onClick={() => navigatePublic('faq')}>FAQ</button>
          </div>
        </div>
      </div>
      )}
    </div>
  );
}
