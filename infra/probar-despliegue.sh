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

# Red de la prueba: de aquí salen las IP «permitidas» y las «de fuera».
RED_PRUEBA=172.31.250
entorno="$(mktemp)"
cat > "$entorno" <<ENV
VERSION=prueba
POSTGRES_PASSWORD=$(azar)
DB_MIGRATOR_PASSWORD=$(azar)
DB_APP_PASSWORD=$(azar)
DB_ANALYTICS_PASSWORD=$(azar)
DB_API_PASSWORD=$(azar)
DB_RESPALDO_PASSWORD=$(azar)
BETTER_AUTH_SECRET=$(azar)
BETTER_AUTH_URL=https://erp.localhost:${PUERTO_PRUEBA:-8443}
ACME_EMAIL=prueba@ejemplo.pe
ERP_HOST=erp.localhost
ERP_IPS=$RED_PRUEBA.0/28
SITIO_TIENDA=tienda
API_HOST=api.localhost
TIENDA_IPS=$RED_PRUEBA.20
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

paso "Roles (ADR 0017)"
# rechaza <rol> <descripción> <sql>: la base debe negarse por permisos, no por otro error.
rechaza() {
  local salida
  salida="$(dc exec -T postgres psql -U "$1" -d aspire -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -Atc "$3" 2>&1)" &&
    fallar "$1 pudo $2"
  grep -qE '42501|25006' <<<"$salida" || fallar "$1 al $2 falló por otra causa: $salida"
  echo "✓ $1 no puede $2"
}
rechaza aspire_app "crear tablas en erp" "create table erp.intrusa (id int)"
rechaza aspire_app "apagar triggers" "alter table erp.movimiento_kardex disable trigger all"
rechaza aspire_api "leer clientes" "select * from erp.cliente"
rechaza aspire_respaldo "escribir" "update erp.producto set nombre = nombre"
rechaza aspire_respaldo "escribir aunque quite el modo de solo lectura" \
  "set default_transaction_read_only = off; begin read write; update erp.producto set nombre = nombre"
rechaza aspire_respaldo "crear esquemas" "begin read write; create schema intruso"

paso "Actualización de pg-boss con el rol del worker"
# Se devuelve el esquema a una versión anterior con el propio pg-boss y se reinicia el worker: debe
# migrarlo solo, como pasará cuando una versión nueva de la dependencia traiga cambios.
version_boss="$(sql 'select version from pgboss.version')"
dc stop worker >/dev/null 2>&1
for salto in 0 1 2; do
  dc run --rm -T --no-deps worker node -e \
    "console.log(require('pg-boss').getRollbackPlans('pgboss', $((version_boss - salto))))" |
    dc exec -T postgres psql -q -U aspire_app -d aspire -v ON_ERROR_STOP=1 >/dev/null
done
[ "$(sql 'select version from pgboss.version')" = "$((version_boss - 3))" ] ||
  fallar "No se pudo devolver pg-boss a una versión anterior"
dc up -d worker >/dev/null 2>&1
boss_al_dia() { [ "$(sql 'select version from pgboss.version')" = "$version_boss" ]; }
esperar 60 "aspire_app migró pg-boss de la $((version_boss - 3)) a la $version_boss" boss_al_dia

paso "Caddy: HTTPS, IP permitidas y x-forwarded-for"
dc up -d caddy
# Los nombres *.localhost usan el certificado interno de Caddy. Cada visita sale de un contenedor
# con IP fija en la red `borde`; -k porque ese certificado no es público.
ip_caddy="$RED_PRUEBA.2"
visita() { # visita <último número de la IP> <argumentos de curl…>
  local ip="$RED_PRUEBA.$1"
  shift
  docker run --rm --network aspire-prueba_borde --ip "$ip" curlimages/curl:8.17.0 -sk --max-time 15 \
    --resolve "erp.localhost:443:$ip_caddy" --resolve "api.localhost:443:$ip_caddy" \
    --resolve "erp.localhost:80:$ip_caddy" "$@"
}
estado() { visita "$1" -o /dev/null -w '%{http_code}' "${@:2}"; }
espera_estado() { # espera_estado <esperado> <descripción> <ip> <argumentos…>
  local obtenido
  obtenido="$(estado "${@:3}")" || true
  [ "$obtenido" = "$1" ] || fallar "$2: esperaba $1 y respondió $obtenido"
  echo "✓ $2 ($1)"
}
caddy_responde() { [ "$(estado 10 https://erp.localhost/ingresar)" = 200 ]; }
esperar 40 "ERP por HTTPS desde una IP permitida" caddy_responde
espera_estado 308 "HTTP redirige a HTTPS" 10 http://erp.localhost/ingresar
espera_estado 403 "ERP desde otra IP" 30 https://erp.localhost/ingresar
espera_estado 403 "ERP desde otra IP que finge una permitida" 30 \
  -H "X-Forwarded-For: $RED_PRUEBA.10" https://erp.localhost/ingresar
visita 10 -D - -o /dev/null https://erp.localhost/ingresar |
  grep -qi '^strict-transport-security: max-age=31536000' || fallar "Falta HSTS"
echo "✓ HSTS"
espera_estado 401 "API desde la tienda, sin token" 20 https://api.localhost/v1/catalogo/instantanea
espera_estado 403 "API desde otra IP" 30 https://api.localhost/v1/catalogo/instantanea
espera_estado 403 "/salud no se publica" 20 https://api.localhost/salud
espera_estado 401 "Aviso de pago público, firma inválida" 30 -X POST \
  -H 'content-type: application/json' -d '{"kr-answer":"{}","kr-hash":"x"}' \
  https://api.localhost/v1/pasarela/aviso
espera_estado 403 "Aviso de pago solo por POST" 30 https://api.localhost/v1/pasarela/aviso
# Lo que recibe el ERP: la IP de la conexión, no la que escribe el cliente. Se mira con un servidor
# de eco en el lugar del ERP, detrás del mismo Caddyfile.
eco="$(dc run --rm -d --no-deps --name aspire-prueba-eco --entrypoint node erp -e \
  "require('http').createServer((q,r)=>r.end(q.headers['x-forwarded-for'])).listen(3000)")"
docker network disconnect aspire-prueba_borde "$eco" 2>/dev/null || true
dc stop erp >/dev/null 2>&1
docker network connect --alias erp aspire-prueba_borde "$eco"
recibida=""
for _ in 1 2 3 4 5 6 7 8 9 10; do
  recibida="$(visita 10 -H 'X-Forwarded-For: 9.9.9.9' https://erp.localhost/)" || true
  [ -n "$recibida" ] && break
  sleep 1
done
docker rm -f "$eco" >/dev/null
dc up -d --wait erp >/dev/null 2>&1
[ "$recibida" = "$RED_PRUEBA.10" ] || fallar "x-forwarded-for llegó como «$recibida»"
echo "✓ x-forwarded-for lleva la IP real aunque el cliente mande otra"
if dc logs caddy | grep '"logger":"http.log.access' | grep -qE '"uri"|kr-|"headers"'; then
  fallar "El registro de Caddy guarda rutas o cabeceras"
fi
echo "✓ El registro de rechazos no guarda rutas ni cabeceras"
for servicio in erp worker api; do
  [ "$(dc exec -T "$servicio" id -u)" = 1000 ] || fallar "$servicio corre como root"
done
echo "✓ Ningún servicio propio corre como root"

printf '\n✓ Despliegue de prueba completo\n'
