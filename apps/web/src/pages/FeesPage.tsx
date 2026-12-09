import { useCallback, useEffect, useState } from 'react';
import { apiGet, writeApi } from '../lib/api';
import { formatCurrency } from '../lib/format';
import type { Invoice, InvoiceSummary, Student } from '../types';

const INVOICE_PAGE_SIZE = 50;

export function FeesPage({ currency = 'INR' }: { currency?: string }) {
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [summary, setSummary] = useState<InvoiceSummary>({ totalInvoices: 0, outstandingTotal: '0.00' });
  const [page, setPage] = useState(1);
  const [students, setStudents] = useState<Student[]>([]);
  const [studentQuery, setStudentQuery] = useState('');
  const [message, setMessage] = useState('');
  const [modalError, setModalError] = useState('');
  const [messageTone, setMessageTone] = useState<'info' | 'danger'>('info');
  const [modalKind, setModalKind] = useState<'invoice' | 'payment' | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [busy, setBusy] = useState(false);

  const loadInvoices = useCallback(async (targetPage: number) => {
    const result = await apiGet<{ data: Invoice[]; summary?: InvoiceSummary }>(
      `/api/v1/fees/invoices?page=${targetPage}&pageSize=${INVOICE_PAGE_SIZE}`,
    );
    setInvoices(result.data || []);
    if (result.summary) setSummary(result.summary);
  }, []);

  const loadStudents = useCallback(async (query: string) => {
    const params = new URLSearchParams({
      pageSize: '100',
      ...(query.trim() ? { q: query.trim() } : {}),
    });
    const result = await apiGet<{ data: Student[] }>(`/api/v1/students?${params.toString()}`);
    setStudents(result.data || []);
  }, []);

  useEffect(() => {
    void loadInvoices(page).catch((e: Error) => {
      setMessageTone('danger');
      setMessage(e.message);
    });
  }, [page, loadInvoices]);

  useEffect(() => {
    void loadStudents(studentQuery).catch((e: Error) => {
      setMessageTone('danger');
      setMessage(e.message);
    });
  }, [studentQuery, loadStudents]);

  function openModal(kind: 'invoice' | 'payment') {
    setIdempotencyKey(crypto.randomUUID());
    setStudentQuery('');
    setMessage('');
    setModalError('');
    setModalKind(kind);
  }

  function closeModal() {
    setModalKind(null);
    setModalError('');
    setIdempotencyKey('');
  }

  async function submit(event: React.FormEvent<HTMLFormElement>, kind: 'invoice' | 'payment') {
    event.preventDefault();
    setBusy(true);
    setModalError('');
    const form = new FormData(event.currentTarget);
    const key = idempotencyKey || crypto.randomUUID();
    if (!idempotencyKey) setIdempotencyKey(key);
    try {
      if (kind === 'invoice') {
        await writeApi(
          '/api/v1/fees/invoices',
          {
            studentId: form.get('studentId'),
            description: form.get('description'),
            amount: Number(form.get('amount')),
            dueDate: form.get('dueDate'),
          },
          key,
        );
      } else {
        await writeApi(
          '/api/v1/fees/payments',
          {
            studentId: form.get('studentId'),
            amount: Number(form.get('amount')),
            method: form.get('method'),
            reference: form.get('reference') || undefined,
          },
          key,
        );
      }
      closeModal();
      await loadInvoices(page);
      setMessageTone('info');
      setMessage(kind === 'invoice' ? 'Invoice created.' : 'Offline payment recorded.');
    } catch (e) {
      setModalError(e instanceof Error ? e.message : 'Could not save this record.');
    } finally {
      setBusy(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(summary.totalInvoices / INVOICE_PAGE_SIZE));

  return (
    <div className="panel student-list">
      <div className="panel-heading">
        <div>
          <h2>Fee desk</h2>
          <p>
            {summary.totalInvoices} active invoices · {formatCurrency(summary.outstandingTotal, currency)} outstanding
          </p>
        </div>
        <div className="action-pair">
          <button className="btn btn-light" onClick={() => openModal('invoice')}>Create invoice</button>
          <button className="btn btn-primary" onClick={() => openModal('payment')}>Record payment</button>
        </div>
      </div>
      {message && <div className={`alert alert-${messageTone} mx-3`}>{message}</div>}
      <div className="table-responsive">
        <table className="table align-middle">
          <thead>
            <tr>
              <th>INVOICE</th>
              <th>STUDENT</th>
              <th>DUE DATE</th>
              <th>AMOUNT</th>
              <th>OUTSTANDING</th>
              <th>STATUS</th>
            </tr>
          </thead>
          <tbody>
            {invoices.map((invoice) => {
              const due = Math.max(0, Number(invoice.amount) - Number(invoice.paid));
              return (
                <tr key={invoice.id}>
                  <td>
                    <b>{invoice.number}</b>
                    <small className="d-block text-muted">{invoice.description}</small>
                  </td>
                  <td>
                    {invoice.student.firstName} {invoice.student.lastName}
                    <small className="d-block text-muted">{invoice.student.admissionNumber}</small>
                  </td>
                  <td>{invoice.dueDate.slice(0, 10)}</td>
                  <td>{formatCurrency(invoice.amount, currency)}</td>
                  <td>{formatCurrency(due, currency)}</td>
                  <td>{invoice.status.replace('_', ' ')}</td>
                </tr>
              );
            })}
            {!invoices.length && (
              <tr>
                <td colSpan={6} className="empty-row">No invoices recorded yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {summary.totalInvoices > INVOICE_PAGE_SIZE && (
        <div className="table-footer">
          <span>Page {page} of {totalPages}</span>
          <div className="action-pair">
            <button type="button" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Previous</button>
            <button type="button" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Next</button>
          </div>
        </div>
      )}

      {modalKind && (
        <div className="modal-backdrop-custom">
          <form className="form-dialog" onSubmit={(e) => void submit(e, modalKind)}>
            <div className="panel-heading">
              <div>
                <h2>{modalKind === 'invoice' ? 'Create invoice' : 'Record offline payment'}</h2>
                <p>{modalKind === 'invoice' ? 'Record a fee obligation for a student.' : 'Enter a payment already received by school staff.'}</p>
              </div>
              <button type="button" className="close-button" onClick={closeModal} aria-label="Close">
                <i className="bi bi-x-lg" />
              </button>
            </div>
            {modalError && <div className="alert alert-danger mb-3" role="alert">{modalError}</div>}
            <label className="form-label">
              Filter student list
              <input
                className="form-control"
                placeholder="Search by name or admission number"
                value={studentQuery}
                onChange={(e) => setStudentQuery(e.target.value)}
              />
            </label>
            <label className="form-label">
              Student
              <select name="studentId" className="form-select" required defaultValue="">
                <option value="">Select student</option>
                {students.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.firstName} {s.lastName} · {s.admissionNumber}
                  </option>
                ))}
              </select>
            </label>
            {modalKind === 'invoice' ? (
              <>
                <label className="form-label">
                  Description
                  <input name="description" className="form-control" required maxLength={240} />
                </label>
                <div className="form-row">
                  <label className="form-label">
                    Amount ({currency})
                    <input name="amount" className="form-control" type="number" min="0.01" step="0.01" required />
                  </label>
                  <label className="form-label">
                    Due date
                    <input name="dueDate" className="form-control" type="date" required />
                  </label>
                </div>
              </>
            ) : (
              <>
                <div className="form-row">
                  <label className="form-label">
                    Amount ({currency})
                    <input name="amount" className="form-control" type="number" min="0.01" step="0.01" required />
                  </label>
                  <label className="form-label">
                    Method
                    <select name="method" className="form-select">
                      <option value="cash">Cash</option>
                      <option value="cheque">Cheque</option>
                      <option value="demand_draft">Demand draft</option>
                      <option value="bank_transfer">Bank transfer</option>
                      <option value="upi">UPI reference</option>
                      <option value="card_pos">Card POS terminal</option>
                    </select>
                  </label>
                </div>
                <label className="form-label">
                  Reference (optional)
                  <input name="reference" className="form-control" maxLength={120} />
                </label>
              </>
            )}
            <div className="dialog-actions">
              <button type="button" className="btn btn-light" onClick={closeModal}>Cancel</button>
              <button className="btn btn-primary" disabled={busy || !students.length}>
                {busy ? 'Saving…' : modalKind === 'invoice' ? 'Create invoice' : 'Record payment'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
