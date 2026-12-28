# Despliegue: los cinco productos en un servidor

Un servidor AWS Lightsail de 2 GB corre los cinco, con Docker, certificados automáticos y copias diarias del disco. Los datos viven en él: no hacen falta Supabase ni Vercel (su plan gratuito no admite uso comercial).

| Dirección | Producto |
|---|---|
| `visibility.DOMINIO` | 1. Informe de visibilidad en IA |
| `phone.DOMINIO` | 2. Recepcionista |
| `ads.DOMINIO` | 3. Anuncios para Shopify |
| `leads.DOMINIO` | 4. Lista semanal |
| `rivals.DOMINIO` | 5. Vigilancia de competidores |

## Ponerlo en línea

1. En la consola de AWS, abrir **CloudShell** y pegar:
   ```
   curl -fsSL https://raw.githubusercontent.com/mateopirela/money/main/despliegue/aws.sh | bash
   ```
   Crea el servidor, su IP fija y las copias, y publica los cinco solos, sin claves, en una dirección provisional: `visibility.1-2-3-4.sslip.io`, con la IP real. El progreso se ve en `http://IP/estado.txt` hasta que abren las webs. Con `SOLO_VER=1` delante de `bash` enseña el precio y no crea nada.
2. En el DNS del dominio, dos registros `A` con esa IP: `@` y `*`. En Cloudflare, con la nube en gris («DNS only»).
3. En [Lightsail](https://lightsail.aws.amazon.com), abrir «money», pulsar **Connect using SSH** y escribir `publicar`. Pregunta el dominio y las claves; todo menos el dominio se puede dejar para después.

`publicar` se puede repetir cuando llegue una clave nueva. Lo que falta queda apagado y el resto funciona. `publicar estado` dice qué abre.

## Que lo haga el agente

`aws.sh` funciona igual desde una sesión de Claude Code en la nube: instalar `awscli` con pip y usar una clave de AWS guardada como secreto de red del entorno, que el proxy añade a cada petición. En la sesión, `AWS_ACCESS_KEY_ID` y `AWS_SECRET_ACCESS_KEY` llevan valores ficticios. Desde ahí no hay SSH: se comprueba por las webs y por `estado.txt`. Las claves de Stripe, Resend, Claude y treg se escriben en el servidor con `publicar`, nunca en los datos de arranque, que AWS guarda en claro.

Para este script basta un usuario IAM con `lightsail:*`; no necesita ser administrador.

## Qué hace solo

- Con la clave de Stripe crea los cinco avisos de pago, los precios y el portal. Modo de prueba y modo real van separados.
- Con la de Resend registra el dominio para enviar y recibir, y crea el aviso de correo.
- Cada 10 minutos publica lo que se haya fusionado en `main`. **Fusionar es publicar.** Si una imagen no se construye, sigue la versión anterior.
- El correo a `phone@` y `rivals@` lo atienden los productos. El de `visibility@`, `ads@`, `leads@` y `hello@` llega a tu correo.

## Lo que no hace

- **No enciende el correo en frío.** Resend lo prohíbe; hace falta otro buzón y una decisión aparte.
- En Stripe, Settings, Billing, hay que elegir a mano que un cobro fallido termine en **cancelar la suscripción**.
- `TREG_DAILY_USD` (producto 4) queda en 0: el explorador solo usa llamadas gratis.

## Piezas

`compose.yml` los servicios · `Caddyfile` direcciones y certificados · `portero.mjs` relojes y correo entrante · `configurar.mjs` claves y cuentas · `seccomp-chromium.json` el perfil de Docker más `clone` y `unshare`, que Chromium necesita para su sandbox (solo en el producto 3) · `servidor.sh` preparación del servidor · `aws.sh` creación en AWS.

Las claves se guardan en `/etc/money` del servidor, solo legibles por root. Nunca en el repo.

## Comprobado y sin comprobar

Comprobado el 28-12-2026 en Docker, sin claves: se construyen las cinco imágenes, abren las cinco webs, Chromium dibuja con su sandbox y la memoria en uso ronda los 700 MB con el pico de dibujo. `node --test despliegue/test/*.test.mjs` prueba Stripe, Resend y el correo con dobles.

También: `publicar primera` sin preguntas con una dirección provisional, y `aws.sh` con un `aws` de mentira.

En AWS real, el 28-12-2026: `aws.sh` creó el servidor, se instaló solo y las cinco webs abren con certificados públicos.

Sin comprobar: que Chromium dibuje en el servidor real, y Stripe, Resend, Claude y treg con claves reales.
