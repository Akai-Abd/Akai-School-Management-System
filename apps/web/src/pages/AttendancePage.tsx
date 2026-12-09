import { useEffect, useRef, useState } from 'react';
import { apiGet, writeApi } from '../lib/api';
import type { RosterStudent, SchoolClass } from '../types';

export function AttendancePage() {
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [sectionId, setSectionId] = useState('');
  const [date, setDate] = useState(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()));
  const dateTouched = useRef(false);
  const [roster, setRoster] = useState<RosterStudent[]>([]);
  const [message, setMessage] = useState('');
  const [messageTone, setMessageTone] = useState<'info' | 'danger'>('info');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiGet<{ data: SchoolClass[] }>('/api/v1/academics/classes')
      .then((r) => setClasses(r.data || []))
      .catch(() => {
        setMessageTone('danger');
        setMessage('Could not load class list.');
      });
    apiGet<{ data: { timezone: string } }>('/api/v1/school/settings')
      .then((r) => {
        if (!dateTouched.current && r.data?.timezone) {
          setDate(new Intl.DateTimeFormat('en-CA', { timeZone: r.data.timezone }).format(new Date()));
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!sectionId) {
      setRoster([]);
      return;
    }
    apiGet<{ data: RosterStudent[] }>(`/api/v1/academics/sections/${sectionId}/roster?date=${date}`)
      .then((value) => setRoster(value.data || []))
      .catch((e: Error) => {
        setMessageTone('danger');
        setMessage(e.message);
      });
  }, [sectionId, date]);

  function setStatus(id: string, status: RosterStudent['status']) {
    setRoster((rows) => rows.map((row) => (row.id === id ? { ...row, status } : row)));
  }

  async function save() {
    setBusy(true);
    setMessage('');
    try {
      const result = await writeApi<{ count: number }>('/api/v1/attendance/bulk', {
        sectionId,
        date,
        entries: roster.map(({ id, status }) => ({ studentId: id, status })),
      });
      setMessageTone('info');
      setMessage(`Attendance saved for ${result.count} students.`);
    } catch (e) {
      setMessageTone('danger');
      setMessage(e instanceof Error ? e.message : 'Could not save attendance.');
    } finally {
      setBusy(false);
    }
  }

  const sections = classes.flatMap((c) => c.sections.map((s) => ({ ...s, className: c.name })));

  return (
    <div className="panel student-list">
      <div className="panel-heading">
        <div>
          <h2>Daily attendance</h2>
          <p>Mark each student for the selected class and date.</p>
        </div>
        <button className="btn btn-primary" onClick={() => void save()} disabled={!sectionId || !roster.length || busy}>
          {busy ? 'Saving…' : 'Save attendance'}
        </button>
      </div>
      <div className="filters-row">
        <label className="form-label">
          Section
          <select className="form-select" value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
            <option value="">Choose a section</option>
            {sections.map((s) => <option key={s.id} value={s.id}>{s.className} · {s.name}</option>)}
          </select>
        </label>
        <label className="form-label">
          Date
          <input className="form-control" type="date" value={date} onChange={(e) => { dateTouched.current = true; setDate(e.target.value); }} />
        </label>
      </div>
      {message && <div className={`alert alert-${messageTone} mx-3`}>{message}</div>}
      <div className="table-responsive">
        <table className="table align-middle">
          <thead>
            <tr>
              <th>STUDENT</th>
              <th>ADMISSION NO.</th>
              <th>ATTENDANCE</th>
            </tr>
          </thead>
          <tbody>
            {roster.map((student) => (
              <tr key={student.id}>
                <td>{student.firstName} {student.lastName}</td>
                <td>{student.admissionNumber}</td>
                <td>
                  <select
                    aria-label={`Attendance for ${student.firstName} ${student.lastName}`}
                    className="form-select status-select"
                    value={student.status}
                    onChange={(e) => setStatus(student.id, e.target.value as RosterStudent['status'])}
                  >
                    <option value="present">Present</option>
                    <option value="absent">Absent</option>
                    <option value="late">Late</option>
                    <option value="half_day">Half day</option>
                    <option value="on_leave">On leave</option>
                    <option value="excused">Excused</option>
                  </select>
                </td>
              </tr>
            ))}
            {sectionId && !roster.length && (
              <tr>
                <td colSpan={3} className="empty-row">No active students in this section.</td>
              </tr>
            )}
            {!sectionId && (
              <tr>
                <td colSpan={3} className="empty-row">Choose a section to load its roster.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
