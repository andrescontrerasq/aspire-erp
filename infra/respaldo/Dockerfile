# Respaldo cifrado de PostgreSQL y su restauración. La misma versión mayor que la base: pg_dump no
# puede copiar un servidor más nuevo que él.
#   docker build -t aspire/respaldo infra/respaldo
FROM postgres:18-alpine
# Paquetes de Alpine, firmados: `age` cifra y `rclone` sube a un almacenamiento S3.
RUN apk add --no-cache age rclone && mkdir /respaldo && chown postgres:postgres /respaldo
COPY --chmod=755 respaldar.sh /usr/local/bin/respaldar
COPY --chmod=755 restaurar.sh /usr/local/bin/restaurar
COPY --chmod=644 almacen.sh /usr/local/lib/almacen.sh
USER postgres
ENTRYPOINT []
CMD ["respaldar"]
