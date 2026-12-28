/**
 * Agent path: lets a Claude session act as copywriter without an API key.
 *   node src/creative/cli.mjs plan <brief.json> [count]              → prints the task, the menu and the schema
 *   node src/creative/cli.mjs render <brief.json> <copy.json> <dir>  → checks and draws that copy
 *   node src/creative/cli.mjs auto <brief.json> <dir> [count]        → full run with the configured writer
 * Output is always JSON. Exit code 1 when no ad survives.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createAds } from './index.mjs';
import { buildMenu } from './menu.mjs';
import { copyTask } from './writers.mjs';

const [cmd, briefFile, ...rest] = process.argv.slice(2);
const read = (f) => JSON.parse(readFileSync(f, 'utf8'));
const summary = (r, dir) => { writeFileSync(resolve(dir, 'ads.json'), JSON.stringify(r, null, 2)); console.log(JSON.stringify(r, null, 2)); process.exitCode = r.ads.length ? 0 : 1; };

if (cmd === 'plan' && briefFile) {
  const brief = read(briefFile); const task = copyTask(brief, buildMenu(brief), { count: Number(rest[0]) || 10, avoid: [] });
  console.log(JSON.stringify({ task: task.instructions, output: 'Write copy.json with this schema, then run: node src/creative/cli.mjs render <brief> <copy.json> <outDir>. Rejected ads are listed with reasons; fix copy.json and run it again.', schema: task.schema, brief_data: task.data }, null, 2));
} else if (cmd === 'render' && briefFile && rest.length >= 2) {
  const copy = read(rest[0]); const list = Array.isArray(copy) ? copy : copy.ads;
  if (!Array.isArray(list) || !list.length) throw new Error('copy.json must be {"ads":[...]}');
  summary(await createAds({ brief: read(briefFile), count: list.length, outDir: rest[1], copy: list }), rest[1]);
} else if (cmd === 'auto' && briefFile && rest.length) {
  summary(await createAds({ brief: read(briefFile), count: Number(rest[1]) || 10, outDir: rest[0] }), rest[0]);
} else { console.error('usage: cli.mjs plan <brief> [count] | render <brief> <copy.json> <outDir> | auto <brief> <outDir> [count]'); process.exitCode = 2; }
