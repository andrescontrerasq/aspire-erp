#!/usr/bin/env bash
# Respaldo de la base: pg_dump → cifrado con la llave pública → bucket. Corre con aspire_respaldo
# (solo lectura). El servidor no tiene la llave privada: ni él puede abrir los respaldos.
#   diario/aspire-AAAAMMDDTHHMMSSZ.dump.age   cada corrida
#   mensual/aspire-AAAAMM.dump.age            la primera corrida buena de cada mes
# Nada se borra desde aquí: lo hace la regla de vencimiento del bucket.
set -euo pipefail
source /usr/local/lib/almacen.sh
: "${RESPALDO_LLAVE_PUBLICA:?}"

marca="$(date -u +%Y%m%dT%H%M%SZ)"
mes="$(TZ=America/Lima date +%Y%m)"
nombre="aspire-$marca.dump.age"
archivo="/respaldo/$nombre"
trap 'rm -f "$archivo"' EXIT
# Restos cifrados de una corrida que se cortó (el disco se llenó, se reinició el servidor).
rm -f /respaldo/*.dump.age

# Primero al disco, ya cifrado, y se sube solo si terminó bien: subir al vuelo dejaría en el bucket
# un respaldo cortado, que el bloqueo no permitiría borrar.
pg_dump --format=custom --no-password | age --encrypt --recipient "$RESPALDO_LLAVE_PUBLICA" --output "$archivo"
tamano="$(stat -c %s "$archivo")"

rclone copyto "$archivo" "$DESTINO/diario/$nombre"
# Se vuelve a leer del bucket: el respaldo cuenta cuando está allá, completo.
subido="$(rclone cat "$DESTINO/diario/$nombre" | sha256sum)"
[ "$subido" = "$(sha256sum < "$archivo")" ] || {
  echo "[alerta] el respaldo $nombre no quedó igual en el bucket" >&2
  exit 1
}

del_mes="$(rclone lsf "$DESTINO/mensual/" --include "aspire-$mes.dump.age")"
if [ -z "$del_mes" ]; then
  rclone copyto "$archivo" "$DESTINO/mensual/aspire-$mes.dump.age"
  echo "[respaldo] copia del mes $mes guardada."
fi
echo "[respaldo] listo: diario/$nombre ($tamano bytes)."
