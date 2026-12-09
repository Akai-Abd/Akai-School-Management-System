import { useEffect, useState } from 'react';
import { apiGet } from '../lib/api';
import { downloadCsv } from '../lib/csv';
import { formatCurrency } from '../lib/format';
import type { Dashboard, InvoiceSummary, Student } from '../types';
import { StatCard } from './StatCard';

export function ReportsPage({ currency = 'INR' }: { currency?: string }) {
  const [data, setData] = useState<Dashboard | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [invoiceSummary, setInvoiceSummary] = useState<InvoiceSummary>({ totalInvoices: 0, outstandingTotal: '0.00' });
  const [message, setMessage] = useState('');

  useEffect(() => {
    Promise.all([
      apiGet<{ data: Dashboard }>('/api/v1/school/dashboard'),
      apiGet<{ data: Student[] }>('/api/v1/students?pageSize=25'),
      apiGet<{ summary?: InvoiceSummary }>('/api/v1/fees/invoices?pageSize=1').catch(() => ({ summary: undefined })),
    ])
      .then(([d, s, f]) => {
        if (d.data) setData(d.data);
        setStudents(s.data || []);
        if (f.summary) setInvoiceSummary(f.summary);
      })
      .catch((e: Error) => setMessage(e.message));
  }, []);

  const outstanding = Number(invoiceSummary.outstandingTotal || 0);

  function exportReport() {
    downloadCsv('school-summary.csv', [
      ['Metric', 'Value'],
      ['Active students', data?.students ?? 0],
      ['Classes', data?.classes ?? 0],
      ['Attendance marked today', data?.attendance.totalMarked ?? 0],
      ['Present today', data?.attendance.present ?? 0],
      [`Fees collected today (${currency})`, data?.feesToday ?? '0.00'],
      ['Active invoices', invoiceSummary.totalInvoices],
      [`Outstanding invoice balance (${currency})`, outstanding.toFixed(2)],
    ]);
  }

  return (
    <section className="workspace-panel">
      <div className="panel-heading report-heading">
        <div>
          <h2>School reports</h2>
          <p>Live summaries from the current student, attendance and fee records.</p>
        </div>
        <button className="btn btn-primary" onClick={exportReport}>
          <i className="bi bi-download me-2" />Export summary
        </button>
      </div>
      {message && <div className="alert alert-danger">{message}</div>}
      <div className="report-cards">
        <StatCard icon="bi-people" label="Active students" value={String(data?.students ?? '…')} foot={`${data?.classes ?? 0} classes configured`} tone="lavender" />
        <StatCard icon="bi-person-check" label="Attendance marked today" value={String(data?.attendance.totalMarked ?? '…')} foot={`${data?.attendance.present ?? 0} present`} tone="mint" />
        <StatCard icon="bi-cash-stack" label="Fees collected today" value={data?.feesToday == null ? '—' : formatCurrency(data.feesToday, currency)} foot="Staff-recorded payments" tone="peach" />
        <StatCard icon="bi-receipt" label="Open invoice balance" value={formatCurrency(outstanding, currency)} foot={`${invoiceSummary.totalInvoices} invoices`} tone="blue" />
      </div>
      <section className="panel report-table">
        <div className="panel-heading">
          <div>
            <h2>Recent students</h2>
            <p>Showing latest 25 active records</p>
          </div>
        </div>
        <div className="table-responsive">
          <table className="table">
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
                  <td>{s.section?.class.name || '—'}</td>
                  <td>{s.section?.name || '—'}</td>
                </tr>
              ))}
              {!students.length && (
                <tr>
                  <td colSpan={4} className="empty-row">No student records available yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </section>
  );
}
