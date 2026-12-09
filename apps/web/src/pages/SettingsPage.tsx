import { useEffect, useState } from 'react';
import { apiGet, patchApi } from '../lib/api';
import { generateInstallationId, getStoredInstallationId } from '../lib/format';
import type { SchoolSettings } from '../types';

const TIMEZONE_OPTIONS = [
  'Asia/Kolkata',
  'UTC',
  'Asia/Dubai',
  'Asia/Singapore',
  'Europe/London',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Australia/Sydney',
];

const CURRENCY_OPTIONS = ['INR', 'USD', 'GBP', 'EUR', 'AED', 'SGD', 'AUD', 'CAD'];

export function SettingsPage({
  onSettingsSaved,
}: {
  onSettingsSaved: (settings: Pick<SchoolSettings, 'name' | 'currency' | 'timezone'>) => void;
}) {
  const [settings, setSettings] = useState<SchoolSettings | null>(null);
  const [installationId, setInstallationId] = useState(() => getStoredInstallationId());
  const [message, setMessage] = useState('');
  const [messageTone, setMessageTone] = useState<'info' | 'danger'>('info');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiGet<{ data: SchoolSettings }>('/api/v1/school/settings')
      .then((result) => setSettings(result.data))
      .catch((e: Error) => {
        setMessageTone('danger');
        setMessage(e.message);
      });
  }, []);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    const form = new FormData(event.currentTarget);
    const getStr = (key: string) => String(form.get(key) ?? '').trim();
    try {
      const result = await patchApi<{ data: SchoolSettings }>('/api/v1/school/settings', {
        name: getStr('name'),
        timezone: getStr('timezone'),
        currency: getStr('currency').toUpperCase(),
        board: getStr('board'),
        affiliationCode: getStr('affiliationCode'),
        principalName: getStr('principalName'),
        contactEmail: getStr('contactEmail'),
        contactPhone: getStr('contactPhone'),
        address: getStr('address'),
        academicYear: getStr('academicYear'),
        workingDays: getStr('workingDays'),
        invoicePrefix: getStr('invoicePrefix').toUpperCase(),
        receiptPrefix: getStr('receiptPrefix').toUpperCase(),
        receiptNote: getStr('receiptNote'),
      });
      setSettings(result.data);
      onSettingsSaved({ name: result.data.name, currency: result.data.currency.trim(), timezone: result.data.timezone });
      setMessageTone('info');
      setMessage('School settings saved.');
    } catch (e) {
      setMessageTone('danger');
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
          <p>Official school identity, contact details, academic calendar, and billing defaults.</p>
        </div>
      </div>
      {message && <div className={`alert alert-${messageTone} mx-3`}>{message}</div>}
      <div className="mx-3 mb-3 p-3 border rounded d-flex justify-content-between align-items-center flex-wrap gap-2">
        <div>
          <div className="small fw-semibold">Installation ID</div>
          <div className="mono small text-secondary">{installationId || 'Not generated yet'}</div>
        </div>
        <div className="d-flex gap-2">
          <button
            type="button"
            className="btn btn-sm btn-outline-primary"
            onClick={() => {
              const id = generateInstallationId();
              setInstallationId(id);
              setMessageTone('info');
              setMessage(`Generated Installation ID: ${id}`);
            }}
          >
            {installationId ? 'Regenerate ID' : 'Generate Installation ID'}
          </button>
          {installationId && (
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary"
              onClick={() => void navigator.clipboard.writeText(installationId).then(() => { setMessageTone('info'); setMessage('Installation ID copied.'); })}
            >
              Copy
            </button>
          )}
        </div>
      </div>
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
          Board / affiliation
          <input className="form-control" name="board" defaultValue={settings.board ?? ''} placeholder="CBSE / ICSE / State Board" maxLength={80} />
        </label>
        <label className="form-label">
          Affiliation / school code
          <input className="form-control" name="affiliationCode" defaultValue={settings.affiliationCode ?? ''} placeholder="Affiliation or UDISE number" maxLength={80} />
        </label>
        <label className="form-label">
          Principal / Head of School
          <input className="form-control" name="principalName" defaultValue={settings.principalName ?? ''} maxLength={160} />
        </label>
        <label className="form-label">
          Current academic year
          <input className="form-control" name="academicYear" defaultValue={settings.academicYear} placeholder="2026-27" pattern="\d{4}-\d{2,4}" required maxLength={20} />
        </label>
        <label className="form-label">
          Official email
          <input className="form-control" name="contactEmail" type="email" defaultValue={settings.contactEmail ?? ''} placeholder="office@school.edu" maxLength={254} />
        </label>
        <label className="form-label">
          Phone number
          <input className="form-control" name="contactPhone" type="tel" defaultValue={settings.contactPhone ?? ''} maxLength={40} />
        </label>
        <label className="form-label wide-field">
          School address
          <textarea className="form-control" name="address" defaultValue={settings.address ?? ''} rows={2} maxLength={400} />
        </label>
        <label className="form-label">
          Timezone
          <input className="form-control" name="timezone" list="timezone-options" defaultValue={settings.timezone} placeholder="Asia/Kolkata" required maxLength={64} />
          <datalist id="timezone-options">
            {TIMEZONE_OPTIONS.map((tz) => <option key={tz} value={tz} />)}
          </datalist>
          <small>Used for daily attendance dates and today’s fee totals.</small>
        </label>
        <label className="form-label">
          Currency
          <input className="form-control" name="currency" list="currency-options" defaultValue={settings.currency.trim()} required maxLength={3} minLength={3} />
          <datalist id="currency-options">
            {CURRENCY_OPTIONS.map((code) => <option key={code} value={code} />)}
          </datalist>
        </label>
        <label className="form-label">
          Weekly working days
          <select className="form-select" name="workingDays" defaultValue={settings.workingDays}>
            <option value="Mon-Sat">Mon–Sat</option>
            <option value="Mon-Fri">Mon–Fri</option>
          </select>
        </label>
        <label className="form-label">
          Invoice prefix
          <input className="form-control" name="invoicePrefix" defaultValue={settings.invoicePrefix} placeholder="INV-" pattern="[A-Za-z0-9-]{2,12}" required maxLength={12} />
        </label>
        <label className="form-label">
          Receipt prefix
          <input className="form-control" name="receiptPrefix" defaultValue={settings.receiptPrefix} placeholder="RCT-" pattern="[A-Za-z0-9-]{2,12}" required maxLength={12} />
        </label>
        <label className="form-label">
          Receipt footer note
          <input className="form-control" name="receiptNote" defaultValue={settings.receiptNote ?? ''} placeholder="Shown on fee receipts" maxLength={240} />
        </label>
        <div className="dialog-actions">
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</button>
        </div>
      </form>
    </section>
  );
}
