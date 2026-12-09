import { useState } from 'react';
import { getCsrfToken } from '../lib/api';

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
  const [resetToken, setResetToken] = useState(initialToken);
  const [resetMode, setResetMode] = useState<'login' | 'request' | 'complete'>(initialToken ? 'complete' : 'login');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const csrf = await getCsrfToken(true);
      const response = await fetch('/api/v1/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ email, password, ...(schoolId ? { schoolId } : {}) }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || 'Sign in failed.');
      if (result.chooseSchool) {
        setSchools(result.schools);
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

  async function requestReset(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const csrf = await getCsrfToken(true);
      const response = await fetch('/api/v1/auth/password-reset/request', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ email }),
      });
      const result = await response.json();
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
      const csrf = await getCsrfToken(true);
      const response = await fetch('/api/v1/auth/password-reset/complete', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ token: resetToken, password }),
      });
      const result = await response.json();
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
    resetMode === 'request' ? 'Reset your password' : resetMode === 'complete' ? 'Choose a new password' : 'Sign in to Akai';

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
      <div className="login-card">
        <div className="brand login-brand">
          <span className="brand-mark">a</span>
          <span>akai<span className="brand-dot">.</span></span>
        </div>
        <div className="eyebrow">{resetMode === 'login' ? 'WELCOME BACK' : 'ACCOUNT RECOVERY'}</div>
        <h1>{heading}</h1>
        <p>
          {resetMode === 'request'
            ? "We'll email a one-time link if an account matches."
            : resetMode === 'complete'
              ? 'Choose a new password for your account.'
              : 'Your school, thoughtfully organised.'}
        </p>
        {resetMode === 'request' ? (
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
            <input id="new-password" className="form-control" type="password" autoComplete="new-password" minLength={14} maxLength={128} required value={password} onChange={(e) => setPassword(e.target.value)} />
            <small className="password-hint">Use at least 14 characters.</small>
            <label className="form-label mt-3" htmlFor="confirm-password">Confirm new password</label>
            <input id="confirm-password" className="form-control" type="password" autoComplete="new-password" minLength={14} maxLength={128} required value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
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
          </form>
        )}
        <div className="login-foot">Secure access for your school community</div>
      </div>
    </div>
  );
}
