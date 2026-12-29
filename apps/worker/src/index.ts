import {
  cerrarCampanasVencidas,
  correrRecordatorios,
  actualizarNivelesDePedidosWeb,
  borrarContactosVencidos,
  borrarDestinatariosVencidos,
  borrarPedidosWebVencidos,
  contarEventosRetenidos,
  cancelarRecojosVencidos,
  depurar,
  enviarCorreosPendientes,
  mandarDevolucionesPendientes,
  procesarAvisosPendientes,
  recordarRecojosWeb,
  errorSeguro,
  guiaActiva,
  instalarConsolaSegura,
  limpiarClavesIdempotencia,
  leerEstadoCola,
  limpiarFotosReemplazadas,
  obtenerAlmacenFotos,
  listarGuiasPorProcesar,
  listarPorConciliar,
  marcarEnviado,
  pausarCola,
  procesarComprobante,
  procesarGuia,
  registrarFalloDeEnvio,
  tomarLote,
  vencerPedidosWeb,
  vencerPuntos,
  vencerReservas,
  type MotivoDetencion,
} from "@aspire/core";
import { proveedorCorreoDesdeEntorno } from "@aspire/correo";
import { leerUrlBaseDatos } from "@aspire/db";
import { pasarelaDelWorkerDesdeEntorno } from "@aspire/pasarela";
import {
  leerFacturacionDesde,
  proveedorDesdeEntorno,
  proveedorGuiasDesdeEntorno,
} from "@aspire/sunat";
import { PgBoss, type Job } from "pg-boss";
import {
  COLAS_FACTURACION,
  manejarConciliar,
  manejarEmitir,
  type DatosEmitir,
  type DependenciasFacturacion,
} from "./facturacion";
import { COLAS_FOTOS, manejarLimpiarFotos } from "./fotos";
import {
  COLAS_GUIAS,
  encolarGuias,
  INTERVALO_GUIAS_MS,
  manejarGuia,
  type DatosGuia,
  type DependenciasGuias,
} from "./guias";
import { COLAS_BORRADO_DATOS, leerBorradoAutomatico, manejarBorradoDatos } from "./borrado-datos";
import { COLAS_CRM, manejarCrmDiario } from "./crm";
import { COLAS_PUNTOS, manejarVencerPuntos } from "./puntos";
import { COLAS_PEDIDOS, manejarVencerReservas } from "./pedidos";
import { COLAS_PAGOS_WEB, INTERVALO_AVISOS_MS, manejarAvisos, repetirCada } from "./pagos-web";
import { COLAS_PEDIDOS_WEB, manejarPedidosWeb } from "./pedidos-web";
import { COLAS_RECOJOS_WEB, manejarRecojosWeb } from "./recojos-web";
import {
  iniciarAvisoRetenidos,
  iniciarDepuracion,
  iniciarPublicador,
  leerConfigTienda,
  leerTiposRetenidos,
} from "./tienda";

// Procesa trabajos en segundo plano: envío a SUNAT, guías de remisión y correos.

// Antes que nada: ningún error llega a la consola con los parámetros de una consulta (DNI,
// teléfono, dirección; pedido-web.md, regla 13 y PW-45). Incluye lo que imprime pg-boss.
instalarConsolaSegura();

/**
 * Lo que un trabajo lanza, pg-boss lo guarda en la base (`pgboss.job.output`) y lo imprime: sale
 * limpio. pg-boss reintenta igual según la cola.
 */
function seguro<A extends unknown[], R>(
  trabajo: (...args: A) => Promise<R>,
): (...args: A) => Promise<R> {
  return async (...args: A) => {
    try {
      return await trabajo(...args);
    } catch (error) {
      throw errorSeguro(error);
    }
  };
}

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
const { proveedor: proveedorGuias } = proveedorGuiasDesdeEntorno(process.env);
// Guías de remisión: `GUIA_REMISION_DESDE` vacía las deja apagadas; mal escrita, no arranca.
const guiasActivas = guiaActiva(new Date());

// La tienda virtual (W1b3b): sin `TIENDA_EVENTOS_URL` no se conecta y los eventos quedan pendientes
// en el `outbox`. Con URL pero sin un secreto válido, falla al arrancar (nunca envía sin firmar).
const configTienda = leerConfigTienda(process.env);
// Lo que la tienda aún no reconoce se queda en el `outbox` (clientes.md, 14.8).
const tiposRetenidos = leerTiposRetenidos(process.env);

// Pago web y correo (5.1b): falla al arrancar si la configuración no sirve. Sin `PASARELA`, el
// simulador (prohibido en producción); con `ninguna`, sin pagos web (el piloto). Sin `CORREO`, la
// carpeta local.
const { pasarela, proveedor: proveedorPasarela } = pasarelaDelWorkerDesdeEntorno(process.env);
const { proveedor: proveedorCorreo, modo: modoCorreo } = proveedorCorreoDesdeEntorno(process.env);

// Borrado automático de datos (clientes.md, 14.8): apagado, solo cuenta. Mal escrito, no arranca.
const borradoActivo = leerBorradoAutomatico(process.env);

// Fotos de producto: falla al arrancar si falta su almacenamiento (en producción, R2).
obtenerAlmacenFotos();

await boss.start();

async function asegurarCola(name: string, options: object): Promise<void> {
  if (!(await boss.getQueue(name))) await boss.createQueue(name, options);
}
await asegurarCola(COLAS_FACTURACION.emitir.name, COLAS_FACTURACION.emitir.options);
await asegurarCola(COLAS_FACTURACION.conciliar.name, COLAS_FACTURACION.conciliar.options);
await asegurarCola(COLAS_GUIAS.emitir.name, COLAS_GUIAS.emitir.options);
await asegurarCola(COLAS_PEDIDOS.vencer.name, COLAS_PEDIDOS.vencer.options);
await asegurarCola(COLAS_FOTOS.limpiar.name, COLAS_FOTOS.limpiar.options);
await asegurarCola(COLAS_PUNTOS.vencer.name, COLAS_PUNTOS.vencer.options);
await asegurarCola(COLAS_CRM.recordatorios.name, COLAS_CRM.recordatorios.options);
await asegurarCola(COLAS_BORRADO_DATOS.borrar.name, COLAS_BORRADO_DATOS.borrar.options);
await asegurarCola(COLAS_PEDIDOS_WEB.minuto.name, COLAS_PEDIDOS_WEB.minuto.options);
await asegurarCola(COLAS_PEDIDOS_WEB.limpiarClaves.name, COLAS_PEDIDOS_WEB.limpiarClaves.options);
await asegurarCola(COLAS_PAGOS_WEB.devoluciones.name, COLAS_PAGOS_WEB.devoluciones.options);
await asegurarCola(COLAS_PAGOS_WEB.correos.name, COLAS_PAGOS_WEB.correos.options);
await asegurarCola(COLAS_PAGOS_WEB.destinatarios.name, COLAS_PAGOS_WEB.destinatarios.options);
await asegurarCola(COLAS_RECOJOS_WEB.minuto.name, COLAS_RECOJOS_WEB.minuto.options);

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
  seguro(async (jobs: Job<DatosEmitir>[]) => {
    for (const job of jobs) await manejarEmitir(deps, job.data);
  }),
);

await boss.work(
  COLAS_FACTURACION.conciliar.name,
  seguro(async () => {
    const encolados = await manejarConciliar(deps);
    if (encolados > 0) console.info(`[worker] ${String(encolados)} comprobante(s) encolado(s).`);
  }),
);
await boss.schedule(COLAS_FACTURACION.conciliar.name, COLAS_FACTURACION.cron);

// Guías de remisión: cada 5 s encola las que llegaron a su hora. Un trabajo no retiene una conexión
// durante la llamada a Nubefact.
const depsGuias: DependenciasGuias = {
  cola: boss,
  procesar: (guiaId) => procesarGuia(guiaId, { proveedor: proveedorGuias, origen: "worker" }),
  listar: listarGuiasPorProcesar,
  alertar: (guiaId, motivo) => {
    console.error(
      `[alerta] guía de remisión ${guiaId} por revisar (${motivo}): mírala en su transferencia.`,
    );
  },
  colaPausada: deps.colaPausada,
  activa: guiaActiva,
};
await boss.work<DatosGuia>(
  COLAS_GUIAS.emitir.name,
  { pollingIntervalSeconds: 1, localConcurrency: 2 },
  seguro(async (jobs: Job<DatosGuia>[]) => {
    for (const job of jobs) await manejarGuia(depsGuias, job.data);
  }),
);
const guias = repetirCada(
  () => encolarGuias(depsGuias),
  INTERVALO_GUIAS_MS,
  (error) => {
    console.error("[worker] error al encolar guías de remisión:", errorSeguro(error));
  },
);

// Pedidos por mensaje: cada minuto vence las reservas que llegaron a su hora.
await boss.work(
  COLAS_PEDIDOS.vencer.name,
  seguro(async () => {
    const vencidos = await manejarVencerReservas({ vencer: () => vencerReservas() });
    if (vencidos > 0) {
      console.info(`[worker] ${String(vencidos)} pedido(s) por mensaje vencido(s).`);
    }
  }),
);
await boss.schedule(COLAS_PEDIDOS.vencer.name, COLAS_PEDIDOS.cron);

// Pedidos web: cada minuto vence los que llegaron a su hora y pone al día la disponibilidad web
// de los que creó o canceló la API; cada día borra las claves de idempotencia de más de 30 días.
await boss.work(
  COLAS_PEDIDOS_WEB.minuto.name,
  seguro(async () => {
    const { vencidos, niveles } = await manejarPedidosWeb({
      vencer: () => vencerPedidosWeb(),
      actualizarNiveles: () => actualizarNivelesDePedidosWeb(),
    });
    if (vencidos > 0) console.info(`[worker] ${String(vencidos)} pedido(s) web vencido(s).`);
    if (niveles > 0) {
      console.info(`[worker] disponibilidad web al día de ${String(niveles)} pedido(s) web.`);
    }
  }),
);
await boss.schedule(COLAS_PEDIDOS_WEB.minuto.name, COLAS_PEDIDOS_WEB.cronMinuto);

await boss.work(
  COLAS_PEDIDOS_WEB.limpiarClaves.name,
  seguro(async () => {
    const { claves } = await limpiarClavesIdempotencia();
    if (claves > 0) console.info(`[worker] ${String(claves)} clave(s) de idempotencia borrada(s).`);
  }),
);
await boss.schedule(
  COLAS_PEDIDOS_WEB.limpiarClaves.name,
  COLAS_PEDIDOS_WEB.cronLimpiarClaves,
  undefined,
  { tz: COLAS_PEDIDOS_WEB.zonaHoraria },
);

// Pago web: cada minuto pide a la pasarela las devoluciones pendientes (3 intentos y `fallida`).
const registroInfo = (linea: string) => {
  console.info(linea);
};
// Sin pasarela se quita la programación: queda guardada en la base si antes hubo una.
if (pasarela) {
  await boss.work(
    COLAS_PAGOS_WEB.devoluciones.name,
    seguro(async () => {
      const r = await mandarDevolucionesPendientes(pasarela, { registro: registroInfo });
      if (r.fallidas > 0) {
        console.error(
          `[alerta] ${String(r.fallidas)} devolución(es) web fallida(s): el admin las hace a mano.`,
        );
      }
    }),
  );
  await boss.schedule(COLAS_PAGOS_WEB.devoluciones.name, COLAS_PAGOS_WEB.cronMinuto);
} else {
  await boss.unschedule(COLAS_PAGOS_WEB.devoluciones.name);
}

// Recojos web: cada minuto cancela los vencidos (día 7, 22:00) y manda el recordatorio del día 5.
await boss.work(
  COLAS_RECOJOS_WEB.minuto.name,
  seguro(async () => {
    const r = await manejarRecojosWeb({
      cancelar: () => cancelarRecojosVencidos({ registro: registroInfo }),
      recordar: () => recordarRecojosWeb(),
    });
    if (r.cancelados > 0) {
      console.info(`[worker] ${String(r.cancelados)} recojo(s) web vencido(s) cancelado(s).`);
    }
    if (r.errores > 0) {
      console.error(`[alerta] ${String(r.errores)} recojo(s) web vencido(s) sin cancelar.`);
    }
    if (r.recordados > 0) {
      console.info(`[worker] ${String(r.recordados)} recordatorio(s) de recojo encolado(s).`);
    }
  }),
);
await boss.schedule(COLAS_RECOJOS_WEB.minuto.name, COLAS_RECOJOS_WEB.cronMinuto);

// Correo: cada minuto manda los pendientes cuya hora llegó; cada día borra los destinatarios
// de más de 180 días.
await boss.work(
  COLAS_PAGOS_WEB.correos.name,
  seguro(async () => {
    await enviarCorreosPendientes(proveedorCorreo, { registro: registroInfo });
  }),
);
await boss.schedule(COLAS_PAGOS_WEB.correos.name, COLAS_PAGOS_WEB.cronMinuto);
await boss.work(
  COLAS_PAGOS_WEB.destinatarios.name,
  seguro(async () => {
    const { correos } = await borrarDestinatariosVencidos();
    if (correos > 0) console.info(`[worker] destinatario borrado de ${String(correos)} correo(s).`);
  }),
);
await boss.schedule(
  COLAS_PAGOS_WEB.destinatarios.name,
  COLAS_PAGOS_WEB.cronDestinatarios,
  undefined,
  { tz: COLAS_PAGOS_WEB.zonaHoraria },
);

// Fotos de producto: cada día borra los archivos reemplazados o quitados hace más de 90 días.
await boss.work(
  COLAS_FOTOS.limpiar.name,
  seguro(async () => {
    const { archivosBorrados, filas } = await manejarLimpiarFotos({
      limpiar: () => limpiarFotosReemplazadas(),
    });
    if (filas > 0) {
      console.info(
        `[worker] fotos: ${String(filas)} reemplazada(s) revisada(s), ${String(archivosBorrados)} borrada(s).`,
      );
    }
  }),
);
await boss.schedule(COLAS_FOTOS.limpiar.name, COLAS_FOTOS.cron, undefined, {
  tz: COLAS_FOTOS.zonaHoraria,
});

// Puntos: cada día vence el saldo de 12 meses sin comprar y encola los avisos (puntos.md, 23 a 25).
await boss.work(
  COLAS_PUNTOS.vencer.name,
  seguro(async () => {
    const r = await manejarVencerPuntos({ vencer: () => vencerPuntos() });
    if (r.vencidas > 0 || r.avisos > 0) {
      console.info(
        `[worker] puntos: ${String(r.vencidas)} cuenta(s) vencida(s) (${String(r.puntosVencidos)} puntos), ${String(r.avisos)} aviso(s).`,
      );
    }
  }),
);
await boss.schedule(COLAS_PUNTOS.vencer.name, COLAS_PUNTOS.cron, undefined, {
  tz: COLAS_PUNTOS.zonaHoraria,
});

// CRM: cada día crea las tareas de los recordatorios de temporada que tocan y cierra las campañas
// cuya ventana terminó (crm.md, S12 y S15).
await boss.work(
  COLAS_CRM.recordatorios.name,
  seguro(async () => {
    const r = await manejarCrmDiario({
      correr: () => correrRecordatorios(),
      cerrar: () => cerrarCampanasVencidas(),
    });
    if (r.recordatorios > 0 || r.campanasCerradas > 0) {
      console.info(
        `[worker] crm: ${String(r.recordatorios)} recordatorio(s) corrido(s), ${String(r.tareas)} tarea(s), ${String(r.campanasCerradas)} campaña(s) cerrada(s).`,
      );
    }
  }),
);
await boss.schedule(COLAS_CRM.recordatorios.name, COLAS_CRM.cron, undefined, {
  tz: COLAS_CRM.zonaHoraria,
});

// Datos personales: cada día vacía los pedidos web sin venta y el contacto de las garantías cerradas
// que cumplieron su plazo (clientes.md, C20 y C26).
await boss.work(
  COLAS_BORRADO_DATOS.borrar.name,
  seguro(() =>
    manejarBorradoDatos({
      activo: borradoActivo,
      pedidos: borrarPedidosWebVencidos,
      casos: borrarContactosVencidos,
      registro: registroInfo,
    }),
  ),
);
await boss.schedule(COLAS_BORRADO_DATOS.borrar.name, COLAS_BORRADO_DATOS.cron, undefined, {
  tz: COLAS_BORRADO_DATOS.zonaHoraria,
});

// Avisos de la pasarela: cada pocos segundos, fuera de pg-boss (como el publicador de la tienda),
// para que el pago se confirme en segundos y no en la revisión del minuto.
const avisos = pasarela
  ? repetirCada(
      () =>
        manejarAvisos({
          procesar: () => procesarAvisosPendientes(),
          registro: (linea) => {
            if (linea.startsWith("[alerta]")) console.error(linea);
            else console.info(linea);
          },
        }),
      INTERVALO_AVISOS_MS,
      (error) => {
        console.error("[worker] error al procesar avisos de pago:", errorSeguro(error));
      },
    )
  : null;

console.info(
  `[worker] listo. Facturación con Nubefact (${modo}), comprobantes desde ${creadosDesde.toISOString()}.`,
);
console.info(`[worker] guías de remisión: ${guiasActivas ? "activas" : "apagadas por ahora"}.`);
console.info(
  pasarela
    ? `[worker] pago web con ${proveedorPasarela}; correo por ${modoCorreo}.`
    : `[worker] pago web apagado (PASARELA=ninguna); correo por ${modoCorreo}.`,
);

let deteniendo = false;

async function detener(senal: NodeJS.Signals): Promise<void> {
  if (deteniendo) return;
  deteniendo = true;
  console.info(`[worker] ${senal} recibido, terminando trabajos en curso…`);
  await guias.detener();
  await avisos?.detener();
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
    tomar: (entrada) => tomarLote({ ...entrada, retener: tiposRetenidos }),
    marcarEnviado: (id) => marcarEnviado(id),
    registrarFallo: (entrada) => registrarFalloDeEnvio(entrada),
    registro,
  });
  iniciarDepuracion(() => depurar({}), registro);
  iniciarAvisoRetenidos(() => contarEventosRetenidos(tiposRetenidos), registro);
  console.info("[worker] tienda: publicador de eventos encendido.");
} else {
  console.info(
    "[worker] tienda: TIENDA_EVENTOS_URL sin configurar; los eventos quedan pendientes en el outbox.",
  );
}
