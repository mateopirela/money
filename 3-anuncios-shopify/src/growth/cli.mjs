import { findProspects, qualify, getProspect, queueSample } from './prospects.mjs';
import { refreshReport } from './reports.mjs';
import { preview } from './policy.mjs';
import { resume } from './rules.mjs';
import { markOutcome, checkInbox, inboxSeen } from './inbox.mjs';
import { payoutsOwed, recordPayout, blockPartner } from './partners.mjs';
import { growthStatus } from './index.mjs';
import { NICHES } from './niches.mjs';

const HELP = `node src/growth/cli.mjs <command>
  status                               funnel by channel, switches and spend
  find <niche> [--qualify N]           search ads for stores; N stores go through the full check (no contact)
  preview <prospectId>                 the exact message and the policy verdict; sends nothing
  sample <prospectId>                  queue the sample of a qualified store (sends nothing)
  report <niche>                       refresh one /ideas report now
  mark <prospectId|email> <reply|optout|bounce|complaint>
  inbox                                read the mailbox now (needs OUTREACH_IMAP_URL)
  inbox-ok                             declare that replies were read another way (valid 24 h)
  resume                               lift an automatic stop
  payouts | paid <partnerId> <cents> <reference> | block <partnerId>
niches: ${NICHES.map((n) => n.slug).join(', ')}`;
const [cmd, a, b, c] = process.argv.slice(2), show = (x) => console.log(typeof x === 'string' ? x : JSON.stringify(x, null, 2));
const run = {
  status: () => show(growthStatus()),
  async find() {
    const found = await findProspects(a);
    show(found);
    const n = b === '--qualify' ? Number(c) || 1 : 0;
    for (const p of found.filter((x) => !x.reason).slice(0, n)) show(await qualify(p.id));
  },
  preview() {
    const r = preview(a);
    if (!r) return show('No such prospect.');
    show(`From: ${r.from}\nTo: ${r.to}\nSubject: ${r.message?.subject ?? '(no message: the store is not qualified)'}\n${Object.entries(r.headers).map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${r.message?.text ?? ''}\n\n=== ${r.verdict.ok ? 'WOULD BE SENT' : 'WOULD NOT BE SENT'} ===${r.verdict.why.map((w) => `\n- ${w}`).join('')}`);
  },
  sample() { if (getProspect(a)?.stage !== 'qualified') return show('Only a qualified store gets a sample.'); queueSample(a); show('Queued.'); },
  report: async () => { const r = await refreshReport(a); show({ sample: r.sample, advertisers: r.advertisers, collected: r.collected, published: r.enough }); },
  mark: () => show(markOutcome(a, b) ? 'Marked.' : 'Nothing to change.'),
  inbox: async () => show(await checkInbox()),
  'inbox-ok': () => { inboxSeen(); show('Replies marked as read for 24 h.'); },
  resume: () => { resume(); show('Resumed. Counters start from zero.'); },
  block: () => show(blockPartner(a) ? 'Blocked: its link no longer earns.' : 'No such partner.'),
  payouts: () => show(payoutsOwed()),
  paid: () => { recordPayout(a, Number(b), c); show('Recorded.'); },
};
if (!run[cmd]) { show(HELP); process.exitCode = cmd ? 1 : 0; } else await run[cmd]();
