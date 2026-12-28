import { F } from './fuentes.js';
export default {
  slug: 'conditional-call-forwarding', actualizado: '2026-12-28', titulo: 'Conditional call forwarding: codes for Verizon, T-Mobile and AT&T',
  descripcion: 'How to forward only the calls you miss, with the codes each carrier publishes, how to turn it off, and how to test that it works.',
  entrada: 'Conditional forwarding sends a call to another number only when you do not pick up, are on another call, or have no signal. Your phone still rings first and your number does not change.',
  secciones: [
    { titulo: 'Codes by carrier', parrafos: ['Dial the code from the phone you want to forward, as if you were making a call. Replace NUMBER with the ten-digit number that should receive the calls.'],
      tabla: { cabecera: ['Carrier', 'Turn on', 'Turn off'], filas: [
        ['Verizon wireless', '*71 NUMBER (no answer or busy)', '*73'],
        ['T-Mobile, no answer', '**61*1NUMBER#', '##61#'],
        ['T-Mobile, busy', '**67*1NUMBER#', '##67#'],
        ['T-Mobile, phone off or no signal', '**62*1NUMBER#', '##62#'],
        ['AT&T home phone', 'No published code for missed calls. Call 800-288-2020 and ask for busy and no-answer forwarding', 'Same number'],
        ['AT&T wireless', 'Set it in the call settings of the phone. AT&T does not list a code for missed calls on its forwarding page', 'Same menu']], nota: 'As published by each carrier in December 2026. Business and prepaid lines can differ.' } },
    { titulo: 'Do not use the all-calls code by mistake', parrafos: ['On Verizon and AT&T home phones, *72 forwards every call, so your phone stops ringing. If that happens, dial *73. On T-Mobile the all-calls code starts with **21* and ##21# turns it off. T-Mobile also lists ##004# to reset forwarding.'] },
    { titulo: 'Set how long it rings first', parrafos: ['On T-Mobile you can add the seconds before the last #, in steps from 5 to 30. For example, **61*1NUMBER*20# waits 20 seconds. Give your own team time to answer, but not so long that callers hang up.'] },
    { titulo: 'Office phone systems', parrafos: ['If your office uses an internet phone system, carrier codes usually do not apply. Look in the admin page for a setting named “no answer”, “if unanswered” or “overflow”, and enter the number there. Check that the system voicemail does not pick up first.'] },
    { titulo: 'Test it', parrafos: [], pasos: ['Call your business number from a different phone and let it ring.', 'Count the seconds until the forwarded number answers.', 'Repeat while your line is busy.', 'Repeat with the phone switched off, if you turned that on.', 'Turn it off, call again, and check that your own voicemail answers.'] },
    { titulo: 'When it does not work', parrafos: [], lista: ['Your voicemail answers first: shorten the ring time, or ask the carrier to change the voicemail delay. AT&T says forwarding overrides voicemail on its wireless lines.', 'You hear an error: the plan may not include forwarding. Ask the carrier about “no answer” and “busy” forwarding by name.', 'It worked and then stopped: a new phone, SIM or plan can clear the setting. Dial the code again.'] },
    { titulo: 'What it costs', parrafos: ['Verizon says there is no monthly fee on current plans, but airtime still applies to forwarded calls. AT&T bills forwarded wireless calls for their length. Check your own plan.'] },
  ], fuentes: [F.verizon, F.tmobile, F.attFijo, F.attMovil],
};
