# Conexión al bucket de respaldos, común a respaldar.sh y restaurar.sh. rclone se configura solo con
# variables: ninguna clave va en un archivo ni en los argumentos de un proceso.
: "${RESPALDO_S3_URL:?}" "${RESPALDO_BUCKET:?}" "${RESPALDO_LLAVE_ID:?}" "${RESPALDO_LLAVE_SECRETA:?}"
export RCLONE_CONFIG=/dev/null
export RCLONE_CONFIG_ALMACEN_TYPE=s3
export RCLONE_CONFIG_ALMACEN_PROVIDER=Cloudflare
export RCLONE_CONFIG_ALMACEN_REGION=auto
export RCLONE_CONFIG_ALMACEN_ENDPOINT="$RESPALDO_S3_URL"
export RCLONE_CONFIG_ALMACEN_ACCESS_KEY_ID="$RESPALDO_LLAVE_ID"
export RCLONE_CONFIG_ALMACEN_SECRET_ACCESS_KEY="$RESPALDO_LLAVE_SECRETA"
# La llave solo ve su bucket: no puede listar ni crear otros.
export RCLONE_CONFIG_ALMACEN_NO_CHECK_BUCKET=true
unset RESPALDO_LLAVE_SECRETA
DESTINO="almacen:$RESPALDO_BUCKET"
