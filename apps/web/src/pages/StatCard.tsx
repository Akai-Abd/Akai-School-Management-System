export function StatCard({ icon, label, value, foot, tone }: { icon: string; label: string; value: string; foot: string; tone: string }) {
  return (
    <section className="stat-card">
      <div className={`stat-icon ${tone}`}><i className={`bi ${icon}`} /></div>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      <div className="stat-foot">{foot}</div>
      <div className="stat-line" />
    </section>
  );
}
