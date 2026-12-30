// Envío de comprobantes a Nubefact (docs/modulos/facturacion.md, secciones 5 y 6 y la revisión del
// 2026-11-27; entrega D2). Una sola función para el cobro en caja (tope de 5 s), el worker y el
// reintento manual: idempotente por serie y correlativo, solo cambia quién la dispara.
//
// Candado: un candado consultivo por comprobante dentro de una transacción que dura la llamada al
// proveedor. Así el intento y el nuevo estado se guardan juntos y dos procesos nunca envían el
// mismo comprobante a la vez (el segundo recibe `ocupado` y no espera).
import { obtenerDb } from "@aspire/db";
import {
  comprobante,
  comprobanteLinea,
  DETENCIONES_ENVIO_SUNAT,
  envioSunat,
  MENSAJE_ENVIO_SUNAT_MAX,
  puntosCanje,
  sku,
  venta,
  type ESTADOS_SUNAT,
  type OPERACIONES_ENVIO_SUNAT,
  type ORIGENES_ENVIO_SUNAT,
  type SIGUIENTES_ENVIO_SUNAT,
} from "@aspire/db/schema";
import { asc, desc, eq, sql } from "drizzle-orm";
import type { Ejecutor } from "../auditoria";
import { ErrorDeNegocio, esErrorDeNegocio } from "../errores";
import { sigueDetenido } from "./avisos";
import { tipoComprobanteNubefact } from "./comun";
import { colaPausadaEn, leerReanudadaEn, pausarColaEn, ultimoIntentoDetiene } from "./detencion";
import { armarDocumentoNubefact, type ComprobanteParaEmitir } from "./documento";
import type { IdentificadorNubefact, ProveedorComprobantes, ResultadoLlamada } from "./proveedor";
import {
  armarAnulacion,
  bajaYaRegistrada,
  clasificarErrorNubefact,
  esMismoDocumento,
  esperaConsulta,
  esperaReintento,
  INTENTOS_MAXIMOS,
  interpretarRespuestaBaja,
  interpretarRespuestaEmision,
  rechazoPorLaCuenta,
  type FalloNubefact,
  type RespuestaNubefact,
} from "./respuesta";

export type EstadoSunat = (typeof ESTADOS_SUNAT)[number];
export type OrigenEnvio = (typeof ORIGENES_ENVIO_SUNAT)[number];
type Operacion = (typeof OPERACIONES_ENVIO_SUNAT)[number];
type Siguiente = (typeof SIGUIENTES_ENVIO_SUNAT)[number];
export type MotivoDetencion = (typeof DETENCIONES_ENVIO_SUNAT)[number];

export interface OpcionesEnvio {
  proveedor: ProveedorComprobantes;
  origen: OrigenEnvio;
  /** Tope de cada llamada al proveedor (la caja usa 5 s). */
  timeoutMs?: number;
  /** Obligatorio en el reintento manual: quién lo pidió (ya autorizado con `comprobantes.reintentar`). */
  solicitadoPor?: string;
  /** Para pruebas; por defecto, la hora actual. */
  ahora?: Date;
}

/** Lo que debe hacer quien llamó después. */
export type SiguientePaso =
  | { tipo: "nada" }
  | { tipo: "reintentar" | "consultar" | "consultar_baja"; esperaMs: number }
  | { tipo: "dar_de_baja" }
  /** Otro proceso tiene el comprobante en este momento: no se hizo nada. */
  | { tipo: "ocupado" }
  /** La caja no llamó porque la cola está pausada: queda pendiente para el worker (2026-12-23). */
  | { tipo: "cola_pausada" }
  | { tipo: "detenido"; motivo: MotivoDetencion };

export interface ResultadoEnvio {
  comprobanteId: string;
  estado: EstadoSunat;
  hash: string | null;
  qrCadena: string | null;
  siguiente: SiguientePaso;
}

const DETENCIONES: readonly string[] = DETENCIONES_ENVIO_SUNAT;
const esDetencion = (s: string): s is MotivoDetencion => DETENCIONES.includes(s);
const MOTIVO_BAJA_MAX = 100;

/** Texto cortado a `maximo` caracteres (no unidades UTF-16: `length()` de PostgreSQL). */
export function cortar(texto: string | null, maximo: number): string | null {
  if (texto === null) return null;
  const caracteres = Array.from(texto);
  return caracteres.length <= maximo ? texto : caracteres.slice(0, maximo).join("");
}

/** Código que se guarda para un fallo: `red`, `timeout`, `respuesta_invalida`, `http_404`, `23`… */
export function codigoDeFallo(fallo: FalloNubefact): string {
  switch (fallo.tipo) {
    case "http":
      return `http_${String(fallo.estado)}`;
    case "nubefact":
      return String(fallo.codigo);
    case "red":
    case "timeout":
    case "respuesta_invalida":
      return fallo.tipo;
  }
}

function paso(siguiente: Siguiente, esperaMs = 0): SiguientePaso {
  switch (siguiente) {
    case "corregir":
    case "fuera_de_plazo":
    case "pausar_cola":
    case "intentos_agotados":
    case "correlativo_usado":
    case "baja_rechazada":
      return { tipo: "detenido", motivo: siguiente };
    case "reintentar":
    case "consultar":
    case "consultar_baja":
      return { tipo: siguiente, esperaMs };
    case "dar_de_baja":
      return { tipo: "dar_de_baja" };
    case "nada":
      return { tipo: "nada" };
  }
}

type FilaComprobante = typeof comprobante.$inferSelect;

/** Volver a consultar tras esa espera, o detenerse si ya no quedan consultas (null). */
function siguienteConsulta(siguiente: "consultar" | "consultar_baja", esperaMs: number | null) {
  return esperaMs === null
    ? { siguiente: "intentos_agotados" as const, esperaMs: 0 }
    : { siguiente, esperaMs };
}

/** Lo que pasa después de que el comprobante quedó en `estado` ante SUNAT. */
function despuesDeEmitir(
  estado: EstadoSunat,
  codigo: string | null,
  c: FilaComprobante,
  esperaMs: number | null,
) {
  if (estado === "rechazado" && rechazoPorLaCuenta(estado, codigo)) {
    return { siguiente: "pausar_cola" as const, esperaMs: 0 };
  }
  if (estado === "enviado") {
    return siguienteConsulta("consultar", esperaMs);
  }
  if ((estado === "aceptado" || estado === "observado") && c.porDarDeBaja) {
    return { siguiente: "dar_de_baja" as const, esperaMs: 0 };
  }
  return { siguiente: "nada" as const, esperaMs: 0 };
}

/** Siguiente paso tras un fallo que se puede reintentar: espera creciente con tope de intentos. */
function reintento(
  siguiente: "reintentar" | "consultar" | "dar_de_baja" | "consultar_baja",
  intento: number,
): { siguiente: Siguiente; esperaMs: number } {
  if (intento >= INTENTOS_MAXIMOS) return { siguiente: "intentos_agotados" as const, esperaMs: 0 };
  return { siguiente, esperaMs: esperaReintento(intento) ?? 0 };
}

class Envio {
  constructor(
    private readonly tx: Ejecutor,
    private readonly c: FilaComprobante,
    private readonly opciones: OpcionesEnvio,
    private readonly conteo: Map<Operacion, number>,
    /** Cuándo se mandó la baja por primera vez; null si aún no. */
    private readonly bajaDesde: Date | null,
  ) {}

  /** Espera antes de la consulta número `intento` del comprobante o de su baja. */
  private espera(operacion: "consultar" | "consultar_baja", intento: number): number | null {
    const ahora = this.opciones.ahora ?? new Date();
    const desde = operacion === "consultar" ? this.c.createdAt : (this.bajaDesde ?? ahora);
    return esperaConsulta(this.c, { intento, desde, ahora });
  }

  /** Una consulta que falló y se puede repetir: la factura conserva su tope de 20. */
  private repetirConsulta(operacion: "consultar" | "consultar_baja") {
    const intento = this.intento(operacion);
    return intento < INTENTOS_MAXIMOS
      ? reintento(operacion, intento)
      : siguienteConsulta(operacion, this.espera(operacion, intento + 1));
  }

  private get id(): IdentificadorNubefact {
    return {
      tipo_de_comprobante: tipoComprobanteNubefact(this.c.tipoDocumento),
      serie: this.c.serie,
      numero: this.c.correlativo,
    };
  }

  private intento(operacion: Operacion): number {
    return (this.conteo.get(operacion) ?? 0) + 1;
  }

  /** Guarda el intento. Devuelve el número de intento de esa operación. */
  private async registrar(
    operacion: Operacion,
    datos: {
      exito: boolean;
      codigo: string | null;
      mensaje: string | null;
      duracionMs: number;
      siguiente: Siguiente;
    },
  ): Promise<void> {
    const intento = this.intento(operacion);
    this.conteo.set(operacion, intento);
    await this.tx.insert(envioSunat).values({
      comprobanteId: this.c.id,
      operacion,
      origen: this.opciones.origen,
      intento,
      exito: datos.exito,
      codigoRespuesta: cortar(datos.codigo, 100),
      mensaje: cortar(datos.mensaje, MENSAJE_ENVIO_SUNAT_MAX),
      duracionMs: Math.max(0, Math.round(datos.duracionMs)),
      siguiente: datos.siguiente,
      createdBy: this.opciones.origen === "manual" ? (this.opciones.solicitadoPor ?? null) : null,
    });
  }

  private async llamar<T>(
    llamada: () => Promise<ResultadoLlamada<T>>,
  ): Promise<{ resultado: ResultadoLlamada<T>; duracionMs: number }> {
    const inicio = performance.now();
    const resultado = await llamada();
    return { resultado, duracionMs: performance.now() - inicio };
  }

  private get llamada() {
    return this.opciones.timeoutMs === undefined
      ? undefined
      : { timeoutMs: this.opciones.timeoutMs };
  }

  /** Aplica una respuesta de emisión o consulta. Los valores que se fijan una vez no se pisan. */
  private async aplicar(
    r: RespuestaNubefact,
  ): Promise<{ estado: EstadoSunat; descripcion: string | null; codigo: string | null }> {
    const i = interpretarRespuestaEmision(r);
    const c = this.c;
    // Un estado terminal o más avanzado no retrocede (la 0019 lo rechazaría).
    const estado: EstadoSunat =
      c.estadoSunat === "pendiente" || c.estadoSunat === "enviado" ? i.estado : c.estadoSunat;
    const cambios = {
      estadoSunat: estado,
      codigoRespuesta: i.codigoRespuesta,
      descripcionRespuesta: i.descripcionRespuesta,
      hash: c.hash ?? i.hash,
      qrCadena: c.qrCadena ?? i.cadenaQr,
      enlaceXml: c.enlaceXml ?? i.enlaces.xml,
      enlaceCdr: c.enlaceCdr ?? i.enlaces.cdr,
      enlacePdf: i.enlaces.pdf ?? c.enlacePdf,
      updatedAt: new Date(),
    };
    await this.tx.update(comprobante).set(cambios).where(eq(comprobante.id, c.id));
    Object.assign(c, cambios);
    return { estado, descripcion: i.descripcionRespuesta, codigo: i.codigoRespuesta };
  }

  async emitir(): Promise<{ siguiente: Siguiente; esperaMs: number }> {
    let documento;
    try {
      documento = armarDocumentoNubefact(await this.datosParaEmitir());
    } catch (error) {
      if (!esErrorDeNegocio(error)) throw error;
      // Defecto de montos o de datos: no se envía; se corrige el código (sección 4.3).
      await this.registrar("emitir", {
        exito: false,
        codigo: error.codigo,
        mensaje: error.message,
        duracionMs: 0,
        siguiente: "corregir",
      });
      return { siguiente: "corregir", esperaMs: 0 };
    }

    const { resultado, duracionMs } = await this.llamar(() =>
      this.opciones.proveedor.emitir(documento, this.llamada),
    );
    if (resultado.ok) {
      const aplicado = await this.aplicar(resultado.respuesta);
      const despues = despuesDeEmitir(
        aplicado.estado,
        aplicado.codigo,
        this.c,
        this.espera("consultar", this.intento("consultar")),
      );
      await this.registrar("emitir", {
        exito: true,
        codigo: aplicado.codigo,
        mensaje: aplicado.descripcion,
        duracionMs,
        siguiente: despues.siguiente,
      });
      return despues;
    }

    const accion = clasificarErrorNubefact(resultado.fallo);
    const base = {
      exito: false,
      codigo: codigoDeFallo(resultado.fallo),
      mensaje: resultado.mensaje,
      duracionMs,
    };
    if (accion === "consultar") {
      // 23 «ya existe»: se consulta y solo se toma si es nuestro documento.
      await this.registrar("emitir", { ...base, siguiente: "consultar" });
      return this.consultar({ por23: true });
    }
    const despues =
      accion === "reintentar" || accion === "emitir"
        ? reintento("reintentar", this.intento("emitir"))
        : { siguiente: accion, esperaMs: 0 };
    await this.registrar("emitir", { ...base, siguiente: despues.siguiente });
    return despues;
  }

  async consultar(
    opciones: { por23?: boolean } = {},
  ): Promise<{ siguiente: Siguiente; esperaMs: number }> {
    const { resultado, duracionMs } = await this.llamar(() =>
      this.opciones.proveedor.consultar(this.id, this.llamada),
    );
    if (resultado.ok) {
      if (
        opciones.por23 &&
        !esMismoDocumento(resultado.respuesta.cadena_para_codigo_qr, this.nuestro())
      ) {
        await this.registrar("consultar", {
          exito: false,
          codigo: "correlativo_usado",
          mensaje: `El correlativo ${this.c.serie}-${String(this.c.correlativo)} ya se usó en Nubefact con otro documento.`,
          duracionMs,
          siguiente: "correlativo_usado",
        });
        return { siguiente: "correlativo_usado", esperaMs: 0 };
      }
      const aplicado = await this.aplicar(resultado.respuesta);
      const despues = despuesDeEmitir(
        aplicado.estado,
        aplicado.codigo,
        this.c,
        this.espera("consultar", this.intento("consultar") + 1),
      );
      await this.registrar("consultar", {
        exito: true,
        codigo: aplicado.codigo,
        mensaje: aplicado.descripcion,
        duracionMs,
        siguiente: despues.siguiente,
      });
      return despues;
    }

    const accion = clasificarErrorNubefact(resultado.fallo);
    const base = {
      exito: false,
      codigo: codigoDeFallo(resultado.fallo),
      mensaje: resultado.mensaje,
      duracionMs,
    };
    let despues: { siguiente: Siguiente; esperaMs: number };
    if (accion === "emitir") {
      // 24: nunca llegó a Nubefact. Vuelve a pendiente y se emite de nuevo.
      if (this.c.estadoSunat === "enviado") {
        await this.tx
          .update(comprobante)
          .set({ estadoSunat: "pendiente", updatedAt: new Date() })
          .where(eq(comprobante.id, this.c.id));
        this.c.estadoSunat = "pendiente";
      }
      despues = { siguiente: "reintentar", esperaMs: 0 };
    } else if (accion === "reintentar" || accion === "consultar") {
      despues = opciones.por23
        ? reintento("reintentar", this.conteo.get("emitir") ?? 1)
        : this.repetirConsulta("consultar");
    } else {
      despues = { siguiente: accion, esperaMs: 0 };
    }
    await this.registrar("consultar", { ...base, siguiente: despues.siguiente });
    return despues;
  }

  async darDeBaja(): Promise<{ siguiente: Siguiente; esperaMs: number }> {
    const motivo = await this.motivoBaja();
    const anulacion = armarAnulacion(this.c, motivo);
    const { resultado, duracionMs } = await this.llamar(() =>
      this.opciones.proveedor.anular(anulacion, this.llamada),
    );
    if (!resultado.ok && bajaYaRegistrada(resultado.fallo)) {
      // Nubefact ya tiene la baja (revisión 2026-12-23, caso 4): se anota el intento y se consulta
      // la baja para cerrarla, en vez de detener el comprobante.
      await this.registrar("baja", {
        exito: false,
        codigo: codigoDeFallo(resultado.fallo),
        mensaje: resultado.mensaje,
        duracionMs,
        siguiente: "consultar_baja",
      });
      return this.consultarBaja();
    }
    return this.aplicarBaja("baja", resultado, duracionMs);
  }

  async consultarBaja(): Promise<{ siguiente: Siguiente; esperaMs: number }> {
    const { resultado, duracionMs } = await this.llamar(() =>
      this.opciones.proveedor.consultarAnulacion(this.id, this.llamada),
    );
    return this.aplicarBaja("consultar_baja", resultado, duracionMs);
  }

  private async aplicarBaja(
    operacion: "baja" | "consultar_baja",
    resultado: Awaited<ReturnType<ProveedorComprobantes["anular"]>>,
    duracionMs: number,
  ): Promise<{ siguiente: Siguiente; esperaMs: number }> {
    if (!resultado.ok) {
      const accion = clasificarErrorNubefact(resultado.fallo);
      const despues =
        accion === "reintentar" || accion === "consultar" || accion === "emitir"
          ? operacion === "baja"
            ? reintento("dar_de_baja", this.intento("baja"))
            : this.repetirConsulta("consultar_baja")
          : { siguiente: accion, esperaMs: 0 };
      await this.registrar(operacion, {
        exito: false,
        codigo: codigoDeFallo(resultado.fallo),
        mensaje: resultado.mensaje,
        duracionMs,
        siguiente: despues.siguiente,
      });
      return despues;
    }

    const b = interpretarRespuestaBaja(resultado.respuesta);
    const cambios: Partial<FilaComprobante> = { updatedAt: new Date() };
    if (this.c.ticketBaja === null && b.ticket !== null) cambios.ticketBaja = b.ticket;
    if (b.resultado === "aceptada") cambios.estadoSunat = "de_baja";
    await this.tx.update(comprobante).set(cambios).where(eq(comprobante.id, this.c.id));
    Object.assign(this.c, cambios);

    let despues: { siguiente: Siguiente; esperaMs: number };
    if (b.resultado === "aceptada") despues = { siguiente: "nada", esperaMs: 0 };
    else if (b.resultado === "rechazada") despues = { siguiente: "baja_rechazada", esperaMs: 0 };
    else {
      const intento = this.intento("consultar_baja") + (operacion === "consultar_baja" ? 1 : 0);
      despues = siguienteConsulta("consultar_baja", this.espera("consultar_baja", intento));
    }
    await this.registrar(operacion, {
      exito: b.resultado !== "rechazada",
      codigo: b.codigoRespuesta,
      mensaje: b.descripcionRespuesta,
      duracionMs,
      siguiente: despues.siguiente,
    });
    return despues;
  }

  private nuestro() {
    return {
      tipoDocumento: this.c.tipoDocumento,
      serie: this.c.serie,
      correlativo: this.c.correlativo,
      igv: this.c.igv,
      total: this.c.total,
      fechaEmision: this.c.fechaEmision,
      cliente: {
        tipoDocumento: this.c.clienteTipoDocumento,
        numeroDocumento: this.c.clienteNumeroDocumento,
      },
    };
  }

  private async motivoBaja(): Promise<string> {
    let motivo: string | null = null;
    if (this.c.ventaId !== null) {
      const [v] = await this.tx
        .select({ motivo: venta.motivoAnulacion })
        .from(venta)
        .where(eq(venta.id, this.c.ventaId));
      motivo = v?.motivo ?? null;
    }
    const limpio = (motivo ?? "").trim();
    return cortar(limpio === "" ? "Anulación de la operación" : limpio, MOTIVO_BAJA_MAX) ?? "";
  }

  private async datosParaEmitir(): Promise<ComprobanteParaEmitir> {
    const c = this.c;
    const lineas = await this.tx
      .select({
        codigo: sku.codigoSku,
        descripcion: comprobanteLinea.descripcion,
        unidadMedida: comprobanteLinea.unidadMedida,
        cantidad: comprobanteLinea.cantidad,
        precioUnitario: comprobanteLinea.precioUnitario,
        afectacionIgv: comprobanteLinea.afectacionIgv,
        baseImponible: comprobanteLinea.baseImponible,
        igv: comprobanteLinea.igv,
        impuestoBolsas: comprobanteLinea.impuestoBolsas,
        total: comprobanteLinea.total,
      })
      .from(comprobanteLinea)
      // `left`: la línea de envío (servicio) no tiene SKU y también se emite (sin código).
      .leftJoin(sku, eq(sku.id, comprobanteLinea.skuId))
      .where(eq(comprobanteLinea.comprobanteId, c.id))
      .orderBy(asc(comprobanteLinea.createdAt), asc(comprobanteLinea.id));

    let referencia: ComprobanteParaEmitir["referencia"] = null;
    if (c.comprobanteReferenciaId !== null) {
      const [ref] = await this.tx
        .select({
          tipoDocumento: comprobante.tipoDocumento,
          serie: comprobante.serie,
          correlativo: comprobante.correlativo,
        })
        .from(comprobante)
        .where(eq(comprobante.id, c.comprobanteReferenciaId));
      if (!ref || ref.tipoDocumento === "07") {
        throw new ErrorDeNegocio(
          "NOTA_SIN_REFERENCIA",
          "La nota de crédito no tiene un documento válido que modificar.",
        );
      }
      referencia = {
        tipoDocumento: ref.tipoDocumento,
        serie: ref.serie,
        correlativo: ref.correlativo,
      };
    }

    // Personalización (personalizacion.md, 6.2 y 6.3): el comprobante del adelanto y el final
    // que lo regulariza.
    const [deVenta] =
      c.ventaId === null || c.tipoDocumento === "07"
        ? []
        : await this.tx.select({ tipo: venta.tipo }).from(venta).where(eq(venta.id, c.ventaId));
    let regularizaAnticipo: ComprobanteParaEmitir["regularizaAnticipo"] = null;
    if (c.anticipoComprobanteId !== null) {
      const [a] = await this.tx
        .select({
          serie: comprobante.serie,
          correlativo: comprobante.correlativo,
          baseImponible: comprobante.baseImponible,
          igv: comprobante.igv,
          total: comprobante.total,
        })
        .from(comprobante)
        .where(eq(comprobante.id, c.anticipoComprobanteId));
      if (!a) {
        throw new ErrorDeNegocio(
          "DATOS_INCONSISTENTES",
          "No se encontró el comprobante del anticipo que regulariza.",
        );
      }
      regularizaAnticipo = a;
    }

    const [canjePuntos] =
      c.ventaId === null
        ? []
        : await this.tx
            .select({ puntos: puntosCanje.puntos, monto: puntosCanje.monto })
            .from(puntosCanje)
            .where(eq(puntosCanje.ventaId, c.ventaId));

    return {
      tipoDocumento: c.tipoDocumento,
      serie: c.serie,
      correlativo: c.correlativo,
      fechaEmision: c.fechaEmision,
      cliente: {
        tipoDocumento: c.clienteTipoDocumento,
        numeroDocumento: c.clienteNumeroDocumento,
        nombre: c.clienteNombre,
        direccion: c.clienteDireccion,
      },
      baseImponible: c.baseImponible,
      igv: c.igv,
      impuestoBolsas: c.impuestoBolsas,
      total: c.total,
      referencia,
      motivoNota: c.motivoNota,
      correoCliente: c.enviarAlCliente ? c.clienteEmail : null,
      canjePuntos: canjePuntos ?? null,
      esAnticipo: deVenta?.tipo === "anticipo",
      regularizaAnticipo,
      lineas,
    };
  }
}

function resultado(c: FilaComprobante, siguiente: SiguientePaso): ResultadoEnvio {
  return {
    comprobanteId: c.id,
    estado: c.estadoSunat,
    hash: c.hash,
    qrCadena: c.qrCadena,
    siguiente,
  };
}

/**
 * Hace lo que toque con el comprobante según su estado: emitir (pendiente), consultar (enviado),
 * dar de baja o consultar la baja (aceptado u observado con `por_dar_de_baja`). Un comprobante
 * terminado no llama al proveedor. Uno detenido (`corregir`, `pausar_cola`…) solo vuelve a
 * intentarse con un reintento manual. Nunca lanza por un fallo del proveedor: lo guarda y lo
 * devuelve en `siguiente`.
 */
export async function procesarComprobante(
  comprobanteId: string,
  opciones: OpcionesEnvio,
): Promise<ResultadoEnvio> {
  if (opciones.origen === "manual" && !opciones.solicitadoPor) {
    throw new ErrorDeNegocio(
      "SOLICITANTE_REQUERIDO",
      "El reintento manual debe decir quién lo pidió.",
    );
  }
  return obtenerDb().transaction(async (tx) => {
    const [candado] = await tx.execute<{ ok: boolean }>(
      sql`select pg_try_advisory_xact_lock(hashtextextended(${`aspire.envio_sunat:${comprobanteId}`}, 0)) as ok`,
    );
    const [c] = await tx.select().from(comprobante).where(eq(comprobante.id, comprobanteId));
    if (!c) throw new ErrorDeNegocio("COMPROBANTE_NO_EXISTE", "El comprobante no existe.");
    if (candado?.ok !== true) return resultado(c, { tipo: "ocupado" });

    const historial = await tx
      .select({
        operacion: envioSunat.operacion,
        siguiente: envioSunat.siguiente,
        creadoEn: envioSunat.createdAt,
      })
      .from(envioSunat)
      .where(eq(envioSunat.comprobanteId, comprobanteId))
      .orderBy(desc(envioSunat.createdAt), desc(envioSunat.id));
    const ultimo = historial[0];
    if (ultimo && esDetencion(ultimo.siguiente) && opciones.origen !== "manual") {
      // Detenido por la cuenta y la cola se reanudó después: vuelve a intentarse (E2b).
      const detenido = sigueDetenido(
        { motivo: ultimo.siguiente, intentoEn: ultimo.creadoEn },
        await leerReanudadaEn(tx),
      );
      if (detenido) return resultado(c, paso(ultimo.siguiente));
    }
    const conteo = new Map<Operacion, number>();
    for (const h of historial) conteo.set(h.operacion, (conteo.get(h.operacion) ?? 0) + 1);

    // Del más nuevo al más viejo: el último de la lista es el primer envío de la baja.
    const bajaDesde = historial.findLast((h) => h.operacion === "baja")?.creadoEn ?? null;
    const envio = new Envio(tx, c, opciones, conteo, bajaDesde);
    let hecho: { siguiente: Siguiente; esperaMs: number };
    switch (c.estadoSunat) {
      case "pendiente":
        hecho = await envio.emitir();
        break;
      case "enviado":
        hecho = await envio.consultar();
        break;
      case "aceptado":
      case "observado":
        if (!c.porDarDeBaja) return resultado(c, { tipo: "nada" });
        hecho = c.ticketBaja === null ? await envio.darDeBaja() : await envio.consultarBaja();
        break;
      case "rechazado":
      case "de_baja":
        return resultado(c, { tipo: "nada" });
    }
    return resultado(c, paso(hecho.siguiente, hecho.esperaMs));
  });
}

/**
 * Si el envío se detuvo por la cuenta (`pausar_cola`), pausa la cola, venga de donde venga
 * (revisión 2026-12-23). Si ya estaba pausada, conserva el primer motivo. El worker lo hace por su
 * lado al decidir su acción; la caja y el reintento manual pasan por aquí.
 */
export async function pausarSiEsDeLaCuenta(r: ResultadoEnvio): Promise<void> {
  if (r.siguiente.tipo !== "detenido" || r.siguiente.motivo !== "pausar_cola") return;
  const motivo = r.siguiente.motivo;
  await obtenerDb().transaction((tx) =>
    pausarColaEn(tx, { comprobanteId: r.comprobanteId, motivo }),
  );
}

/**
 * El primer intento al cobrar (revisión 2026-12-23): con la cola pausada no llama a Nubefact (la
 * venta vale igual, el comprobante queda pendiente y el ticket sale «en proceso»); si el envío se
 * detiene por la cuenta, pausa la cola.
 */
export async function emitirEnCaja(
  comprobanteId: string,
  opciones: { proveedor: ProveedorComprobantes; timeoutMs?: number },
): Promise<ResultadoEnvio> {
  const db = obtenerDb();
  if (await colaPausadaEn(db)) {
    const [c] = await db.select().from(comprobante).where(eq(comprobante.id, comprobanteId));
    if (!c) throw new ErrorDeNegocio("COMPROBANTE_NO_EXISTE", "El comprobante no existe.");
    return resultado(c, { tipo: "cola_pausada" });
  }
  const r = await procesarComprobante(comprobanteId, { ...opciones, origen: "caja" });
  await pausarSiEsDeLaCuenta(r);
  return r;
}

/**
 * Comprobantes que quedaron sin terminar (pendiente, enviado o por dar de baja) y sin intentos
 * desde hace más de `minutos`, salvo los detenidos. Los vuelve a procesar el trabajo periódico.
 */
export async function listarPorConciliar(entrada: {
  ahora: Date;
  minutos: number;
  /** Solo los comprobantes creados desde esta fecha. */
  creadosDesde?: Date;
  limite?: number;
}): Promise<{ comprobanteId: string }[]> {
  const corte = new Date(entrada.ahora.getTime() - entrada.minutos * 60_000).toISOString();
  const filas = await obtenerDb().execute<{ id: string }>(sql`
    select c.id
    from ${comprobante} c
    left join lateral (
      select e.siguiente, e.created_at
      from ${envioSunat} e
      where e.comprobante_id = c.id
      order by e.created_at desc, e.id desc
      limit 1
    ) u on true
    where (c.estado_sunat in ('pendiente', 'enviado')
           or (c.por_dar_de_baja and c.estado_sunat in ('aceptado', 'observado')))
      and coalesce(u.created_at, c.created_at) < ${corte}::timestamptz
      and (${entrada.creadosDesde?.toISOString() ?? null}::timestamptz is null
           or c.created_at >= ${entrada.creadosDesde?.toISOString() ?? null}::timestamptz)
      and not coalesce(${ultimoIntentoDetiene("u")}, false)
    order by c.created_at
    limit ${entrada.limite ?? 500}`);
  return filas.map((f) => ({ comprobanteId: f.id }));
}
