import { useEffect, useState } from 'react';
import { apiGet, setCsrfToken, writeApi } from '../lib/api';

export function AdminLoginPage({
  theme,
  onToggleTheme,
  onAuthenticated,
}: {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onAuthenticated: () => void;
}) {
  const [setupRequired, setSetupRequired] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiGet<{ setupRequired: boolean }>('/api/v1/auth/super-admin-setup')
      .then((res) => setSetupRequired(Boolean(res.setupRequired)))
      .catch(() => undefined);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (setupRequired) {
        const res = await writeApi<{ csrfToken: string }>('/api/v1/auth/super-admin-setup', { name, email, password });
        setCsrfToken(res.csrfToken);
      } else {
        const res = await writeApi<{ csrfToken: string }>('/api/v1/auth/super-admin-login', { email, password });
        setCsrfToken(res.csrfToken);
      }
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-shell">
      <div className="login-card">
        <div className="d-flex justify-content-between align-items-center mb-4">
          <div className="brand-row">
            <span className="brand-mark">A</span>
            <span>Akai SaaS Admin</span>
          </div>
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onToggleTheme}>
            <i className={`bi ${theme === 'light' ? 'bi-moon-stars' : 'bi-sun'}`} />
          </button>
        </div>
        <span className="badge-pill badge-info mb-2">
          {setupRequired ? 'Initial Platform Setup' : 'Restricted Platform Console'}
        </span>
        <h1 className="h4 fw-bold mb-1">
          {setupRequired ? 'Create Super Admin Account' : 'Super Admin Sign In'}
        </h1>
        <p className="text-secondary small mb-4">
          {setupRequired
            ? 'Configure your first platform operator to manage SaaS plans, UPI billing, WhatsApp automation, and ECDSA licenses.'
            : 'Dedicated SaaS control plane. School staff and customer accounts cannot sign in here.'}
        </p>

        {error && <div className="alert alert-danger py-2 small">{error}</div>}

        <form onSubmit={(e) => void submit(e)}>
          {setupRequired && (
            <div className="mb-3">
              <label className="form-label small fw-semibold">Full name</label>
              <input className="form-control" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} />
            </div>
          )}
          <div className="mb-3">
            <label className="form-label small fw-semibold">Operator email</label>
            <input className="form-control" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div className="mb-4">
            <label className="form-label small fw-semibold">
              Password {setupRequired && <span className="text-secondary fw-normal">(14+ characters)</span>}
            </label>
            <input
              className="form-control"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={setupRequired ? 14 : 1}
            />
          </div>
          <button className="btn btn-primary w-100 fw-semibold py-2" disabled={busy}>
            {busy ? 'Authenticating…' : setupRequired ? 'Initialize SaaS Console' : 'Sign In to Super Admin'}
          </button>
        </form>
      </div>
    </div>
  );
}
