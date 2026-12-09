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
