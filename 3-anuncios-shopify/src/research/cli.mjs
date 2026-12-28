import { writeFileSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { researchStore } from './index.mjs';

const { values: o, positionals: [url] } = parseArgs({ allowPositionals: true, options: {
  out: { type: 'string' }, product: { type: 'string' }, csv: { type: 'string' }, competitor: { type: 'string', multiple: true }, customer: { type: 'string', default: 'internal-cli' } } });
if (!url) { console.error('Usage: node src/research/cli.mjs <store url> [--product url] [--csv file] [--competitor domain]... [--out file]'); process.exit(2); }
try {
  const brief = await researchStore({ storeUrl: url, productUrl: o.product, competitors: o.competitor, customerId: o.customer, reviewsCsv: o.csv && readFileSync(o.csv, 'utf8') });
  const json = JSON.stringify(brief, null, 2);
  if (o.out) { writeFileSync(o.out, json); console.error(`${brief.product.title}: ${brief.reviews.length} reviews, ${brief.objections.length} objections, ${brief.competitorAds.length} competitor ads, $${brief.costUsd} -> ${o.out}`); } else console.log(json);
} catch (e) { console.error(JSON.stringify({ error: e.code || 'unexpected', permanent: !!e.permanent, message: e.message })); process.exit(1); }
