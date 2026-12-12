import { instalarConsolaSegura } from "@aspire/core/registro";
import { leerUrlApi } from "@aspire/db";
import { serve } from "@hono/node-server";
import { z } from "zod";

// La API se conecta con el rol aspire_api (solo lectura, sin costos; ADR 0017). Todo el código de
// `core` usa DATABASE_URL, así que aquí se apunta a la URL de la API antes de la primera consulta.
// Falla al arrancar si falta: mejor no levantar que conectar con otro rol.
process.env.DATABASE_URL = leerUrlApi();

// Ningún error llega a la consola con los parámetros de una consulta (pedido-web.md, PW-45).
instalarConsolaSegura();

const { PORT_API: puerto } = z
  .object({ PORT_API: z.coerce.number().int().default(3200) })
  .parse(process.env);

const { crearApp, pasarelaDelEntorno } = await import("./app");
// Las rutas de pago usan la pasarela de `PASARELA` (simulador por defecto, como el worker): falla
// al arrancar si su configuración no sirve (el mensaje nombra la variable, nunca su valor).
pasarelaDelEntorno();
// GET /v1/fotos/{id} lee los archivos: falla al arrancar si falta su almacenamiento (R2).
const { obtenerAlmacenFotos } = await import("@aspire/core");
obtenerAlmacenFotos();
const servidor = serve({ fetch: crearApp().fetch, port: puerto, hostname: "0.0.0.0" }, (info) => {
  console.log(`[api] escuchando en el puerto ${String(info.port)}`);
});

const cerrar = () => servidor.close(() => process.exit(0));
process.on("SIGTERM", cerrar);
process.on("SIGINT", cerrar);
