export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const money = (n) => `$${Number.isInteger(Number(n)) ? Number(n) : Number(n).toFixed(2)}`;
export const storeLabel = (o) => { try { return new URL(o.store_url).hostname.replace(/^www\./, ''); } catch { return 'your store'; } };
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
