# Operación

El negocio funciona con un ciclo (`runTick`) que Vercel lanza cada día a las 12:15 UTC, y los lunes también cada hora de 12:45 a 20:45 UTC. También se lanza solo cuando alguien confirma su correo, para que el primer informe salga en minutos. Cada paso mira lo guardado y hace lo que falta, así que se puede repetir sin riesgo.

## Qué hace cada ciclo

1. **Saldo de treg.** Por debajo de $2 o de dos semanas de gasto previsto, avisa al dueño y para la captación. Los informes de clientes siguen.
2. **Correo pendiente.** Recupera envíos cortados, reintentos y lo guardado mientras faltaba la clave.
3. **Informes.** El primero en cuanto el cliente confirma. Los demás, los lunes desde las 12:00 UTC o más tarde esa semana si se perdió el lunes. Uno por semana y con tres días de separación como mínimo.
4. **Vida del cliente.** Fin de prueba, recordatorios, impagos y recuperación.
5. **Cobros dobles.** Cierra la suscripción sobrante y devuelve su cobro.
6. **Captación.** Solo si hay saldo y no queda ningún cliente esperando.
7. **Limpieza de datos personales.**
8. **Aviso al dueño y registro de salud** (`health/{día}`).

A los 200 segundos deja de empezar trabajo nuevo. Lo pendiente sale en la siguiente ejecución (`pending` en el resumen).

## Estados del cliente

```mermaid
stateDiagram-v2
  [*] --> pending: alta en la web
  pending --> trial: confirma el correo
  pending --> [*]: 14 días sin confirmar, se borra
  trial --> active: paga
  trial --> expired: 2 informes, aviso, recordatorio a los 3 días y 3 días más
  trial --> cancelled: cancela
  expired --> active: paga más tarde
  active --> past_due: falla el cobro
  past_due --> active: paga
  past_due --> cancelled: cancela, o Stripe se rinde
  active --> cancelled: fin del periodo pagado
  cancelled --> active: vuelve (un solo correo a los 60 días)
  cancelled --> [*]: 90 días, se borran sus datos
  expired --> [*]: 90 días, se borran sus datos
```

En `past_due` el recordatorio sale el día 7 y los informes paran el día 14. El primer aviso lo manda el módulo de cobro en el momento del fallo.

## Qué pasa cuando algo falla

| Fallo | Respuesta automática | ¿Llega al dueño? |
|---|---|---|
| El proceso muere entre reservar y enviar un correo | A los 5 minutos se puede repetir con la misma clave, que Resend reconoce. Pasadas 23 horas no se reenvía: mejor uno menos que dos | No |
| Resend responde 429 o 5xx | Tres intentos seguidos y luego en los siguientes ciclos, hasta 7 días | No |
| Resend suspende la cuenta, rechaza la clave o se acaba el cupo | Guarda el correo y reintenta | Sí, pero ese aviso también va por Resend: puede no llegar. Lo ve el operador en `status` |
| No se pudo leer nada de un rival | Espera al día siguiente y envía el informe diciendo qué falta | No |
| Falla un cliente | Los demás siguen; ese se reintenta en cada ciclo | No |
| Tope de gasto de treg alcanzado | Espera un día y envía con el hueco dicho | Sí: hay que subir el tope |
| Saldo de treg bajo | Para la captación | Sí |
| No se puede leer el saldo | Para la captación por prudencia | No |
| Claude no responde, se niega o llega al tope diario ($1) | Textos fijos en informes y soporte | Solo si rechaza la clave |
| Falta Stripe | Las pruebas esperan en vez de caducar | Sí |
| Falta la dirección postal | No se prepara ni envía ningún informe | Sí |
| Dos ciclos a la vez | El segundo se retira; además cada correo tiene su propia reserva | No |
| El ciclo no se ejecuta | Nada dentro del sistema puede notarlo | El operador lo ve: `lastTick.late` |

Los avisos van en un solo correo al día. Se repiten cada 3 días mientras sigan abiertos.

## Soporte por correo

Primero reglas fijas (baja, cancelar, devolución, privacidad, legal). El resto lo clasifica Claude en una lista cerrada de acciones. Las respuestas son siempre textos nuestros. Como máximo 3 respuestas por dirección y día.

El remitente de un correo se puede falsificar. Por eso un correo solo puede hacer que dejemos de escribir a esa dirección. Para lo demás se envía al buzón registrado un enlace firmado o un código.

- **Devoluciones.** El cliente la pide con un botón en su página firmada. Se devuelve entero el último cobro si tiene 7 días o menos, una vez por cuenta, y el plan termina en el acto. Por correo solo se manda el enlace, porque un remitente se puede falsificar. Una suscripción doble se cierra y se devuelve sola; el dueño solo recibe aviso si eso falla.
- **Borrado de datos.** Enviamos un código al buzón. Al responder con él se cancela el plan y se borran los datos en el siguiente ciclo, o al acabar el periodo pagado.
- **Mensajes legales.** Solo se acusa recibo. El mensaje llega entero al dueño.

## Privacidad

| Dato | Se borra |
|---|---|
| Alta sin confirmar | 14 días |
| Cliente cancelado o caducado | 90 días (queda una ficha anónima para las cuentas) |
| Texto de correos recibidos | 30 días |
| Contenido y dirección de correos enviados | Al enviarse |

## Órdenes

`npm run -s cli --` con `tick`, `status`, `preflight`, `demo` o `send-test`. Ninguna enseña correos ni valores de variables.

## Puesta en marcha (una vez)

1. Rellenar las variables que `preflight` marque como `FALTA`.
2. Resend: verificar el dominio, activar la recepción y apuntar el webhook a `/api/inbound-email` con `email.received`, `email.bounced` y `email.complained`.
3. Stripe: crear los precios y apuntar el webhook a `/api/stripe/webhook`. En los ajustes de cobros fallidos, elegir **cancelar la suscripción** al agotar los reintentos; si no, un impago se queda abierto para siempre.
4. Cargar saldo en treg y activar la recarga automática si se quiere quitar también ese aviso.
5. `node src/cli.mjs send-test`.
6. Crear la rutina diaria con el texto de `agents/operador.md`.

## Capacidad

Cada ejecución atiende unos 25 informes si cada uno tarda 30 segundos (estimación, sin medir con carga real). `vercel.json` lanza 10 los lunes, unos 250 informes. El tope diario de treg (`TREG_DAILY_BUDGET_USD`, $2) alcanza para unos 50 clientes con cinco rivales; hay que subirlo antes.
