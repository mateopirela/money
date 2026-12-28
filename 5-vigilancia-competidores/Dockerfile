# Alternativa a Vercel. El ciclo diario hay que llamarlo desde fuera:
#   curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://TU-DOMINIO/api/tick   (cada día, después de las 12:00 UTC)
# --trust-proxy supone un proxy delante que añade X-Forwarded-For; quítalo si el puerto queda expuesto directamente.
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY public ./public
RUN mkdir -p data && chown node:node data
USER node
VOLUME /app/data
EXPOSE 8787
CMD ["node", "src/server.mjs", "--trust-proxy"]
