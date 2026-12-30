# Despliegue en el VPS

Guía para instalar, actualizar y recuperar el ERP en el servidor. Las decisiones y lo descartado están en la [ADR 0022](adr/0022-despliegue-y-respaldos.md).

**Estado (2026-12-24):** todo se probó en local con `infra/probar-despliegue.sh`, que también corre en la CI. **Nada se probó todavía en un VPS real**: lo que falta comprobar ahí está en la sección 9.

## 1. Qué corre en el servidor

| Servicio   | Qué es                                     | Entra desde                                   |
| ---------- | ------------------------------------------ | --------------------------------------------- |
| `caddy`    | HTTPS y control de acceso                  | Internet, puertos 80 y 443                    |
| `erp`      | ERP y caja                                 | Solo `caddy`, y solo para las IP de `ERP_IPS` |
| `worker`   | SUNAT, correos y tareas programadas        | Nadie                                         |
| `api`      | API de la tienda. **Apagada en el piloto** | Solo `caddy`                                  |
| `postgres` | Base de datos                              | Solo los servicios; sin puerto público        |

Roles, migraciones, respaldo y restauración son **tareas**: se lanzan a mano (el respaldo, con un timer) y terminan. Nada migra solo al arrancar.

## 2. Antes de empezar

| Qué                 | Detalle                                                                                                                                                                                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| VPS                 | Debian 13 o Ubuntu 24.04, 2 vCPU y 4 GB. Con la tienda web, 4 vCPU y 8 GB                                                                                                                                                                                                                  |
| Dominio             | Registro `A` de `erp.` con la IP del VPS, en Cloudflare **sin proxy** (nube gris). Sin registro `AAAA`                                                                                                                                                                                     |
| IP de las tiendas   | IP fija de cada una, pedida al proveedor de internet. Si no la dan, hay que montar una VPN antes del piloto                                                                                                                                                                                |
| Bucket de fotos     | R2, privado, con su propia llave (`catalogo.md` 13.4)                                                                                                                                                                                                                                      |
| Bucket de respaldos | R2, sección 3                                                                                                                                                                                                                                                                              |
| Nubefact            | Ruta y token. `NUBEFACT_MODO=demo` hasta terminar las pruebas. `GUIA_REMISION_DESDE` (AAAA-MM-DD) queda **vacía** hasta activar las guías (`facturacion.md`, 13.4): desde ese día ninguna transferencia entre locales sale sin guía aceptada. Al cambiarla se reinician el ERP y el worker |

**Cortafuegos del proveedor** (no `ufw`: Docker abre sus puertos sin pasar por él):

- 22, solo desde la IP de quien administra.
- 80 y 443, desde cualquier lado. El 80 lo necesita Let's Encrypt; Caddy decide quién entra.
- Todo lo demás, cerrado.

**SSH:** solo con llave, sin contraseña (`PasswordAuthentication no`).

## 3. Bucket y llave de los respaldos

1. En Cloudflare → R2, crea el bucket privado `aspire-respaldos`. No uses el de las fotos.
2. En el bucket, agrega dos **reglas de bloqueo** (_bucket lock_): prefijo `diario/`, 35 días; prefijo `mensual/`, 365 días. Impiden borrar y sobrescribir.
3. Agrega dos **reglas de vencimiento** (_lifecycle_): `diario/` a los 36 días y `mensual/` a los 366.
4. Crea una llave de R2 «Object Read & Write» **solo para ese bucket**. No uses una de administrador: esa sí puede quitar el bloqueo.
5. En tu computadora, no en el servidor, crea la llave de cifrado:
   ```bash
   age-keygen -o respaldo-aspire.txt
   ```
   La línea `# public key: age1…` va en `RESPALDO_LLAVE_PUBLICA`. **El archivo se guarda en dos lugares fuera del servidor**: un gestor de contraseñas y una copia en papel o USB. Si se pierde, los respaldos no se pueden abrir.

## 4. Primera instalación

Como `root` en el VPS (`sudo -i`):

1. Instala Docker con su plugin de Compose ([guía oficial](https://docs.docker.com/engine/install/)) y `git`.
2. Crea 4 GB de _swap_. Construir el ERP pide más memoria que usarlo:
   ```bash
   fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
   echo '/swapfile none swap sw 0 0' >> /etc/fstab
   ```
3. Clona el repo con una llave de despliegue de **solo lectura** (GitHub → Settings → Deploy keys):
   ```bash
   git clone git@github.com:andrescontrerasq/aspire-erp.git /opt/aspire && cd /opt/aspire
   ```
4. Crea el archivo de entorno y llénalo. Cada clave sale de `openssl rand -hex 24`:
   ```bash
   install -d -m 700 /etc/aspire
   install -m 600 infra/produccion.env.example /etc/aspire/produccion.env
   nano /etc/aspire/produccion.env
   ```
   **Copia el archivo completo a tu gestor de contraseñas.** El respaldo no lo incluye, y sin `BETTER_AUTH_SECRET` el doble factor restaurado no sirve.
5. Deja un atajo para los comandos de esta guía:
   ```bash
   cat > /usr/local/bin/aspire <<'FIN'
   #!/bin/sh
   cd /opt/aspire && exec docker compose -f infra/docker-compose.prod.yml --env-file /etc/aspire/produccion.env "$@"
   FIN
   chmod 755 /usr/local/bin/aspire
   ```
6. Construye las imágenes, una a la vez:
   ```bash
   sed -i "s/^VERSION=.*/VERSION=$(git rev-parse --short HEAD)/" /etc/aspire/produccion.env
   COMPOSE_PARALLEL_LIMIT=1 aspire --profile tareas build
   ```
7. Prepara la base: roles, tablas, datos base y primer admin:
   ```bash
   aspire up -d --wait postgres
   aspire run --rm roles
   aspire run --rm migrar
   aspire run --rm app-tarea pnpm --filter @aspire/db seed
   aspire run --rm app-tarea pnpm --filter @aspire/core crear-admin
   ```
8. Enciende todo y mira que esté sano:
   ```bash
   aspire up -d --wait
   aspire ps
   aspire logs --tail 20 worker
   ```
   El worker debe decir `[worker] listo` y `pago web apagado`.
9. Haz el primer respaldo y programa los siguientes:
   ```bash
   aspire run --rm respaldo
   install -m 644 infra/systemd/aspire-respaldo.* /etc/systemd/system/
   systemctl daemon-reload && systemctl enable --now aspire-respaldo.timer
   systemctl list-timers aspire-respaldo.timer
   ```
10. Desde una tienda, abre `https://erp.<dominio>`. Con el celular en datos móviles debe responder «Acceso restringido».
11. Restaura el respaldo en otro servidor limpio (sección 7.3). **El piloto no empieza sin esta prueba.**

## 5. Actualizar

Con las tiendas cerradas. Hay unos segundos de corte.

```bash
cd /opt/aspire && git log --oneline -1          # anota el commit actual, para volver atrás
aspire run --rm respaldo                        # siempre, antes de migrar
git pull --ff-only
sed -i "s/^VERSION=.*/VERSION=$(git rev-parse --short HEAD)/" /etc/aspire/produccion.env
COMPOSE_PARALLEL_LIMIT=1 aspire --profile tareas build
aspire stop erp worker
aspire run --rm roles
aspire run --rm migrar
aspire up -d --wait
```

Después: ingresa, mira una venta reciente y revisa `aspire logs --tail 50 worker`.

Las imágenes anteriores se quedan para volver atrás. Cuando haya más de tres versiones, mira la lista con `docker images 'aspire/*'` y borra las viejas por su etiqueta.

## 6. Volver atrás

**La versión nueva falla y las migraciones solo agregaron cosas** (lo normal): se vuelve al código anterior y la base se queda como está.

```bash
cd /opt/aspire && git checkout <commit anterior>
sed -i "s/^VERSION=.*/VERSION=<commit anterior>/" /etc/aspire/produccion.env
aspire up -d --wait
```

`VERSION` debe ser igual a la etiqueta de la imagen (`docker images 'aspire/*'`). Para actualizar de nuevo: `git checkout main`.

**La migración cambió o borró datos, o se dañaron:** se restaura el respaldo hecho antes de actualizar (7.2). Se pierde lo registrado después de ese respaldo.

## 7. Restaurar

La llave privada entra desde **tu computadora** por SSH y no se guarda en el servidor. `restaurar` solo acepta una base vacía; si la llave no es o el archivo está cortado, no deja nada a medias.

Ver los respaldos disponibles:

```bash
aspire run --rm restaurar
```

### 7.1 Prueba mensual

En una base aparte del mismo servidor, sin tocar la real. En el VPS:

```bash
aspire exec postgres psql -U aspire -d postgres -c 'create database prueba_restauracion'
aspire run --rm roles sh -c 'ADMIN_DATABASE_URL="${ADMIN_DATABASE_URL%/aspire}/prueba_restauracion" pnpm --filter @aspire/db roles'
```

Desde tu computadora (en Git Bash; en PowerShell, `<` no funciona):

```bash
ssh root@<vps> 'aspire run --rm -T -e PGDATABASE=prueba_restauracion restaurar restaurar ultimo' < respaldo-aspire.txt
```

En el VPS, compara con la base real y borra **solo la de prueba**:

```bash
for base in aspire prueba_restauracion; do
  aspire exec -T postgres psql -U aspire -d $base -c 'select count(*) as ventas, max(created_at) as ultima from erp.venta'
done
aspire exec postgres psql -U aspire -d postgres -c 'drop database prueba_restauracion'
```

Anota el resultado en la sección 10.

### 7.2 Reemplazar la base dañada en el mismo servidor

La base dañada se conserva con otro nombre.

```bash
aspire --profile tienda stop erp worker api
aspire exec postgres psql -U aspire -d postgres -c 'alter database aspire rename to aspire_previa' -c 'create database aspire'
aspire run --rm roles
```

Desde tu computadora:

```bash
ssh root@<vps> 'aspire run --rm -T restaurar restaurar ultimo' < respaldo-aspire.txt
```

Después lee **7.4 antes de encender**, y sigue en el VPS:

```bash
aspire run --rm migrar
aspire up -d --wait
```

### 7.3 Servidor perdido

En uno nuevo, sigue la sección 4 hasta el paso 6 con el archivo de entorno guardado. Luego:

1. `aspire up -d --wait postgres` y `aspire run --rm roles`. **No corras `migrar` antes de restaurar**: la base debe estar vacía.
2. Restaura desde tu computadora, como en 7.2.
3. Lee 7.4, y luego `aspire run --rm migrar` y `aspire up -d --wait`.
4. Cambia el registro `A` del dominio a la IP nueva y programa el respaldo (paso 9).

Para **probar** esto sin apagar el servidor real, detente después del paso 2: no enciendas `worker` ni `erp` en el segundo servidor, porque enviarían comprobantes y correos de verdad.

### 7.4 Comprobantes emitidos después del respaldo

Las ventas posteriores al respaldo ya no están en la base, pero **sus comprobantes sí llegaron a SUNAT**. Si el ERP vuelve a vender sin más, reutilizaría esos números. Antes de encender:

1. En el panel de Nubefact, anota el último número de cada serie.
2. Compáralo con la base:
   ```bash
   aspire exec postgres psql -U aspire -d aspire -c 'select * from erp.serie'
   ```
3. Si Nubefact va más adelante, **no enciendas la caja**. No hay todavía un procedimiento aprobado para adelantar una serie y registrar esas ventas: se decide con el contador (sección 9).

## 8. Operación

| Tarea                      | Cómo                                                                                                 |
| -------------------------- | ---------------------------------------------------------------------------------------------------- |
| Ver si el respaldo corrió  | `journalctl -u aspire-respaldo -n 30`. Una vez por semana: **hoy nadie avisa si falla**              |
| Cambió la IP de una tienda | `aspire logs --tail 50 caddy` muestra las IP rechazadas. Se corrige `ERP_IPS` y `aspire up -d caddy` |
| Espacio en disco           | `df -h` y `docker system df`                                                                         |
| Reinicio del servidor      | Los servicios vuelven solos; `aspire ps` para confirmar                                              |

**Cambiar claves.** Se edita `/etc/aspire/produccion.env`, se actualiza la copia del gestor y:

| Clave                    | Pasos y efecto                                                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `DB_*_PASSWORD`          | `aspire run --rm roles` y `aspire up -d --wait`. Unos segundos de corte                                                               |
| `POSTGRES_PASSWORD`      | Primero en la base: `aspire exec postgres psql -U aspire -d aspire -c '\password aspire'`. Luego el archivo                           |
| `BETTER_AUTH_SECRET`     | Cierra todas las sesiones y **anula el 2FA de todos**: hay que configurarlo de nuevo. Solo si se filtró                               |
| Nubefact, R2, Resend     | Se crea la nueva, `aspire up -d --wait` y se borra la vieja                                                                           |
| Llave de cifrado (`age`) | La nueva solo abre los respaldos nuevos: la anterior se guarda 12 meses                                                               |
| Token de la tienda       | `aspire run --rm app-tarea pnpm --filter @aspire/core token-tienda crear <nombre>`, se cambia en la tienda y se desactiva el anterior |
| `TIENDA_SECRETO_FIRMA`   | El mismo valor en el ERP y en la tienda, a la vez. Entre un cambio y otro, los eventos fallan y se reintentan                         |

**Borrado automático de datos personales** (`docs/modulos/clientes.md`, 14.8). Sale apagado: el worker solo escribe cuántos pedidos web y casos de garantía ya cumplieron su plazo (`aspire logs worker | grep "borrado automático"`). Para encenderlo, con los plazos confirmados por el abogado y ese número revisado: `BORRADO_DATOS_AUTOMATICO=si` y `aspire up -d worker`. **No se puede deshacer.**

**Evento `pedido_anonimizado`** (`docs/modulos/clientes.md`, 14.8). Sale retenido: queda guardado en el outbox y el worker escribe cuántos hay al arrancar y cada día (`aspire logs worker | grep retenido`). Cuando la versión publicada de `Aspire-Shop` ya lo procese: `TIENDA_ACEPTA_PEDIDO_ANONIMIZADO=si` y `aspire up -d worker`; sale todo lo guardado. Si la tienda falla justo entonces, un evento con más de 24 h queda «fallido» al primer intento: se vuelve a mandar con «Reintentar», en el aviso del encabezado.

**Abrir la tienda web** (cuando pase su puerta de control): `PASARELA=izipay` con sus credenciales, `SITIO_TIENDA=tienda`, `API_HOST`, `TIENDA_IPS` y `TIENDA_EVENTOS_URL` con su secreto. Luego `aspire --profile tienda build` y `aspire --profile tienda up -d --wait`. Si la tienda corre en el mismo VPS, sus visitas a la API pueden llegar con una IP interna de Docker: se comprueba en el registro de Caddy antes de llenar `TIENDA_IPS`.

## 9. Lo que falta comprobar o decidir

**Solo en el VPS real:**

- [ ] Certificado de Let's Encrypt y DNS.
- [ ] Caddy ve la IP real de los clientes y no la de Docker. Si viera la de Docker, la lista de IP no serviría: es lo primero que se mira.
- [ ] El cortafuegos deja cerrado todo lo demás (se revisa desde fuera).
- [ ] La construcción alcanza con 4 GB y _swap_.
- [ ] R2: subir, leer, y que la llave del servidor no pueda borrar, sobrescribir ni quitar el bloqueo.
- [ ] El timer corre a las 23:30 de Lima.
- [ ] Los servicios vuelven solos tras reiniciar.
- [ ] Velocidad de la caja desde una tienda.

**Por decidir:**

- Qué hacer con los comprobantes emitidos después del respaldo que se restaura (7.4).
- Un aviso automático cuando el respaldo falle.
- Si un respaldo al día basta. Para agregar otro, una línea `OnCalendar` más en el timer.

## 10. Pruebas de restauración

| Fecha      | Dónde                                                          | Respaldo | Resultado                                              |
| ---------- | -------------------------------------------------------------- | -------- | ------------------------------------------------------ |
| 2026-12-24 | Local, PostgreSQL limpio, datos demo y almacenamiento simulado | Diario   | Base idéntica (tablas, permisos, triggers y funciones) |
