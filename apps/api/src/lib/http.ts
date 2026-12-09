/** Parse TRUSTED_PROXY_CIDRS as a hop count when numeric (e.g. "1") or a CIDR/IP list. */
export function parseTrustProxy(raw: string): boolean | number | string[] {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  return trimmed.split(',').map((item) => item.trim()).filter(Boolean);
}
