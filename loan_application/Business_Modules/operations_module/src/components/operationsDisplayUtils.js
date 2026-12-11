function parseTenureMonths(value) {
  if (value === null || value === undefined) return null;

  const text = String(value).trim();
  if (!text) return null;

  const match = text
    .replace(/,/g, '')
    .match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*(?:months?|mos?)?$/i);
  if (!match) return null;

  const number = Number(match[1]);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

export function formatTenureMonths(value) {
  const number = parseTenureMonths(value);
  if (number === null) return '—';

  const formatted = number.toLocaleString('en-IN', {
    maximumFractionDigits: 6,
  });
  return `${formatted} ${number === 1 ? 'Month' : 'Months'}`;
}
