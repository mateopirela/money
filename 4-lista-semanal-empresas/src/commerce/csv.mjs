const COLS = ['company', 'site', 'role', 'url', 'location', 'remote', 'score', 'why', 'angle', 'lookFor', 'tools', 'reasons', 'relatedOpenRoles', 'openRoles', 'publishedAt'];
// Una celda que empieza así se ejecuta como fórmula en Excel o Sheets, también tras espacios: apóstrofo delante.
const cell = (v) => {
  let s = Array.isArray(v) ? v.join('; ') : String(v ?? '');
  if (typeof v !== 'number' && /^[=+\-@\t\r\n]|^\s+[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\r\n\t]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
export const toCsv = (issue) => [COLS, ...(issue?.items ?? []).map((r) => COLS.map((c) => r[c]))].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
