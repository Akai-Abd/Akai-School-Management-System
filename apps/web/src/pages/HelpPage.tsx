export function HelpPage({ onNavigate }: { onNavigate: (section: string) => void }) {
  return (
    <section className="panel coming-soon">
      <i className="bi bi-compass" />
      <b>Getting started with Akai School</b>
      <p>1. Set up classes and sections under Academics before admitting students.</p>
      <p>2. Add students individually under Students, or upload a CSV under Import &amp; export.</p>
      <p>3. Mark daily section registers under Attendance, and track fee invoices and offline receipts under Fees.</p>
      <div className="action-pair mt-2">
        <button className="btn btn-primary" type="button" onClick={() => onNavigate('Academics')}>Open Academics</button>
        <button className="btn btn-light" type="button" onClick={() => onNavigate('Students')}>Open Students</button>
      </div>
    </section>
  );
}
