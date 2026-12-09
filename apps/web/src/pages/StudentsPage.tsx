import { useCallback, useEffect, useState } from 'react';
import { apiGet, writeApi } from '../lib/api';
import { seedDemoStudents } from '../lib/demo-data';
import type { SchoolClass, Student } from '../types';

const PAGE_SIZE = 25;

export function StudentsPage() {
  const [students, setStudents] = useState<Student[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [modalError, setModalError] = useState('');
  const [messageTone, setMessageTone] = useState<'info' | 'danger'>('danger');
  const [classId, setClassId] = useState('');
  const [sectionId, setSectionId] = useState('');

  const refresh = useCallback(async (targetPage: number, query: string) => {
    const params = new URLSearchParams({
      page: String(targetPage),
      pageSize: String(PAGE_SIZE),
      ...(query.trim() ? { q: query.trim() } : {}),
    });
    const result = await apiGet<{ data: Student[]; total: number }>(`/api/v1/students?${params.toString()}`);
    setStudents(result.data || []);
    setTotal(result.total || 0);
  }, []);

  useEffect(() => {
    void refresh(page, search).catch((e: Error) => {
      setMessageTone('danger');
      setMessage(e.message);
    });
  }, [page, search, refresh]);

  useEffect(() => {
    apiGet<{ data: SchoolClass[] }>('/api/v1/academics/classes')
      .then((r) => setClasses(r.data || []))
      .catch(() => undefined);
  }, []);

  async function loadDemoStudents() {
    setBusy(true);
    setMessage('');
    try {
      const result = await seedDemoStudents(classes);
      setClasses(result.classes);
      setPage(1);
      await refresh(1, '');
      setMessageTone('info');
      setMessage(`${result.createdCount} demo students added.`);
    } catch (e) {
      setMessageTone('danger');
      setMessage(e instanceof Error ? e.message : 'Could not load demo students.');
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setModalError('');
    const form = new FormData(event.currentTarget);
    try {
      await writeApi('/api/v1/students', {
        admissionNumber: form.get('admissionNumber'),
        firstName: form.get('firstName'),
        lastName: form.get('lastName'),
        dateOfBirth: form.get('dateOfBirth') || undefined,
        gender: form.get('gender'),
        classId,
        sectionId,
      });
      setOpen(false);
      setClassId('');
      setSectionId('');
      setPage(1);
      await refresh(1, search);
      setMessageTone('info');
      setMessage('Student added.');
    } catch (e) {
      setModalError(e instanceof Error ? e.message : 'Could not add the student.');
    } finally {
      setBusy(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="panel student-list">
      <div className="panel-heading">
        <div>
          <h2>Students</h2>
          <p>{total} active student {total === 1 ? 'record' : 'records'}</p>
        </div>
        <div className="action-pair">
          {total === 0 && !search && (
            <button className="btn btn-light" type="button" disabled={busy} onClick={() => void loadDemoStudents()}>
              {busy ? 'Loading…' : 'Load demo students'}
            </button>
          )}
          <button className="btn btn-primary" onClick={() => { setMessage(''); setModalError(''); setOpen(true); }}>
            <i className="bi bi-plus-lg me-2" />Add student
          </button>
        </div>
      </div>
      <input
        className="form-control search-input"
        aria-label="Search students"
        placeholder="Search by name or admission number"
        value={search}
        onChange={(event) => {
          setSearch(event.target.value);
          setPage(1);
        }}
      />
      {message && <div className={`alert alert-${messageTone} mx-3`}>{message}</div>}
      <div className="table-responsive">
        <table className="table align-middle">
          <thead>
            <tr>
              <th>STUDENT</th>
              <th>ADMISSION NO.</th>
              <th>CLASS</th>
              <th>SECTION</th>
            </tr>
          </thead>
          <tbody>
            {students.map((s) => (
              <tr key={s.id}>
                <td>{s.firstName} {s.lastName}</td>
                <td>{s.admissionNumber}</td>
                <td>{s.section?.class.name}</td>
                <td>{s.section?.name}</td>
              </tr>
            ))}
            {!students.length && (
              <tr>
                <td colSpan={4} className="empty-row">No matching students.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {total > PAGE_SIZE && (
        <div className="table-footer">
          <span>Page {page} of {totalPages}</span>
          <div className="action-pair">
            <button type="button" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Previous</button>
            <button type="button" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Next</button>
          </div>
        </div>
      )}
      {open && (
        <div className="modal-backdrop-custom">
          <form className="form-dialog" onSubmit={(e) => void submit(e)}>
            <div className="panel-heading">
              <div>
                <h2>Add a student</h2>
                <p>Enter the student's school record.</p>
              </div>
              <button type="button" className="close-button" onClick={() => setOpen(false)} aria-label="Close">
                <i className="bi bi-x-lg" />
              </button>
            </div>
            {!classes.length && (
              <div className="alert alert-warning mb-3">
                Create a class and section under Academics first, or use Load demo students.
              </div>
            )}
            {modalError && <div className="alert alert-danger mb-3" role="alert">{modalError}</div>}
            <label className="form-label">
              Admission number
              <input name="admissionNumber" required className="form-control" maxLength={40} />
            </label>
            <div className="form-row">
              <label className="form-label">
                First name
                <input name="firstName" required className="form-control" maxLength={80} />
              </label>
              <label className="form-label">
                Last name
                <input name="lastName" className="form-control" maxLength={80} />
              </label>
            </div>
            <div className="form-row">
              <label className="form-label">
                Class
                <select
                  className="form-select"
                  required
                  value={classId}
                  onChange={(e) => {
                    setClassId(e.target.value);
                    setSectionId('');
                  }}
                >
                  <option value="">Select class</option>
                  {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              <label className="form-label">
                Section
                <select className="form-select" required value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
                  <option value="">Select section</option>
                  {classes.find((c) => c.id === classId)?.sections.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="form-row">
              <label className="form-label">
                Date of birth
                <input name="dateOfBirth" type="date" className="form-control" />
              </label>
              <label className="form-label">
                Gender
                <select name="gender" className="form-select">
                  <option value="unspecified">Prefer not to say</option>
                  <option value="female">Female</option>
                  <option value="male">Male</option>
                  <option value="other">Other</option>
                </select>
              </label>
            </div>
            <div className="dialog-actions">
              <button type="button" className="btn btn-light" onClick={() => setOpen(false)}>Cancel</button>
              <button className="btn btn-primary" disabled={busy || !classes.length}>{busy ? 'Saving…' : 'Save student'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
