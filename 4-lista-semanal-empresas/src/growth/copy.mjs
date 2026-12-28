// Lo que cambia de un nicho a otro en web, correos, publicaciones y anuncios.
// `noun` completa "opened a|an … role"; las palabras clave son búsquedas de quien compra, no de quien busca empleo.
export const COPY = {
  support: {
    noun: 'customer support',
    keywords: ['customer support outsourcing leads', 'bpo leads', 'call center outsourcing leads', 'leads for bpo companies', 'companies hiring customer support list'],
    headlines: ['Leads for Support Agencies', 'Companies Hiring Support', 'Weekly Support Hiring List'],
  },
  outbound: {
    noun: 'outbound sales',
    keywords: ['leads for lead generation agency', 'sdr agency leads', 'companies hiring sdrs list', 'sales outsourcing leads', 'find clients for outbound agency'],
    headlines: ['Leads for Outbound Agencies', 'Companies Hiring SDRs', 'Weekly SDR Hiring List'],
  },
  revops: {
    noun: 'RevOps or CRM',
    keywords: ['hubspot agency leads', 'salesforce consulting leads', 'revops agency leads', 'leads for salesforce partners', 'companies hiring salesforce admin list'],
    headlines: ['Leads for CRM Consultancies', 'Companies Hiring RevOps', 'Weekly RevOps Hiring List'],
  },
  'paid-growth': {
    noun: 'paid growth',
    keywords: ['leads for marketing agency', 'ppc agency leads', 'paid media agency leads', 'find clients for ppc agency', 'companies hiring paid media list'],
    headlines: ['Leads for Paid Media Agencies', 'Companies Hiring Paid Media', 'Weekly Growth Hiring List'],
  },
  'security-compliance': {
    noun: 'security or compliance',
    keywords: ['vciso leads', 'soc 2 consulting leads', 'cybersecurity leads', 'mssp leads', 'companies hiring grc analyst list'],
    headlines: ['Leads for vCISO & SOC 2 Firms', 'Companies Hiring Security', 'Weekly Security Hiring List'],
  },
};
export const copyFor = (n) => COPY[n.id] ?? { noun: n.name.replace(/ hiring$/i, ''), keywords: [], headlines: [] };
