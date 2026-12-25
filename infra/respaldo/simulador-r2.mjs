// Solo para infra/probar-despliegue.sh: hace de Cloudflare R2 con el bloqueo del bucket puesto. Pasa
// todo a `rclone serve s3` (que guarda archivos y revisa la firma) y, como R2, responde 409 al
// borrar o sobrescribir un objeto que ya existe. No prueba el R2 real.
import { existsSync } from "node:fs";
import { createServer, request } from "node:http";
import { URL } from "node:url";

const BLOQUEADO =
  '<?xml version="1.0" encoding="UTF-8"?><Error><Code>ObjectLockedByBucketPolicy</Code>' +
  "<Message>The object is locked by the bucket policy.</Message></Error>";

createServer((entrada, salida) => {
  const ruta = decodeURIComponent(new URL(entrada.url, "http://r2").pathname);
  const borra =
    entrada.method === "DELETE" || (entrada.method === "POST" && /[?&]delete\b/.test(entrada.url));
  if (borra || (entrada.method === "PUT" && existsSync(`/almacen${ruta}`))) {
    entrada.resume();
    salida.writeHead(409, { "content-type": "application/xml" }).end(BLOQUEADO);
    return;
  }
  const paso = request(
    { host: "s3", port: 9000, path: entrada.url, method: entrada.method, headers: entrada.headers },
    (r) => {
      salida.writeHead(r.statusCode, r.headers);
      r.pipe(salida);
    },
  );
  paso.on("error", () => salida.writeHead(502).end());
  entrada.pipe(paso);
}).listen(9000);
