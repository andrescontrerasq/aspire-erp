// Ayudas de las pruebas de integración del POS (`pnpm test:integracion`): usuarios propios en la
// tienda TDA2 (cada archivo con su prefijo, para que un PIN bloqueado en un archivo no afecte al
// otro), cajas con sus series, SKUs con precio y stock y ventas simples.
import { obtenerDb } from "@aspire/db";
import {
  caja,
  existencia,
  listaPrecio,
  local,
  precio,
  serie,
  sku,
  usuario,
} from "@aspire/db/schema";
import { hashPassword } from "better-auth/crypto";
import { and, eq, like } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { obtenerActor, prepararUsuarioDePrueba, type ActorConDatos } from "../acceso/servicio";
import { vincularEquipo } from "../caja/servicio-equipos";
import { abrirTurno } from "../caja/servicio-turnos";
import { marcarPagaIcbper } from "../catalogo/bolsas-servicio";
import { cargarStockDePrueba } from "../inventario/stock-de-prueba";
import type { DatosVenta } from "../ventas/servicio-venta";
import { almacenDeLocal, crearSkuDePrueba, vigenteHaceUnMinuto } from "./integracion";

export const PIN = "482915";
const db = () => obtenerDb();
const sufijo = () => randomBytes(3).toString("hex").toUpperCase();

export interface ContextoPos {
  admin: ActorConDatos;
  encargada1: ActorConDatos;
  encargada2: ActorConDatos;
  vendedora: ActorConDatos;
  tienda2: string;
  almacenTda2: string;
}

let ctx: ContextoPos | null = null;
function contexto(): ContextoPos {
  if (!ctx) throw new Error("Llama a prepararPos() en beforeAll.");
  return ctx;
}

async function usuarioDePrueba(
  nombreUsuario: string,
  rol: "admin" | "encargada" | "vendedora",
  conPin: boolean,
): Promise<ActorConDatos> {
  const id = await prepararUsuarioDePrueba({
    nombre: `IT POS ${nombreUsuario}`,
    usuario: nombreUsuario,
    rol,
    locales: [],
    localesPorCodigo: rol === "admin" ? [] : ["TDA2"],
    claveInicial: `Clave-${randomBytes(8).toString("hex")}`,
  });
  if (conPin) {
    await db()
      .update(usuario)
      .set({ pinAprobacionHash: await hashPassword(PIN) })
      .where(eq(usuario.id, id));
  }
  const actor = await obtenerActor(id);
  if (!actor) throw new Error(`No se creó ${nombreUsuario}.`);
  return actor;
}

/** Usuarios `<prefijo>.admin`, `.encargada1`, `.encargada2` (con PIN) y `.vendedora` en TDA2. */
export async function prepararPos(prefijo: string): Promise<ContextoPos> {
  const [fila] = await db().select({ id: local.id }).from(local).where(eq(local.codigo, "TDA2"));
  if (!fila) throw new Error("Falta TDA2: corre pnpm db:seed:demo.");
  ctx = {
    tienda2: fila.id,
    almacenTda2: await almacenDeLocal("TDA2"),
    admin: await usuarioDePrueba(`${prefijo}.admin`, "admin", true),
    encargada1: await usuarioDePrueba(`${prefijo}.encargada1`, "encargada", true),
    encargada2: await usuarioDePrueba(`${prefijo}.encargada2`, "encargada", true),
    vendedora: await usuarioDePrueba(`${prefijo}.vendedora`, "vendedora", false),
  };
  return ctx;
}

/** Una caja nueva en TDA2 con sus series de boleta, factura y notas de crédito (B y F). */
export async function crearCaja(): Promise<string> {
  const { admin, tienda2 } = contexto();
  const [fila] = await db()
    .insert(caja)
    .values({ localId: tienda2, nombre: `Caja IT ${sufijo()}`, createdBy: admin.id })
    .returning({ id: caja.id });
  if (!fila) throw new Error("No se creó la caja.");
  for (const [tipo, letra] of [
    ["03", "B"],
    ["01", "F"],
    ["07", "B"],
    ["07", "F"],
  ] as const) {
    for (let intento = 0; intento < 20; intento++) {
      const letras = randomBytes(2).toString("hex").toUpperCase().slice(0, 3).padEnd(3, "Z");
      const [s] = await db()
        .insert(serie)
        .values({
          localId: tienda2,
          cajaId: fila.id,
          tipoDocumento: tipo,
          serie: `${letra}${letras}`,
          createdBy: admin.id,
        })
        .onConflictDoNothing()
        .returning({ id: serie.id });
      if (s) break;
    }
  }
  return fila.id;
}

/** Caja nueva, vinculada a un equipo y con el turno abierto. Devuelve el token. */
export async function cajaLista(): Promise<{ cajaId: string; token: string }> {
  const { admin, encargada1 } = contexto();
  const cajaId = await crearCaja();
  const { token } = await vincularEquipo(admin, { cajaId, nombre: "Laptop IT" }, null);
  await abrirTurno(encargada1, token, { fondoContado: "100.00" }, null);
  return { cajaId, token };
}

/** SKU nuevo con precio en la lista base (y escala desde 6) y stock en TDA2 al costo dado. */
export async function skuConStock(datos: {
  precio: string;
  escala6?: string;
  stock: number;
  costo: string;
}): Promise<string> {
  const { admin } = contexto();
  const skuId = await crearSkuDePrueba(admin.id);
  const [base] = await db()
    .select({ id: listaPrecio.id })
    .from(listaPrecio)
    .where(eq(listaPrecio.tipo, "base"));
  if (!base) throw new Error("Falta la lista base.");
  await db()
    .insert(precio)
    .values([
      {
        listaPrecioId: base.id,
        skuId,
        cantidadMinima: 1,
        precio: datos.precio,
        vigenteDesde: vigenteHaceUnMinuto(),
        createdBy: admin.id,
      },
      ...(datos.escala6
        ? [
            {
              listaPrecioId: base.id,
              skuId,
              cantidadMinima: 6,
              precio: datos.escala6,
              vigenteDesde: vigenteHaceUnMinuto(),
              createdBy: admin.id,
            },
          ]
        : []),
    ]);
  if (datos.stock > 0) {
    const [fila] = await db().select({ codigo: sku.codigoSku }).from(sku).where(eq(sku.id, skuId));
    await cargarStockDePrueba({
      codigoSku: fila?.codigo ?? "",
      codigoLocal: "TDA2",
      cantidad: datos.stock,
      costo: datos.costo,
      creadoPor: "demo.operaciones",
      aprobadoPor: "demo.admin",
    });
  }
  return skuId;
}

export function ventaSimple(
  skuId: string,
  cantidad: number,
  pago: string,
  extra: Partial<DatosVenta> = {},
): DatosVenta {
  return {
    clienteId: null,
    tipoComprobante: "03",
    vendedoraId: null,
    lineas: [{ skuId, cantidad }],
    pagos: [{ medio: "efectivo", monto: pago }],
    ...extra,
  };
}

export async function stockDe(skuId: string): Promise<number> {
  const { almacenTda2 } = contexto();
  const [fila] = await db()
    .select({ cantidad: existencia.cantidad })
    .from(existencia)
    .where(and(eq(existencia.skuId, skuId), eq(existencia.almacenId, almacenTda2)));
  return fila?.cantidad ?? 0;
}

/** En notas de crédito (07), `letra` dice cuál de las dos series: B (boletas) o F (facturas). */
export async function ultimoCorrelativo(
  cajaId: string,
  tipo: "01" | "03" | "07" = "03",
  letra?: "B" | "F",
): Promise<number> {
  const [fila] = await db()
    .select({ ultimo: serie.ultimoCorrelativo })
    .from(serie)
    .where(
      and(
        eq(serie.cajaId, cajaId),
        eq(serie.tipoDocumento, tipo),
        letra ? like(serie.serie, `${letra}%`) : undefined,
      ),
    );
  return fila?.ultimo ?? -1;
}

/** Una bolsa plástica: S/ 0.20 con IGV y marcada «paga ICBPER» (bolsas.md, regla 1). */
export async function bolsaConStock(stock: number, costo = "0.10"): Promise<string> {
  const { admin } = contexto();
  const skuId = await skuConStock({ precio: "0.20", stock, costo });
  const [fila] = await db()
    .select({ productoId: sku.productoId })
    .from(sku)
    .where(eq(sku.id, skuId));
  if (!fila) throw new Error("No se creó la bolsa.");
  await marcarPagaIcbper(admin, fila.productoId, true, null);
  return skuId;
}
