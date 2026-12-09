import { useEffect, useState } from 'react';
import { calculateOrderTotals } from '@akai/contracts';
import { getCsrfToken, setCsrfToken } from '../lib/api';
import { formatPaise } from '../lib/format';
import type { PublicPlan } from '../types';
import type { PublicPage } from '../lib/routes';

export function PublicSite({
  theme,
  onToggleTheme,
  initialMode,
  onNavigatePage,
  onAuthSuccess,
}: {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  initialMode: 'landing' | 'register';
  onNavigatePage: (page: PublicPage) => void;
  onAuthSuccess: () => void;
}) {
  const [plans, setPlans] = useState<PublicPlan[]>([]);
  const [paymentInfo, setPaymentInfo] = useState<{ upiVpa: string; upiPayeeName: string; whatsappSupportNumber: string; paymentNote: string } | null>(null);
  const [cycleFilter, setCycleFilter] = useState<'all' | 'monthly' | 'half_yearly' | 'yearly'>('all');
  const [couponCode, setCouponCode] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; discountType: 'percent' | 'flat'; discountValue: number } | null>(null);
  const [couponMsg, setCouponMsg] = useState('');

  const [authModal, setAuthModal] = useState<'register' | null>(initialMode === 'register' ? 'register' : null);
  const [selectedPlan, setSelectedPlan] = useState<PublicPlan | null>(null);
  const [regName, setRegName] = useState('');
  const [regCompany, setRegCompany] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regWhatsapp, setRegWhatsapp] = useState('');
  const [regBillingAddress, setRegBillingAddress] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regError, setRegError] = useState('');
  const [accountCreated, setAccountCreated] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch('/api/v1/public/plans', { credentials: 'include' })
      .then(async (r) => (r.ok ? r.json() : null))
      .then((res: { plans?: PublicPlan[]; paymentInfo?: typeof paymentInfo } | null) => {
        if (res?.plans) setPlans(res.plans);
        if (res?.paymentInfo) setPaymentInfo(res.paymentInfo);
      })
      .catch(() => undefined);
  }, []);

  const visiblePlans = plans.filter((p) => cycleFilter === 'all' || p.billingCycle === cycleFilter);

  async function validateCoupon() {
    setCouponMsg('');
    const targetPlan = visiblePlans[0] || plans[0];
    if (!targetPlan || !couponCode.trim()) return;
    try {
      const csrf = await getCsrfToken(true);
      const res = await fetch('/api/v1/public/coupons/validate', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ planId: targetPlan.id, code: couponCode.trim() }),
      });
      const data = (await res.json()) as { coupon?: typeof appliedCoupon; message?: string };
      if (!res.ok || !data.coupon) throw new Error(data.message || 'Invalid coupon.');
      setAppliedCoupon(data.coupon);
      setCouponMsg(`Coupon ${data.coupon.code} applied!`);
    } catch (e) {
      setAppliedCoupon(null);
      setCouponMsg(e instanceof Error ? e.message : 'Coupon could not be applied.');
    }
  }

  async function submitRegister(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setRegError('');
    try {
      let activeCsrf = await getCsrfToken(true);
      if (!accountCreated) {
        const regRes = await fetch('/api/v1/public/register', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': activeCsrf },
          body: JSON.stringify({
            name: regName,
            companyOrSchoolName: regCompany,
            email: regEmail,
            whatsappNumber: regWhatsapp,
            ...(regBillingAddress.trim() ? { billingAddress: regBillingAddress.trim() } : {}),
            password: regPassword,
          }),
        });
        const regData = (await regRes.json().catch(() => ({}))) as { csrfToken?: string; message?: string };
        if (!regRes.ok) throw new Error(regData.message || 'Registration failed.');
        if (regData.csrfToken) {
          activeCsrf = regData.csrfToken;
          setCsrfToken(regData.csrfToken);
        }
        setAccountCreated(true);
      }

      // If the user clicked a specific plan before registering, immediately create their order so they land in Customer Portal ready to pay via UPI!
      if (selectedPlan) {
        const orderRes = await fetch('/api/v1/public/orders', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': activeCsrf,
            'Idempotency-Key': crypto.randomUUID(),
          },
          body: JSON.stringify({
            planId: selectedPlan.id,
            ...(appliedCoupon ? { couponCode: appliedCoupon.code } : {}),
          }),
        });
        if (!orderRes.ok) {
          const ordErr = (await orderRes.json().catch(() => ({}))) as { message?: string };
          throw new Error(ordErr.message || 'Account created, but order creation failed.');
        }
      }
      onAuthSuccess();
    } catch (e) {
      setRegError(e instanceof Error ? e.message : 'Could not complete registration.');
    } finally {
      setBusy(false);
    }
  }

  const supportHref = paymentInfo?.whatsappSupportNumber
    ? `https://wa.me/${paymentInfo.whatsappSupportNumber.replace(/[^0-9]/g, '')}?text=${encodeURIComponent('Hi Akai Support, I have a question about plans and licensing.')}`
    : '#faq';

  return (
    <div className="pub-shell">
      <header className="pub-nav">
        <div className="pub-nav-inner">
          <div className="d-flex align-items-center gap-2 fw-bold fs-5">
            <span className="brand-mark">a</span>
            <span>akai<span className="brand-dot">.</span></span>
          </div>
          <nav className="pub-links">
            <a href="#features">Features</a>
            <a href="#pricing">Pricing</a>
            <a href="#testimonials">Testimonials</a>
            <a href="#faq">FAQ</a>
            <button type="button" className="link-btn" onClick={() => onNavigatePage('guide')}>Guide</button>
          </nav>
          <div className="d-flex align-items-center gap-2">
            <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onToggleTheme} aria-label="Toggle theme">
              <i className={`bi ${theme === 'light' ? 'bi-moon-stars' : 'bi-sun'}`} />
            </button>
            <button type="button" className="btn btn-sm btn-light" onClick={() => onNavigatePage('login')}>Sign in</button>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => { setSelectedPlan(null); setAuthModal('register'); }}>
              Get Started
            </button>
          </div>
        </div>
      </header>

      <main className="pub-container">
        <section className="hero-box">
          <div>
            <span className="badge rounded-pill text-bg-primary px-3 py-2">WhatsApp-Automated ECDSA P-256 Licensing</span>
            <h1>Purchase, Pay via UPI, and Activate Your Software on WhatsApp.</h1>
            <p className="text-secondary fs-6 mb-4">
              Built for schools and software teams across India. Select a plan, pay directly to our verified UPI address with zero gateway surcharge, reply with your Installation ID on WhatsApp, and receive a cryptographically signed license key in seconds.
            </p>
            <div className="d-flex gap-3 flex-wrap">
              <a href="#pricing" className="btn btn-primary px-4 py-2 fw-semibold">View Subscription Plans</a>
              <a href={supportHref} target="_blank" rel="noreferrer" className="btn btn-outline-success px-4 py-2 fw-semibold">
                <i className="bi bi-whatsapp me-2" />WhatsApp Support
              </a>
            </div>
          </div>
          <div className="hero-card">
            <div className="small text-uppercase fw-bold text-secondary mb-2">12-Step Automated Workflow</div>
            <ol className="small text-secondary ps-3 mb-0 d-grid gap-2">
              <li>Pick Monthly, 6-Month, or Yearly plan &amp; apply coupon</li>
              <li>Register with your WhatsApp number</li>
              <li>Pay directly via UPI QR / VPA &amp; submit UTR</li>
              <li>Receive instant WhatsApp payment confirmation</li>
              <li>Reply with your <span className="mono fw-semibold">AKAI-INST-XXXX-XXXX-XXXX</span></li>
              <li>Receive your signed ECDSA P-256 key on WhatsApp &amp; Portal</li>
            </ol>
          </div>
        </section>

        <section id="features" className="py-4">
          <h2 className="h4 fw-bold mb-3">Why Teams Choose Akai Licensing</h2>
          <div className="feature-grid">
            <div className="feature-tile">
              <i className="bi bi-shield-lock fs-4 text-primary" />
              <h3 className="h6 fw-bold mt-2">ECDSA P-256 + SHA-256 Keys</h3>
              <p className="small text-secondary mb-0">Private signing keys stay strictly on the server. Client apps verify keys offline with zero tampering risk.</p>
            </div>
            <div className="feature-tile">
              <i className="bi bi-whatsapp fs-4 text-success" />
              <h3 className="h6 fw-bold mt-2">WhatsApp Cloud Automation</h3>
              <p className="small text-secondary mb-0">Automatic order confirmations, Installation ID validation, key delivery, and 7/3/1-day expiry reminders.</p>
            </div>
            <div className="feature-tile">
              <i className="bi bi-qr-code-scan fs-4 text-primary" />
              <h3 className="h6 fw-bold mt-2">Direct UPI Payment &amp; GST Invoices</h3>
              <p className="small text-secondary mb-0">Zero gateway commission. Pay directly via any UPI app, submit your UTR, and download GST invoices.</p>
            </div>
            <div className="feature-tile">
              <i className="bi bi-arrow-left-right fs-4 text-primary" />
              <h3 className="h6 fw-bold mt-2">Verified License Transfers</h3>
              <p className="small text-secondary mb-0">Generate a deactivation proof to move licenses to new hardware while preserving or resetting validity.</p>
            </div>
          </div>
        </section>

        <section id="pricing" className="py-5">
          <div className="d-flex justify-content-between align-items-end flex-wrap gap-3">
            <div>
              <h2 className="h3 fw-bold mb-1">Subscription Plans</h2>
              <p className="text-secondary mb-0">Choose Monthly, 6-Month, or Yearly billing. GST calculated transparently.</p>
            </div>
            <div className="cycle-tabs" role="tablist">
              {([['all', 'All'], ['monthly', 'Monthly'], ['half_yearly', '6-Month'], ['yearly', 'Yearly']] as const).map(([key, label]) => (
                <button key={key} type="button" className={cycleFilter === key ? 'active' : ''} onClick={() => setCycleFilter(key)}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="d-flex gap-2 align-items-center mt-3 flex-wrap">
            <input className="form-control form-control-sm mono" style={{ width: 'min(220px, 100%)', flex: '1 1 160px' }} placeholder="Have a coupon code?" value={couponCode} onChange={(e) => setCouponCode(e.target.value.toUpperCase())} />
            <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => void validateCoupon()}>Apply Coupon</button>
            {couponMsg && <span className={`small ${appliedCoupon ? 'text-success' : 'text-danger'}`}>{couponMsg}</span>}
          </div>

          <div className="pricing-grid">
            {visiblePlans.map((plan, idx) => {
              const totals = calculateOrderTotals(plan.pricePaise, plan.gstRateBps, appliedCoupon);
              return (
                <div key={plan.id} className={`price-card ${idx === 1 ? 'featured' : ''}`}>
                  <div className="d-flex justify-content-between align-items-center">
                    <span className="fw-bold text-primary small text-uppercase">{plan.billingCycle.replace('_', ' ')}</span>
                    <span className="badge text-bg-light">{plan.durationDays} days</span>
                  </div>
                  <h3 className="h5 fw-bold mb-0">{plan.name}</h3>
                  <p className="small text-secondary mb-0">{plan.description}</p>
                  <div>
                    <span className="price-num">{formatPaise(totals.taxablePaise)}</span>
                    <span className="small text-secondary"> + {plan.gstRateBps / 100}% GST ({formatPaise(totals.totalPaise)} total)</span>
                  </div>
                  <ul className="small ps-3 mb-2 d-grid gap-1">
                    {(plan.features || []).map((feat) => <li key={feat}>{feat}</li>)}
                  </ul>
                  <button
                    type="button"
                    className="btn btn-primary mt-auto w-100 fw-semibold"
                    onClick={() => { setSelectedPlan(plan); setAuthModal('register'); }}
                  >
                    Subscribe Now
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        <section id="testimonials" className="py-4">
          <h2 className="h4 fw-bold mb-3">Trusted by Modern Institutions</h2>
          <div className="feature-grid">
            <div className="feature-tile">
              <p className="small mb-2">“We paid via UPI and got our signed school license right on WhatsApp within minutes of confirmation.”</p>
              <div className="small fw-bold">— Principal, Vidya Bharati Public School</div>
            </div>
            <div className="feature-tile">
              <p className="small mb-2">“When we upgraded our office server, the deactivation code transfer moved our remaining days seamlessly.”</p>
              <div className="small fw-bold">— IT Admin, Horizon Academy</div>
            </div>
          </div>
        </section>

        <section id="faq" className="py-4">
          <h2 className="h4 fw-bold mb-3">Frequently Asked Questions</h2>
          <div className="feature-grid">
            <div className="feature-tile">
              <b className="small">How do I receive my license key?</b>
              <p className="small text-secondary mb-0 mt-1">Once your UPI UTR is verified by our billing desk, reply with your Installation ID on WhatsApp (or enter it in your Customer Dashboard) to receive your signed key automatically.</p>
            </div>
            <div className="feature-tile">
              <b className="small">Can I transfer my license to another machine?</b>
              <p className="small text-secondary mb-0 mt-1">Yes. Generate a deactivation proof in your app and submit it via WhatsApp or your Customer Dashboard with your new Installation ID.</p>
            </div>
          </div>
        </section>
      </main>

      {authModal === 'register' && (
        <div className="modal-backdrop-custom">
          <form className="form-dialog" onSubmit={(e) => void submitRegister(e)}>
            <div className="panel-heading">
              <div>
                <h2>{selectedPlan ? `Subscribe: ${selectedPlan.name}` : 'Create Customer Account'}</h2>
                <p>Enter your WhatsApp number to receive payment confirmation and license delivery.</p>
              </div>
              <button type="button" className="close-button" onClick={() => setAuthModal(null)} aria-label="Close">
                <i className="bi bi-x-lg" />
              </button>
            </div>
            {regError && <div className="alert alert-danger mb-3">{regError}</div>}
            <label className="form-label">Full name<input className="form-control" required minLength={2} value={regName} onChange={(e) => setRegName(e.target.value)} /></label>
            <label className="form-label">School / Organization name<input className="form-control" required minLength={2} value={regCompany} onChange={(e) => setRegCompany(e.target.value)} /></label>
            <div className="form-row">
              <label className="form-label">Email<input className="form-control" type="email" required value={regEmail} onChange={(e) => setRegEmail(e.target.value)} /></label>
              <label className="form-label">WhatsApp number<input className="form-control mono" placeholder="+919876543210" required value={regWhatsapp} onChange={(e) => setRegWhatsapp(e.target.value)} /></label>
            </div>
            <label className="form-label">City / Billing Address (optional)<input className="form-control" placeholder="e.g. Pune, Maharashtra" value={regBillingAddress} onChange={(e) => setRegBillingAddress(e.target.value)} /></label>
            <label className="form-label">Password (8+ characters)<input className="form-control" type="password" required minLength={8} value={regPassword} onChange={(e) => setRegPassword(e.target.value)} /></label>
            <div className="dialog-actions">
              <button type="button" className="btn btn-light" onClick={() => onNavigatePage('login')}>Already registered? Sign in</button>
              <button className="btn btn-primary" disabled={busy}>{busy ? 'Creating…' : selectedPlan ? 'Create Account & Order' : 'Register'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
