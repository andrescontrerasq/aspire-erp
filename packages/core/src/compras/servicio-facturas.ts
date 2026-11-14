// Factura del proveedor (docs/modulos/compras.md, sección 7, y sección 14, puntos 26 y 29 a 33):
// se registra como el papel, ligada a recepciones ya ingresadas del mismo proveedor. No mueve
// stock ni corrige el kardex; las diferencias de costo y de cantidad solo se reportan.
import { obtenerDb } from "@aspire/db";
import {
  facturaProveedor,
  facturaProveedorLinea,
  facturaProveedorRecepcion,
  proveedor,
  recepcion,
  recepcionLinea,
  sku,
} from "@aspire/db/schema";
import { asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import { esUnicoDuplicado } from "../errores/bd";
import {
  cuadrarFactura,
  proponerLineasFactura,
  type CuadreFactura,
  type LineaPropuestaFactura,
} from "./factura";
import { calcularLineaCompra, totalesCompra } from "./montos";
import { esquemaTextoOpcional, LIMITE_LINEAS_COMPRA } from "./servicio-comun";

export const LIMITE_RECEPCIONES_FACTURA = 50;

const esquemaMontoDocumento = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,2})?$/, "Escribe un monto válido, por ejemplo 276.98.");

export const esquemaLineaFactura = z
  .object({
    /** Nulo en una línea de gasto (flete, embalaje): no entra al costo. */
    skuId: z.uuid().nullable(),
    descripcion: esquemaTextoOpcional(200),
    cantidad: z.number().int(),
    afectacionIgv: z.enum(["10", "20", "30"]),
    /** Cómo se digitó el precio: sin IGV, con IGV o el total de la línea. */
    precio: z.object({
      tipo: z.enum(["valor_unitario", "precio_unitario", "total_linea"]),
      monto: z
        .string()
        .trim()
        .regex(/^\d{1,9}(\.\d{1,6})?$/, "Escribe un monto válido, por ejemplo 23.60."),
    }),
  })
  .refine((l) => l.skuId !== null || l.descripcion !== null, {
    message: "Una línea de gasto necesita una descripción.",
    path: ["descripcion"],
  });

const esquemaRecepcionIds = z
  .array(z.uuid())
  .min(1, "Elige al menos una recepción.")
  .max(LIMITE_RECEPCIONES_FACTURA)
  .transform((ids) => [...new Set(ids)]);

export const esquemaFactura = z
  .object({
    proveedorId: z.uuid(),
    /** Catálogo SUNAT 01: `01` factura, `03` boleta. */
    tipoDocumento: z.enum(["01", "03"]),
    serie: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{1,4}$/, "La serie tiene de 1 a 4 letras o números, por ejemplo F001."),
    /** Sin ceros a la izquierda: «00123» y «123» son el mismo documento. */
    numero: z
      .string()
      .trim()
      .regex(/^[0-9]{1,8}$/, "El número tiene de 1 a 8 dígitos.")
      .transform((n) => n.replace(/^0+(?=\d)/, "")),
    fechaEmision: z.iso.date(),
    fechaVencimiento: z.iso
      .date()
      .nullable()
      .optional()
      .transform((f) => f ?? null),
    /** El total impreso en el papel. */
    totalImpreso: esquemaMontoDocumento,
    /** Percepción del IGV, si el mayorista la cobra. */
    percepcion: esquemaMontoDocumento
      .nullable()
      .optional()
      .transform((p) => p ?? null),
    recepcionIds: esquemaRecepcionIds,
    lineas: z
      .array(esquemaLineaFactura)
      .min(1, "Agrega al menos una línea.")
      .max(LIMITE_LINEAS_COMPRA),
  })
  .refine((f) => f.fechaVencimiento === null || f.fechaVencimiento >= f.fechaEmision, {
    message: "El vencimiento no puede ser antes de la emisión.",
    path: ["fechaVencimiento"],
  });
export type DatosFactura = z.input<typeof esquemaFactura>;

/**
 * Las recepciones a las que se liga una factura: existen, ya entraron al stock (`liberada`) y
 * son del proveedor de la factura.
 */
async function verificarRecepcionesParaFactura(
  db: Ejecutor,
  proveedorId: string,
  recepcionIds: readonly string[],
): Promise<{ id: string; numero: string }[]> {
  const filas = await db
    .select({
      id: recepcion.id,
      numero: recepcion.numero,
      proveedorId: recepcion.proveedorId,
      estado: recepcion.estado,
    })
    .from(recepcion)
    .where(inArray(recepcion.id, [...recepcionIds]))
    .orderBy(asc(recepcion.numero));
  if (filas.length !== recepcionIds.length) {
    throw new ErrorDeNegocio("RECEPCION_NO_EXISTE", "Una de las recepciones elegidas no existe.");
  }
  for (const fila of filas) {
    if (fila.proveedorId !== proveedorId) {
      throw new ErrorDeNegocio(
        "RECEPCION_DE_OTRO_PROVEEDOR",
        `La recepción ${fila.numero} es de otro proveedor.`,
      );
    }
    if (fila.estado !== "liberada") {
      throw new ErrorDeNegocio(
        "RECEPCION_NO_INGRESADA",
        `La recepción ${fila.numero} aún no entró al stock: solo se facturan recepciones liberadas.`,
      );
    }
  }
  return filas.map(({ id, numero }) => ({ id, numero }));
}

/**
 * Líneas sugeridas para registrar la factura de las recepciones elegidas (del mismo proveedor y
 * ya ingresadas). Quien registra las corrige para que queden como en el papel.
 */
export async function proponerFactura(
  actor: Actor,
  entrada: { proveedorId: string; recepcionIds: string[] },
): Promise<{ lineas: LineaPropuestaFactura[] }> {
  autorizar(actor, "compras.gestionar");
  const datos = z
    .object({ proveedorId: z.uuid(), recepcionIds: esquemaRecepcionIds })
    .parse(entrada);
  const db = obtenerDb();
  await verificarRecepcionesParaFactura(db, datos.proveedorId, datos.recepcionIds);
  const recibidas = await db
    .select({
      skuId: recepcionLinea.skuId,
      afectacionIgv: recepcionLinea.afectacionIgv,
      cantidad: recepcionLinea.cantidad,
      baseImponible: recepcionLinea.baseImponible,
      igv: recepcionLinea.igv,
      total: recepcionLinea.total,
    })
    .from(recepcionLinea)
    .innerJoin(recepcion, eq(recepcion.id, recepcionLinea.recepcionId))
    .where(inArray(recepcionLinea.recepcionId, datos.recepcionIds))
    .orderBy(asc(recepcion.numero), asc(recepcionLinea.id));
  return { lineas: proponerLineasFactura(recibidas) };
}

const facturaDuplicada = () =>
  new ErrorDeNegocio("FACTURA_DUPLICADA", "Ese documento de ese proveedor ya está registrado.");

/**
 * Registra la factura o boleta del proveedor como está en el papel. Rechaza un documento ya
 * registrado y una suma de líneas que difiera del total impreso en más de S/ 0.10.
 */
export async function registrarFactura(
  actor: Actor,
  entrada: DatosFactura,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<{ id: string; cuadre: CuadreFactura }> {
  autorizar(actor, "compras.gestionar");
  const datos = esquemaFactura.parse(entrada);
  if (datos.fechaEmision > diaEnLima(ahora)) {
    throw new ErrorDeNegocio("FECHA_FUTURA", "La fecha de emisión no puede ser futura.");
  }
  const lineas = datos.lineas.map((l) => ({
    skuId: l.skuId,
    descripcion: l.descripcion,
    cantidad: l.cantidad,
    afectacionIgv: l.afectacionIgv,
    ...calcularLineaCompra({
      cantidad: l.cantidad,
      afectacionIgv: l.afectacionIgv,
      entrada: l.precio,
    }),
  }));
  const totales = totalesCompra(lineas);
  const cuadre = cuadrarFactura({
    sumaLineas: totales.total,
    totalImpreso: datos.totalImpreso,
    ...(datos.percepcion === null ? {} : { percepcion: datos.percepcion }),
  });

  try {
    return await obtenerDb().transaction(async (tx) => {
      const [prov] = await tx
        .select({ id: proveedor.id })
        .from(proveedor)
        .where(eq(proveedor.id, datos.proveedorId));
      if (!prov) throw new ErrorDeNegocio("PROVEEDOR_NO_EXISTE", "Ese proveedor no existe.");
      const recepciones = await verificarRecepcionesParaFactura(
        tx,
        datos.proveedorId,
        datos.recepcionIds,
      );
      const skuIds = [...new Set(lineas.flatMap((l) => (l.skuId === null ? [] : [l.skuId])))];
      if (skuIds.length > 0) {
        const existentes = await tx.select({ id: sku.id }).from(sku).where(inArray(sku.id, skuIds));
        if (existentes.length !== skuIds.length) {
          throw new ErrorDeNegocio("SKU_INVALIDO", "Un producto de la factura no existe.");
        }
      }

      const [creada] = await tx
        .insert(facturaProveedor)
        .values({
          proveedorId: datos.proveedorId,
          tipoDocumento: datos.tipoDocumento,
          serie: datos.serie,
          numero: datos.numero,
          fechaEmision: datos.fechaEmision,
          fechaVencimiento: datos.fechaVencimiento,
          ...totales,
          totalImpreso: datos.totalImpreso,
          percepcion: datos.percepcion,
          createdBy: actor.id,
        })
        .returning({ id: facturaProveedor.id });
      if (!creada) throw new Error("No se pudo registrar la factura.");
      await tx
        .insert(facturaProveedorLinea)
        .values(lineas.map((l) => ({ ...l, facturaProveedorId: creada.id })));
      await tx
        .insert(facturaProveedorRecepcion)
        .values(recepciones.map((r) => ({ facturaProveedorId: creada.id, recepcionId: r.id })));

      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "crear",
        entidad: "factura_proveedor",
        entidadId: creada.id,
        despues: {
          proveedorId: datos.proveedorId,
          documento: `${datos.tipoDocumento} ${datos.serie}-${datos.numero}`,
          fechaEmision: datos.fechaEmision,
          fechaVencimiento: datos.fechaVencimiento,
          ...totales,
          totalImpreso: datos.totalImpreso,
          percepcion: datos.percepcion,
          diferenciaRedondeo: cuadre.diferencia,
          recepciones: recepciones.map((r) => r.numero),
          lineas,
        },
        ip,
      });
      return { id: creada.id, cuadre };
    });
  } catch (error) {
    if (esUnicoDuplicado(error, "factura_proveedor_documento")) throw facturaDuplicada();
    throw error;
  }
}

/** Anula, con motivo, una factura mal digitada. Sus recepciones vuelven a figurar sin factura. */
export async function anularFactura(
  actor: Actor,
  facturaId: string,
  motivo: string,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "compras.gestionar");
  const id = z.uuid().parse(facturaId);
  const texto = z.string().trim().min(1).max(500).safeParse(motivo);
  if (!texto.success) {
    throw new ErrorDeNegocio(
      "MOTIVO_REQUERIDO",
      "Escribe el motivo de la anulación (hasta 500 caracteres).",
    );
  }
  await obtenerDb().transaction(async (tx) => {
    const [factura] = await tx
      .select({
        estado: facturaProveedor.estado,
        tipoDocumento: facturaProveedor.tipoDocumento,
        serie: facturaProveedor.serie,
        numero: facturaProveedor.numero,
      })
      .from(facturaProveedor)
      .where(eq(facturaProveedor.id, id))
      .for("update");
    if (!factura) throw new ErrorDeNegocio("FACTURA_NO_EXISTE", "La factura no existe.");
    if (factura.estado === "anulada") {
      throw new ErrorDeNegocio("FACTURA_ANULADA", "La factura ya está anulada.");
    }
    await tx.update(facturaProveedor).set({ estado: "anulada" }).where(eq(facturaProveedor.id, id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "anular",
      entidad: "factura_proveedor",
      entidadId: id,
      antes: { estado: "registrada" },
      despues: {
        estado: "anulada",
        documento: `${factura.tipoDocumento} ${factura.serie}-${factura.numero}`,
        motivo: texto.data,
      },
      ip,
    });
  });
}
