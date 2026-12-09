import type { PublicPage } from '../lib/routes';

const GUIDE_STEPS = [
  ['1. First-time setup', 'On an empty database, open Akai to run Set up your school (or use npm run setup:school via CLI). Setup permanently locks after creating the first school and School Admin.'],
  ['2. School profile (Settings)', 'Verify your school name, timezone (used for daily attendance dates), and 3-letter currency code.'],
  ['3. Classes & sections (Academics)', 'Create classes and sections before admitting students or uploading a student CSV.'],
  ['4. Students & bulk CSV (Students / Import & export)', 'Admit students individually, or download the CSV template under Import & export and fill in rows using its classId and sectionId columns.'],
  ['5. Daily attendance (Attendance)', 'Pick a section and date to mark present, absent, late, half-day, on leave, or excused registers in bulk.'],
  ['6. Fee invoices & offline receipts (Fees)', 'Create invoices and record offline payments (cash, cheque, demand draft, bank transfer, UPI, card POS). Payments allocate by due date; surplus is kept as student credit.'],
  ['7. Reports & registers (Reports / Modules)', 'Export school summaries from Reports, student CSVs from Import & export, and manage Staff, Library, Transport, Timetable, and other workspace registers.'],
] as const;

const ROLE_MATRIX = [
  {
    role: 'School Admin (school_admin)',
    view: 'Dashboard (with finance totals), students, classes & rosters, invoices, settings, and all workspace modules',
    manage: 'Update school settings, create classes/sections, admit students & CSV import, mark attendance, issue invoices & record payments, and edit/delete all workspace records',
  },
  {
    role: 'Teacher (teacher)',
    view: 'Dashboard (without finance totals), student directory, classes, section rosters, and general modules (Timetable, Exams, Homework, Library, Transport, Hostel, Messages, Website)',
    manage: 'Mark daily bulk attendance for section rosters',
  },
  {
    role: 'Accountant (accountant)',
    view: 'Dashboard (with finance totals), student directory, classes, fee invoices, Accounting, and general modules',
    manage: 'Issue fee invoices and record offline fee payments',
  },
  {
    role: 'Librarian (librarian)',
    view: 'Dashboard (without finance totals), student directory, classes, and general modules (including Library)',
    manage: 'Read-only across initial API endpoints',
  },
  {
    role: 'Driver / Parent / Student / Platform roles',
    view: 'Defined in the database role model (driver, parent, student, platform_admin, super_admin) for dedicated future portals',
    manage: 'Blocked from staff workspace API routes until dedicated portal views are enabled',
  },
] as const;

const FAQ_ITEMS = [
  {
    q: 'How do I get my first login credentials?',
    a: 'Akai has no hardcoded or default passwords. When the database has no schools or users yet, opening Akai automatically displays Set up your school so you can create the first school workspace and School Admin account.',
  },
  {
    q: 'What if I forgot my password?',
    a: 'Click Forgot password? on the sign-in form and enter your email. When SMTP is configured on the server, Akai emails a single-use link valid for 30 minutes. Completing a reset invalidates earlier links and existing sessions.',
  },
  {
    q: 'What are the password requirements?',
    a: 'Passwords must be 14 to 128 characters long and are hashed with Argon2id.',
  },
  {
    q: 'Why was I signed out automatically?',
    a: 'Sessions expire after 30 minutes of inactivity or 12 hours from sign-in. Sign in again to start a new session.',
  },
  {
    q: 'Can one account access multiple schools?',
    a: 'Yes. Users with active memberships in multiple schools can pick a school at sign-in and switch anytime from the sidebar school switcher.',
  },
  {
    q: 'Does Akai process online card or UPI payments?',
    a: 'No. Fee payments in Akai are staff-entered records for money collected offline (cash, cheque, demand draft, bank transfer, UPI, card POS) with Idempotency-Key protection.',
  },
  {
    q: 'Why did my student CSV import fail or skip rows?',
    a: 'Classes and sections must exist under Academics before downloading the CSV template under Import & export, headers and classId/sectionId values must match the template, and duplicate admission numbers are rejected without overwriting existing records.',
  },
  {
    q: 'Why do I see "You do not have permission for this action"?',
    a: 'Permissions are enforced on every API route by role: only school_admin can modify Settings, Academics, Students, or workspace modules; school_admin and accountant manage Fees; school_admin and teacher mark Attendance.',
  },
] as const;

export function LoginInfoPages({
  page,
  backLabel,
  onNavigate,
}: {
  page: Exclude<PublicPage, 'login'>;
  backLabel: string;
  onNavigate: (target: PublicPage) => void;
}) {
  return (
    <div className="login-card login-doc-card">
      <div className="login-doc-header">
        <div className="brand">
          <span className="brand-mark">a</span>
          <span>akai<span className="brand-dot">.</span></span>
        </div>
        <div className="login-doc-nav" role="tablist" aria-label="Help documentation">
          <button
            type="button"
            className={`btn btn-sm ${page === 'guide' ? 'btn-primary' : 'btn-light'}`}
            onClick={() => onNavigate('guide')}
          >
            User Guide &amp; Roles
          </button>
          <button
            type="button"
            className={`btn btn-sm ${page === 'faq' ? 'btn-primary' : 'btn-light'}`}
            onClick={() => onNavigate('faq')}
          >
            FAQ
          </button>
          <button type="button" className="btn btn-sm btn-light" onClick={() => onNavigate('login')}>
            <i className="bi bi-arrow-left me-1" />{backLabel}
          </button>
        </div>
      </div>

      {page === 'guide' ? (
        <div className="login-doc-body">
          <div className="eyebrow">DOCUMENTATION</div>
          <h1>User Guide &amp; Roles</h1>
          <p className="login-doc-lead">Step-by-step school workflow and role permissions in Akai.</p>

          <h2 className="login-doc-h2">School workflow</h2>
          <div className="login-doc-list">
            {GUIDE_STEPS.map(([title, desc]) => (
              <div key={title} className="workspace-note login-doc-item">
                <i className="bi bi-check2-circle" />
                <span><b>{title}:</b> {desc}</span>
              </div>
            ))}
          </div>

          <h2 className="login-doc-h2">Roles &amp; permissions</h2>
          <div className="table-responsive">
            <table className="table align-middle login-doc-table">
              <thead>
                <tr>
                  <th>ROLE</th>
                  <th>CAN VIEW</th>
                  <th>CAN MANAGE</th>
                </tr>
              </thead>
              <tbody>
                {ROLE_MATRIX.map((row) => (
                  <tr key={row.role}>
                    <td><b>{row.role}</b></td>
                    <td>{row.view}</td>
                    <td>{row.manage}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="login-doc-body">
          <div className="eyebrow">FREQUENTLY ASKED QUESTIONS</div>
          <h1>Akai FAQ</h1>
          <p className="login-doc-lead">Answers on first-time setup, password recovery, roles, and school records.</p>

          <div className="login-doc-list">
            {FAQ_ITEMS.map((item) => (
              <section key={item.q} className="login-faq-item">
                <h2>{item.q}</h2>
                <p>{item.a}</p>
              </section>
            ))}
          </div>
        </div>
      )}

      <div className="login-foot">Secure access for your school community</div>
    </div>
  );
}
