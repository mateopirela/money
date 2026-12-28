# Un solo proceso: la web y el turno diario. Los datos van en SQLite, en un disco permanente montado en /data.
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000 LSE_SQLITE=/data/lista.sqlite
COPY package.json ./
COPY config ./config
COPY data ./data
COPY src ./src
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=60s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--no-warnings", "src/web/server.mjs"]
