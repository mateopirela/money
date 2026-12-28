#!/bin/bash
# Crea en AWS Lightsail el servidor de los cinco productos y los publica solos, sin entrar por SSH. Sirve en CloudShell
# o en cualquier sitio con el programa `aws` y permiso de Lightsail (README: «Que lo haga el agente»):
#   curl -fsSL https://raw.githubusercontent.com/mateopirela/money/main/despliegue/aws.sh | bash
# Sin DOMINIO usa una dirección provisional hecha con la IP (sslip.io). SOLO_VER=1 enseña plan y precio sin crear nada.
# Repetirlo no crea un segundo servidor.
set -euo pipefail
export AWS_REGION=${REGION:-us-east-1} AWS_DEFAULT_REGION=${REGION:-us-east-1} AWS_PAGER=""
N=money IPN=money-ip # en Lightsail un nombre no se repite ni entre tipos distintos
l() { aws lightsail "$@"; }
# Solo «no existe» significa crear: con un fallo de permisos o de red hay que parar, no comprar.
existe() {
  local e; e=$("$@" 2>&1 >/dev/null) && return 0
  case "$e" in *NotFoundException*|*DoesNotExist*) return 1 ;; *) echo "$e" >&2; exit 1 ;; esac
}
ip() { l get-static-ip --static-ip-name $IPN --query staticIp.ipAddress --output text; }
if ! existe l get-instance --instance-name $N; then
  # El plan Linux más barato con 2 GB e IPv4 pública.
  read -r PLAN PRECIO < <(l get-bundles --query 'sort_by(bundles[?isActive && ramSizeInGb==`2.0` && publicIpv4AddressCount==`1` && contains(supportedPlatforms, `LINUX_UNIX`)], &price)[0].[bundleId,price]' --output text)
  [ -n "${PLAN:-}" ] && [ "$PLAN" != None ] || { echo "No encuentro el plan de 2 GB en $AWS_REGION."; exit 1; }
  [ -z "${SOLO_VER:-}" ] || { echo "Se crearía: $PLAN en $AWS_REGION, \$$PRECIO al mes, más las copias diarias. No se ha creado nada."; exit 0; }
  # La IP va primero porque la dirección provisional sale de ella y el servidor la necesita al arrancar.
  existe l get-static-ip --static-ip-name $IPN || { l allocate-static-ip --static-ip-name $IPN >/dev/null; NUEVA=1; }
  IP=$(ip); DOMINIO=${DOMINIO:-${IP//./-}.sslip.io}
  [[ $DOMINIO =~ ^[a-z0-9.-]+$ ]] || { echo "Dominio no válido: $DOMINIO"; exit 1; }
  echo "Creando el servidor ($PLAN, \$$PRECIO al mes, se paga por horas)..."
  l create-instances --instance-names $N --availability-zone "${AWS_REGION}a" --blueprint-id ubuntu_24_04 --bundle-id "$PLAN" \
    --add-ons 'addOnType=AutoSnapshot,autoSnapshotAddOnRequest={snapshotTimeOfDay=08:00}' \
    --user-data "#!/bin/bash
export DOMINIO=$DOMINIO
curl -fsSL https://raw.githubusercontent.com/mateopirela/money/main/despliegue/servidor.sh | bash
" >/dev/null || { [ -z "${NUEVA:-}" ] || l release-static-ip --static-ip-name $IPN >/dev/null || true; echo "No se pudo crear el servidor."; exit 1; }
elif [ -n "${SOLO_VER:-}" ]; then echo "El servidor ya existe. IP: $(ip)"; exit 0
fi
for _ in $(seq 60); do [ "$(l get-instance-state --instance-name $N --query state.name --output text)" = running ] && break; sleep 5; done
existe l get-static-ip --static-ip-name $IPN || l allocate-static-ip --static-ip-name $IPN >/dev/null
[ "$(l get-static-ip --static-ip-name $IPN --query staticIp.attachedTo --output text)" = $N ] || l attach-static-ip --static-ip-name $IPN --instance-name $N >/dev/null
l put-instance-public-ports --instance-name $N --port-infos fromPort=22,toPort=22,protocol=tcp fromPort=80,toPort=80,protocol=tcp fromPort=443,toPort=443,protocol=tcp fromPort=443,toPort=443,protocol=udp >/dev/null
IP=$(ip)
echo; echo "Servidor en marcha. IP: $IP"
if [ -n "${DOMINIO:-}" ]; then
  echo "Se está instalando solo; tarda unos 15 minutos. Progreso: http://$IP/estado.txt"
  echo "Después abrirá en https://$DOMINIO"
fi
echo "Para un dominio propio: dos registros A con esa IP, @ y *. Luego, en https://lightsail.aws.amazon.com , «$N»,"
echo "«Connect using SSH» y escribe publicar: pide el dominio y las claves."
