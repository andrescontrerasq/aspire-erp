#!/usr/bin/env bash
# Restaura un respaldo en una base VACÍA donde ya corrió la tarea `roles`. La llave privada entra
# por la entrada estándar: no se guarda en el servidor ni pasa por los argumentos.
#   restaurar lista                         muestra los respaldos
#   restaurar ultimo < llave-privada.txt    el diario más reciente
#   restaurar diario/aspire-….dump.age < llave-privada.txt
set -euo pipefail
source /usr/local/lib/almacen.sh

objeto="${1:?Falta qué restaurar: lista, ultimo o la ruta de un respaldo}"
if [ "$objeto" = lista ]; then
  rclone lsl "$DESTINO" --include '*.dump.age' | sort -k4
  exit 0
fi
if [ "$objeto" = ultimo ]; then
  objeto="$(rclone lsf "$DESTINO/diario/" --include '*.dump.age' | sort | tail -n 1)"
  [ -n "$objeto" ] || { echo "No hay respaldos diarios en el bucket." >&2; exit 1; }
  objeto="diario/$objeto"
fi

# Nunca sobre una base con datos: se restaura en una nueva y luego se decide.
ocupada="$(psql --no-password -v ON_ERROR_STOP=1 -Atc "
  select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p') and n.nspname not in ('pg_catalog', 'information_schema')
    and n.nspname not like 'pg_toast%'")"
[ "$ocupada" = 0 ] || {
  echo "La base $PGDATABASE de $PGHOST tiene $ocupada tablas: restaura solo en una base vacía." >&2
  exit 1
}
roles="$(psql --no-password -v ON_ERROR_STOP=1 -Atc \
  "select count(*) from pg_roles where rolname in ('aspire_migrator', 'aspire_app', 'aspire_analytics', 'aspire_api')")"
[ "$roles" = 4 ] || { echo "Faltan los roles del ERP: corre antes la tarea roles." >&2; exit 1; }

echo "[restaurar] $objeto → base $PGDATABASE de $PGHOST"
# Los esquemas vacíos que creó `roles` también vienen en el respaldo. Sin `cascade`: si tuvieran
# algo, falla. El `commit` sale solo si se leyó y descifró todo: si el archivo está cortado o la
# llave no es, la base queda como estaba. Los datos sin cifrar nunca tocan el disco.
{
  echo 'begin; drop schema if exists pgboss; drop schema if exists analytics; drop schema if exists ml;'
  rclone cat "$DESTINO/$objeto" | age --decrypt --identity <(cat <&3) |
    pg_restore --exit-on-error --file=- && echo 'commit;'
} 3<&0 | psql --no-password --quiet -v ON_ERROR_STOP=1 --file=- >/dev/null
echo "[restaurar] listo."
