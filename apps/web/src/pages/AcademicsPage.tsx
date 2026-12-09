import { useEffect, useState } from 'react';
import { apiGet, writeApi } from '../lib/api';
import type { SchoolClass } from '../types';

export function AcademicsPage() {
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [modalError, setModalError] = useState('');
  const [messageTone, setMessageTone] = useState<'info' | 'danger'>('info');
  const [busy, setBusy] = useState(false);

  async function refresh() {
    const result = await apiGet<{ data: SchoolClass[] }>('/api/v1/academics/classes');
    setClasses(result.data || []);
  }

  useEffect(() => {
    void refresh().catch((e: Error) => {
      setMessageTone('danger');
      setMessage(e.message);
    });
  }, []);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setModalError('');
    const form = new FormData(event.currentTarget);
    const sections = String(form.get('sections')).split(',').map((x) => x.trim()).filter(Boolean);
    try {
      await writeApi('/api/v1/academics/classes', { name: form.get('name'), sections });
      setOpen(false);
      await refresh();
      setMessageTone('info');
      setMessage('Class and sections added.');
    } catch (e) {
      setModalError(e instanceof Error ? e.message : 'Could not add the class.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel student-list">
      <div className="panel-heading">
        <div>
          <h2>Classes & sections</h2>
          <p>Set up the structure used for admissions and attendance.</p>
        </div>
        <button className="btn btn-primary" onClick={() => { setModalError(''); setOpen(true); }}>
          <i className="bi bi-plus-lg me-2" />Add class
        </button>
      </div>
      {message && <div className={`alert alert-${messageTone} mx-3`}>{message}</div>}
      <div className="class-grid">
        {classes.map((item) => (
          <div className="class-tile" key={item.id}>
            <b>{item.name}</b>
            <span>{item.sections.length} sections</span>
            <div>
              {item.sections.map((section) => (
                <span className="section-chip" key={section.id}>{section.name}</span>
              ))}
            </div>
          </div>
        ))}
        {!classes.length && <div className="empty-row">Add the school's first class and sections to begin setup.</div>}
      </div>
      {open && (
        <div className="modal-backdrop-custom">
          <form className="form-dialog" onSubmit={(e) => void submit(e)}>
            <div className="panel-heading">
              <div>
                <h2>Add class</h2>
                <p>Use comma separated names for sections, for example A, B.</p>
              </div>
              <button type="button" className="close-button" onClick={() => setOpen(false)} aria-label="Close">
                <i className="bi bi-x-lg" />
              </button>
            </div>
            {modalError && <div className="alert alert-danger mb-3" role="alert">{modalError}</div>}
            <label className="form-label">
              Class name
              <input className="form-control" name="name" placeholder="Class 1" required maxLength={80} />
            </label>
            <label className="form-label">
              Sections
              <input className="form-control" name="sections" placeholder="A, B" required />
            </label>
            <div className="dialog-actions">
              <button type="button" className="btn btn-light" onClick={() => setOpen(false)}>Cancel</button>
              <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Add class'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
