import { useEffect, useState } from 'react';
import { apiGet, patchApi } from '../lib/api';
import type { SchoolSettings } from '../types';

export function SettingsPage({ onSchoolRenamed }: { onSchoolRenamed: (name: string) => void }) {
  const [settings, setSettings] = useState<SchoolSettings | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiGet<{ data: SchoolSettings }>('/api/v1/school/settings')
      .then((result) => setSettings(result.data))
      .catch((e: Error) => setMessage(e.message));
  }, []);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    const form = new FormData(event.currentTarget);
    try {
      const result = await patchApi<{ data: SchoolSettings }>('/api/v1/school/settings', {
        name: form.get('name'),
        timezone: form.get('timezone'),
        currency: String(form.get('currency')).toUpperCase(),
      });
      setSettings(result.data);
      onSchoolRenamed(result.data.name);
      setMessage('School settings saved.');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not save settings.');
    } finally {
      setBusy(false);
    }
  }

  if (!settings) return <section className="panel settings-panel">{message || 'Loading school settings…'}</section>;

  return (
    <section className="panel settings-panel">
      <div className="panel-heading">
        <div>
          <h2>School profile</h2>
          <p>These details control the school name, local dates and currency display.</p>
        </div>
      </div>
      {message && <div className="alert alert-info mx-3">{message}</div>}
      <form className="settings-form" onSubmit={(event) => void submit(event)}>
        <label className="form-label">
          School name
          <input className="form-control" name="name" defaultValue={settings.name} required maxLength={160} />
        </label>
        <label className="form-label">
          School URL slug
          <input className="form-control" value={settings.slug} readOnly />
        </label>
        <label className="form-label">
          Timezone
          <input className="form-control" name="timezone" defaultValue={settings.timezone} placeholder="Asia/Kolkata" required maxLength={64} />
          <small>Use an IANA timezone, such as Asia/Kolkata.</small>
        </label>
        <label className="form-label">
          Currency
          <input className="form-control" name="currency" defaultValue={settings.currency.trim()} required maxLength={3} minLength={3} />
        </label>
        <div className="dialog-actions">
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</button>
        </div>
      </form>
    </section>
  );
}
