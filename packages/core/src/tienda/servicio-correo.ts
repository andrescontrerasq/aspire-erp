// Cola del correo transaccional (docs/modulos/correo.md, reglas 2 a 7; migración 0040).
// `encolarCorreoPedido` lo llama quien origina el correo, dentro de su transacción (pagar,
// cancelar): si la operación se revierte, no sale correo (CO-02). El worker (rol de la app) toma
// los pendientes con `enviarCorreosPendientes`, los arma con los datos del pedido y los manda con
// `Idempotency-Key = correo.id` (regla 3). Los registros llevan id, tipo y estado; nunca el
// destinatario, el asunto ni el cuerpo (regla 6, CO-11).
import { armarCorreo, siguienteIntento, type ProveedorCorreo } from "@aspire/correo";
import { obtenerDb } from "@aspire/db";
import {
  clienteCodigoWeb,
  color,
  correo,
  local,
  pagoPasarela,
  pedidoWeb,
  pedidoWebLinea,
  producto,
  sku,
  talla,
} from "@aspire/db/schema";
import { and, asc, eq, inArray, isNotNull, lte } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "../catalogo/productos";
import { cotizarEnvioActual } from "../envios/servicio";
import { ErrorDeNegocio } from "../errores";
import { armarCorreoPuntos, esCorreoPuntos } from "../puntos/correo";
import { errorRegistrable } from "../errores/registro";
import { datosCorreoCobro } from "./cobro-a-revisar";
import {
  datosCorreoPedido,
  type PedidoParaCorreo,
  type TipoCorreoCobro,
  type TipoCorreoPedido,
} from "./correo";
import { CODIGO_WEB, descifrarCodigo, type ClavesCodigos } from "./mis-compras";
import { clavesCodigosDelEntorno } from "./servicio-mis-compras";

/** Días que se guarda el destinatario de un correo enviado (regla 7, C2). */
export const DIAS_DESTINATARIO_CORREO = 180;
/** Largo máximo del motivo de un fallo (nunca lleva el destinatario). */
const LARGO_ERROR = 200;

/**
 * Encola un correo a la clienta del pedido web, en la transacción de la operación. Un segundo
 * aviso del mismo tipo para el mismo pedido no entra (único parcial, CO-06). Devuelve si entró.
 */
export async function encolarCorreoPedido(
  tx: Tx,
  entrada: { tipo: TipoCorreoPedido; pedidoWebId: string; para: string; ahora: Date },
): Promise<boolean> {
  const filas = await tx
    .insert(correo)
    .values({
      tipo: entrada.tipo,
      entidad: "pedido_web",
      entidadId: entrada.pedidoWebId,
      para: entrada.para.trim(),
      proximoIntentoEn: entrada.ahora,
      createdAt: entrada.ahora,
      updatedAt: entrada.ahora,
    })
    .onConflictDoNothing()
    .returning({ id: correo.id });
  return filas.length > 0;
}

/**
 * Encola un correo de un cobro «a revisar», en la transacción que lo deja en revisión o lo cierra
 * (pago-web.md, sección 12, reglas 3 y 5). Uno por tipo y cobro. Si el pedido ya no tiene un correo
 * válido (datos anonimizados: «—») no encola nada, y no falla (regla 7). Devuelve si entró.
 */
export async function encolarCorreoCobro(
  tx: Tx,
  entrada: { tipo: TipoCorreoCobro; cobroId: string; para: string; ahora: Date },
): Promise<boolean> {
  const para = z.email().safeParse(entrada.para.trim());
  if (!para.success) return false;
  const filas = await tx
    .insert(correo)
    .values({
      tipo: entrada.tipo,
      entidad: "pago_pasarela",
      entidadId: entrada.cobroId,
      para: para.data,
      proximoIntentoEn: entrada.ahora,
      createdAt: entrada.ahora,
      updatedAt: entrada.ahora,
    })
    .onConflictDoNothing()
    .returning({ id: correo.id });
  return filas.length > 0;
}

/** El correo de un cobro «a revisar», o por qué ya no se manda. */
async function armarCorreoDelCobro(
  tx: Tx,
  tipo: TipoCorreoCobro,
  cobroId: string,
): Promise<{ armado: ReturnType<typeof armarCorreo> } | { fallo: string }> {
  const [c] = await tx
    .select({
      nombre: pedidoWeb.nombre,
      numero: pedidoWeb.numero,
      monto: pagoPasarela.monto,
      moneda: pagoPasarela.moneda,
      resolucion: pagoPasarela.resolucion,
      resueltoEn: pagoPasarela.resueltoEn,
    })
    .from(pagoPasarela)
    .innerJoin(pedidoWeb, eq(pedidoWeb.id, pagoPasarela.pedidoWebId))
    .where(eq(pagoPasarela.id, cobroId));
  if (!c) return { fallo: "El cobro del correo no existe." };
  // Un aviso atrasado diría «lo estamos revisando» después del correo que dice cómo terminó.
  if (tipo === "pago_en_revision" && c.resueltoEn) {
    return { fallo: "El cobro se resolvió antes de enviarse." };
  }
  if (tipo === "pago_resuelto" && !c.resolucion) return { fallo: "El cobro no tiene resultado." };
  return { armado: armarCorreo(datosCorreoCobro(c, c)) };
}

/** El pedido con lo que necesita una plantilla: líneas con nombre, talla y color; el local. */
export async function leerPedidoParaCorreo(tx: Tx, pedidoWebId: string): Promise<PedidoParaCorreo> {
  const [p] = await tx
    .select({
      numero: pedidoWeb.numero,
      nombre: pedidoWeb.nombre,
      tipoDocumento: pedidoWeb.tipoDocumento,
      numeroDocumento: pedidoWeb.numeroDocumento,
      entrega: pedidoWeb.entrega,
      direccion: pedidoWeb.direccion,
      referencia: pedidoWeb.referencia,
      localNombre: local.nombre,
      localDireccion: local.direccion,
      localHorario: local.horarioAtencion,
      costoEnvio: pedidoWeb.costoEnvio,
      descuentoEnvio: pedidoWeb.descuentoEnvio,
      total: pedidoWeb.total,
      pagadoEn: pedidoWeb.pagadoEn,
      motivoCancelacion: pedidoWeb.motivoCancelacion,
      ubigeo: pedidoWeb.ubigeo,
      courier: pedidoWeb.courier,
      guiaCourier: pedidoWeb.guiaCourier,
      despachadoEn: pedidoWeb.despachadoEn,
    })
    .from(pedidoWeb)
    .leftJoin(local, eq(local.id, pedidoWeb.localRecojoId))
    .where(eq(pedidoWeb.id, pedidoWebId));
  if (!p) throw new Error("El pedido del correo no existe.");
  const lineas = await tx
    .select({
      nombre: producto.nombre,
      talla: talla.codigo,
      color: color.nombre,
      cantidad: pedidoWebLinea.cantidad,
      precioUnitario: pedidoWebLinea.precioUnitario,
      descuento: pedidoWebLinea.descuento,
      total: pedidoWebLinea.total,
    })
    .from(pedidoWebLinea)
    .innerJoin(sku, eq(sku.id, pedidoWebLinea.skuId))
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .leftJoin(talla, eq(talla.id, sku.tallaId))
    .leftJoin(color, eq(color.id, sku.colorId))
    .where(eq(pedidoWebLinea.pedidoId, pedidoWebId))
    .orderBy(asc(pedidoWebLinea.createdAt), asc(pedidoWebLinea.id));
  return {
    numero: p.numero,
    nombre: p.nombre,
    tipoDocumento: p.tipoDocumento,
    numeroDocumento: p.numeroDocumento,
    entrega: p.entrega,
    direccion: p.direccion,
    referencia: p.referencia,
    local:
      p.localNombre && p.localDireccion
        ? { nombre: p.localNombre, direccion: p.localDireccion, horario: p.localHorario }
        : null,
    lineas: lineas.map((l) => ({ ...l, talla: l.talla ?? "Única", color: l.color ?? "—" })),
    costoEnvio: p.costoEnvio,
    descuentoEnvio: p.descuentoEnvio,
    total: p.total,
    pagadoEn: p.pagadoEn,
    motivoCancelacion: p.motivoCancelacion,
    despacho:
      p.entrega === "despacho" && p.courier && p.guiaCourier
        ? {
            courier: p.courier,
            guia: p.guiaCourier,
            plazo: await plazoDeLaZona(tx, p.ubigeo, p.despachadoEn ?? new Date()),
          }
        : null,
  };
}

/** Lo que dice el correo si la zona ya no tiene tarifa vigente (no se inventa un plazo). */
export const PLAZO_SIN_ZONA = "El plazo de tu zona de envío";

/** El plazo de la zona del ubigeo según el tarifario del día del despacho (DW-01). */
async function plazoDeLaZona(tx: Tx, ubigeo: string | null, dia: Date): Promise<string> {
  if (!ubigeo) return PLAZO_SIN_ZONA;
  try {
    const c = await cotizarEnvioActual(
      { entrega: "despacho", ubigeo, totalProductos: "0.00", ahora: dia },
      tx,
    );
    return c.plazo?.texto ?? PLAZO_SIN_ZONA;
  } catch (error) {
    if (error instanceof ErrorDeNegocio && error.codigo === "ENVIO_SIN_COBERTURA") {
      return PLAZO_SIN_ZONA;
    }
    throw error;
  }
}

export interface ResultadoEnvioCorreos {
  enviados: number;
  reintentos: number;
  fallidos: number;
}

/** Una línea de registro sin datos personales: id, tipo y estado (CO-11). */
export type RegistroCorreo = (linea: string) => void;

/**
 * Manda los correos pendientes cuya hora llegó, uno por transacción: la fila queda bloqueada
 * (`FOR UPDATE SKIP LOCKED`) mientras se arma y se manda, así dos workers no mandan el mismo; si el
 * proceso cae después de enviar, el reintento usa la misma `Idempotency-Key` (CO-04). Error
 * temporal: reintento a 1, 5, 15 y 60 min y luego `fallido`; permanente: `fallido` (CO-05).
 */
export async function enviarCorreosPendientes(
  proveedor: ProveedorCorreo,
  opciones: {
    ahora?: Date;
    limite?: number;
    registro?: RegistroCorreo;
    /** La clave de los códigos de «Mis compras»; por defecto, `CODIGOS_WEB_CLAVE`. */
    clavesCodigos?: ClavesCodigos;
    /** Limita la tarea a estos correos (pruebas). */
    soloCorreos?: readonly string[];
  } = {},
): Promise<ResultadoEnvioCorreos> {
  const limite = opciones.limite ?? 50;
  const resultado: ResultadoEnvioCorreos = { enviados: 0, reintentos: 0, fallidos: 0 };
  for (let i = 0; i < limite; i++) {
    const ahora = opciones.ahora ?? new Date();
    const hecho = await obtenerDb().transaction(async (tx) => {
      const [fila] = await tx
        .select({
          id: correo.id,
          tipo: correo.tipo,
          entidad: correo.entidad,
          entidadId: correo.entidadId,
          para: correo.para,
          intentos: correo.intentos,
          codigoCifrado: correo.codigoCifrado,
        })
        .from(correo)
        .where(
          and(
            eq(correo.estado, "pendiente"),
            lte(correo.proximoIntentoEn, ahora),
            opciones.soloCorreos ? inArray(correo.id, [...opciones.soloCorreos]) : undefined,
          ),
        )
        .orderBy(asc(correo.proximoIntentoEn), asc(correo.id))
        .limit(1)
        .for("update", { skipLocked: true });
      if (!fila) return null;
      const intentos = fila.intentos + 1;
      const fallar = async (motivo: string) => {
        await tx
          .update(correo)
          .set({
            estado: "fallido",
            intentos,
            ultimoError: motivo,
            codigoCifrado: null,
            updatedAt: ahora,
          })
          .where(eq(correo.id, fila.id));
        return { estado: "fallido" as const, id: fila.id, tipo: fila.tipo };
      };
      if (!fila.para) return fallar("Correo sin destinatario.");
      let armado: ReturnType<typeof armarCorreo>;
      if (fila.entidad === "cliente_codigo_web" && fila.tipo === "codigo_verificacion") {
        // «Mis compras» (mis-compras.md, sección 4): el código viaja cifrado en la fila y se borra
        // al enviar o al fallar. Un código vencido o ya usado no se manda.
        const [codigo] = await tx
          .select({ venceEn: clienteCodigoWeb.venceEn, usadoEn: clienteCodigoWeb.usadoEn })
          .from(clienteCodigoWeb)
          .where(eq(clienteCodigoWeb.id, fila.entidadId));
        if (!codigo || codigo.usadoEn || codigo.venceEn.getTime() <= ahora.getTime()) {
          return fallar("El código venció antes de enviarse.");
        }
        try {
          const claves = opciones.clavesCodigos ?? clavesCodigosDelEntorno();
          armado = armarCorreo({
            tipo: "codigo_verificacion",
            datos: {
              codigo: descifrarCodigo(claves, fila.codigoCifrado ?? ""),
              minutos: CODIGO_WEB.minutosVigencia,
            },
          });
        } catch {
          // Sin el detalle: podría traer el texto cifrado.
          return fallar("No se pudo descifrar el código (revisa CODIGOS_WEB_CLAVE).");
        }
      } else if (esCorreoPuntos(fila.tipo)) {
        // Puntos (puntos.md, reglas 2, 17 y 24): código del canje, términos y aviso.
        const r = await armarCorreoPuntos(
          tx,
          { tipo: fila.tipo, entidadId: fila.entidadId, codigoCifrado: fila.codigoCifrado },
          ahora,
          () => opciones.clavesCodigos ?? clavesCodigosDelEntorno(),
        );
        if ("fallo" in r) return fallar(r.fallo);
        armado = r.armado;
      } else if (fila.tipo === "pago_en_revision" || fila.tipo === "pago_resuelto") {
        const r = await armarCorreoDelCobro(tx, fila.tipo, fila.entidadId);
        if ("fallo" in r) return fallar(r.fallo);
        armado = r.armado;
      } else if (
        fila.entidad === "pedido_web" &&
        fila.tipo !== "alerta_tienda" &&
        fila.tipo !== "codigo_verificacion"
      ) {
        try {
          armado = armarCorreo(
            datosCorreoPedido(fila.tipo, await leerPedidoParaCorreo(tx, fila.entidadId)),
          );
        } catch (error) {
          return fallar(JSON.stringify(errorRegistrable(error)).slice(0, LARGO_ERROR));
        }
      } else {
        // Las alertas al equipo (C4) aún no se arman en esta entrega.
        return fallar("Tipo de correo sin armar todavía.");
      }
      try {
        const enviado = await proveedor.enviar({
          id: fila.id,
          tipo: fila.tipo,
          para: fila.para,
          ...armado,
        });
        await tx
          .update(correo)
          .set({
            estado: "enviado",
            intentos,
            proveedorId: enviado.proveedorId,
            enviadoEn: ahora,
            ultimoError: null,
            codigoCifrado: null,
            updatedAt: ahora,
          })
          .where(eq(correo.id, fila.id));
        return { estado: "enviado" as const, id: fila.id, tipo: fila.tipo };
      } catch (error) {
        // Los errores de @aspire/correo solo traen el código de estado (nunca el destinatario).
        const motivo = (error instanceof Error ? `${error.name}: ${error.message}` : "Error").slice(
          0,
          LARGO_ERROR,
        );
        const reintentable =
          error instanceof Error && (error as { reintentable?: unknown }).reintentable === true;
        const plan = reintentable
          ? siguienteIntento(intentos, ahora)
          : { estado: "fallido" as const };
        if (plan.estado === "fallido") return fallar(motivo);
        await tx
          .update(correo)
          .set({
            intentos,
            proximoIntentoEn: plan.proximoIntentoEn,
            ultimoError: motivo,
            updatedAt: ahora,
          })
          .where(eq(correo.id, fila.id));
        return { estado: "reintento" as const, id: fila.id, tipo: fila.tipo };
      }
    });
    if (!hecho) break;
    if (hecho.estado === "enviado") resultado.enviados++;
    else if (hecho.estado === "reintento") resultado.reintentos++;
    else resultado.fallidos++;
    opciones.registro?.(`[correo] ${hecho.id} ${hecho.tipo} ${hecho.estado}`);
  }
  return resultado;
}

/**
 * Borra el destinatario de los correos enviados hace más de 180 días (regla 7, CO-12). Quedan el
 * tipo, el pedido, las fechas y el estado para contar.
 */
export async function borrarDestinatariosVencidos(
  opciones: { ahora?: Date } = {},
): Promise<{ correos: number }> {
  const ahora = opciones.ahora ?? new Date();
  const limite = new Date(ahora.getTime() - DIAS_DESTINATARIO_CORREO * 24 * 3600_000);
  const filas = await obtenerDb()
    .update(correo)
    .set({ para: null, updatedAt: ahora })
    .where(and(eq(correo.estado, "enviado"), isNotNull(correo.para), lte(correo.enviadoEn, limite)))
    .returning({ id: correo.id });
  return { correos: filas.length };
}
