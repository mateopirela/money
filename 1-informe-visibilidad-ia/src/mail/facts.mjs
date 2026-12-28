// Lo único que el asistente puede afirmar. Si una pregunta no está aquí, se dice que no hay respuesta confirmada.
import { PRICES } from '../config.mjs';

const usd = (cents) => `$${(cents / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
export const REFUND_DAYS = 14;

// `when` se prueba sobre texto en minúsculas, sin acentos y con apóstrofos rectos.
export const FACTS = [
  { id: 'bot', about: 'whether a person or an AI is answering', when: /\b(bot|chatbot|robot|real (person|human)|human|a person|automated|an? ai( (assistant|agent))?\?|are you (an? )?ai|persona real|computer (writ|answer))/,
    text: () => 'Yes, this is an automated assistant. Replies to this address are read and answered by software, not by a person.' },
  { id: 'address', about: 'how we got the email address or business details', when: /(how|where).{0,30}\b(get|got|find|found|obtain)\b.{0,40}(e-?mail|address|contact|info|name|number|us|me)\b|who gave you|de donde (saco|sacaron|obtuv)|como (consigui|obtuv)/,
    text: (c) => `We found your business in public listings such as Google Maps, and the email address on your website or through a business contact data provider. If you want it gone, reply "remove" or use ${c.baseUrl}/removal and we will not write again.` },
  { id: 'price', about: 'price, cost, billing terms, contract length', when: /how much|\b(price|prices|pricing|cost|costs|fee|fees|rate|rates|quote|expensive|charge)\b|cuanto (cuesta|vale|es|cobran)|precio|contract|commitment|month.to.month/,
    text: (c) => `Pricing: the report is ${usd(PRICES.report.cents)}, one time. The monthly plan is ${usd(PRICES.monthly.cents)}/month with fixes included, and you can cancel any time. If you move from the report to the plan, the ${usd(PRICES.report.cents)} is credited to your first month. Details: ${c.baseUrl}/pricing` },
  { id: 'method', about: 'how the measurement works, which AI tools, how many questions, accuracy', when: /how (does|do|did|is|are|you).{0,40}(work|measure|check|test|calculate|know|figure|find out)|which (ai|tools|engines|models|chatbots)|what (ai|tools|engines|questions)|how many (questions|times)|method|accurate|accuracy|como funciona/,
    text: () => 'How it works: we ask AI assistants the questions a customer in your city would ask, repeat each one several times because the answers change, and count how often your business is mentioned. The report lists the assistants, the questions, the number of answers and the date, so you can repeat the check yourself.' },
  { id: 'limits', about: 'guarantees, promised results, rankings', when: /guarante|promise|\brank(ing|ings|ed)?\b|first (place|page|spot)|number one|#1|results? (in|by|within)|how (long|soon|fast).{0,40}(result|see|work|improve)|garanti/,
    text: () => 'What we cannot promise: nobody controls what an AI assistant says, so we do not guarantee mentions, rankings or new customers. The figures are a sample taken on a given date and they move over time.' },
  { id: 'included', about: 'what the report or plan includes, what you get', when: /what('s| is| do| does| would)?.{0,25}(includ|get|in (it|the report)|cover|come with)|included|deliverable|(que|k) incluye|what (are|do) (the )?fix/,
    text: () => 'What you get: how often AI assistants mention your business and which competitors they name instead, broken down by assistant and by question, plus a check of your website with specific fixes. The monthly plan repeats the measurement each month and prepares the fixes. Nothing changes on your site until you approve it.' },
  { id: 'who', about: 'who we are, legitimacy, location', when: /who (are|is) (you|this)|scam|legit|(what|which) company|are you (real|local|based)|where are you|your (website|company|address)|quien(es)? (es|son|eres)|estafa/,
    text: (c) => `Who we are: ${c.brand.name}, ${c.baseUrl}${c.brand.postalAddress ? `. Our postal address is ${c.brand.postalAddress}` : ''}. We measure how AI assistants such as ChatGPT describe local businesses. Payments go through Stripe, and we never see your card number.` },
  { id: 'refund', about: 'refund policy', when: /refund|money back|not (happy|satisfied)|don'?t like it|reembols|devoluc/,
    text: () => `Refunds: full refund within ${REFUND_DAYS} days of payment. Use the button on your account page, or ask by email from the address you used to buy. No reason needed.` },
  { id: 'agency', about: 'agencies, white label, reselling', when: /white.?label|resell|for (our|my) clients|we('re| are) an agency|marca blanca/,
    text: (c) => `For agencies: a white-label report with your own brand is ${usd(PRICES.whitelabel.cents)}. Details: ${c.baseUrl}/agencies` },
  { id: 'call', about: 'phone calls, meetings, demos', when: /\b(call me|a call|phone|zoom|meeting|demo|meet|speak (to|with)|talk (to|with) (someone|a person)|llam(ar|ada|en|eme))\b/,
    text: () => 'We work by email only, so there are no sales calls or meetings.' },
  { id: 'privacy', about: 'data protection, what we store or share', when: /privacy|my data|personal (data|info)|sell.{0,20}(data|info)|privacidad|hipaa/,
    text: (c) => `Privacy: we use public business information and the contact address we wrote to. The report does not use patient or customer records. Full policy: ${c.baseUrl}/privacy` },
];

export const factIds = (text) => FACTS.filter((f) => f.when.test(text)).map((f) => f.id);
export const factText = (config, ids) => FACTS.filter((f) => ids.includes(f.id)).map((f) => f.text(config)).join('\n\n');
