#!/bin/bash
# Crea en AWS Lightsail el servidor de los cinco productos. Se ejecuta en CloudShell, dentro de tu cuenta:
#   curl -fsSL https://raw.githubusercontent.com/mateopirela/money/main/despliegue/aws.sh | bash
# Repetirlo no crea un segundo servidor.
set -euo pipefail
export AWS_REGION=${REGION:-us-east-1} AWS_DEFAULT_REGION=${REGION:-us-east-1} AWS_PAGER=""
N=money
l() { aws lightsail "$@"; }
if ! l get-instance --instance-name $N >/dev/null 2>&1; then
  # El plan Linux más barato con 2 GB e IPv4 pública.
  read -r PLAN PRECIO < <(l get-bundles --query 'sort_by(bundles[?isActive && ramSizeInGb==`2.0` && publicIpv4AddressCount==`1` && contains(supportedPlatforms, `LINUX_UNIX`)], &price)[0].[bundleId,price]' --output text)
  [ -n "${PLAN:-}" ] && [ "$PLAN" != None ] || { echo "No encuentro el plan de 2 GB en $AWS_REGION."; exit 1; }
  echo "Creando el servidor ($PLAN, \$$PRECIO al mes, se paga por horas)..."
  l create-instances --instance-names $N --availability-zone "${AWS_REGION}a" --blueprint-id ubuntu_24_04 --bundle-id "$PLAN" \
    --add-ons 'addOnType=AutoSnapshot,autoSnapshotAddOnRequest={snapshotTimeOfDay=08:00}' \
    --user-data $'#!/bin/bash\ncurl -fsSL https://raw.githubusercontent.com/mateopirela/money/main/despliegue/servidor.sh | bash\n' >/dev/null
fi
for _ in $(seq 60); do [ "$(l get-instance-state --instance-name $N --query state.name --output text)" = running ] && break; sleep 5; done
l get-static-ip --static-ip-name $N >/dev/null 2>&1 || l allocate-static-ip --static-ip-name $N >/dev/null
[ "$(l get-static-ip --static-ip-name $N --query staticIp.attachedTo --output text)" = $N ] || l attach-static-ip --static-ip-name $N --instance-name $N >/dev/null
l put-instance-public-ports --instance-name $N --port-infos fromPort=22,toPort=22,protocol=tcp fromPort=80,toPort=80,protocol=tcp fromPort=443,toPort=443,protocol=tcp fromPort=443,toPort=443,protocol=udp >/dev/null
echo; echo "Listo. IP del servidor: $(l get-static-ip --static-ip-name $N --query staticIp.ipAddress --output text)"
echo "En tu DNS crea dos registros A con esa IP: uno llamado @ y otro llamado *"
echo "En unos 5 minutos abre https://lightsail.aws.amazon.com , entra en «$N», pulsa «Connect using SSH» y escribe: publicar"
