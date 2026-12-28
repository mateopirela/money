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
   Crea el servidor, su IP fija y las copias. Al acabar enseña la IP.
2. En el DNS del dominio, dos registros `A` con esa IP: `@` y `*`. En Cloudflare, con la nube en gris («DNS only»).
3. En [Lightsail](https://lightsail.aws.amazon.com), abrir «money», pulsar **Connect using SSH** y escribir `publicar`. Pregunta el dominio y las claves; todo menos el dominio se puede dejar para después.

`publicar` se puede repetir cuando llegue una clave nueva. Lo que falta queda apagado y el resto funciona. `publicar estado` dice qué abre.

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

Sin comprobar: `aws.sh` y `servidor.sh` en una cuenta real, los certificados públicos, y Stripe, Resend y treg con claves reales.
