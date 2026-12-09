import { useCallback, useEffect, useState } from 'react';
import { apiGet, patchApi, writeApi } from '../lib/api';
import { seedWorkspaceDemo } from '../lib/demo-data';
import type { WorkspaceField, WorkspaceKey, WorkspaceRecord } from '../types';

const workspaceConfigs: Record<
  WorkspaceKey,
  {
    heading: string;
    description: string;
    addLabel: string;
    titleLabel: string;
    columns: Array<{ key: string; label: string }>;
    fields: WorkspaceField[];
    note?: string;
  }
> = {
  staff: {
    heading: 'Staff directory',
    description: 'Keep school staff contact and role details together.',
    addLabel: 'Add staff contact',
    titleLabel: 'Staff member',
    columns: [{ key: 'role', label: 'ROLE' }, { key: 'email', label: 'EMAIL' }, { key: 'phone', label: 'PHONE' }, { key: 'status', label: 'STATUS' }],
    fields: [
      { key: 'role', label: 'Role or department', required: true },
      { key: 'email', label: 'Work email', type: 'email' },
      { key: 'phone', label: 'Phone', type: 'tel' },
      { key: 'status', label: 'Status', type: 'select', options: ['Active', 'On leave', 'Inactive'], required: true },
    ],
  },
  timetable: {
    heading: 'Timetable planner',
    description: 'Record class periods with a day, time, subject and teacher.',
    addLabel: 'Add period',
    titleLabel: 'Period title',
    columns: [{ key: 'day', label: 'DAY' }, { key: 'time', label: 'TIME' }, { key: 'class', label: 'CLASS' }, { key: 'subject', label: 'SUBJECT' }, { key: 'teacher', label: 'TEACHER' }],
    fields: [
      { key: 'day', label: 'Day', type: 'select', options: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], required: true },
      { key: 'start', label: 'Starts', type: 'time', required: true },
      { key: 'end', label: 'Ends', type: 'time', required: true },
      { key: 'class', label: 'Class and section', required: true },
      { key: 'subject', label: 'Subject', required: true },
      { key: 'teacher', label: 'Teacher' },
    ],
  },
  examinations: {
    heading: 'Examination schedule',
    description: 'Plan assessment dates and track their preparation status.',
    addLabel: 'Add examination',
    titleLabel: 'Examination',
    columns: [{ key: 'term', label: 'TERM' }, { key: 'class', label: 'CLASS' }, { key: 'date', label: 'DATE' }, { key: 'status', label: 'STATUS' }],
    fields: [
      { key: 'term', label: 'Term or exam type', required: true },
      { key: 'class', label: 'Class', required: true },
      { key: 'date', label: 'Date', type: 'date', required: true },
      { key: 'status', label: 'Status', type: 'select', options: ['Planning', 'Scheduled', 'Completed'], required: true },
    ],
  },
  homework: {
    heading: 'Homework planner',
    description: 'Keep assignment instructions and due dates visible to staff.',
    addLabel: 'Add assignment',
    titleLabel: 'Assignment title',
    columns: [{ key: 'class', label: 'CLASS' }, { key: 'subject', label: 'SUBJECT' }, { key: 'dueDate', label: 'DUE DATE' }, { key: 'status', label: 'STATUS' }],
    fields: [
      { key: 'class', label: 'Class and section', required: true },
      { key: 'subject', label: 'Subject', required: true },
      { key: 'dueDate', label: 'Due date', type: 'date', required: true },
      { key: 'status', label: 'Status', type: 'select', options: ['Draft', 'Assigned', 'Closed'], required: true },
      { key: 'instructions', label: 'Instructions', type: 'textarea' },
    ],
  },
  accounting: {
    heading: 'Cashbook notes',
    description: 'Capture simple income and expense notes for the school office.',
    addLabel: 'Add entry',
    titleLabel: 'Entry description',
    columns: [{ key: 'entryType', label: 'TYPE' }, { key: 'category', label: 'CATEGORY' }, { key: 'date', label: 'DATE' }, { key: 'amount', label: 'AMOUNT' }],
    fields: [
      { key: 'entryType', label: 'Entry type', type: 'select', options: ['Income note', 'Expense note'], required: true },
      { key: 'category', label: 'Category', required: true },
      { key: 'date', label: 'Date', type: 'date', required: true },
      { key: 'amount', label: 'Amount (₹)', type: 'number', required: true },
      { key: 'reference', label: 'Reference' },
    ],
    note: 'These notes are not posted to a double-entry ledger or used for statutory accounting.',
  },
  library: {
    heading: 'Library catalogue',
    description: 'Maintain a simple catalogue of titles and available copies.',
    addLabel: 'Add book',
    titleLabel: 'Book title',
    columns: [{ key: 'author', label: 'AUTHOR' }, { key: 'isbn', label: 'ISBN' }, { key: 'copies', label: 'COPIES' }, { key: 'status', label: 'STATUS' }],
    fields: [
      { key: 'author', label: 'Author', required: true },
      { key: 'isbn', label: 'ISBN' },
      { key: 'copies', label: 'Total copies', type: 'number', required: true },
      { key: 'status', label: 'Availability', type: 'select', options: ['Available', 'Limited', 'Unavailable'], required: true },
    ],
  },
  transport: {
    heading: 'Transport routes',
    description: 'Keep route, vehicle and driver assignment details in one place.',
    addLabel: 'Add route',
    titleLabel: 'Route name',
    columns: [{ key: 'vehicle', label: 'VEHICLE' }, { key: 'driver', label: 'DRIVER' }, { key: 'capacity', label: 'CAPACITY' }, { key: 'stops', label: 'STOPS' }],
    fields: [
      { key: 'vehicle', label: 'Vehicle number', required: true },
      { key: 'driver', label: 'Driver name' },
      { key: 'capacity', label: 'Seat capacity', type: 'number' },
      { key: 'stops', label: 'Stops', placeholder: 'Separate stops with commas' },
    ],
  },
  hostel: {
    heading: 'Hostel rooms',
    description: 'Track room capacity, assigned warden and current occupancy.',
    addLabel: 'Add room',
    titleLabel: 'Room or building',
    columns: [{ key: 'warden', label: 'WARDEN' }, { key: 'beds', label: 'BEDS' }, { key: 'occupied', label: 'OCCUPIED' }, { key: 'status', label: 'STATUS' }],
    fields: [
      { key: 'warden', label: 'Warden' },
      { key: 'beds', label: 'Bed capacity', type: 'number', required: true },
      { key: 'occupied', label: 'Occupied beds', type: 'number', required: true },
      { key: 'status', label: 'Status', type: 'select', options: ['Open', 'Full', 'Maintenance'], required: true },
    ],
  },
  messages: {
    heading: 'Notice drafts',
    description: 'Prepare notices for review. This workspace saves drafts and does not deliver messages.',
    addLabel: 'Draft a notice',
    titleLabel: 'Notice title',
    columns: [{ key: 'audience', label: 'AUDIENCE' }, { key: 'publishDate', label: 'PLANNED DATE' }, { key: 'status', label: 'STATUS' }],
    fields: [
      { key: 'audience', label: 'Audience', type: 'select', options: ['All school', 'Staff', 'Parents', 'Students'], required: true },
      { key: 'publishDate', label: 'Planned date', type: 'date' },
      { key: 'status', label: 'Status', type: 'select', options: ['Draft', 'Ready for review'], required: true },
      { key: 'body', label: 'Notice text', type: 'textarea', required: true },
    ],
    note: 'No email, SMS, WhatsApp or push delivery is configured.',
  },
  website: {
    heading: 'School website profile',
    description: 'Keep public-facing school profile details ready for a website connection.',
    addLabel: 'Add profile detail',
    titleLabel: 'Profile section',
    columns: [{ key: 'tagline', label: 'TAGLINE' }, { key: 'contact', label: 'CONTACT' }, { key: 'status', label: 'STATUS' }],
    fields: [
      { key: 'tagline', label: 'Short description' },
      { key: 'contact', label: 'Public contact' },
      { key: 'address', label: 'Address', type: 'textarea' },
      { key: 'status', label: 'Visibility', type: 'select', options: ['Draft', 'Approved'], required: true },
    ],
    note: 'This stores profile content; it does not publish a public website.',
  },
};

export function ModuleWorkspace({ moduleKey, currency = 'INR' }: { moduleKey: WorkspaceKey; currency?: string }) {
  const config = workspaceConfigs[moduleKey];
  const [records, setRecords] = useState<WorkspaceRecord[]>([]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<WorkspaceRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [modalError, setModalError] = useState('');
  const [messageTone, setMessageTone] = useState<'info' | 'danger'>('info');
  const [query, setQuery] = useState('');

  const refresh = useCallback(async () => {
    const result = await apiGet<{ data: WorkspaceRecord[] }>(`/api/v1/workspaces/${moduleKey}`);
    setRecords(result.data || []);
  }, [moduleKey]);

  useEffect(() => {
    setOpen(false);
    setEditing(null);
    setModalError('');
    setMessage('');
    setQuery('');
    void refresh().catch((e: Error) => {
      setMessageTone('danger');
      setMessage(e.message);
    });
  }, [refresh]);

  async function loadDemo() {
    setBusy(true);
    setMessage('');
    try {
      const created = await seedWorkspaceDemo(moduleKey);
      await refresh();
      setMessageTone('info');
      setMessage(created ? `${created} demo records loaded.` : 'Records already present.');
    } catch (e) {
      setMessageTone('danger');
      setMessage(e instanceof Error ? e.message : 'Could not load demo records.');
    } finally {
      setBusy(false);
    }
  }

  const shown = records.filter((record) =>
    `${record.title} ${Object.values(record.fields).join(' ')}`.toLowerCase().includes(query.toLowerCase()),
  );

  function startEdit(record: WorkspaceRecord) {
    setModalError('');
    setEditing(record);
    setOpen(true);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setModalError('');
    const form = new FormData(event.currentTarget);
    const title = String(form.get('title') || '').trim();
    const fields: Record<string, string | number | boolean> = {};
    config.fields.forEach((field) => {
      const value = String(form.get(field.key) || '').trim();
      if (value) fields[field.key] = field.type === 'number' ? Number(value) : value;
    });
    try {
      if (editing) await patchApi(`/api/v1/workspaces/${moduleKey}/${editing.id}`, { title, fields });
      else await writeApi(`/api/v1/workspaces/${moduleKey}`, { title, fields });
      setOpen(false);
      setEditing(null);
      await refresh();
      setMessageTone('info');
      setMessage(editing ? 'Record updated.' : 'Record saved.');
    } catch (e) {
      setModalError(e instanceof Error ? e.message : 'Could not save this record.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel workspace-panel">
      <div className="panel-heading workspace-heading">
        <div>
          <h2>{config.heading}</h2>
          <p>{config.description}</p>
        </div>
        <div className="action-pair">
          {records.length === 0 && !query && (
            <button className="btn btn-light" type="button" disabled={busy} onClick={() => void loadDemo()}>
              {busy ? 'Loading…' : 'Load demo records'}
            </button>
          )}
          <button className="btn btn-primary" onClick={() => { setModalError(''); setEditing(null); setOpen(true); }}>
            <i className="bi bi-plus-lg me-2" />{config.addLabel}
          </button>
        </div>
      </div>
      {config.note && <div className="workspace-note"><i className="bi bi-info-circle" />{config.note}</div>}
      {message && <div className={`alert alert-${messageTone} mx-3`}>{message}</div>}
      <div className="workspace-toolbar">
        <span>{records.length} {records.length === 1 ? 'record' : 'records'}</span>
        <input
          className="form-control"
          aria-label={`Search ${config.heading}`}
          placeholder="Filter records"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <div className="table-responsive">
        <table className="table align-middle">
          <thead>
            <tr>
              <th>{config.titleLabel.toUpperCase()}</th>
              {config.columns.map((column) => <th key={column.key}>{column.label}</th>)}
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((record) => (
              <tr key={record.id}>
                <td><b>{record.title}</b></td>
                {config.columns.map((column) => {
                  const val =
                    column.key === 'time' && !record.fields.time && (record.fields.start || record.fields.end)
                      ? [record.fields.start, record.fields.end].filter(Boolean).join(' – ')
                      : record.fields[column.key];
                  return <td key={column.key}>{val !== undefined && val !== '' ? String(val) : '—'}</td>;
                })}
                <td>
                  <button className="text-button" onClick={() => startEdit(record)} aria-label={`Edit ${record.title}`}>Edit</button>
                </td>
              </tr>
            ))}
            {!shown.length && (
              <tr>
                <td colSpan={config.columns.length + 2} className="empty-row">
                  {query ? 'No records match your filter.' : `No ${config.heading.toLowerCase()} records yet. Add the first one to get started.`}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {open && (
        <div className="modal-backdrop-custom">
          <form key={editing?.id ?? 'new'} className="form-dialog" onSubmit={(event) => void submit(event)}>
            <div className="panel-heading">
              <div>
                <h2>{editing ? `Edit ${config.titleLabel.toLowerCase()}` : config.addLabel}</h2>
                <p>Changes are saved to this school workspace.</p>
              </div>
              <button type="button" className="close-button" onClick={() => { setOpen(false); setEditing(null); }} aria-label="Close">
                <i className="bi bi-x-lg" />
              </button>
            </div>
            {modalError && <div className="alert alert-danger mb-3" role="alert">{modalError}</div>}
            <label className="form-label">
              {config.titleLabel}
              <input className="form-control" name="title" defaultValue={editing?.title || ''} required maxLength={160} />
            </label>
            <div className="workspace-form-grid">
              {config.fields.map((field) => (
                <label className={`form-label ${field.type === 'textarea' ? 'wide-field' : ''}`} key={field.key}>
                  {field.key === 'amount' && moduleKey === 'accounting' ? `Amount (${currency})` : field.label}
                  {field.type === 'select' ? (
                    <select className="form-select" name={field.key} required={field.required} defaultValue={String(editing?.fields[field.key] ?? '')}>
                      <option value="">Choose…</option>
                      {field.options?.map((option) => <option key={option}>{option}</option>)}
                    </select>
                  ) : field.type === 'textarea' ? (
                    <textarea className="form-control" name={field.key} required={field.required} defaultValue={String(editing?.fields[field.key] ?? '')} maxLength={4000} rows={3} />
                  ) : (
                    <input
                      className="form-control"
                      name={field.key}
                      type={field.type || 'text'}
                      required={field.required}
                      placeholder={field.placeholder}
                      defaultValue={String(editing?.fields[field.key] ?? '')}
                      maxLength={4000}
                      min={field.type === 'number' ? 0 : undefined}
                      step={field.type === 'number' ? 'any' : undefined}
                    />
                  )}
                </label>
              ))}
            </div>
            <div className="dialog-actions">
              <button type="button" className="btn btn-light" onClick={() => { setOpen(false); setEditing(null); }}>Cancel</button>
              <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Save record'}</button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
