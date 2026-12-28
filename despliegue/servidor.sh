#!/bin/bash
# Prepara un servidor Ubuntu nuevo. Se pega en el panel del alojamiento al crearlo, como «user data»:
#   #!/bin/bash
#   curl -fsSL https://raw.githubusercontent.com/mateopirela/money/main/despliegue/servidor.sh | bash
# Con DOMINIO en el entorno, además publica los cinco sin preguntar nada.
set -euxo pipefail
mkdir -p /run/money-espera
# Mientras no haya web, el puerto 80 dice en qué paso va: es la única forma de verlo sin SSH. Solo nombres de pasos;
# el registro completo queda en /var/log/cloud-init-output.log. Sin privilegios y una hora como mucho.
fase() { echo "$(date -u +%T) $*" >> /run/money-espera/estado.txt; }
systemctl is-active -q money-espera || [ -f /etc/money/publicado ] || systemd-run --unit=money-espera -p DynamicUser=yes -p AmbientCapabilities=CAP_NET_BIND_SERVICE -p RuntimeMaxSec=3600 python3 -m http.server 80 --directory /run/money-espera || true
trap 'fase "FALLO en la línea $LINENO de servidor.sh"' ERR
fase "preparando el sistema"
export DEBIAN_FRONTEND=noninteractive
if ! swapon --show | grep -q .; then
  fallocate -l 4G /swap && chmod 600 /swap && mkswap /swap && swapon /swap && echo '/swap none swap sw 0 0' >> /etc/fstab
fi
apt-get update -q && apt-get install -yq git curl unattended-upgrades
fase "instalando Docker"
command -v docker >/dev/null || curl -fsSL https://get.docker.com | sh
# Ubuntu bloquea los espacios de nombres de usuario que necesita el sandbox de Chromium (producto 3).
if [ -e /proc/sys/kernel/apparmor_restrict_unprivileged_userns ]; then
  echo 'kernel.apparmor_restrict_unprivileged_userns=0' > /etc/sysctl.d/60-money.conf && sysctl -p /etc/sysctl.d/60-money.conf
fi
# Los puertos que publica Docker no pasan por ufw; solo se publican 80 y 443.
if command -v ufw >/dev/null; then ufw allow OpenSSH; ufw allow 80/tcp; ufw allow 443; fi
fase "descargando el código"
[ -d /opt/money ] || git clone -q https://github.com/mateopirela/money.git /opt/money
ln -sf /opt/money/despliegue/publicar /usr/local/bin/publicar
cat > /etc/systemd/system/money-actualizar.service <<'U'
[Unit]
Description=Publica lo nuevo de main
After=docker.service network-online.target
[Service]
Type=oneshot
ExecStart=/usr/local/bin/publicar actualizar
U
cat > /etc/systemd/system/money-actualizar.timer <<'U'
[Timer]
OnBootSec=3min
OnUnitActiveSec=10min
[Install]
WantedBy=timers.target
U
systemctl daemon-reload && systemctl enable --now money-actualizar.timer
touch /root/servidor-listo
if [ -n "${DOMINIO:-}" ]; then publicar primera "$DOMINIO"; fi
