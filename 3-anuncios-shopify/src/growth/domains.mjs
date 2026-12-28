import { db } from '../core/db.mjs';

// Sufijos de dos partes habituales (co.uk, com.au, org.nz). No es la lista pública entera: basta para tiendas que venden en EE. UU.
const SECOND = /^(co|com|net|org|gov|edu|ac|or|ne|go|gob|ltd|plc|me|nom|firm|gen|ind)$/;
/** Dominio que alguien registró: `shop.brand.com` y `brand.com` son la misma tienda; dos `co.uk` distintos, no. */
export function rootDomain(host) {
  const p = String(host || '').toLowerCase().replace(/\.$/, '').split('.');
  const three = p.length > 2 && ((p.at(-1).length === 2 && SECOND.test(p.at(-2))) || /^(myshopify|shopifypreview)$/.test(p.at(-2)));
  return p.slice(three ? -3 : -2).join('.');
}
/** Los nombres de una tienda: su dominio y, si lo sabemos, su dirección `*.myshopify.com`. */
export const namesOf = (p) => [...new Set([p.store_domain, p.signal?.shop].filter(Boolean).map(rootDomain))];

const under = (col) => `(${col}=? OR ${col} LIKE '%.'||?)`;
const any = (names, sql) => names.some((n) => sql(n));
/** Pidió la baja (o rebotó) con cualquier subdominio o dirección de la tienda. */
export const storeSuppressed = (p) => any(namesOf(p), (n) => db().prepare(`SELECT 1 FROM suppressions WHERE ${under('value')} OR value LIKE '%@'||? OR value LIKE '%@%.'||?`).get(n, n, n, n));
/** Pedidos de esa tienda, hechos con cualquiera de sus direcciones; también la que leyó la investigación al producir. */
export const storeOrders = (p, where = '1') => any(namesOf(p), (n) => db().prepare(`SELECT 1 FROM customers c JOIN orders o ON o.customer_id=c.id
  WHERE (${under('c.store_domain')} OR ${under("COALESCE(json_extract(o.result_json,'$.store.domain'),'')")}) AND (o.external_ref IS NULL OR o.external_ref NOT GLOB 'prospect:*') AND ${where}`).get(n, n, n, n));
/** Otra ficha de la misma tienda a la que ya se escribió. */
export const twinContacted = (p) => any(namesOf(p), (n) => db().prepare(`SELECT 1 FROM prospects WHERE id<>? AND touches>0
  AND (${under('store_domain')} OR json_extract(signal_json,'$.shop')=?)`).get(p.id, n, n, n));
