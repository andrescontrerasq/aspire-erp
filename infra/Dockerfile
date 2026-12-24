# Imágenes de producción del ERP. Se construyen desde la raíz del repo:
#   docker build -f infra/Dockerfile --target erp .        (también worker, api y herramientas)
# Ninguna lleva secretos: todo llega por variables de entorno al arrancar (.dockerignore deja
# fuera los .env). Todas corren con el usuario `node`, sin privilegios.

FROM node:26-bookworm-slim AS base
# La misma versión que `packageManager` en package.json (Node 26 ya no trae corepack).
RUN npm install --global pnpm@12.18.0 && npm cache clean --force
ENV CI=1 NEXT_TELEMETRY_DISABLED=1
WORKDIR /repo

# Las dependencias se descargan solo con el lockfile: esta capa se reutiliza si no cambia.
FROM base AS fuente
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .

FROM fuente AS erp-build
RUN pnpm install --offline --frozen-lockfile --filter "@aspire/erp..."
# `standalone`: Next copia solo lo que el servidor usa (next.config.ts).
RUN ASPIRE_STANDALONE=1 NODE_OPTIONS=--max-old-space-size=3072 pnpm --filter @aspire/erp build

# worker y api corren con tsx, como en desarrollo: los paquetes internos exportan TypeScript. Se
# instala en el sitio y no con `pnpm deploy --legacy`, que vuelve a resolver versiones sin el lockfile.
FROM fuente AS worker-build
RUN pnpm install --offline --frozen-lockfile --prod --filter "@aspire/worker..."

FROM fuente AS api-build
RUN pnpm install --offline --frozen-lockfile --prod --filter "@aspire/api..."

FROM node:26-bookworm-slim AS ejecucion
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
# Carpetas con volumen: nacen del usuario `node` para que pueda escribir en ellas.
RUN mkdir -p /datos/fotos /datos/correos && chown -R node:node /datos
WORKDIR /app
USER node

FROM ejecucion AS erp
COPY --from=erp-build --chown=node:node /repo/apps/erp/.next/standalone ./
COPY --from=erp-build --chown=node:node /repo/apps/erp/.next/static ./apps/erp/.next/static
COPY --from=erp-build --chown=node:node /repo/apps/erp/public ./apps/erp/public
ENV HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app/apps/erp
EXPOSE 3000
CMD ["node", "server.js"]

FROM ejecucion AS worker
COPY --from=worker-build /repo/node_modules ./node_modules
COPY --from=worker-build /repo/packages ./packages
COPY --from=worker-build /repo/apps/worker ./apps/worker
WORKDIR /app/apps/worker
CMD ["node", "--import", "tsx", "src/index.ts"]

FROM ejecucion AS api
COPY --from=api-build /repo/node_modules ./node_modules
COPY --from=api-build /repo/packages ./packages
COPY --from=api-build /repo/apps/api ./apps/api
WORKDIR /app/apps/api
ENV PORT_API=3200
EXPOSE 3200
CMD ["node", "--import", "tsx", "src/index.ts"]

# Tareas a mano: roles, migraciones, datos base, primer admin y tokens de la tienda. Lleva las
# dependencias de desarrollo (drizzle-kit, tsx); no queda encendida ni recibe tráfico.
FROM fuente AS herramientas
RUN pnpm install --offline --frozen-lockfile --filter "@aspire/db..." --filter "@aspire/core..."
# Sin esto, pnpm reinstala antes de cada comando (y las tareas corren sin internet).
ENV pnpm_config_verify_deps_before_run=false
USER node
CMD ["node", "--version"]
