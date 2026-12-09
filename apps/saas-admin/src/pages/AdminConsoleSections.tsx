import { useCallback, useEffect, useState } from 'react';
import { apiGet, formatInr, getCachedApi, writeApi } from '../lib/api';

export interface OverviewData {
  kpis: {
    totalCustomers: number;
    totalSubscriptions: number;
    activeSubscriptions: number;
    expiredSubscriptions: number;
    pendingPayments: number;
    successfulPayments: number;
    totalRevenuePaise: number;
    licensesIssued: number;
    licenseTransfers: number;
  };
  expiringSoon: Array<{ id: string; expiresAt: string; customer: { companyOrSchoolName: string; whatsappNumber: string }; plan: { name: string } }>;
  pendingPayments: Array<{ id: string; orderId: string; utrOrReference: string; amountPaise: number; createdAt: string; order: { orderNumber: string; customer: { companyOrSchoolName: string }; plan: { name: string } } }>;
}

export function OverviewSection({ onToast }: { onToast: (msg: string, tone?: 'info' | 'danger') => void }) {
  const [data, setData] = useState<OverviewData | null>(() => getCachedApi<OverviewData>('/api/v1/super-admin/overview') ?? null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    apiGet<OverviewData>('/api/v1/super-admin/overview')
      .then(setData)
      .catch((e: Error) => onToast(e.message, 'danger'));
  }, [onToast]);

  useEffect(() => { load(); }, [load]);

  async function runScheduler() {
    setBusy(true);
    try {
      const res = await writeApi<{ data: { remindersSent: number; expiredCount: number; jobsRetried: number } }>('/api/v1/super-admin/scheduler/run', {});
      onToast(`Scheduler complete: ${res.data.remindersSent} reminders sent, ${res.data.expiredCount} expired, ${res.data.jobsRetried} retried.`);
      load();
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Scheduler failed.', 'danger');
    } finally {
      setBusy(false);
    }
  }

  if (!data) return <div className="card-panel">Loading platform metrics…</div>;
  const { kpis } = data;

  return (
    <>
      <div className="panel-head mb-3">
        <div>
          <h2>Platform Overview</h2>
          <p>Real-time subscription, UPI verification, and ECDSA license metrics.</p>
        </div>
        <button className="btn btn-outline-primary btn-sm" disabled={busy} onClick={() => void runScheduler()}>
          <i className="bi bi-clock-history me-1" /> {busy ? 'Running…' : 'Run Expiry & Reminder Check'}
        </button>
      </div>
      <div className="kpi-grid">
        <div className="kpi-card"><div className="kpi-label">Total Revenue</div><div className="kpi-value">{formatInr(kpis.totalRevenuePaise)}</div></div>
        <div className="kpi-card"><div className="kpi-label">Total Customers</div><div className="kpi-value">{kpis.totalCustomers}</div></div>
        <div className="kpi-card"><div className="kpi-label">Active Subscriptions</div><div className="kpi-value">{kpis.activeSubscriptions} <small className="fs-6 text-secondary">/ {kpis.totalSubscriptions}</small></div></div>
        <div className="kpi-card"><div className="kpi-label">Expired Subscriptions</div><div className="kpi-value">{kpis.expiredSubscriptions}</div></div>
        <div className="kpi-card"><div className="kpi-label">Pending Payments</div><div className="kpi-value">{kpis.pendingPayments}</div></div>
        <div className="kpi-card"><div className="kpi-label">Successful Payments</div><div className="kpi-value">{kpis.successfulPayments}</div></div>
        <div className="kpi-card"><div className="kpi-label">Licenses Issued</div><div className="kpi-value">{kpis.licensesIssued}</div></div>
        <div className="kpi-card"><div className="kpi-label">License Transfers</div><div className="kpi-value">{kpis.licenseTransfers}</div></div>
      </div>

      <div className="grid-2">
        <div className="card-panel">
          <div className="panel-head"><h2>Pending UTR Submissions</h2></div>
          <div className="table-responsive">
            <table className="table table-sm">
              <thead><tr><th>Order</th><th>Customer</th><th>UTR</th><th>Amount</th></tr></thead>
              <tbody>
                {data.pendingPayments.map((p) => (
                  <tr key={p.id}>
                    <td className="mono">{p.order.orderNumber}</td>
                    <td>{p.order.customer.companyOrSchoolName}</td>
                    <td className="mono">{p.utrOrReference}</td>
                    <td>{formatInr(p.amountPaise)}</td>
                  </tr>
                ))}
                {!data.pendingPayments.length && <tr><td colSpan={4} className="text-secondary text-center py-3">No unverified UTR submissions.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
        <div className="card-panel">
          <div className="panel-head"><h2>Expiring Within 14 Days</h2></div>
          <div className="table-responsive">
            <table className="table table-sm">
              <thead><tr><th>Customer</th><th>Plan</th><th>WhatsApp</th><th>Expires</th></tr></thead>
              <tbody>
                {data.expiringSoon.map((s) => (
                  <tr key={s.id}>
                    <td>{s.customer.companyOrSchoolName}</td>
                    <td>{s.plan.name}</td>
                    <td className="mono">{s.customer.whatsappNumber}</td>
                    <td>{s.expiresAt.slice(0, 10)}</td>
                  </tr>
                ))}
                {!data.expiringSoon.length && <tr><td colSpan={4} className="text-secondary text-center py-3">No upcoming expiries in the next 14 days.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </>
  );
}

type ConfirmOrderTarget = {
  id: string;
  orderNumber: string;
  totalPaise: number;
  customerName: string;
  defaultUtr?: string | undefined;
  defaultMethod?: string | undefined;
  defaultInstallId?: string | null | undefined;
};

function ConfirmPaymentModal({
  order,
  onClose,
  onConfirmed,
  onToast,
}: {
  order: ConfirmOrderTarget;
  onClose: () => void;
  onConfirmed: () => void;
  onToast: (msg: string, tone?: 'info' | 'danger') => void;
}) {
  async function submitConfirm(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const installId = String(f.get('installationId') ?? '').trim().toUpperCase();
    try {
      const res = await writeApi<{ issuedLicense: { licenseNumber: string } | null }>(`/api/v1/super-admin/orders/${order.id}/confirm-payment`, {
        utrOrReference: f.get('utrOrReference'),
        method: f.get('method'),
        reason: f.get('reason'),
        installationId: installId || undefined,
        autoIssueIfInstallationPresent: true,
      });
      onClose();
      onToast(res.issuedLicense ? `Approved & license ${res.issuedLicense.licenseNumber} issued!` : 'Payment confirmed! Customer can now enter Installation ID or receive it via WhatsApp.');
      onConfirmed();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Confirmation failed.', 'danger');
    }
  }

  return (
    <div className="modal-overlay">
      <form className="modal-box" onSubmit={(e) => void submitConfirm(e)}>
        <div className="panel-head"><h2>Approve &amp; Activate — {order.orderNumber}</h2><button type="button" className="btn-close" onClick={onClose} /></div>
        <p className="small text-secondary">Amount expected: <b>{formatInr(order.totalPaise)}</b> from <b>{order.customerName}</b></p>
        <div className="mb-3"><label className="form-label small">Verified UTR / Bank Reference</label><input name="utrOrReference" className="form-control mono" defaultValue={order.defaultUtr ?? ''} required minLength={4} /></div>
        <div className="mb-3">
          <label className="form-label small">Method</label>
          <select name="method" className="form-select" defaultValue={order.defaultMethod ?? 'upi'}>
            <option value="upi">UPI</option><option value="qr">UPI QR</option><option value="bank_transfer">Bank Transfer</option><option value="cash">Cash</option>
          </select>
        </div>
        <div className="mb-3">
          <label className="form-label small">Installation ID (optional — issues license key immediately)</label>
          <input name="installationId" className="form-control mono" placeholder="AKAI-INST-XXXX-XXXX-XXXX" defaultValue={order.defaultInstallId ?? ''} onChange={(e) => { e.target.value = e.target.value.toUpperCase(); }} />
        </div>
        <div className="mb-3"><label className="form-label small">Verification Note / Reason</label><input name="reason" className="form-control" defaultValue="Verified against bank statement" required /></div>
        <div className="d-flex justify-content-end gap-2 flex-wrap"><button type="button" className="btn btn-light" onClick={onClose}>Cancel</button><button className="btn btn-success">Approve &amp; Activate</button></div>
      </form>
    </div>
  );
}

type IssueCustomerOption = {
  id: string;
  companyOrSchoolName: string;
  subscriptions?: Array<{ id: string; planId: string; status: string; pendingInstallId?: string | null }>;
};

type IssueLicenseTarget = {
  customerId?: string;
  planId?: string;
  subscriptionId?: string | null;
  installationId?: string | null;
  issueType?: 'manual' | 'replacement' | 'initial';
};

function IssueLicenseModal({
  target,
  customers: initialCustomers,
  plans: initialPlans,
  onClose,
  onIssued,
  onToast,
}: {
  target: IssueLicenseTarget;
  customers?: IssueCustomerOption[];
  plans?: Array<{ id: string; name: string }>;
  onClose: () => void;
  onIssued: (licenseKey: string) => void;
  onToast: (msg: string, tone?: 'info' | 'danger') => void;
}) {
  const [customers, setCustomers] = useState<IssueCustomerOption[]>(() => initialCustomers ?? getCachedApi<{ data: IssueCustomerOption[] }>('/api/v1/super-admin/customers')?.data ?? []);
  const [plans, setPlans] = useState<Array<{ id: string; name: string }>>(() => initialPlans ?? getCachedApi<{ plans: Array<{ id: string; name: string }> }>('/api/v1/super-admin/plans')?.plans ?? []);
  const [customerId, setCustomerId] = useState(target.customerId ?? '');
  const [planId, setPlanId] = useState(target.planId ?? '');
  const [subscriptionId, setSubscriptionId] = useState(target.subscriptionId ?? '');
  const [installationId, setInstallationId] = useState((target.installationId ?? '').toUpperCase());
  const [issueType, setIssueType] = useState<'manual' | 'replacement' | 'initial'>(target.issueType ?? 'manual');
  const [customDate, setCustomDate] = useState('');
  const [reason, setReason] = useState('Issued from Super Admin Console');

  useEffect(() => {
    if (initialCustomers?.length && initialPlans?.length) return;
    Promise.all([
      initialCustomers?.length ? Promise.resolve(null) : apiGet<{ data: IssueCustomerOption[] }>('/api/v1/super-admin/customers'),
      initialPlans?.length ? Promise.resolve(null) : apiGet<{ plans: Array<{ id: string; name: string }> }>('/api/v1/super-admin/plans'),
    ])
      .then(([c, p]) => {
        if (c?.data) setCustomers(c.data);
        if (p?.plans) setPlans(p.plans);
      })
      .catch((e: Error) => onToast(e.message, 'danger'));
  }, [initialCustomers, initialPlans, onToast]);

  const applyCustomerAwaitingSub = useCallback((nextCustomerId: string, list: IssueCustomerOption[]) => {
    const cust = list.find((c) => c.id === nextCustomerId);
    const awaiting = cust?.subscriptions?.find((s) => s.status === 'awaiting_installation_id');
    if (awaiting) {
      setSubscriptionId(awaiting.id);
      setPlanId(awaiting.planId);
      if (awaiting.pendingInstallId) setInstallationId(awaiting.pendingInstallId.toUpperCase());
      setIssueType('initial');
    } else {
      setSubscriptionId('');
    }
  }, []);

  useEffect(() => {
    if (!customerId && customers.length) {
      const firstId = customers[0]!.id;
      setCustomerId(firstId);
      applyCustomerAwaitingSub(firstId, customers);
    }
  }, [customerId, customers, applyCustomerAwaitingSub]);

  useEffect(() => {
    if (!planId && plans.length) setPlanId(plans[0]!.id);
  }, [planId, plans]);

  async function submitIssue(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await writeApi<{ data: { licenseKey: string } }>('/api/v1/super-admin/licenses/issue', {
        customerId,
        planId,
        ...(subscriptionId ? { subscriptionId } : {}),
        installationId,
        issueType,
        ...(customDate ? { customExpiresAt: new Date(`${customDate}T23:59:59.000Z`).toISOString() } : {}),
        reason: reason.trim() || 'Manual issue by Super Admin',
      });
      onIssued(res.data.licenseKey);
      onClose();
      onToast('Signed ECDSA P-256 license issued and sent to customer WhatsApp.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Issue failed.', 'danger');
    }
  }

  return (
    <div className="modal-overlay">
      <form className="modal-box" onSubmit={(e) => void submitIssue(e)}>
        <div className="panel-head"><h2>Issue Signed ECDSA P-256 License</h2><button type="button" className="btn-close" onClick={onClose} /></div>
        <div className="mb-3">
          <label className="form-label small">Customer</label>
          <select
            className="form-select"
            value={customerId}
            onChange={(e) => {
              const nextId = e.target.value;
              setCustomerId(nextId);
              applyCustomerAwaitingSub(nextId, customers);
            }}
            required
          >
            {customers.map((c) => <option key={c.id} value={c.id}>{c.companyOrSchoolName}</option>)}
          </select>
        </div>
        <div className="mb-3">
          <label className="form-label small">Plan</label>
          <select className="form-select" value={planId} onChange={(e) => setPlanId(e.target.value)} required>
            {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        {subscriptionId && (
          <div className="alert alert-info py-2 small mb-3">Activating customer&apos;s existing paid subscription (<span className="mono">{subscriptionId.slice(0, 8)}</span>).</div>
        )}
        <div className="mb-3">
          <label className="form-label small">Installation ID</label>
          <input className="form-control mono" placeholder="AKAI-INST-1234-ABCD-5678" value={installationId} onChange={(e) => setInstallationId(e.target.value.toUpperCase())} required />
        </div>
        <div className="grid-2 mb-3">
          <div>
            <label className="form-label small">Issue Type</label>
            <select className="form-select" value={issueType} onChange={(e) => setIssueType(e.target.value as 'manual' | 'replacement' | 'initial')}>
              <option value="initial">Initial</option>
              <option value="manual">Manual</option>
              <option value="replacement">Replacement</option>
            </select>
          </div>
          <div><label className="form-label small">Custom Expiry Date (optional)</label><input type="date" className="form-control" value={customDate} onChange={(e) => setCustomDate(e.target.value)} /></div>
        </div>
        <div className="mb-3"><label className="form-label small">Reason</label><input className="form-control" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        <div className="d-flex justify-content-end gap-2 flex-wrap"><button type="button" className="btn btn-light" onClick={onClose}>Cancel</button><button className="btn btn-primary">Sign &amp; Deliver</button></div>
      </form>
    </div>
  );
}

export function CustomersSection({ onToast }: { onToast: (msg: string, tone?: 'info' | 'danger') => void }) {
  type CustomerRow = {
    id: string; companyOrSchoolName: string; whatsappNumber: string; gstin: string | null; status: 'active' | 'suspended';
    user: { name: string; email: string };
    _count: { orders: number; licenses: number };
    subscriptions: Array<{ id: string; planId: string; status: string; expiresAt: string | null; pendingInstallId?: string | null; plan: { name: string } }>;
  };
  type CustomerDetail = CustomerRow & {
    billingAddress: string | null;
    createdAt: string;
    user: { id: string; name: string; email: string; status: string; createdAt: string };
    orders: Array<{
      id: string; orderNumber: string; orderType: string; totalPaise: number; status: string; createdAt: string;
      plan: { name: string };
      payments: Array<{ id: string; utrOrReference: string; method: string; status: string }>;
    }>;
    licenses: Array<{ id: string; licenseNumber: string; installationId: string; status: string; expiresAt: string; licenseKey: string; plan: { name: string } }>;
  };
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<CustomerRow[]>(() => getCachedApi<{ data: CustomerRow[] }>('/api/v1/super-admin/customers?q=')?.data ?? []);
  const [detail, setDetail] = useState<CustomerDetail | null>(null);
  const [confirmingOrder, setConfirmingOrder] = useState<ConfirmOrderTarget | null>(null);
  const [issuingTarget, setIssuingTarget] = useState<IssueLicenseTarget | null>(null);

  const load = useCallback(() => {
    apiGet<{ data: CustomerRow[] }>(`/api/v1/super-admin/customers?q=${encodeURIComponent(q)}`)
      .then((res) => setRows(res.data || []))
      .catch((e: Error) => onToast(e.message, 'danger'));
  }, [q, onToast]);

  const loadDetail = useCallback((id: string) => {
    apiGet<{ data: CustomerDetail }>(`/api/v1/super-admin/customers/${id}`)
      .then((res) => setDetail(res.data))
      .catch((e: Error) => onToast(e.message, 'danger'));
  }, [onToast]);

  useEffect(() => {
    const timer = setTimeout(load, q ? 200 : 0);
    return () => clearTimeout(timer);
  }, [load, q]);

  async function toggleStatus(id: string, current: 'active' | 'suspended') {
    const next = current === 'active' ? 'suspended' : 'active';
    try {
      await writeApi(`/api/v1/super-admin/customers/${id}/status`, { status: next }, 'PATCH');
      onToast(`Customer marked ${next}.`);
      load();
      if (detail?.id === id) loadDetail(id);
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Update failed.', 'danger');
    }
  }

  async function deleteCustomer(c: CustomerRow) {
    if (!window.confirm(`Delete ${c.companyOrSchoolName} (${c.user.email})? This permanently removes their user login, ${c._count.orders} order(s), and ${c._count.licenses} license(s).`)) return;
    try {
      await writeApi(`/api/v1/super-admin/customers/${c.id}`, undefined, 'DELETE');
      onToast(`Deleted ${c.companyOrSchoolName}.`);
      if (detail?.id === c.id) setDetail(null);
      load();
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Delete failed.', 'danger');
    }
  }

  async function deleteOrder(orderId: string) {
    if (!window.confirm('Delete this unpaid order?')) return;
    try {
      await writeApi(`/api/v1/super-admin/orders/${orderId}`, undefined, 'DELETE');
      onToast('Order deleted.');
      if (detail) loadDetail(detail.id);
      load();
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Delete failed.', 'danger');
    }
  }

  return (
    <div className="card-panel">
      <div className="panel-head">
        <div><h2>Customers &amp; Schools</h2><p>View full school registration details, activate plans, or remove test accounts.</p></div>
        <input className="form-control form-control-sm" style={{ width: 'min(280px, 100%)' }} placeholder="Search name, company, WhatsApp…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="table-responsive">
        <table className="table align-middle">
          <thead><tr><th>Company / Owner</th><th>WhatsApp</th><th>Current Plan</th><th>Orders / Licenses</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            {rows.map((c) => {
              const sub = c.subscriptions[0];
              return (
                <tr key={c.id}>
                  <td>
                    <button type="button" className="btn btn-link p-0 text-start fw-bold text-decoration-none" onClick={() => loadDetail(c.id)}>{c.companyOrSchoolName}</button>
                    <div className="small text-secondary">{c.user.name} · {c.user.email}</div>
                  </td>
                  <td className="mono">{c.whatsappNumber}</td>
                  <td>{sub ? `${sub.plan.name} (${sub.status.replace(/_/g, ' ')})` : 'No subscription'}</td>
                  <td>{c._count.orders} orders · {c._count.licenses} keys</td>
                  <td><span className={`badge-pill ${c.status === 'active' ? 'badge-success' : 'badge-danger'}`}>{c.status}</span></td>
                  <td className="d-flex gap-1 flex-wrap">
                    <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => loadDetail(c.id)}>Details</button>
                    {sub?.status === 'awaiting_installation_id' && (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => setIssuingTarget({
                          customerId: c.id,
                          planId: sub.planId,
                          subscriptionId: sub.id,
                          installationId: sub.pendingInstallId ?? null,
                          issueType: 'initial',
                        })}
                      >
                        Issue Key
                      </button>
                    )}
                    <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => void toggleStatus(c.id, c.status)}>
                      {c.status === 'active' ? 'Suspend' : 'Activate'}
                    </button>
                    <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => void deleteCustomer(c)}>Delete</button>
                  </td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={6} className="text-center text-secondary py-4">No matching customers.</td></tr>}
          </tbody>
        </table>
      </div>

      {detail && (
        <div className="modal-overlay">
          <div className="modal-box" style={{ maxWidth: 760 }}>
            <div className="panel-head">
              <div>
                <h2>{detail.companyOrSchoolName}</h2>
                <p className="small text-secondary mb-0">Registered {detail.createdAt.slice(0, 10)} · Status: <b>{detail.status}</b></p>
              </div>
              <button type="button" className="btn-close" onClick={() => setDetail(null)} />
            </div>

            <div className="row g-2 small mb-3 border rounded p-2">
              <div className="col-sm-6"><b>Admin / Contact:</b> {detail.user.name}</div>
              <div className="col-sm-6"><b>Email:</b> {detail.user.email}</div>
              <div className="col-sm-6"><b>WhatsApp:</b> <span className="mono">{detail.whatsappNumber}</span></div>
              <div className="col-sm-6"><b>GSTIN:</b> <span className="mono">{detail.gstin || '—'}</span></div>
              <div className="col-12"><b>Address / City:</b> {detail.billingAddress || '—'}</div>
              <div className="col-12 d-flex justify-content-between align-items-center flex-wrap gap-2">
                <div>
                  <b>Subscription:</b>{' '}
                  {detail.subscriptions[0]
                    ? `${detail.subscriptions[0].plan.name} · ${detail.subscriptions[0].status.replace(/_/g, ' ')}${detail.subscriptions[0].pendingInstallId ? ` · Install ID: ${detail.subscriptions[0].pendingInstallId}` : ''}${detail.subscriptions[0].expiresAt ? ` · Expires ${detail.subscriptions[0].expiresAt.slice(0, 10)}` : ''}`
                    : 'None'}
                </div>
                {detail.subscriptions[0]?.status === 'awaiting_installation_id' && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => setIssuingTarget({
                      customerId: detail.id,
                      planId: detail.subscriptions[0]!.planId,
                      subscriptionId: detail.subscriptions[0]!.id,
                      installationId: detail.subscriptions[0]!.pendingInstallId ?? null,
                      issueType: 'initial',
                    })}
                  >
                    Issue Key
                  </button>
                )}
              </div>
            </div>

            <h3 className="h6 fw-bold">Orders ({detail.orders.length})</h3>
            <div className="table-responsive mb-3">
              <table className="table table-sm align-middle">
                <thead><tr><th>Order</th><th>Plan</th><th>Total</th><th>UTR</th><th>Status</th><th>Action</th></tr></thead>
                <tbody>
                  {detail.orders.map((o) => {
                    const latestPay = o.payments[0];
                    return (
                      <tr key={o.id}>
                        <td className="mono">{o.orderNumber}</td>
                        <td>{o.plan.name}</td>
                        <td>{formatInr(o.totalPaise)}</td>
                        <td className="mono small">{latestPay ? latestPay.utrOrReference : '—'}</td>
                        <td>{o.status.replace(/_/g, ' ')}</td>
                        <td className="d-flex gap-1">
                          {o.status === 'payment_pending' && (
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={() => setConfirmingOrder({
                                id: o.id,
                                orderNumber: o.orderNumber,
                                totalPaise: o.totalPaise,
                                customerName: detail.companyOrSchoolName,
                                defaultUtr: latestPay?.utrOrReference,
                                defaultMethod: latestPay?.method,
                                defaultInstallId: detail.subscriptions[0]?.pendingInstallId ?? null,
                              })}
                            >
                              Approve &amp; Activate
                            </button>
                          )}
                          {o.status !== 'paid' && (
                            <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => void deleteOrder(o.id)}>Delete</button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {!detail.orders.length && <tr><td colSpan={6} className="text-center text-secondary">No orders.</td></tr>}
                </tbody>
              </table>
            </div>

            <h3 className="h6 fw-bold">Licenses ({detail.licenses.length})</h3>
            <div className="table-responsive mb-3">
              <table className="table table-sm align-middle">
                <thead><tr><th>License No</th><th>Installation ID</th><th>Status</th><th>Expires</th></tr></thead>
                <tbody>
                  {detail.licenses.map((l) => (
                    <tr key={l.id}>
                      <td className="mono">{l.licenseNumber}</td>
                      <td className="mono">{l.installationId}</td>
                      <td>{l.status}</td>
                      <td>{l.expiresAt.slice(0, 10)}</td>
                    </tr>
                  ))}
                  {!detail.licenses.length && <tr><td colSpan={4} className="text-center text-secondary">No licenses issued.</td></tr>}
                </tbody>
              </table>
            </div>

            <div className="d-flex justify-content-between gap-2 flex-wrap">
              <button type="button" className="btn btn-outline-danger btn-sm" onClick={() => void deleteCustomer(detail)}>Delete Customer Account</button>
              <button type="button" className="btn btn-light btn-sm" onClick={() => setDetail(null)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {confirmingOrder && (
        <ConfirmPaymentModal
          order={confirmingOrder}
          onClose={() => setConfirmingOrder(null)}
          onConfirmed={() => {
            load();
            if (detail) loadDetail(detail.id);
          }}
          onToast={onToast}
        />
      )}

      {issuingTarget && (
        <IssueLicenseModal
          target={issuingTarget}
          customers={rows}
          onClose={() => setIssuingTarget(null)}
          onIssued={() => {
            load();
            if (detail) loadDetail(detail.id);
          }}
          onToast={onToast}
        />
      )}
    </div>
  );
}

export function PlansCouponsSection({ onToast }: { onToast: (msg: string, tone?: 'info' | 'danger') => void }) {
  type ProductRow = { id: string; code: string; name: string };
  type PlanRow = {
    id: string; productId: string; code: string; name: string; description: string; billingCycle: string;
    durationDays: number; pricePaise: number; gstRateBps: number; maxActivations: number; features: string[];
    isPublic: boolean; isActive: boolean; _count?: { subscriptions: number };
  };
  type CouponRow = { id: string; code: string; discountType: string; discountValue: number; redeemedCount: number; maxRedemptions: number | null; active: boolean };
  const cachedPlans = getCachedApi<{ products: ProductRow[]; plans: PlanRow[] }>('/api/v1/super-admin/plans');
  const [products, setProducts] = useState<ProductRow[]>(() => cachedPlans?.products ?? []);
  const [plans, setPlans] = useState<PlanRow[]>(() => cachedPlans?.plans ?? []);
  const [coupons, setCoupons] = useState<CouponRow[]>(() => getCachedApi<{ data: CouponRow[] }>('/api/v1/super-admin/coupons')?.data ?? []);
  const [showPlanModal, setShowPlanModal] = useState(false);
  const [showCouponModal, setShowCouponModal] = useState(false);

  const load = useCallback(() => {
    Promise.all([
      apiGet<{ products: typeof products; plans: typeof plans }>('/api/v1/super-admin/plans'),
      apiGet<{ data: typeof coupons }>('/api/v1/super-admin/coupons'),
    ])
      .then(([p, c]) => {
        setProducts(p.products || []);
        setPlans(p.plans || []);
        setCoupons(c.data || []);
      })
      .catch((e: Error) => onToast(e.message, 'danger'));
  }, [onToast]);

  useEffect(() => { load(); }, [load]);

  async function createPlan(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const features = String(f.get('features') ?? '').split('\n').map((s) => s.trim()).filter(Boolean);
    try {
      await writeApi('/api/v1/super-admin/plans', {
        productId: f.get('productId'),
        code: String(f.get('code')).toUpperCase(),
        name: f.get('name'),
        description: f.get('description'),
        billingCycle: f.get('billingCycle'),
        durationDays: Number(f.get('durationDays')),
        pricePaise: Math.round(Number(f.get('priceInr')) * 100),
        gstRateBps: Math.round(Number(f.get('gstPercent')) * 100),
        maxActivations: Number(f.get('maxActivations')),
        features,
        isPublic: f.get('isPublic') === 'on',
        isActive: true,
      });
      setShowPlanModal(false);
      onToast('Subscription plan created.');
      load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not create plan.', 'danger');
    }
  }

  async function togglePlan(id: string, isActive: boolean) {
    try {
      await writeApi(`/api/v1/super-admin/plans/${id}`, { isActive: !isActive }, 'PATCH');
      load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not update plan.', 'danger');
    }
  }

  async function createCoupon(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const discountType = String(f.get('discountType')) as 'percent' | 'flat';
    const rawVal = Number(f.get('discountValue'));
    const maxRed = String(f.get('maxRedemptions') ?? '').trim();
    try {
      await writeApi('/api/v1/super-admin/coupons', {
        code: String(f.get('code')).toUpperCase(),
        discountType,
        discountValue: discountType === 'flat' ? Math.round(rawVal * 100) : Math.round(rawVal),
        maxRedemptions: maxRed ? Number(maxRed) : null,
        active: true,
      });
      setShowCouponModal(false);
      onToast('Coupon created.');
      load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not create coupon.', 'danger');
    }
  }

  return (
    <>
      <div className="card-panel">
        <div className="panel-head">
          <div><h2>Subscription Plans</h2><p>Configure monthly, quarterly, 6-month, yearly, or custom-duration plans.</p></div>
          <button className="btn btn-primary btn-sm" onClick={() => setShowPlanModal(true)}><i className="bi bi-plus-lg me-1" /> New Plan</button>
        </div>
        <div className="table-responsive">
          <table className="table align-middle">
            <thead><tr><th>Plan</th><th>Cycle / Days</th><th>Price (ex. GST)</th><th>Max Keys</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
              {plans.map((p) => (
                <tr key={p.id}>
                  <td><b>{p.name}</b> <span className="mono small text-secondary">({p.code})</span><div className="small text-secondary">{p.description}</div></td>
                  <td>{p.billingCycle.replace('_', ' ')} · {p.durationDays}d</td>
                  <td>{formatInr(p.pricePaise)} <span className="small text-secondary">+{p.gstRateBps / 100}% GST</span></td>
                  <td>{p.maxActivations}</td>
                  <td><span className={`badge-pill ${p.isActive ? 'badge-success' : 'badge-danger'}`}>{p.isActive ? 'Active' : 'Disabled'}</span></td>
                  <td>
                    <button className="btn btn-sm btn-outline-secondary" onClick={() => void togglePlan(p.id, p.isActive)}>
                      {p.isActive ? 'Disable' : 'Enable'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card-panel">
        <div className="panel-head">
          <div><h2>Discount Coupons</h2><p>Create promotional percentage or flat rupee discount codes.</p></div>
          <button className="btn btn-outline-primary btn-sm" onClick={() => setShowCouponModal(true)}><i className="bi bi-ticket-perforated me-1" /> New Coupon</button>
        </div>
        <div className="table-responsive">
          <table className="table align-middle">
            <thead><tr><th>Code</th><th>Discount</th><th>Redemptions</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
              {coupons.map((c) => (
                <tr key={c.id}>
                  <td className="mono fw-bold">{c.code}</td>
                  <td>{c.discountType === 'percent' ? `${c.discountValue}% off` : `${formatInr(c.discountValue)} off`}</td>
                  <td>{c.redeemedCount}{c.maxRedemptions ? ` / ${c.maxRedemptions}` : ''}</td>
                  <td><span className={`badge-pill ${c.active ? 'badge-success' : 'badge-danger'}`}>{c.active ? 'Active' : 'Disabled'}</span></td>
                  <td>
                    <button className="btn btn-sm btn-outline-secondary" onClick={() => void writeApi(`/api/v1/super-admin/coupons/${c.id}`, { active: !c.active }, 'PATCH').then(load)}>
                      {c.active ? 'Disable' : 'Enable'}
                    </button>
                  </td>
                </tr>
              ))}
              {!coupons.length && <tr><td colSpan={5} className="text-center text-secondary py-3">No coupons created yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {showPlanModal && (
        <div className="modal-overlay">
          <form className="modal-box" onSubmit={(e) => void createPlan(e)}>
            <div className="panel-head"><h2>Create Subscription Plan</h2><button type="button" className="btn-close" onClick={() => setShowPlanModal(false)} /></div>
            <div className="grid-2 mb-3">
              <div><label className="form-label small">Product</label><select name="productId" className="form-select" required>{products.map((pr) => <option key={pr.id} value={pr.id}>{pr.name} ({pr.code})</option>)}</select></div>
              <div><label className="form-label small">Plan Code</label><input name="code" className="form-control mono" placeholder="AKAI-PRO-YEARLY" required /></div>
              <div><label className="form-label small">Plan Name</label><input name="name" className="form-control" required /></div>
              <div>
                <label className="form-label small">Billing Cycle</label>
                <select name="billingCycle" className="form-select">
                  <option value="monthly">Monthly</option><option value="quarterly">Quarterly</option>
                  <option value="half_yearly">6-Month</option><option value="yearly">Yearly</option><option value="custom">Custom</option>
                </select>
              </div>
              <div><label className="form-label small">Duration (days)</label><input name="durationDays" type="number" className="form-control" defaultValue={30} min={1} required /></div>
              <div><label className="form-label small">Price (INR ₹)</label><input name="priceInr" type="number" step="0.01" className="form-control" defaultValue={999} min={0} required /></div>
              <div><label className="form-label small">GST %</label><input name="gstPercent" type="number" className="form-control" defaultValue={18} min={0} max={50} required /></div>
              <div><label className="form-label small">Max Activations</label><input name="maxActivations" type="number" className="form-control" defaultValue={1} min={1} required /></div>
            </div>
            <div className="mb-3"><label className="form-label small">Description</label><input name="description" className="form-control" /></div>
            <div className="mb-3"><label className="form-label small">Features (one per line)</label><textarea name="features" className="form-control" rows={3} placeholder="WhatsApp key delivery&#10;Priority support" /></div>
            <div className="form-check mb-3"><input className="form-check-input" type="checkbox" name="isPublic" defaultChecked id="pubCheck" /><label className="form-check-label small" htmlFor="pubCheck">Show on public pricing page</label></div>
            <div className="d-flex justify-content-end gap-2 flex-wrap"><button type="button" className="btn btn-light" onClick={() => setShowPlanModal(false)}>Cancel</button><button className="btn btn-primary">Save Plan</button></div>
          </form>
        </div>
      )}

      {showCouponModal && (
        <div className="modal-overlay">
          <form className="modal-box" onSubmit={(e) => void createCoupon(e)}>
            <div className="panel-head"><h2>Create Coupon Code</h2><button type="button" className="btn-close" onClick={() => setShowCouponModal(false)} /></div>
            <div className="mb-3"><label className="form-label small">Coupon Code</label><input name="code" className="form-control mono" placeholder="LAUNCH20" required /></div>
            <div className="grid-2 mb-3">
              <div><label className="form-label small">Discount Type</label><select name="discountType" className="form-select"><option value="percent">Percentage (%)</option><option value="flat">Flat Amount (₹)</option></select></div>
              <div><label className="form-label small">Discount Value</label><input name="discountValue" type="number" className="form-control" min={1} required /></div>
            </div>
            <div className="mb-3"><label className="form-label small">Max Redemptions (optional)</label><input name="maxRedemptions" type="number" className="form-control" min={1} /></div>
            <div className="d-flex justify-content-end gap-2 flex-wrap"><button type="button" className="btn btn-light" onClick={() => setShowCouponModal(false)}>Cancel</button><button className="btn btn-primary">Create Coupon</button></div>
          </form>
        </div>
      )}
    </>
  );
}

export function UpiConfigSection({ onToast }: { onToast: (msg: string, tone?: 'info' | 'danger') => void }) {
  type BillingCfg = {
    upiVpa: string; upiPayeeName: string; bankName: string; accountName: string;
    accountNumber: string; ifscCode: string; paymentNote: string; whatsappSupportNumber: string;
  };
  const [cfg, setCfg] = useState<BillingCfg | null>(() => getCachedApi<{ data: BillingCfg }>('/api/v1/super-admin/billing-config')?.data ?? null);

  useEffect(() => {
    apiGet<{ data: typeof cfg }>('/api/v1/super-admin/billing-config')
      .then((res) => setCfg(res.data))
      .catch((e: Error) => onToast(e.message, 'danger'));
  }, [onToast]);

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      const res = await writeApi<{ data: typeof cfg }>('/api/v1/super-admin/billing-config', {
        upiVpa: f.get('upiVpa'),
        upiPayeeName: f.get('upiPayeeName'),
        bankName: f.get('bankName'),
        accountName: f.get('accountName'),
        accountNumber: f.get('accountNumber'),
        ifscCode: f.get('ifscCode'),
        paymentNote: f.get('paymentNote'),
        whatsappSupportNumber: f.get('whatsappSupportNumber'),
      }, 'PUT');
      setCfg(res.data);
      onToast('UPI and billing payment details saved.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Save failed.', 'danger');
    }
  }

  if (!cfg) return <div className="card-panel">Loading UPI settings…</div>;

  return (
    <div className="card-panel">
      <div className="panel-head"><div><h2>Direct UPI & WhatsApp Billing Settings</h2><p>Customers pay directly to this UPI ID / bank account and confirm via WhatsApp or UTR submission.</p></div></div>
      <form onSubmit={(e) => void save(e)}>
        <div className="grid-2 mb-3">
          <div><label className="form-label small fw-semibold">Admin UPI ID (VPA)</label><input name="upiVpa" className="form-control mono" defaultValue={cfg.upiVpa} required /></div>
          <div><label className="form-label small fw-semibold">Payee / Business Name</label><input name="upiPayeeName" className="form-control" defaultValue={cfg.upiPayeeName} required /></div>
          <div><label className="form-label small fw-semibold">WhatsApp Billing Support Number</label><input name="whatsappSupportNumber" className="form-control mono" defaultValue={cfg.whatsappSupportNumber} required /></div>
          <div><label className="form-label small fw-semibold">Bank Name (optional)</label><input name="bankName" className="form-control" defaultValue={cfg.bankName} /></div>
          <div><label className="form-label small fw-semibold">Bank Account Holder</label><input name="accountName" className="form-control" defaultValue={cfg.accountName} /></div>
          <div><label className="form-label small fw-semibold">Account Number</label><input name="accountNumber" className="form-control mono" defaultValue={cfg.accountNumber} /></div>
          <div><label className="form-label small fw-semibold">IFSC Code</label><input name="ifscCode" className="form-control mono" defaultValue={cfg.ifscCode} /></div>
          <div><label className="form-label small fw-semibold">Payment Instructions Note</label><input name="paymentNote" className="form-control" defaultValue={cfg.paymentNote} /></div>
        </div>
        <button className="btn btn-primary">Save UPI & Payment Settings</button>
      </form>
    </div>
  );
}

export function OrdersSection({ onToast }: { onToast: (msg: string, tone?: 'info' | 'danger') => void }) {
  type OrderRow = {
    id: string; orderNumber: string; totalPaise: number; status: string; createdAt: string; whatsappNumber: string;
    customer: { id: string; companyOrSchoolName: string; user: { email: string } };
    subscription?: { id: string; status: string; pendingInstallId: string | null } | null;
    plan: { id: string; name: string };
    payments: Array<{ id: string; utrOrReference: string; method: string; status: string }>;
  };
  const [statusFilter, setStatusFilter] = useState('');
  const [orders, setOrders] = useState<OrderRow[]>(() => getCachedApi<{ data: OrderRow[] }>('/api/v1/super-admin/orders')?.data ?? []);
  const [confirmingOrder, setConfirmingOrder] = useState<ConfirmOrderTarget | null>(null);
  const [issuingTarget, setIssuingTarget] = useState<IssueLicenseTarget | null>(null);

  const load = useCallback(() => {
    apiGet<{ data: typeof orders }>(`/api/v1/super-admin/orders${statusFilter ? `?status=${statusFilter}` : ''}`)
      .then((res) => setOrders(res.data || []))
      .catch((e: Error) => onToast(e.message, 'danger'));
  }, [statusFilter, onToast]);

  useEffect(() => { load(); }, [load]);

  async function deleteOrder(id: string) {
    if (!window.confirm('Delete this unpaid order?')) return;
    try {
      await writeApi(`/api/v1/super-admin/orders/${id}`, undefined, 'DELETE');
      onToast('Order deleted.');
      load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Delete failed.', 'danger');
    }
  }

  async function clearPendingOrders() {
    if (!window.confirm('Delete all unpaid / pending orders? Paid and refunded orders will be kept.')) return;
    try {
      const res = await writeApi<{ data: { deletedCount: number } }>('/api/v1/super-admin/orders?scope=pending', undefined, 'DELETE');
      onToast(`Cleared ${res.data.deletedCount} unpaid order(s).`);
      load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Clear failed.', 'danger');
    }
  }

  async function refundOrder(id: string) {
    const reason = window.prompt('Enter refund reason (revokes active license for this subscription):');
    if (!reason || reason.trim().length < 3) return;
    try {
      await writeApi(`/api/v1/super-admin/orders/${id}/refund`, { reason: reason.trim(), revokeLicense: true });
      onToast('Order marked refunded and active license revoked.');
      load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Refund failed.', 'danger');
    }
  }

  return (
    <div className="card-panel">
      <div className="panel-head">
        <div><h2>Orders &amp; UPI Verification</h2><p>Approve UPI payments, activate licenses in 1 step, or clear unpaid orders.</p></div>
        <div className="d-flex gap-2 flex-wrap">
          <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => void clearPendingOrders()}>Clear Unpaid Orders</button>
          <select className="form-select form-select-sm" style={{ width: 'min(200px, 100%)' }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All statuses</option>
            <option value="payment_pending">Pending payment</option>
            <option value="paid">Paid</option>
            <option value="refunded">Refunded</option>
          </select>
        </div>
      </div>
      <div className="table-responsive">
        <table className="table align-middle">
          <thead><tr><th>Order</th><th>Customer</th><th>Plan</th><th>Total</th><th>Submitted UTR</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            {orders.map((o) => {
              const latestPay = o.payments[0];
              return (
                <tr key={o.id}>
                  <td className="mono fw-bold">{o.orderNumber}<div className="small text-secondary fw-normal">{o.createdAt.slice(0, 10)}</div></td>
                  <td>{o.customer.companyOrSchoolName}<div className="small text-secondary mono">{o.whatsappNumber}</div></td>
                  <td>{o.plan.name}</td>
                  <td className="fw-bold">{formatInr(o.totalPaise)}</td>
                  <td className="mono">
                    {latestPay ? `${latestPay.utrOrReference} (${latestPay.status})` : '—'}
                    {o.subscription?.pendingInstallId && <div className="small text-secondary">ID: {o.subscription.pendingInstallId}</div>}
                  </td>
                  <td><span className={`badge-pill ${o.status === 'paid' ? 'badge-success' : o.status === 'refunded' ? 'badge-danger' : 'badge-warning'}`}>{o.status.replace(/_/g, ' ')}</span></td>
                  <td className="d-flex gap-1 flex-wrap">
                    {o.status === 'payment_pending' && (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => setConfirmingOrder({
                          id: o.id,
                          orderNumber: o.orderNumber,
                          totalPaise: o.totalPaise,
                          customerName: o.customer.companyOrSchoolName,
                          defaultUtr: latestPay?.utrOrReference,
                          defaultMethod: latestPay?.method,
                          defaultInstallId: o.subscription?.pendingInstallId ?? null,
                        })}
                      >
                        Approve &amp; Activate
                      </button>
                    )}
                    {o.status !== 'paid' && (
                      <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => void deleteOrder(o.id)}>Delete</button>
                    )}
                    {o.status === 'paid' && o.subscription?.status === 'awaiting_installation_id' && (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => setIssuingTarget({
                          customerId: o.customer.id,
                          planId: o.plan.id,
                          subscriptionId: o.subscription!.id,
                          installationId: o.subscription!.pendingInstallId,
                          issueType: 'initial',
                        })}
                      >
                        Issue Key
                      </button>
                    )}
                    {o.status === 'paid' && (
                      <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => void refundOrder(o.id)}>Refund</button>
                    )}
                  </td>
                </tr>
              );
            })}
            {!orders.length && <tr><td colSpan={7} className="text-center text-secondary py-4">No orders found.</td></tr>}
          </tbody>
        </table>
      </div>

      {confirmingOrder && (
        <ConfirmPaymentModal
          order={confirmingOrder}
          onClose={() => setConfirmingOrder(null)}
          onConfirmed={load}
          onToast={onToast}
        />
      )}

      {issuingTarget && (
        <IssueLicenseModal
          target={issuingTarget}
          onClose={() => setIssuingTarget(null)}
          onIssued={() => load()}
          onToast={onToast}
        />
      )}
    </div>
  );
}

export function LicensesSection({ onToast }: { onToast: (msg: string, tone?: 'info' | 'danger') => void }) {
  type LicenseRow = {
    id: string; licenseNumber: string; installationId: string; status: string; issueType: string;
    issuedAt: string; expiresAt: string; licenseKey: string;
    customer: { id: string; companyOrSchoolName: string; whatsappNumber: string };
    plan: { id: string; name: string };
  };
  type TransferRow = {
    id: string; oldInstallationId: string; newInstallationId: string; policy: string; status: string; requestedVia: string; createdAt: string;
    customer: { companyOrSchoolName: string };
  };
  const [q, setQ] = useState('');
  const cachedLicenses = getCachedApi<{ data: LicenseRow[]; transfers: TransferRow[] }>('/api/v1/super-admin/licenses?q=');
  const [licenses, setLicenses] = useState<LicenseRow[]>(() => cachedLicenses?.data ?? []);
  const [transfers, setTransfers] = useState<TransferRow[]>(() => cachedLicenses?.transfers ?? []);
  const [customers, setCustomers] = useState<IssueCustomerOption[]>(() => getCachedApi<{ data: IssueCustomerOption[] }>('/api/v1/super-admin/customers')?.data ?? []);
  const [plans, setPlans] = useState<Array<{ id: string; name: string }>>(() => getCachedApi<{ plans: Array<{ id: string; name: string }> }>('/api/v1/super-admin/plans')?.plans ?? []);
  const [showIssueModal, setShowIssueModal] = useState(false);
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const load = useCallback(() => {
    apiGet<{ data: typeof licenses; transfers: typeof transfers }>(`/api/v1/super-admin/licenses?q=${encodeURIComponent(q)}`)
      .then((l) => {
        setLicenses(l.data || []);
        setTransfers(l.transfers || []);
      })
      .catch((e: Error) => onToast(e.message, 'danger'));
  }, [q, onToast]);

  useEffect(() => {
    const timer = setTimeout(load, q ? 200 : 0);
    return () => clearTimeout(timer);
  }, [load, q]);

  useEffect(() => {
    Promise.all([
      apiGet<{ data: IssueCustomerOption[] }>('/api/v1/super-admin/customers'),
      apiGet<{ plans: typeof plans }>('/api/v1/super-admin/plans'),
    ])
      .then(([c, p]) => {
        setCustomers(c.data || []);
        setPlans(p.plans || []);
      })
      .catch((e: Error) => onToast(e.message, 'danger'));
  }, [onToast]);

  async function transferKey(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      const res = await writeApi<{ newLicense: { licenseKey: string } }>('/api/v1/super-admin/licenses/transfer', {
        deactivationCode: f.get('deactivationCode'),
        newInstallationId: f.get('newInstallationId'),
        policy: f.get('policy'),
        reason: f.get('reason') || 'Admin transfer',
      });
      setShowTransferModal(false);
      setSelectedKey(res.newLicense.licenseKey);
      onToast('License transferred and replacement key delivered via WhatsApp.');
      load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Transfer failed.', 'danger');
    }
  }

  async function revokeLicense(id: string) {
    const reason = window.prompt('Reason for revoking this license:');
    if (!reason || reason.trim().length < 3) return;
    try {
      await writeApi(`/api/v1/super-admin/licenses/${id}/revoke`, { reason: reason.trim() });
      onToast('License revoked.');
      load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Revoke failed.', 'danger');
    }
  }

  return (
    <>
      <div className="card-panel">
        <div className="panel-head">
          <div><h2>ECDSA P-256 License Registry</h2><p>Issue, inspect, renew, transfer, or revoke signed licenses.</p></div>
          <div className="d-flex gap-2 flex-wrap">
            <input className="form-control form-control-sm" style={{ width: 'min(220px, 100%)' }} placeholder="Search Installation ID / Key No…" value={q} onChange={(e) => setQ(e.target.value)} />
            <button className="btn btn-outline-primary btn-sm" onClick={() => setShowTransferModal(true)}>Transfer Key</button>
            <button className="btn btn-primary btn-sm" onClick={() => setShowIssueModal(true)}><i className="bi bi-key me-1" /> Issue License</button>
          </div>
        </div>

        {selectedKey && (
          <div className="mb-3">
            <div className="d-flex justify-content-between align-items-center mb-1"><span className="small fw-bold">Generated License Key</span><button className="btn btn-sm btn-link" onClick={() => void navigator.clipboard.writeText(selectedKey)}>Copy Key</button></div>
            <div className="key-box mono">{selectedKey}</div>
          </div>
        )}

        <div className="table-responsive">
          <table className="table align-middle">
            <thead><tr><th>License No</th><th>Installation ID</th><th>Customer / Plan</th><th>Expires</th><th>Type</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {licenses.map((l) => (
                <tr key={l.id}>
                  <td className="mono fw-bold">{l.licenseNumber}</td>
                  <td className="mono">{l.installationId}</td>
                  <td>{l.customer.companyOrSchoolName}<div className="small text-secondary">{l.plan.name}</div></td>
                  <td className="mono">{l.expiresAt.slice(0, 10)}</td>
                  <td><span className="badge-pill badge-info">{l.issueType}</span></td>
                  <td><span className={`badge-pill ${l.status === 'active' ? 'badge-success' : l.status === 'revoked' ? 'badge-danger' : 'badge-warning'}`}>{l.status}</span></td>
                  <td className="d-flex gap-1">
                    <button className="btn btn-sm btn-outline-secondary" onClick={() => setSelectedKey(l.licenseKey)}>View</button>
                    {l.status === 'active' && (
                      <>
                        <button className="btn btn-sm btn-outline-primary" onClick={() => void writeApi(`/api/v1/super-admin/licenses/${l.id}/renew`, {}).then(() => { onToast('Renewed and sent via WhatsApp.'); load(); })}>Renew</button>
                        <button className="btn btn-sm btn-outline-danger" onClick={() => void revokeLicense(l.id)}>Revoke</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
              {!licenses.length && <tr><td colSpan={7} className="text-center text-secondary py-4">No licenses issued yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card-panel">
        <div className="panel-head"><h2>Transfer Requests & History</h2></div>
        <div className="table-responsive">
          <table className="table table-sm align-middle">
            <thead><tr><th>Customer</th><th>Old Installation</th><th>New Installation</th><th>Policy</th><th>Via</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
              {transfers.map((t) => (
                <tr key={t.id}>
                  <td>{t.customer.companyOrSchoolName}</td>
                  <td className="mono">{t.oldInstallationId}</td>
                  <td className="mono">{t.newInstallationId}</td>
                  <td>{t.policy.replace(/_/g, ' ')}</td>
                  <td>{t.requestedVia}</td>
                  <td><span className={`badge-pill ${t.status === 'completed' ? 'badge-success' : 'badge-warning'}`}>{t.status}</span></td>
                  <td>
                    {t.status === 'requested' && (
                      <button className="btn btn-sm btn-primary" onClick={() => void writeApi(`/api/v1/super-admin/licenses/transfers/${t.id}/approve`, {}).then(() => { onToast('Transfer approved & replacement key delivered.'); load(); })}>
                        Approve
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {!transfers.length && <tr><td colSpan={7} className="text-center text-secondary py-3">No transfers recorded yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {showIssueModal && (
        <IssueLicenseModal
          target={{}}
          customers={customers}
          plans={plans}
          onClose={() => setShowIssueModal(false)}
          onIssued={(licenseKey) => {
            setSelectedKey(licenseKey);
            load();
          }}
          onToast={onToast}
        />
      )}

      {showTransferModal && (
        <div className="modal-overlay">
          <form className="modal-box" onSubmit={(e) => void transferKey(e)}>
            <div className="panel-head"><h2>Transfer License</h2><button type="button" className="btn-close" onClick={() => setShowTransferModal(false)} /></div>
            <div className="mb-3"><label className="form-label small">Deactivation Code (AKAI-DEACT-… or ARS-DEACT-…)</label><textarea name="deactivationCode" className="form-control mono" rows={3} required /></div>
            <div className="mb-3"><label className="form-label small">New Installation ID</label><input name="newInstallationId" className="form-control mono" placeholder="AKAI-INST-9999-ABCD-1111" required /></div>
            <div className="mb-3">
              <label className="form-label small">Transfer Expiry Policy</label>
              <select name="policy" className="form-select">
                <option value="keep_expiry">Keep original expiry date</option>
                <option value="reset_from_transfer">Reset remaining duration from transfer date</option>
              </select>
            </div>
            <div className="mb-3"><label className="form-label small">Reason</label><input name="reason" className="form-control" defaultValue="Device migration" /></div>
            <div className="d-flex justify-content-end gap-2 flex-wrap"><button type="button" className="btn btn-light" onClick={() => setShowTransferModal(false)}>Cancel</button><button className="btn btn-primary">Verify & Issue Replacement</button></div>
          </form>
        </div>
      )}
    </>
  );
}

export function WhatsAppSection({ onToast }: { onToast: (msg: string, tone?: 'info' | 'danger') => void }) {
  type WaCfg = { phoneNumberId: string; wabaId: string; hasAccessToken: boolean; hasVerifyToken: boolean; hasWebhookSecret: boolean; reminderDays: number[]; autoIssueOnInstallId: boolean; supportNumber: string };
  type WaTpl = { id: string; name: string; workflowEvent: string; bodyPreview: string; metaStatus: string };
  type WaMsg = { id: string; direction: string; toOrFromNumber: string; body: string; status: string; templateName: string | null; createdAt: string; errorMessage: string | null };
  const [cfg, setCfg] = useState<WaCfg | null>(() => getCachedApi<{ data: WaCfg }>('/api/v1/super-admin/whatsapp/config')?.data ?? null);
  const [templates, setTemplates] = useState<WaTpl[]>(() => getCachedApi<{ data: WaTpl[] }>('/api/v1/super-admin/whatsapp/templates')?.data ?? []);
  const [messages, setMessages] = useState<WaMsg[]>(() => getCachedApi<{ data: WaMsg[] }>('/api/v1/super-admin/whatsapp/messages')?.data ?? []);

  const load = useCallback(() => {
    Promise.all([
      apiGet<{ data: typeof cfg }>('/api/v1/super-admin/whatsapp/config'),
      apiGet<{ data: typeof templates }>('/api/v1/super-admin/whatsapp/templates'),
      apiGet<{ data: typeof messages }>('/api/v1/super-admin/whatsapp/messages'),
    ])
      .then(([c, t, m]) => {
        setCfg(c.data);
        setTemplates(t.data || []);
        setMessages(m.data || []);
      })
      .catch((e: Error) => onToast(e.message, 'danger'));
  }, [onToast]);

  useEffect(() => { load(); }, [load]);

  async function saveConfig(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const accessToken = String(f.get('accessToken') ?? '').trim();
    const verifyToken = String(f.get('verifyToken') ?? '').trim();
    const webhookSecret = String(f.get('webhookSecret') ?? '').trim();
    const reminderDays = String(f.get('reminderDays') ?? '7,3,1').split(',').map((s) => Number(s.trim())).filter((n) => n > 0);
    try {
      await writeApi('/api/v1/super-admin/whatsapp/config', {
        phoneNumberId: f.get('phoneNumberId'),
        wabaId: f.get('wabaId'),
        ...(accessToken ? { accessToken } : {}),
        ...(verifyToken ? { verifyToken } : {}),
        ...(webhookSecret ? { webhookSecret } : {}),
        reminderDays,
        autoIssueOnInstallId: f.get('autoIssueOnInstallId') === 'on',
        supportNumber: f.get('supportNumber'),
      }, 'PUT');
      onToast('WhatsApp Cloud API configuration saved.');
      load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Save failed.', 'danger');
    }
  }

  async function sendManual(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    try {
      await writeApi('/api/v1/super-admin/whatsapp/send', { toNumber: f.get('toNumber'), message: f.get('message') });
      form.reset();
      onToast('WhatsApp message dispatched.');
      load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Send failed.', 'danger');
    }
  }

  async function simulateInbound(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    try {
      const res = await writeApi<{ data: { outcome: string } }>('/api/v1/super-admin/whatsapp/simulate-inbound', { fromNumber: f.get('fromNumber'), text: f.get('text') });
      form.reset();
      onToast(`Simulated inbound message processed: ${res.data.outcome}`);
      load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Simulation failed.', 'danger');
    }
  }

  return (
    <>
      <div className="grid-2">
        <div className="card-panel">
          <div className="panel-head"><h2>WhatsApp Business Cloud API Config</h2></div>
          {cfg && (
            <form onSubmit={(e) => void saveConfig(e)}>
              <div className="grid-2 mb-3">
                <div><label className="form-label small">Phone Number ID</label><input name="phoneNumberId" className="form-control mono" defaultValue={cfg.phoneNumberId} /></div>
                <div><label className="form-label small">WABA ID</label><input name="wabaId" className="form-control mono" defaultValue={cfg.wabaId} /></div>
                <div><label className="form-label small">Support Number</label><input name="supportNumber" className="form-control mono" defaultValue={cfg.supportNumber} required /></div>
                <div><label className="form-label small">Reminder Days (comma)</label><input name="reminderDays" className="form-control mono" defaultValue={(cfg.reminderDays || [7, 3, 1]).join(',')} /></div>
              </div>
              <div className="mb-2"><label className="form-label small">Access Token {cfg.hasAccessToken && <span className="text-success">(configured)</span>}</label><input name="accessToken" type="password" className="form-control" placeholder="Leave blank to keep existing" /></div>
              <div className="grid-2 mb-3">
                <div><label className="form-label small">Webhook Verify Token {cfg.hasVerifyToken && <span className="text-success">(set)</span>}</label><input name="verifyToken" type="password" className="form-control" placeholder="Leave blank to keep" /></div>
                <div><label className="form-label small">App Secret (HMAC) {cfg.hasWebhookSecret && <span className="text-success">(set)</span>}</label><input name="webhookSecret" type="password" className="form-control" placeholder="Leave blank to keep" /></div>
              </div>
              <div className="form-check mb-3"><input className="form-check-input" type="checkbox" name="autoIssueOnInstallId" defaultChecked={cfg.autoIssueOnInstallId} id="autoIssue" /><label className="form-check-label small" htmlFor="autoIssue">Automatically sign & deliver license when customer sends Installation ID on WhatsApp</label></div>
              <button className="btn btn-primary btn-sm">Save WhatsApp Config</button>
            </form>
          )}
        </div>

        <div className="card-panel">
          <div className="panel-head"><h2>Send Manual Message / Sandbox Test</h2></div>
          <form className="mb-4" onSubmit={(e) => void sendManual(e)}>
            <div className="mb-2"><label className="form-label small">Recipient WhatsApp Number</label><input name="toNumber" className="form-control mono" placeholder="+919876543210" required /></div>
            <div className="mb-2"><label className="form-label small">Message</label><textarea name="message" className="form-control" rows={2} required /></div>
            <button className="btn btn-primary btn-sm">Send Outbound Message</button>
          </form>
          <hr />
          <form onSubmit={(e) => void simulateInbound(e)}>
            <div className="small fw-bold mb-2">Simulate Customer Inbound Reply (Test Installation ID / STATUS)</div>
            <div className="d-flex gap-2 flex-wrap">
              <input name="fromNumber" className="form-control form-control-sm mono" placeholder="+919876543210" required />
              <input name="text" className="form-control form-control-sm mono" placeholder="AKAI-INST-1234-ABCD-5678" required />
              <button className="btn btn-outline-secondary btn-sm">Simulate</button>
            </div>
          </form>
        </div>
      </div>

      <div className="card-panel">
        <div className="panel-head"><h2>Approved Workflow Templates</h2></div>
        <div className="table-responsive">
          <table className="table table-sm">
            <thead><tr><th>Name</th><th>Event</th><th>Preview</th><th>Status</th></tr></thead>
            <tbody>
              {templates.map((t) => (
                <tr key={t.id}><td className="mono">{t.name}</td><td>{t.workflowEvent}</td><td className="small">{t.bodyPreview}</td><td><span className="badge-pill badge-success">{t.metaStatus}</span></td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card-panel">
        <div className="panel-head"><h2>WhatsApp Message Delivery & Inbound Log</h2></div>
        <div className="table-responsive">
          <table className="table table-sm align-middle">
            <thead><tr><th>Time</th><th>Dir</th><th>Phone</th><th>Message</th><th>Status</th></tr></thead>
            <tbody>
              {messages.map((m) => (
                <tr key={m.id}>
                  <td className="small text-secondary">{m.createdAt.slice(0, 19).replace('T', ' ')}</td>
                  <td><span className={`badge-pill ${m.direction === 'inbound' ? 'badge-info' : 'badge-success'}`}>{m.direction}</span></td>
                  <td className="mono">{m.toOrFromNumber}</td>
                  <td className="small" style={{ maxWidth: 460 }}>{m.body}{m.errorMessage && <div className="text-danger">{m.errorMessage}</div>}</td>
                  <td><span className={`badge-pill ${m.status === 'failed' ? 'badge-danger' : 'badge-success'}`}>{m.status}</span></td>
                </tr>
              ))}
              {!messages.length && <tr><td colSpan={5} className="text-center text-secondary py-3">No WhatsApp messages logged yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

export function ReportsAuditSection({ onToast }: { onToast: (msg: string, tone?: 'info' | 'danger') => void }) {
  type ReportData = {
    planBreakdown: Array<{ id: string; name: string; code: string; _count: { subscriptions: number; orders: number; licenses: number } }>;
    auditLogs: Array<{ id: string; action: string; entityType: string; entityId: string; actorRole: string; createdAt: string; actor: { email: string } | null }>;
  };
  const [data, setData] = useState<ReportData | null>(() => getCachedApi<ReportData>('/api/v1/super-admin/reports') ?? null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const load = useCallback(() => {
    apiGet<ReportData>('/api/v1/super-admin/reports')
      .then(setData)
      .catch((e: Error) => onToast(e.message, 'danger'));
  }, [onToast]);

  useEffect(() => { load(); }, [load]);

  const auditLogs = data?.auditLogs ?? [];
  const selectedSet = new Set(selectedIds);
  const visibleSelectedIds = auditLogs.filter((a) => selectedSet.has(a.id)).map((a) => a.id);
  const allSelected = auditLogs.length > 0 && visibleSelectedIds.length === auditLogs.length;

  function toggleSelectAll() {
    setSelectedIds(allSelected ? [] : auditLogs.map((a) => a.id));
  }

  function toggleSelectOne(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  }

  async function deleteAuditEntry(id: string) {
    if (!window.confirm('Delete this audit log entry permanently?')) return;
    try {
      await writeApi(`/api/v1/super-admin/reports/audit-logs/${id}`, undefined, 'DELETE');
      setSelectedIds((prev) => prev.filter((item) => item !== id));
      onToast('Audit log entry deleted.');
      load();
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Delete failed.', 'danger');
    }
  }

  async function bulkDeleteAuditLogs() {
    if (!visibleSelectedIds.length) return;
    if (!window.confirm(`Permanently delete ${visibleSelectedIds.length} selected audit log entry(s)?`)) return;
    try {
      const res = await writeApi<{ data: { deletedCount: number } }>('/api/v1/super-admin/reports/audit-logs/bulk-delete', { ids: visibleSelectedIds });
      setSelectedIds([]);
      onToast(`Deleted ${res.data.deletedCount} audit log entry(s).`);
      load();
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Bulk delete failed.', 'danger');
    }
  }

  async function clearAuditLogs() {
    if (!window.confirm('Permanently delete ALL platform audit log entries?')) return;
    try {
      const res = await writeApi<{ data: { deletedCount: number } }>('/api/v1/super-admin/reports/audit-logs', undefined, 'DELETE');
      setSelectedIds([]);
      onToast(`Cleared ${res.data.deletedCount} audit log entry(s).`);
      load();
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Clear failed.', 'danger');
    }
  }

  if (!data) return <div className="card-panel">Loading reports & audit trail…</div>;

  return (
    <>
      <div className="card-panel">
        <div className="panel-head"><h2>Plan Popularity & License Activity</h2></div>
        <div className="table-responsive">
          <table className="table table-sm">
            <thead><tr><th>Plan</th><th>Subscriptions</th><th>Orders</th><th>Licenses Issued</th></tr></thead>
            <tbody>
              {data.planBreakdown.map((p) => (
                <tr key={p.id}><td><b>{p.name}</b> <span className="mono small text-secondary">({p.code})</span></td><td>{p._count.subscriptions}</td><td>{p._count.orders}</td><td>{p._count.licenses}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="card-panel">
        <div className="panel-head">
          <h2>Platform Audit Log</h2>
          {auditLogs.length > 0 && (
            <div className="d-flex gap-2 flex-wrap">
              <button type="button" className="btn btn-sm btn-danger" disabled={visibleSelectedIds.length === 0} onClick={() => void bulkDeleteAuditLogs()}>
                {visibleSelectedIds.length > 0 ? `Bulk Delete (${visibleSelectedIds.length})` : 'Bulk Delete'}
              </button>
              <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => void clearAuditLogs()}>
                Clear Audit Log
              </button>
            </div>
          )}
        </div>
        <div className="table-responsive">
          <table className="table table-sm align-middle">
            <thead>
              <tr>
                <th style={{ width: 32 }}>
                  <input type="checkbox" className="form-check-input" aria-label="Select all audit logs" checked={allSelected} disabled={!auditLogs.length} onChange={toggleSelectAll} />
                </th>
                <th>Timestamp</th><th>Actor</th><th>Role</th><th>Action</th><th>Entity</th><th>Action</th>
              </tr>
            </thead>
            <tbody>
              {auditLogs.map((a) => (
                <tr key={a.id}>
                  <td>
                    <input type="checkbox" className="form-check-input" aria-label={`Select audit log ${a.action}`} checked={selectedSet.has(a.id)} onChange={() => toggleSelectOne(a.id)} />
                  </td>
                  <td className="small text-secondary">{a.createdAt.slice(0, 19).replace('T', ' ')}</td>
                  <td>{a.actor?.email ?? 'system'}</td>
                  <td>{a.actorRole}</td>
                  <td className="mono fw-semibold">{a.action}</td>
                  <td className="mono small">{a.entityType}:{a.entityId.slice(0, 8)}</td>
                  <td>
                    <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => void deleteAuditEntry(a.id)}>
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
              {!auditLogs.length && <tr><td colSpan={7} className="text-center text-secondary py-3">No audit log entries.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
