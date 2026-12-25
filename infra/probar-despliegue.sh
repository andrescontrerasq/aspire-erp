#!/usr/bin/env bash
# Levanta el Compose de producción en este equipo con claves al azar y datos demo, comprueba que
# todo responde y lo borra al terminar. Usa su propio proyecto de Docker (aspire-prueba): no toca
# la base de desarrollo ni ningún .env. Lo corre también la CI.
#   bash infra/probar-despliegue.sh            construye, prueba y borra
#   CONSERVAR=1 bash infra/probar-despliegue.sh   lo deja encendido para verlo en el navegador
#   SIN_CONSTRUIR=1 …                          usa las imágenes ya construidas (aspire/*:prueba)
set -euo pipefail
cd "$(dirname "$0")/.."
# Git Bash cambiaría las rutas de los contenedores (/datos) por rutas de Windows.
export MSYS_NO_PATHCONV=1

azar() { node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"; }
paso() { printf '\n▶ %s\n' "$*"; }
fallar() { printf '✗ %s\n' "$*" >&2; exit 1; }

entorno="$(mktemp)"
cat > "$entorno" <<ENV
VERSION=prueba
POSTGRES_PASSWORD=$(azar)
DB_MIGRATOR_PASSWORD=$(azar)
DB_APP_PASSWORD=$(azar)
DB_ANALYTICS_PASSWORD=$(azar)
DB_API_PASSWORD=$(azar)
BETTER_AUTH_SECRET=$(azar)
BETTER_AUTH_URL=http://localhost:${PUERTO_ERP_PRUEBA:-8300}
CODIGOS_WEB_CLAVE=$(azar)
NUBEFACT_MODO=falso
FACTURACION_DESDE=2026-01-01
FOTOS_ALMACEN=carpeta
PASARELA=ninguna
CORREO=archivo
ENTORNO_TAREAS=development
ENV
ruta_entorno="$entorno"
command -v cygpath >/dev/null && ruta_entorno="$(cygpath -m "$entorno")"

dc() {
  docker compose -p aspire-prueba --env-file "$ruta_entorno" \
    -f infra/docker-compose.prod.yml -f infra/docker-compose.prueba.yml "$@"
}
limpiar() {
  codigo=$?
  if [ "$codigo" -ne 0 ]; then dc --profile tienda logs --tail 40 || true; fi
  if [ "${CONSERVAR:-}" = 1 ]; then
    echo "Encendido (proyecto aspire-prueba). Claves en $entorno"
  else
    dc --profile tienda --profile tareas down -v --remove-orphans >/dev/null 2>&1 || true
    rm -f "$entorno"
  fi
  exit "$codigo"
}
trap limpiar EXIT

sql() { dc exec -T postgres psql -U aspire -d aspire -v ON_ERROR_STOP=1 -Atc "$1"; }
esperar() { # esperar <segundos> <descripción> <comando…>
  local hasta=$((SECONDS + $1)) que="$2"
  shift 2
  until "$@" >/dev/null 2>&1; do
    [ "$SECONDS" -lt "$hasta" ] || fallar "No llegó a tiempo: $que"
    sleep 1
  done
  echo "✓ $que"
}

# Restos de una corrida interrumpida: el volumen guardaría otra clave de PostgreSQL.
dc --profile tienda --profile tareas down -v --remove-orphans >/dev/null 2>&1 || true

if [ "${SIN_CONSTRUIR:-}" != 1 ]; then
  paso "Construir las imágenes"
  for servicio in erp worker api roles; do dc --profile tienda --profile tareas build "$servicio"; done
fi

paso "Base de datos, roles y migraciones"
dc up -d --wait postgres
[ -z "$(docker port "$(dc ps -q postgres)")" ] || fallar "PostgreSQL publica un puerto"
echo "✓ PostgreSQL sin puerto público"
dc run --rm roles
dc run --rm migrar >/dev/null
echo "✓ $(sql 'select count(*) from drizzle.__drizzle_migrations') migraciones aplicadas"

paso "Datos demo"
dc run --rm app-tarea pnpm --filter @aspire/db seed --demo >/dev/null
# El comando deja las claves demo en un archivo del contenedor, que se borra con él.
dc run --rm --user root app-tarea sh -c \
  'pnpm --filter @aspire/core seed:usuarios && pnpm --filter @aspire/core seed:stock' >/dev/null
echo "✓ $(sql 'select count(*) from erp.usuario') usuarios, $(sql 'select count(*) from erp.sku') SKU"

paso "ERP, worker y API"
dc --profile tienda up -d --wait erp worker api
echo "✓ ERP y API responden"
listo_worker() { dc logs worker | grep -q '\[worker\] listo'; }
esperar 60 "Worker listo" listo_worker
dc logs worker | grep -q 'pago web apagado' || fallar "El worker no apagó los pagos web"
[ "$(sql "select pg_get_userbyid(nspowner) from pg_namespace where nspname = 'pgboss'")" = aspire_app ] ||
  fallar "El esquema pgboss no es de aspire_app"
echo "✓ pg-boss creó su esquema con aspire_app ($(sql 'select version from pgboss.version'))"
trabajo_hecho() { [ "$(sql "select count(*) from pgboss.job where state = 'completed'")" -gt 0 ]; }
esperar 100 "El worker completó una tarea programada" trabajo_hecho

codigo="$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:${PUERTO_ERP_PRUEBA:-8300}/ingresar")"
[ "$codigo" = 200 ] || fallar "/ingresar respondió $codigo"
echo "✓ /ingresar responde 200"
for servicio in erp worker api; do
  [ "$(dc exec -T "$servicio" id -u)" = 1000 ] || fallar "$servicio corre como root"
done
echo "✓ Ningún servicio propio corre como root"

printf '\n✓ Despliegue de prueba completo\n'
