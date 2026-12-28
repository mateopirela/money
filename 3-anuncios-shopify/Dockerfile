# SIN PROBAR: esta imagen no se ha construido nunca (no había Docker donde se escribió). Constrúyela y mira /healthz antes de publicar.
FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium chromium-sandbox fonts-liberation fonts-noto-color-emoji ca-certificates tini \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY tests/fixtures ./tests/fixtures
# Chromium dibuja con sandbox o no dibuja. El seccomp por defecto de Docker puede impedirlo: ver README, "Sandbox de Chromium".
ENV NODE_ENV=production NODE_NO_WARNINGS=1 DATA_DIR=/data CHROMIUM_PATH=/usr/bin/chromium PORT=8080
RUN mkdir /data && chown node:node /data
# Sin VOLUME: hay plataformas que lo rechazan. Monta un disco persistente en DATA_DIR; sin él se pierden los pedidos al reiniciar.
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# El disco montado suele ser de root: se arranca como root solo para dárselo a `node`, y el servidor corre ya sin privilegios.
# tini recoge los procesos que deja Chromium.
ENTRYPOINT ["/usr/bin/tini", "--", "/bin/sh", "-c", "set -e; if [ \"$(id -u)\" = 0 ]; then mkdir -p \"$DATA_DIR\"; find \"$DATA_DIR\" ! -user node -exec chown -h node:node {} +; export HOME=/home/node; exec setpriv --reuid=node --regid=node --init-groups \"$@\"; fi; exec \"$@\"", "start"]
CMD ["node", "src/shop/server.mjs"]
