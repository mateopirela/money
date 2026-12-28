// Condiciones de la suscripción. El mismo texto se enseña junto al botón, se guarda como consentimiento y va en Stripe y en el correo.
import { usd, fecha } from './plantilla.js';

/** c: cliente existente o null. fin: fin real de la prueba si ya se conoce. */
export function terminosOferta(ctx, c = null, fin = null) {
  const k = ctx.config;
  const prueba = Boolean(fin) || !(c?.prueba_hasta || c?.stripe_suscripcion);
  // El precio guardado solo vale mientras viva su suscripción: quien vuelve acepta y paga el de hoy.
  const conocido = c?.stripe_suscripcion && c.precio_centimos && ['prueba', 'activo', 'pausado'].includes(c.estado);
  const mes = usd(conocido ? c.precio_centimos / 100 : k.precioMensualUsd);
  const inst = conocido && prueba ? c.instalacion_centimos / 100 : k.precioInstalacionUsd;
  const instalacion = !c?.instalacion_pagada && inst > 0;
  const total = usd((conocido ? c.precio_centimos / 100 : k.precioMensualUsd) + (instalacion ? inst : 0));
  const dia = fecha(fin ?? new Date(ctx.ahora().getTime() + (prueba ? k.diasPrueba * 86400000 : 0)), c?.zona_horaria);
  const desglose = instalacion ? `${usd(inst)} one-time setup plus ${mes} for the first month` : 'the first month';
  const puntos = [
    ...(prueba ? [`You pay $0 today. Your free trial lasts ${k.diasPrueba} days.`,
      fin ? `On ${dia} we charge your card ${total}: ${desglose}.` : `When the trial ends (${dia} if you finish checkout today) we charge your card ${total}: ${desglose}.`]
      : [`We charge your card ${total} today: ${desglose}. There is no new trial.`]),
    `After that it renews automatically at ${mes} every month until you cancel.`,
    `The plan includes ${k.minutosMes} call minutes a month${prueba ? ` (${k.minutosPrueba} during the trial)` : ''}. We never charge for extra minutes.${prueba ? ' If the trial minutes run out, the receptionist stops answering until the paid plan starts.' : ''}`,
    prueba ? 'Cancel online at any time, from your account or from the link in our emails. Cancel before the trial ends and you pay nothing.'
      : 'Cancel online at any time, from your account or from the link in our emails. Service then runs to the end of the month you paid for.',
  ];
  return { prueba, instalacion, total, dia, puntos, resumen: puntos.join(' ') };
}
