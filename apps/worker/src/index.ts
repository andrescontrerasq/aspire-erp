import {
  depurar,
  leerEstadoCola,
  limpiarFotosReemplazadas,
  obtenerAlmacenFotos,
  listarPorConciliar,
  marcarEnviado,
  pausarCola,
  procesarComprobante,
  registrarFalloDeEnvio,
  tomarLote,
  vencerReservas,
  type MotivoDetencion,
} from "@aspire/core";
import { leerUrlBaseDatos } from "@aspire/db";
import { leerFacturacionDesde, proveedorDesdeEntorno } from "@aspire/sunat";
import { PgBoss, type Job } from "pg-boss";
import {
  COLAS_FACTURACION,
  manejarConciliar,
  manejarEmitir,
  type DatosEmitir,
  type DependenciasFacturacion,
} from "./facturacion";
import { COLAS_FOTOS, manejarLimpiarFotos } from "./fotos";
import { COLAS_PEDIDOS, manejarVencerReservas } from "./pedidos";
import { iniciarDepuracion, iniciarPublicador, leerConfigTienda } from "./tienda";

// Procesa trabajos en segundo plano: envío a SUNAT, guías de remisión y correos.

// El esquema pgboss lo crea `pnpm db:roles` y es de aspire_app (ADR 0017): la app no puede crear
// esquemas en la base, así que pg-boss no debe intentarlo.
const boss = new PgBoss({
  connectionString: leerUrlBaseDatos(),
  schema: "pgboss",
  createSchema: false,
});

boss.on("error", (error) => {
  console.error("[worker] error de pg-boss:", error);
});

// Falla al arrancar si falta la configuración de Nubefact: mejor no levantar que dejar la cola
// sin procesar en silencio. El mensaje nombra la variable, nunca su valor.
const { proveedor, modo } = proveedorDesdeEntorno(process.env);
const creadosDesde = leerFacturacionDesde(process.env);

// La tienda virtual (W1b3b): sin `TIENDA_EVENTOS_URL` no se conecta y los eventos quedan pendientes
// en el `outbox`. Con URL pero sin un secreto válido, falla al arrancar (nunca envía sin firmar).
const configTienda = leerConfigTienda(process.env);

// Fotos de producto: falla al arrancar si falta su almacenamiento (en producción, R2).
obtenerAlmacenFotos();

await boss.start();

async function asegurarCola(name: string, options: object): Promise<void> {
  if (!(await boss.getQueue(name))) await boss.createQueue(name, options);
}
await asegurarCola(COLAS_FACTURACION.emitir.name, COLAS_FACTURACION.emitir.options);
await asegurarCola(COLAS_FACTURACION.conciliar.name, COLAS_FACTURACION.conciliar.options);
await asegurarCola(COLAS_PEDIDOS.vencer.name, COLAS_PEDIDOS.vencer.options);
await asegurarCola(COLAS_FOTOS.limpiar.name, COLAS_FOTOS.limpiar.options);

const deps: DependenciasFacturacion = {
  cola: boss,
  procesar: (comprobanteId) => procesarComprobante(comprobanteId, { proveedor, origen: "worker" }),
  listarPorConciliar,
  creadosDesde,
  alertar: (comprobanteId: string, motivo: MotivoDetencion) => {
    console.error(
      `[alerta] comprobante ${comprobanteId} detenido (${motivo}): necesita un reintento manual.`,
    );
  },
  pausar: async (comprobanteId: string, motivo: MotivoDetencion) => {
    if (!(await pausarCola({ comprobanteId, motivo }))) return;
    console.error(
      `[alerta] cola de emisión pausada por el comprobante ${comprobanteId} (${motivo}): ` +
        "revisa la cuenta de Nubefact y NUBEFACT_*; el admin la reanuda desde Comprobantes.",
    );
  },
  colaPausada: async () => (await leerEstadoCola()).pausada,
};

await boss.work<DatosEmitir>(
  COLAS_FACTURACION.emitir.name,
  // Uno a la vez, pg-boss toma un trabajo por consulta: con 4 en paralelo una cola atrasada
  // (Nubefact caído una mañana) se pone al día en minutos. Cada uno ocupa una conexión mientras
  // dura su llamada (candado de `procesarComprobante`); el pool de `@aspire/db` tiene 10.
  { pollingIntervalSeconds: 1, localConcurrency: 4 },
  async (jobs: Job<DatosEmitir>[]) => {
    for (const job of jobs) await manejarEmitir(deps, job.data);
  },
);

await boss.work(COLAS_FACTURACION.conciliar.name, async () => {
  const encolados = await manejarConciliar(deps);
  if (encolados > 0) console.info(`[worker] ${String(encolados)} comprobante(s) encolado(s).`);
});
await boss.schedule(COLAS_FACTURACION.conciliar.name, COLAS_FACTURACION.cron);

// Pedidos por mensaje: cada minuto vence las reservas que llegaron a su hora.
await boss.work(COLAS_PEDIDOS.vencer.name, async () => {
  const vencidos = await manejarVencerReservas({ vencer: () => vencerReservas() });
  if (vencidos > 0) console.info(`[worker] ${String(vencidos)} pedido(s) por mensaje vencido(s).`);
});
await boss.schedule(COLAS_PEDIDOS.vencer.name, COLAS_PEDIDOS.cron);

// Fotos de producto: cada día borra los archivos reemplazados o quitados hace más de 90 días.
await boss.work(COLAS_FOTOS.limpiar.name, async () => {
  const { archivosBorrados, filas } = await manejarLimpiarFotos({
    limpiar: () => limpiarFotosReemplazadas(),
  });
  if (filas > 0) {
    console.info(
      `[worker] fotos: ${String(filas)} reemplazada(s) revisada(s), ${String(archivosBorrados)} borrada(s).`,
    );
  }
});
await boss.schedule(COLAS_FOTOS.limpiar.name, COLAS_FOTOS.cron, undefined, {
  tz: COLAS_FOTOS.zonaHoraria,
});

console.info(
  `[worker] listo. Facturación con Nubefact (${modo}), comprobantes desde ${creadosDesde.toISOString()}.`,
);

let deteniendo = false;

async function detener(senal: NodeJS.Signals): Promise<void> {
  if (deteniendo) return;
  deteniendo = true;
  console.info(`[worker] ${senal} recibido, terminando trabajos en curso…`);
  await boss.stop({ graceful: true });
  process.exit(0);
}

process.on("SIGINT", (s) => void detener(s));
process.on("SIGTERM", (s) => void detener(s));

// Publicador de eventos hacia la tienda: cada pocos segundos toma lo pendiente, lo firma y lo envía.
// Los reintentos y su calendario viven en el `outbox` (docs/modulos/tienda.md, sección 4.5), no en
// pg-boss: así un cambio llega en segundos y no en la próxima revisión de cada minuto.
if (configTienda) {
  const registro = (linea: string) => {
    console.info(linea);
  };
  iniciarPublicador({
    config: configTienda,
    tomar: (entrada) => tomarLote(entrada),
    marcarEnviado: (id) => marcarEnviado(id),
    registrarFallo: (entrada) => registrarFalloDeEnvio(entrada),
    registro,
  });
  iniciarDepuracion(() => depurar({}), registro);
  console.info("[worker] tienda: publicador de eventos encendido.");
} else {
  console.info(
    "[worker] tienda: TIENDA_EVENTOS_URL sin configurar; los eventos quedan pendientes en el outbox.",
  );
}
