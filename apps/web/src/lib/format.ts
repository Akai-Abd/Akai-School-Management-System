export function formatCurrency(amount: number | string, currency = 'INR'): string {
  const code = (currency || 'INR').trim().toUpperCase() || 'INR';
  const value = Number(amount || 0);
  try {
    return new Intl.NumberFormat(code === 'INR' ? 'en-IN' : 'en-US', {
      style: 'currency',
      currency: code,
      maximumFractionDigits: value % 1 === 0 ? 0 : 2,
    }).format(value);
  } catch {
    return `${code} ${value.toFixed(2)}`;
  }
}

export function formatPaise(paise: number, currency = 'INR'): string {
  return formatCurrency((paise || 0) / 100, currency);
}

const INSTALL_ID_STORAGE_KEY = 'akai_installation_id';
const INSTALL_ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function getStoredInstallationId(): string {
  try {
    return localStorage.getItem(INSTALL_ID_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveStoredInstallationId(id: string): void {
  try {
    if (id) localStorage.setItem(INSTALL_ID_STORAGE_KEY, id);
  } catch {
    // Ignore storage unavailability in private/non-browser environments.
  }
}

export function generateInstallationId(prefix = 'AKAI'): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, (b) => INSTALL_ID_ALPHABET[b % INSTALL_ID_ALPHABET.length]!);
  const id = `${prefix}-INST-${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8, 12).join('')}`;
  saveStoredInstallationId(id);
  return id;
}
