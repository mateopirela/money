// Textos legales del servicio. Son un punto de partida: debe revisarlos un abogado (ver docs/web.md).
import { escapar as e } from '../nucleo/util.js';
import { pagina, usd } from './plantilla.js';

const VIGENCIA = 'December 28, 2026';
const p = (...t) => t.map((x) => `<p>${x}</p>`).join('');
const ul = (...t) => `<ul>${t.map((x) => `<li>${x}</li>`).join('')}</ul>`;

function hoja(ctx, ruta, titulo, descripcion, secciones) {
  const cuerpo = `<div class="ancho angosto hueco legal"><h1>${e(titulo)}</h1><p class="nota">In effect since ${VIGENCIA}</p>${secciones.map(([t, h]) => `<h2>${t}</h2>${h}`).join('')}</div>`;
  return { html: pagina({ titulo: `${titulo} | ${ctx.config.marca}`, descripcion, cuerpo, ruta, config: ctx.config }), cabeceras: { 'cache-control': 'public, max-age=300' } };
}
const quien = (k) => ({ m: e(k.marca), empresa: e(k.razonSocial || k.marca), dir: e(k.direccionPostal), correo: e(/<([^>]+)>/.exec(k.correoServicio)?.[1] ?? k.correoServicio) });
const contacto = ({ empresa, dir, correo }) => p(`${[empresa, dir].filter(Boolean).join(', ')}.${correo ? ` Email: <a href="mailto:${correo}">${correo}</a>.` : ''}`);

function terminos(ctx) {
  const k = ctx.config, q = quien(k), tope = Math.floor(k.minutosMes * 1.5);
  return hoja(ctx, '/terms', 'Terms of Service', `Terms for ${k.marca}, the AI phone receptionist for plumbing and HVAC companies.`, [
    ['Who we are', p(`${q.m} is a service of ${q.empresa} ("we"). By signing up you agree to these terms for the company you represent, and you confirm you are allowed to do so. The service is for businesses in the United States, not for personal or household use.`)],
    ['What the service does', p('We give you a phone number answered by an AI voice assistant. When you forward calls to it, it talks with the caller, saves messages and visit requests, and alerts you by email and, if you agree, by text. It works from the information you give us.') + ul('It only answers incoming calls. It does not place calls.', 'It is not an emergency service. It does not contact 911, a gas company or any dispatcher.', 'A visit marked as requested is not booked until you confirm it with the caller.')],
    ['Trial, price and automatic renewal', ul(`The trial lasts ${k.diasPrueba} days and costs $0. A card is required. It includes ${k.minutosPrueba} call minutes. If you use them up, the receptionist stops answering until your paid plan starts.`,
      `When the trial ends we charge ${usd(k.precioInstalacionUsd)} for setup, once, plus ${usd(k.precioMensualUsd)} for the first month.`, `<strong>The subscription then renews automatically every month at ${usd(k.precioMensualUsd)} until you cancel.</strong>`, 'We email you before the trial ends with the date and the amount, and once a year to remind you of the subscription.',
      'The price you accepted at signup applies to you. If we ever change it, we will email you 7 to 30 days before the change so you can cancel first.', 'Prices are in US dollars.')],
    ['Call minutes', p(`The plan includes ${k.minutosMes} minutes each calendar month. Each call counts as at least one minute. We do not charge for extra minutes. If you go over, we keep answering up to ${tope} minutes, and then the receptionist pauses until the first day of the next month. We email you as you get close.`)],
    ['How to cancel', p('Cancel online at any time: sign in, open Billing and choose Cancel subscription, or use the cancel link in our emails. You do not need to call or explain why.') + ul('During the trial, cancelling takes effect right away and you are not charged.', 'After that, service continues until the end of the month you paid for and does not renew. We do not refund partial months, unless the law requires it.') + p('When service ends, your number is released. Turn off call forwarding on your phone, or your callers will reach a number we no longer control.')],
    ['If a payment fails', p('We email you and keep answering for 7 days. After that the receptionist pauses and the number is released. If you pay later, you may get a different number. After 30 days without payment, the subscription closes.')],
    ['What you agree to do', ul('Give correct information about your services, hours, prices and coverage, and keep it up to date.', 'Tell people about call transcription where the law requires it. The assistant says at the start of each call that it is an AI and that the call is transcribed. Do not try to remove or hide that.', 'Read your urgent alerts and call people back. Keep another way for customers to reach you in an emergency.', 'Use the texts we send to callers only for the visit they asked about, never for marketing.', 'Do not use the service for anything illegal, or to collect card numbers, Social Security numbers or health records.')],
    ['Mistakes and availability', p('The assistant uses artificial intelligence and speech recognition. It can mishear, misunderstand or miss something. Check names, numbers and addresses before you act on them. Phone networks, carriers and our providers can fail, and we do not promise that every call will be answered or every alert delivered.')],
    ['Liability', p('The service is provided as is. To the extent the law allows, we are not liable for lost profits, lost jobs or indirect damages, and our total liability is limited to what you paid us in the three months before the claim. Nothing here limits liability that cannot be limited by law.')],
    ['Your data', p('Your call records are yours. You can download or delete them from your account. See the <a href="/privacy">Privacy Policy</a> for how we handle them.')],
    ['Suspension and changes', p('We can suspend an account that breaks these terms, puts callers at risk or does not pay. If we change these terms in a way that matters, we will email you before the change applies.')],
    ['Law', p('These terms follow the laws of the state where our business address is located, without its conflict of law rules. You keep any rights your own state gives you that cannot be waived.')],
    ['Contact', contacto(q)]]);
}

async function privacidad(ctx) {
  const q = quien(ctx.config), pedido = Number(await ctx.ajuste('dias_retencion_transcripciones', 180)), dias = Number.isFinite(pedido) ? Math.min(Math.max(pedido, 7), 730) : 180;
  return hoja(ctx, '/privacy', 'Privacy Policy', `How ${ctx.config.marca} handles data about customers, callers and visitors.`, [
    ['Two kinds of people', p('This policy covers the companies that use our service or that we contact about it, and the people who call those companies. For callers, the company you called decides how your information is used. We process it for that company.')],
    ['What we collect', ul('<strong>Customers:</strong> name, company, email, phone numbers, services, hours, prices and area, and your acceptance of our terms. Stripe collects your card. We never see the full number.',
      '<strong>Callers:</strong> phone number, the transcript of the call, and what you tell the assistant, such as your name, address and problem. If you agree to a text, we use your number to text about that visit.',
      '<strong>Companies we contact:</strong> business name, business phone, website, city, and a business email address, taken from public sources or data providers.', '<strong>Visitors:</strong> a coded version of your IP address, to stop abuse. We do not use advertising or analytics cookies. The only cookie keeps you signed in.')],
    ['What we use it for', ul('Answering calls, taking messages and requesting visits.', 'Alerting the company and sending account emails.', 'Checking the quality of calls, using automated review of transcripts.', 'Charging for the service, preventing abuse and meeting legal duties.') + p('We do not sell personal information, and we do not share it for advertising. We do not use callers\' numbers for marketing.')],
    ['Text messages', p('We text company owners who agreed to alerts, and callers who said yes to a text during the call. Reply STOP to stop. Mobile numbers and consent to receive texts are not shared with third parties or affiliates for their marketing.')],
    ['Who helps us run it', p('We share data only with the providers that make the service work: phone and speech (AgentLine, reached through treg), AI review and writing (Anthropic), payments (Stripe), email (Resend), and our hosting and database providers. We also share data if the law requires it, or if the business is sold, under this same policy.')],
    ['How long we keep it', ul(`Call transcripts: ${dias} days, then they are erased. Summaries, messages and visits stay until the customer deletes them.`, 'Unfinished signups: 30 days.', 'Payment records and acceptance of terms: at least three years, or one year after the subscription ends if that is later.', 'Addresses that asked us not to write: kept so that we do not write again.')],
    ['Your choices', ul('Customers can download or delete their data from their account at any time.', 'Callers can ask the company they called, or write to us and we will pass the request on.', 'If we emailed your business, use the unsubscribe link and we will stop.', 'Depending on your state, you may have the right to see, correct or delete your information. Write to us and we will answer within 45 days. We will not treat you differently for asking.')],
    ['Security', p('Connections are encrypted, sign-in links work once, and each company can only see its own records. No system is perfectly secure. If a breach affects you, we will tell you as the law requires.')],
    ['Children', p('The service is for businesses and is not directed to children under 13.')],
    ['Contact', contacto(q)]]);
}

const divulgacion = (ctx) => {
  const q = quien(ctx.config);
  return hoja(ctx, '/ai-disclosure', 'How we use AI', `What the AI receptionist of ${ctx.config.marca} is, what it says to callers and what it can get wrong.`, [
    ['You are talking to an AI', p(`When you call a company that uses ${q.m} and nobody can pick up, an artificial intelligence with a computer-generated voice answers. The first sentence says that it is an AI and that the call is transcribed. If you ask whether it is a person, it says no.`)],
    ['What it does with your call', ul('It turns the conversation into text and saves it for the company you called.', 'It notes your name, number, address and problem, so the company can call you back.', 'Another AI reads the transcript later to write the summary and look for mistakes.', 'It texts you only if you say yes during the call.')],
    ['What it does not do', ul('It never calls anyone. If you get an unexpected call that claims to be us, it is not.', 'It does not give prices the company has not published.', 'It does not promise when someone will arrive.', 'It does not diagnose problems or decide whether your home is safe.')],
    ['It can be wrong', p('It can mishear a name or a street, or misjudge how urgent something is. Repeat what matters and ask it to read the details back.')],
    ['In danger, do not wait', p('If you smell gas, a carbon monoxide alarm goes off, or someone is hurt, get out and call 911. The receptionist cannot send help.')],
    ['If you prefer not to talk to it', p('Hang up and contact the company another way, such as email or during office hours. If you stay on the line after the notice, the call is transcribed.')],
    ['Where else we use AI', p('AI also helps us write and review emails, guides and support answers, and look after the service. Facts and prices come from what each company publishes or tells us.')],
    ['Contact', contacto(q)]]);
};
export const rutas = [['GET', '/terms', terminos], ['GET', '/privacy', privacidad], ['GET', '/ai-disclosure', divulgacion]];
