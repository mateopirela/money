// Informe de muestra. Tiendas inventadas en dominios .example, que nadie puede registrar.
const at = '2026-01-05T09:00:00.000Z';
const ch = (n, domain, kind, severity, title, extra = {}) => ({ id: `s${n}`, domain, kind, severity, at, title, url: '', evidence: '', ...extra });
const A = 'tidewater-kettle.example'; const B = 'oddfellow-pour.example';

export const SAMPLE_REPORT = {
  customerId: 'sample', storeDomain: 'your-store.example', week: '2026-01-05', baseline: false, quiet: false,
  headline: 'Tidewater Kettle cut its best-known kettle by 20%',
  own: { stats: { products: 40, medianPrice: 45, metaAds: null, googleAds: null, trustScore: 4.4, reviewCount: 212 } },
  rivals: [
    {
      domain: A, name: 'Tidewater Kettle', isFirst: false,
      changes: [
        ch(1, A, 'price_drop', 2, 'Harbor Gooseneck Kettle dropped 20% to $76', { before: 95, after: 76, pct: -20, evidence: 'Was $95, now $76.' }),
        ch(2, A, 'new_product', 2, 'New product: Harbor Travel Dripper', { after: 34, evidence: 'Listed at $34.' }),
        ch(3, A, 'long_running_ad', 2, 'Meta ad running for 99 days: "Boils in 3 minutes. Pours like a pro."', { evidence: "Live since September 28, 2025. Brands tend to switch off ads that lose money, so this one is probably working. It's a signal, not proof." }),
      ],
      stats: { products: 48, medianPrice: 42, metaAds: 12, googleAds: 7, trustScore: 4.1, reviewCount: 380 }, gaps: [],
    },
    {
      domain: B, name: 'Oddfellow Pour', isFirst: false,
      changes: [
        ch(4, B, 'out_of_stock', 2, 'Stoneware Server, 600 ml is sold out', { evidence: 'Listed at $48.' }),
        ch(5, B, 'review_complaint', 2, '2 new negative reviews about slow replies', { evidence: 'On Trustpilot: "Lid arrived cracked, two weeks for a reply" and "Nobody answers".' }),
      ],
      stats: { products: 31, medianPrice: 38, metaAds: 5, googleAds: null, trustScore: 3.6, reviewCount: 94 },
      gaps: ["We couldn't read Oddfellow Pour's Google ads this week."],
    },
  ],
  actions: [
    { title: 'Hold your kettle price this week', why: 'Tidewater dropped one kettle from $95 to $76. Check next Monday whether it was a short sale before you match it.', changeIds: ['s1'] },
    { title: 'Advertise your server to Oddfellow shoppers', why: 'Their 600 ml server is sold out. If you have one in stock, this is the week to show it.', changeIds: ['s4'] },
  ],
  generatedAt: at, costUsd: 0,
};
