import { F } from './fuentes.js';
export default {
  slug: 'answering-service-cost', actualizado: '2026-12-28', titulo: 'Receptionist vs. answering service vs. AI: what each one costs',
  descripcion: 'A sourced cost comparison for plumbing and HVAC offices: hiring a receptionist, a live answering service, and AI receptionists, with the math shown.',
  entrada: 'These options do not buy the same thing. A receptionist does far more than answer calls, and an answering service does not run your office. Compare the cost, then compare the job.',
  secciones: [
    { titulo: 'Monthly cost, from published sources', parrafos: [], tabla: { cabecera: ['Option', 'Price', 'What it covers'], filas: [
      ['Full-time receptionist', '$38,010 a year median pay, before benefits', 'About 40 hours a week, plus other office work'],
      ['Live service: Ruby', '$395 to $405 for 100 minutes; $1,725 to $1,770 for 500', 'Calls up to the plan minutes'],
      ['AI: Smith.ai', '$150 for 75 calls; $500 for 300 calls', 'Calls up to the plan, then a charge per call'],
      ['AI: Rosie', '$49 for 250 minutes; $149 for 1,000; $299 for 2,000', 'Calls up to the plan, then a move to the next plan'],
      ['AI: {marca} (us)', '{mensual} for {minutos} minutes, plus {instalacion} setup', 'Calls your office does not answer, built for plumbing and HVAC']], nota: 'Monthly billing where the provider offers it. Prices checked in December 2026. We are not the cheapest per minute.' } },
    { titulo: 'What an employee costs beyond pay', parrafos: ['The Bureau of Labor Statistics puts the median pay of receptionists at $18.27 an hour, or $38,010 a year (May 2025). Across private industry, pay is 70.0 percent of what an employer spends and benefits are 30.0 percent (September 2026).', 'If that average held for this job, $38,010 divided by 0.70 gives about $54,300 a year, or about $4,525 a month. That is our estimate from two national averages. Your area, hours and benefits will move it.'] },
    { titulo: 'What you get for each', parrafos: [], lista: ['A person in your office knows your customers, handles billing questions and calms people down. Nobody else on this page does all of that.', 'A live service gives callers a human voice without a hire. You pay for minutes, so long calls and busy weeks cost more.', 'An AI service answers at any hour and can take several calls at once. It follows its instructions literally, it makes mistakes, and some callers will not want it.'] },
    { titulo: 'Which one fits', parrafos: [], pasos: ['Your phone rings all day and someone must also run the schedule: hire a person.', 'You have a person, and calls are lost at lunch, on busy mornings and at night: add a service for the overflow.', 'You work alone from a truck: start with a service, and hire when you can fill the hours.'] },
    { titulo: 'Fees to look for', parrafos: ['Ask about rounding, setup fees, charges per transfer or booking, what happens above the plan, and how to cancel. Get the answers in writing.'] },
  ], fuentes: [F.salario, F.beneficios, F.ruby, F.smith, F.rosie],
};
