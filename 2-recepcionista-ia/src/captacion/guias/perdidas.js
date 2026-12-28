// Las tablas se calculan aquí: no hay cifras escritas a mano.
const usd = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const mes = (semana) => semana * 52 / 12;
const tabla = (valor) => ({ cabecera: ['Missed calls a week', '1 in 10 would have booked', '1 in 5 would have booked', '1 in 3 would have booked'],
  filas: [2, 5, 10, 20].map((n) => [String(n), ...[1 / 10, 1 / 5, 1 / 3].map((p) => `${usd(mes(n) * p * valor)} a month`)]), nota: `Average job of ${usd(valor)}. Examples to show the math, not industry averages.` });
export default {
  slug: 'missed-call-cost-calculator', actualizado: '2026-12-28', titulo: 'Missed call cost calculator for plumbing and HVAC companies',
  descripcion: 'A simple formula and worked tables to estimate what missed calls cost your shop each month, using your own phone log instead of industry averages.',
  entrada: 'You will find dramatic averages about missed calls online, often without a source. You do not need them. Three numbers from your own shop give a better answer.',
  secciones: [
    { titulo: 'The formula', parrafos: ['Missed calls a month × share that would have booked × average job value = revenue at stake each month.', 'This is revenue, not profit. Multiply it by your gross margin to see what is left after labor and parts.'] },
    { titulo: 'Where to get your three numbers', parrafos: [], pasos: ['Missed calls: open the call log of your phone system for the last 30 days. Count calls from new numbers that nobody answered and that did not reach you later.', 'Share that would have booked: take 20 answered calls from new customers and count how many became jobs. Use a lower figure for missed calls, because some are sales calls and wrong numbers.', 'Average job value: last month’s invoiced total divided by the number of jobs.'] },
    { titulo: `Examples with an average job of ${usd(300)}`, parrafos: [], tabla: tabla(300) },
    { titulo: `Examples with an average job of ${usd(800)}`, parrafos: [], tabla: tabla(800) },
    { titulo: 'How to read the result', parrafos: ['Compare the profit at stake with the cost of answering those calls. If it is smaller, do not buy anything. If it is several times larger, test one option for a month and count again.', 'Some callers leave a message and wait for you. Subtract those, or you will count the same job twice.'] },
    { titulo: 'What the formula leaves out', parrafos: [], lista: ['Repeat business from a customer you never met.', 'Jobs you could not have taken anyway because the schedule was full.', 'The cost of the interruption when a technician answers the phone in the middle of a job.'] },
  ], fuentes: [], propio: 'The figures on this page are arithmetic examples that we calculated with the formula shown. They are not survey data.',
};
