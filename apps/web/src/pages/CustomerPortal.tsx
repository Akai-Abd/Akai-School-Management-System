import { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { apiGet, setCsrfToken, writeApi } from '../lib/api';
import { formatPaise, generateInstallationId, getStoredInstallationId, saveStoredInstallationId } from '../lib/format';
import type { PublicPlan } from '../types';

interface CustomerOverview {
  customer: { id: string; companyOrSchoolName: string; whatsappNumber: string; gstin: string | null; billingAddress: string | null; user: { name: string; email: string } };
  subscriptions: Array<{ id: string; status: string; pendingInstallId: string | null; startsAt: string | null; expiresAt: string | null; plan: PublicPlan }>;
  orders: Array<{
    id: string; orderNumber: string; orderType: string; totalPaise: number; status: string; createdAt: string; upiUri: string | null;
    plan: { name: string };
    payments: Array<{ id: string; utrOrReference: string; status: string; method: string }>;
    invoice: { id: string; invoiceNumber: string; subtotalPaise: number; discountPaise: number; gstPaise: number; totalPaise: number; issuedAt: string } | null;
  }>;
  licenses: Array<{ id: string; licenseNumber: string; installationId: string; status: string; issuedAt: string; expiresAt: string; licenseKey: string; plan: { name: string } }>;
  transfers: Array<{ id: string; oldInstallationId: string; newInstallationId: string; policy: string; status: string; createdAt: string }>;
  paymentInfo: { upiVpa: string; upiPayeeName: string; bankName: string; accountName: string; accountNumber: string; ifscCode: string; paymentNote: string; whatsappSupportNumber: string } | null;
}

export function CustomerPortal({
  theme,
  onToggleTheme,
  onLogout,
  onOpenDashboard,
}: {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onLogout: () => void;
  onOpenDashboard: () => Promise<void>;
}) {
  const [data, setData] = useState<CustomerOverview | null>(null);
  const [plans, setPlans] = useState<PublicPlan[]>([]);
  const [message, setMessage] = useState('');
  const [tone, setTone] = useState<'info' | 'danger'>('info');
  const [installIdInput, setInstallIdInput] = useState(() => getStoredInstallationId());
  const [payOrder, setPayOrder] = useState<CustomerOverview['orders'][number] | null>(null);
  const [payMethod, setPayMethod] = useState('upi');
  const [utrInput, setUtrInput] = useState('');
  const [payPayerUpi, setPayPayerUpi] = useState('');
  const [payInstallId, setPayInstallId] = useState('');
  const [upiQrDataUrl, setUpiQrDataUrl] = useState('');
  const [invoiceView, setInvoiceView] = useState<CustomerOverview['orders'][number] | null>(null);
  const [showTransfer, setShowTransfer] = useState(false);
  const [showUpgrade, setShowUpgrade] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [submittingInstallId, setSubmittingInstallId] = useState(false);

  const load = useCallback(() => {
    Promise.all([
      apiGet<CustomerOverview>('/api/v1/customer/overview'),
      apiGet<{ plans: PublicPlan[] }>('/api/v1/public/plans'),
    ])
      .then(([ov, pl]) => {
        setData(ov);
        setPlans(pl.plans || []);
      })
      .catch((e: Error) => {
        setTone('danger');
        setMessage(e.message);
      });
  }, []);

  useEffect(() => { load(); }, [load]);

  const activeSubStatus = data?.subscriptions[0]?.status;
  const activeSubInstallId = data?.subscriptions[0]?.pendingInstallId ?? '';
  const paymentInfo = data?.paymentInfo;

  const modalOpen = Boolean(payOrder || showTransfer || showUpgrade || showProfile);

  useEffect(() => {
    if (modalOpen) return;
    if (activeSubStatus !== 'pending_payment' && activeSubStatus !== 'awaiting_installation_id') return;
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    const timer = window.setInterval(load, 10_000);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.clearInterval(timer);
    };
  }, [activeSubStatus, modalOpen, load]);

  function openPayOrder(order: CustomerOverview['orders'][number]) {
    setPayMethod('upi');
    setUtrInput('');
    setPayPayerUpi('');
    setPayInstallId(activeSubInstallId || getStoredInstallationId() || '');
    setPayOrder(order);
  }

  useEffect(() => {
    if (!payOrder || !paymentInfo) {
      setUpiQrDataUrl('');
      return;
    }
    const upiPayload = payOrder.upiUri
      || `upi://pay?pa=${encodeURIComponent(paymentInfo.upiVpa)}&pn=${encodeURIComponent(paymentInfo.upiPayeeName)}&am=${(payOrder.totalPaise / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(`Order ${payOrder.orderNumber}`)}`;
    let cancelled = false;
    void QRCode.toDataURL(upiPayload, { width: 220, margin: 2 })
      .then((url) => { if (!cancelled) setUpiQrDataUrl(url); })
      .catch(() => { if (!cancelled) setUpiQrDataUrl(''); });
    return () => { cancelled = true; };
  }, [payOrder, paymentInfo]);

  async function submitInstallId(subId: string, e: React.FormEvent) {
    e.preventDefault();
    if (submittingInstallId) return;
    setSubmittingInstallId(true);
    try {
      const normalized = installIdInput.trim().toUpperCase();
      saveStoredInstallationId(normalized);
      const res = await writeApi<{ issuedLicense?: { licenseNumber: string } | null; message?: string }>(
        `/api/v1/customer/subscriptions/${subId}/installation-id`,
        { installationId: normalized },
      );
      setInstallIdInput('');
      setTone('info');
      setMessage(res.issuedLicense ? `License ${res.issuedLicense.licenseNumber} issued and sent to WhatsApp!` : (res.message || 'Installation ID saved.'));
      load();
    } catch (err) {
      setTone('danger');
      setMessage(err instanceof Error ? err.message : 'Could not submit Installation ID.');
      load();
    } finally {
      setSubmittingInstallId(false);
    }
  }

  async function submitUtr(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!payOrder) return;
    const installId = payInstallId.trim().toUpperCase();
    if (installId) saveStoredInstallationId(installId);
    try {
      await writeApi(`/api/v1/customer/orders/${payOrder.id}/submit-utr`, {
        method: payMethod,
        utrOrReference: utrInput,
        payerUpiId: payPayerUpi || undefined,
        installationId: installId || undefined,
      });
      setPayOrder(null);
      setTone('info');
      setMessage('UTR submitted! Our billing team will confirm it shortly and notify you on WhatsApp.');
      load();
    } catch (err) {
      setTone('danger');
      setMessage(err instanceof Error ? err.message : 'Could not submit UTR.');
    }
  }

  async function submitTransfer(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      await writeApi('/api/v1/customer/licenses/transfer-request', {
        deactivationCode: f.get('deactivationCode'),
        newInstallationId: f.get('newInstallationId'),
        policy: 'keep_expiry',
        reason: f.get('reason') || undefined,
      });
      setShowTransfer(false);
      setTone('info');
      setMessage('Transfer request submitted. You will receive your replacement key on WhatsApp once approved.');
      load();
    } catch (err) {
      setTone('danger');
      setMessage(err instanceof Error ? err.message : 'Transfer request failed.');
    }
  }

  async function createOrderForPlan(planId: string, orderType: 'new' | 'renewal' | 'upgrade' | 'downgrade') {
    try {
      const sub = data?.subscriptions[0];
      const res = sub
        ? await writeApi<{ data: CustomerOverview['orders'][number] }>(`/api/v1/customer/subscriptions/${sub.id}/renew`, { planId, orderType }, crypto.randomUUID())
        : await writeApi<{ data: CustomerOverview['orders'][number] }>('/api/v1/public/orders', { planId, orderType: 'new' }, crypto.randomUUID());
      setShowUpgrade(false);
      setTone('info');
      setMessage(`Order ${res.data.orderNumber} created. Pay via UPI and submit your UTR.`);
      load();
    } catch (err) {
      setTone('danger');
      setMessage(err instanceof Error ? err.message : 'Order failed.');
    }
  }

  async function saveProfile(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      await writeApi('/api/v1/customer/profile', {
        name: f.get('name'),
        companyOrSchoolName: f.get('companyOrSchoolName'),
        whatsappNumber: f.get('whatsappNumber'),
        gstin: f.get('gstin'),
        billingAddress: f.get('billingAddress'),
      }, undefined, 'PATCH');
      setShowProfile(false);
      setTone('info');
      setMessage('Profile updated.');
      load();
    } catch (err) {
      setTone('danger');
      setMessage(err instanceof Error ? err.message : 'Update failed.');
    }
  }

  async function openSchoolDashboard() {
    setLaunching(true);
    try {
      const res = await writeApi<{ csrfToken?: string }>('/api/v1/customer/school/launch', {});
      if (res.csrfToken) setCsrfToken(res.csrfToken);
      await onOpenDashboard();
    } catch (err) {
      setTone('danger');
      setMessage(err instanceof Error ? err.message : 'Could not open School Dashboard.');
    } finally {
      setLaunching(false);
    }
  }

  if (!data) return <div className="boot">Loading Customer Dashboard…</div>;

  const activeSub = data.subscriptions[0];
  const activeLicense = data.licenses.find((l) => l.status === 'active') ?? data.licenses[0];
  const supportUrl = data.paymentInfo?.whatsappSupportNumber
    ? `https://wa.me/${data.paymentInfo.whatsappSupportNumber.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(`Hi Akai Support, this is ${data.customer.companyOrSchoolName} (${data.customer.whatsappNumber}).`)}`
    : '#';

  return (
    <div className="portal-shell">
      <header className="portal-header no-print">
        <div className="d-flex align-items-center gap-2 fw-bold fs-5">
          <span className="brand-mark">a</span>
          <span>akai<span className="brand-dot">.</span> <small className="text-secondary fw-normal fs-6">Customer Portal</small></span>
        </div>
        <div className="d-flex align-items-center gap-2 flex-wrap">
          <a href={supportUrl} target="_blank" rel="noreferrer" className="btn btn-sm btn-outline-success">
            <i className="bi bi-whatsapp me-1" /> Support
          </a>
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setShowProfile(true)}>Profile</button>
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onToggleTheme}>
            <i className={`bi ${theme === 'light' ? 'bi-moon-stars' : 'bi-sun'}`} />
          </button>
          <button type="button" className="btn btn-sm btn-light" onClick={onLogout}>Sign out</button>
        </div>
      </header>

      <main className="portal-main">
        {message && <div className={`alert alert-${tone} no-print`}>{message}</div>}

        <div className="d-flex justify-content-between align-items-end flex-wrap gap-3 mb-4 no-print">
          <div>
            <div className="eyebrow">CUSTOMER ACCOUNT · {data.customer.whatsappNumber}</div>
            <h1 className="h3 fw-bold mb-0">{data.customer.companyOrSchoolName}</h1>
          </div>
          <div className="d-flex gap-2 flex-wrap">
            <button type="button" className="btn btn-outline-primary btn-sm" onClick={() => setShowTransfer(true)}>Request Transfer</button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowUpgrade(true)}>
              {activeSub ? 'Renew / Change Plan' : 'Buy Subscription'}
            </button>
          </div>
        </div>

        <div className="grid-2 mb-4 no-print">
          <section className="card-panel panel p-4">
            <div className="d-flex justify-content-between align-items-center mb-2">
              <h2 className="h6 fw-bold mb-0">Current Subscription</h2>
              <span className="badge text-bg-primary text-capitalize">{activeSub ? activeSub.status.replace(/_/g, ' ') : 'None'}</span>
            </div>
            {activeSub ? (
              <>
                <div className="fs-4 fw-bold">{activeSub.plan.name}</div>
                <div className="small text-secondary mb-3">
                  {activeSub.expiresAt ? `Valid until ${activeSub.expiresAt.slice(0, 10)}` : 'Pending activation'}
                  {activeSub.pendingInstallId && ` · Bound ID: ${activeSub.pendingInstallId}`}
                  {!activeLicense && (
                    <div className="mt-1">Steps: 1. Pay UPI &amp; submit UTR → 2. Admin approves → 3. License key appears automatically.</div>
                  )}
                </div>
                {(activeSub.status === 'awaiting_installation_id' || activeSub.status === 'pending_payment') && (
                  <>
                    {activeSub.pendingInstallId && activeSub.status === 'pending_payment' && (
                      <div className="small text-success mb-2">
                        Installation ID <span className="mono fw-semibold">{activeSub.pendingInstallId}</span> is saved — your key will issue automatically once payment is confirmed.
                      </div>
                    )}
                    <form className="d-flex gap-2 flex-wrap" onSubmit={(e) => void submitInstallId(activeSub.id, e)}>
                      <input className="form-control form-control-sm mono flex-grow-1" style={{ minWidth: 180 }} placeholder="AKAI-INST-XXXX-XXXX-XXXX" value={installIdInput} onChange={(e) => setInstallIdInput(e.target.value.toUpperCase())} required />
                      <button type="button" className="btn btn-sm btn-outline-secondary" disabled={submittingInstallId} onClick={() => setInstallIdInput(generateInstallationId())}>Generate ID</button>
                      <button className="btn btn-sm btn-primary" disabled={submittingInstallId}>
                        {submittingInstallId ? 'Submitting…' : activeSub.pendingInstallId ? 'Update ID' : 'Submit ID'}
                      </button>
                    </form>
                  </>
                )}
              </>
            ) : (
              <p className="small text-secondary mb-0">Choose a subscription plan to get started.</p>
            )}
          </section>

          <section className="card-panel panel p-4">
            <div className="d-flex justify-content-between align-items-center mb-2">
              <h2 className="h6 fw-bold mb-0">Active License Key</h2>
              {activeLicense && <span className="badge text-bg-success">{activeLicense.status}</span>}
            </div>
            {activeLicense ? (
              <>
                <div className="small mb-2">
                  <b>{activeLicense.licenseNumber}</b> · <span className="mono">{activeLicense.installationId}</span> · Expires {activeLicense.expiresAt.slice(0, 10)}
                </div>
                <div className="key-vault mb-2">{activeLicense.licenseKey}</div>
                <div className="d-flex gap-2 flex-wrap">
                  {activeLicense.status === 'active' && (
                    <button type="button" className="btn btn-sm btn-primary" disabled={launching} onClick={() => void openSchoolDashboard()}>
                      <i className="bi bi-speedometer2 me-1" /> {launching ? 'Opening…' : 'Open School Dashboard'}
                    </button>
                  )}
                  <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => void navigator.clipboard.writeText(activeLicense.licenseKey).then(() => setMessage('License key copied!'))}>
                    <i className="bi bi-clipboard me-1" /> Copy License Key
                  </button>
                </div>
              </>
            ) : (
              <p className="small text-secondary mb-0">Your ECDSA P-256 signed license key will appear here and on WhatsApp once activated.</p>
            )}
          </section>
        </div>

        <section className="panel p-4 mb-4 no-print">
          <h2 className="h6 fw-bold mb-3">Orders, UPI Payments &amp; Invoices</h2>
          <div className="table-responsive">
            <table className="table align-middle">
              <thead><tr><th>Order</th><th>Plan</th><th>Total</th><th>Status</th><th>UTR / Payment</th><th>Action</th></tr></thead>
              <tbody>
                {data.orders.map((o) => (
                  <tr key={o.id}>
                    <td className="mono fw-bold">{o.orderNumber}<div className="small text-secondary fw-normal">{o.createdAt.slice(0, 10)}</div></td>
                    <td>{o.plan.name} <small className="text-secondary">({o.orderType})</small></td>
                    <td className="fw-bold">{formatPaise(o.totalPaise)}</td>
                    <td><span className={`badge ${o.status === 'paid' ? 'text-bg-success' : 'text-bg-warning'}`}>{o.status.replace(/_/g, ' ')}</span></td>
                    <td className="mono small">{o.payments[0] ? `${o.payments[0].utrOrReference} (${o.payments[0].status})` : 'Not submitted'}</td>
                    <td>
                      {o.status === 'payment_pending' && (
                        <button type="button" className="btn btn-sm btn-primary" onClick={() => openPayOrder(o)}>Pay via UPI / Submit UTR</button>
                      )}
                      {o.invoice && (
                        <button type="button" className="btn btn-sm btn-outline-secondary ms-1" onClick={() => setInvoiceView(o)}>Invoice</button>
                      )}
                    </td>
                  </tr>
                ))}
                {!data.orders.length && <tr><td colSpan={6} className="text-center text-secondary py-3">No orders yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        {invoiceView?.invoice && (
          <section className="panel p-4 mb-4">
            <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
              <div>
                <h2 className="h5 fw-bold mb-0">Tax Invoice {invoiceView.invoice.invoiceNumber}</h2>
                <small className="text-secondary">Issued {invoiceView.invoice.issuedAt.slice(0, 10)} · Order {invoiceView.orderNumber}</small>
              </div>
              <div className="no-print d-flex gap-2">
                <button type="button" className="btn btn-sm btn-primary" onClick={() => window.print()}>Print / Save PDF</button>
                <button type="button" className="btn btn-sm btn-light" onClick={() => setInvoiceView(null)}>Close</button>
              </div>
            </div>
            <div className="small mb-3">
              <div><b>Billed To:</b> {data.customer.companyOrSchoolName} {data.customer.gstin ? `(GSTIN: ${data.customer.gstin})` : ''}</div>
              <div><b>Seller:</b> {data.paymentInfo?.upiPayeeName ?? 'Akai Software Solutions'}</div>
            </div>
            <table className="table table-sm">
              <tbody>
                <tr><td>{invoiceView.plan.name} (Subtotal)</td><td className="text-end">{formatPaise(invoiceView.invoice.subtotalPaise)}</td></tr>
                <tr><td>Discount</td><td className="text-end">-{formatPaise(invoiceView.invoice.discountPaise)}</td></tr>
                <tr><td>GST</td><td className="text-end">{formatPaise(invoiceView.invoice.gstPaise)}</td></tr>
                <tr className="fw-bold"><td>Total Paid</td><td className="text-end">{formatPaise(invoiceView.invoice.totalPaise)}</td></tr>
              </tbody>
            </table>
          </section>
        )}
      </main>

      {payOrder && data.paymentInfo && (
        <div className="modal-backdrop-custom no-print">
          <form className="form-dialog" onSubmit={(e) => void submitUtr(e)}>
            <div className="panel-heading">
              <div><h2>Pay Order {payOrder.orderNumber}</h2><p>Pay {formatPaise(payOrder.totalPaise)} to our official UPI ID below, then enter your UTR.</p></div>
              <button type="button" className="close-button" onClick={() => setPayOrder(null)}><i className="bi bi-x-lg" /></button>
            </div>
            <div className="upi-box mb-3">
              <div className="small text-secondary">Payee: <b>{data.paymentInfo.upiPayeeName}</b></div>
              {upiQrDataUrl && (
                <div className="bg-white text-dark rounded-3 p-3 my-2 text-center border">
                  <img src={upiQrDataUrl} alt={`UPI QR Code for ${data.paymentInfo.upiVpa}`} width={190} height={190} className="d-block mx-auto" />
                  <div className="mono small fw-semibold mt-1">UPI ID: {data.paymentInfo.upiVpa}</div>
                  <div className="text-muted" style={{ fontSize: 11 }}>Scan to pay {formatPaise(payOrder.totalPaise)} with any UPI app</div>
                </div>
              )}
              <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 my-1">
                <span className="mono fw-bold fs-6 text-break">{data.paymentInfo.upiVpa}</span>
                <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => void navigator.clipboard.writeText(data.paymentInfo!.upiVpa)}>Copy UPI ID</button>
              </div>
              {data.paymentInfo.bankName && (
                <div className="small text-secondary mt-1">Bank: {data.paymentInfo.bankName} · A/C {data.paymentInfo.accountNumber} · IFSC {data.paymentInfo.ifscCode}</div>
              )}
              <div className="d-flex gap-2 mt-2 flex-wrap">
                {payOrder.upiUri && <a href={payOrder.upiUri} className="btn btn-sm btn-primary">Open UPI App</a>}
                <a
                  href={`https://wa.me/${data.paymentInfo.whatsappSupportNumber.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(
                    [
                      'Hello Akai Billing,',
                      `Customer: ${data.customer.companyOrSchoolName} (${data.customer.user.name})`,
                      `Email: ${data.customer.user.email}`,
                      `WhatsApp: ${data.customer.whatsappNumber}`,
                      `Order: ${payOrder.orderNumber} (${payOrder.plan.name})`,
                      `Amount: ${formatPaise(payOrder.totalPaise)}`,
                      `Method: ${payMethod.toUpperCase()}`,
                      `UTR / Ref: ${utrInput.trim() || 'Pending'}`,
                      ...(payPayerUpi.trim() ? [`Payer UPI ID: ${payPayerUpi.trim()}`] : []),
                      `Installation ID: ${payInstallId.trim() || activeSub?.pendingInstallId || 'Not provided yet'}`,
                    ].join('\n'),
                  )}`}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-sm btn-outline-success"
                >
                  <i className="bi bi-whatsapp me-1" />Message on WhatsApp
                </a>
              </div>
            </div>
            <label className="form-label">Payment Method<select name="method" className="form-select" value={payMethod} onChange={(e) => setPayMethod(e.target.value)}><option value="upi">UPI</option><option value="qr">UPI QR</option><option value="bank_transfer">Bank Transfer (NEFT/IMPS)</option></select></label>
            <label className="form-label">UTR / Transaction Reference<input name="utrOrReference" className="form-control mono" placeholder="e.g. 431209876543" value={utrInput} onChange={(e) => setUtrInput(e.target.value)} required minLength={4} /></label>
            <label className="form-label">Your UPI ID (optional)<input name="payerUpiId" className="form-control mono" placeholder="yourname@okicici" value={payPayerUpi} onChange={(e) => setPayPayerUpi(e.target.value)} /></label>
            <div className="form-label">
              Installation ID (optional — auto-issues key on approval)
              <div className="d-flex gap-2 mt-1">
                <input name="installationId" className="form-control mono mt-0" placeholder="AKAI-INST-XXXX-XXXX-XXXX" value={payInstallId} onChange={(e) => setPayInstallId(e.target.value.toUpperCase())} />
                <button type="button" className="btn btn-sm btn-outline-secondary text-nowrap" onClick={() => setPayInstallId(generateInstallationId())}>Generate ID</button>
              </div>
            </div>
            <div className="dialog-actions">
              <button type="button" className="btn btn-light" onClick={() => setPayOrder(null)}>Cancel</button>
              <button className="btn btn-primary">Submit UTR for Verification</button>
            </div>
          </form>
        </div>
      )}

      {showTransfer && (
        <div className="modal-backdrop-custom no-print">
          <form className="form-dialog" onSubmit={(e) => void submitTransfer(e)}>
            <div className="panel-heading"><div><h2>Request License Transfer</h2><p>Submit your deactivation code and new Installation ID.</p></div><button type="button" className="close-button" onClick={() => setShowTransfer(false)}><i className="bi bi-x-lg" /></button></div>
            <label className="form-label">Deactivation Code (AKAI-DEACT-…)<textarea name="deactivationCode" className="form-control mono" rows={3} required /></label>
            <label className="form-label">New Installation ID<input name="newInstallationId" className="form-control mono" placeholder="AKAI-INST-XXXX-XXXX-XXXX" required /></label>
            <label className="form-label">Reason (optional)<input name="reason" className="form-control" /></label>
            <div className="dialog-actions"><button type="button" className="btn btn-light" onClick={() => setShowTransfer(false)}>Cancel</button><button className="btn btn-primary">Submit Request</button></div>
          </form>
        </div>
      )}

      {showUpgrade && (
        <div className="modal-backdrop-custom no-print">
          <div className="form-dialog">
            <div className="panel-heading"><div><h2>Select Plan to Renew or Switch</h2><p>Choose your next billing cycle.</p></div><button type="button" className="close-button" onClick={() => setShowUpgrade(false)}><i className="bi bi-x-lg" /></button></div>
            <div className="d-grid gap-2">
              {plans.map((p) => (
                <div key={p.id} className="d-flex justify-content-between align-items-center flex-wrap gap-2 border rounded p-3">
                  <div><b>{p.name}</b><div className="small text-secondary">{p.durationDays} days · {formatPaise(p.pricePaise)} + GST</div></div>
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => void createOrderForPlan(p.id, activeSub ? (p.id === activeSub.plan.id ? 'renewal' : 'upgrade') : 'new')}>Select</button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {showProfile && (
        <div className="modal-backdrop-custom no-print">
          <form className="form-dialog" onSubmit={(e) => void saveProfile(e)}>
            <div className="panel-heading"><div><h2>Edit Customer Profile</h2></div><button type="button" className="close-button" onClick={() => setShowProfile(false)}><i className="bi bi-x-lg" /></button></div>
            <label className="form-label">Contact Name<input name="name" className="form-control" defaultValue={data.customer.user.name} required /></label>
            <label className="form-label">Company / School Name<input name="companyOrSchoolName" className="form-control" defaultValue={data.customer.companyOrSchoolName} required /></label>
            <label className="form-label">WhatsApp Number<input name="whatsappNumber" className="form-control mono" defaultValue={data.customer.whatsappNumber} required /></label>
            <label className="form-label">GSTIN (optional)<input name="gstin" className="form-control mono" defaultValue={data.customer.gstin ?? ''} /></label>
            <label className="form-label">Billing Address / City (optional)<input name="billingAddress" className="form-control" defaultValue={data.customer.billingAddress ?? ''} /></label>
            <div className="dialog-actions"><button type="button" className="btn btn-light" onClick={() => setShowProfile(false)}>Cancel</button><button className="btn btn-primary">Save</button></div>
          </form>
        </div>
      )}
    </div>
  );
}
