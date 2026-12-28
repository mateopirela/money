# Módulo recepcion

Contesta el teléfono: configura la voz de AgentLine (a través de treg), recibe sus avisos, guarda citas y recados, avisa al dueño y mantiene cada línea con número y crédito. Todo va solo.

## Recorrido de una llamada

1. AgentLine contesta con `saludo()` (dice que es una IA y que se transcribe) y sigue `construirPrompt()`.
2. La voz usa habilidades: `POST /webhooks/agentline/:lineaId`, evento `ability.call`. Se contesta en menos de 3 s; los avisos lentos los termina la bandeja.
3. Al colgar llega `call.completed`. Si falta la transcripción, la busca `cerrar-llamadas`.
4. `auditor_llamadas` revisa cada llamada real. Una urgencia que se escapó se manda al dueño en ese momento.

Firma: HMAC-SHA256 del cuerpo, con un secreto por línea derivado de `SECRETO_APP`. **Si cambia `SECRETO_APP`, hay que volver a publicar los webhooks** (borrar `detalle.webhook` en `lineas` no basta en líneas activas: hay que llamar a `aprovisionarCliente`).

## Alta de un cliente

`aprovisionarCliente` recorre estos pasos y guarda cada resultado antes del siguiente: agente, webhook, voz (prompt, habilidades y conocimiento), número, crédito, activar, avisar. Se puede cortar en cualquiera y repetir. Antes de comprar mira siempre `numbers.list`, y el crédito lleva una clave fija. Primero pide el prefijo del negocio; pasa a cualquiera solo si AgentLine lo rechaza con claridad, nunca por falta de saldo o de respuesta.

El webhook va antes que las habilidades porque AgentLine las prueba contra él y retira las que no contestan.

## Rutinas

| Nombre | Cada | Qué hace |
|---|---|---|
| aprovisionar-pendientes | 5 min | Termina altas y bajas a medias; publica perfiles cambiados |
| procesar-eventos | 2 min | Repite lo que falló y manda avisos que faltaran |
| cerrar-llamadas | 5 min | Completa transcripción y duración |
| conciliar-llamadas | 1 h | Recupera llamadas cuyo aviso no llegó |
| credito-lineas | 15 min | Repone crédito según uso; avisa al 80 % y 100 % |
| renovar-numeros | 6 h | Paga 30 días más cuando faltan 3 o menos |
| recordatorio-desvio | 6 h | Días 1, 3 y 6 si no ha entrado ninguna llamada |
| resumen-semanal | 1 h | Lunes desde las 8 del cliente, con cifras reales |

Minutos: en prueba se para en `minutosPrueba`. Quien paga sigue hasta el 150 % de `minutosMes`, sin recargo, y después se detiene hasta el día 1 con aviso y alerta. El mes se cuenta en UTC.

## Datos que usan otros módulos

- `llamadas.transcripcion`: `[{ quien: 'caller'|'assistant'|'desconocido', texto }]`.
- `llamadas.resultado`: `urgencia, cita, recado, informacion, comercial, numero_equivocado, colgo, otro`; antes de auditar puede ser `sin_datos`; en la demo, `demo`.
- `llamadas.auditoria`: `{ banderas: [{ tipo, gravedad, detalle }], emergencia_perdida, pendiente, preguntas_sugeridas }`.
- `perfil.preguntas` (opcional): `[{ pregunta, respuesta }]`. Entra en el prompt; así el dueño contesta las preguntas sugeridas.
- `perfil.antelacion_min` (opcional): minutos mínimos antes de una visita, 120 por defecto.
- Ajuste `alertas_calidad`: `[{ clave, tipo, gravedad, texto, clienteId, llamadaId, fecha }]`, las 200 últimas.
- Ajustes de la demo: `demo_activa` (sin él no se compra nada), `demo_prefijo`, `demo_minutos_mes` (90).

## Decisiones que conviene conocer

- Transferir solo es posible a `telefono_dueno`. Si es el mismo que `telefono_negocio`, se desactiva: la llamada volvería en bucle por el desvío.
- Quien llama desde el número del propio negocio no puede ver citas: algunas centralitas muestran ese número en todas las llamadas desviadas.
- `freno_general` detiene las altas. `freno_altas` no: solo frena ventas nuevas. Contestar llamadas nunca se frena.
- Al liberar un número se avisa antes al dueño para que quite el desvío; el número puede acabar en manos de otro.
- Si el dueño llama desde su móvil, AgentLine lo trata como jefe y no como cliente. Para probar hay que usar otro teléfono.
- Códigos de desvío comprobados en la web de la operadora: Verizon, T-Mobile y AT&T fijo de empresa. Para las demás se manda al portal o a llamar.
