/**
 * Utilidades de formato en español (Argentina / Neutro) para tamaños, fechas y niveles de riesgo.
 */

export function formatBytes(bytes, decimals = 1) {
  const num = Number(bytes) || 0;
  if (num <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(num) / Math.log(k)));
  const val = num / Math.pow(k, i);
  const formatted = val.toLocaleString('es-AR', {
    minimumFractionDigits: i >= 2 ? decimals : 0,
    maximumFractionDigits: i >= 2 ? decimals : 0,
  });
  return `${formatted} ${sizes[i]}`;
}

export function formatDateTime(isoString) {
  if (!isoString) return 'Sin registro';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return 'Sin registro';
  return d.toLocaleDateString('es-AR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Formato oficial argentino para estado de optimizaciones:
 * Ejemplo: "01/11/2026 — 20:45" o "Nunca" si no hay registro.
 */
export function formatArgentineDate(isoString) {
  if (!isoString) return 'Nunca';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return 'Nunca';
  const pad = (n) => String(n).padStart(2, '0');
  const day = pad(d.getDate());
  const month = pad(d.getMonth() + 1);
  const year = d.getFullYear();
  const hours = pad(d.getHours());
  const minutes = pad(d.getMinutes());
  return `${day}/${month}/${year} — ${hours}:${minutes}`;
}

export function formatRelativeAge(isoString) {
  if (!isoString) return 'Desconocido';
  const ms = Date.now() - new Date(isoString).getTime();
  if (Number.isNaN(ms) || ms < 0) return 'Reciente';
  const days = Math.floor(ms / 86400000);
  if (days === 0) return 'Hoy';
  if (days === 1) return 'Ayer';
  if (days < 30) return `Hace ${days} días`;
  const months = Math.floor(days / 30);
  if (months < 12) return `Hace ${months} ${months === 1 ? 'mes' : 'meses'}`;
  const years = (days / 365).toFixed(1).replace('.', ',');
  return `Hace ${years} años`;
}

export function getOldestMonthsAmong(items = []) {
  if (!items.length) return 0;
  let maxAgeMs = 0;
  const now = Date.now();
  for (const item of items) {
    if (!item.lastUsed) continue;
    const diff = now - new Date(item.lastUsed).getTime();
    if (diff > maxAgeMs) maxAgeMs = diff;
  }
  return Math.max(1, Math.round(maxAgeMs / (30 * 86400000)));
}

export function getRiskBadgeStyle(risk) {
  switch (risk) {
    case 'Seguro':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
    case 'Peligroso':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/40';
    case 'Precaución':
    default:
      return 'bg-amber-500/15 text-amber-300 border-amber-500/35';
  }
}

export function getImpactBadgeStyle(impact) {
  switch (impact) {
    case 'Alto':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/40';
    case 'Medio':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/35';
    case 'Bajo':
    default:
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
  }
}
