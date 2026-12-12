# Borsa26 / NEXUS QE — tek konteyner: Vite arayüzü + Express API (server.ts)
# Çok mimarili (amd64 + arm64): Oracle Ampere A1, Koyeb, Fly, Render hepsinde çalışır.

ARG NODE_IMAGE=node:22-bookworm-slim

# 1) Bağımlılıklar + arayüz derlemesi (bun.lock ile birebir aynı sürümler;
#    npm bu projede peer-dependency çakışması verdiği için bun kullanılır)
FROM ${NODE_IMAGE} AS build
WORKDIR /app
RUN npm install -g bun@1.4.4
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build

# 2) Çalışma imajı
FROM ${NODE_IMAGE}
ENV NODE_ENV=production \
    PORT=3000 \
    NEXUS_DATA_DIR=/data
WORKDIR /app
COPY --from=build /app /app
# Depodaki başlangıç verisi; ilk açılışta boş /data birimine kopyalanır.
RUN cp -r /app/nexus-data /app/nexus-data-seed \
 && mkdir -p /data \
 && chown -R node:node /data /app/nexus-data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["sh", "-c", "cp -rn /app/nexus-data-seed/. \"$NEXUS_DATA_DIR\"/ 2>/dev/null; exec node --enable-source-maps server.bundle.mjs"]
