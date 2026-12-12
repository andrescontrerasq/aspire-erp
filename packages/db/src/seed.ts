/**
 * Datos iniciales.
 * - Siempre: el almacén de tránsito, las tallas, los colores, la lista base de precios, los
 *   montos de liberación de compras, el cliente VARIOS y los topes de descuento (si aún no
 *   existen).
 * - Con `--demo` y fuera de producción: empresa, locales, almacenes, cajas, series,
 *   categorías, marcas y proveedores ficticios.
 *
 * Es idempotente: se puede correr varias veces sin duplicar nada.
 * Los usuarios de prueba y el primer admin se crean con Better Auth (entrega C del paso 3).
 */
import { and, eq, isNull } from "drizzle-orm";
import { cerrarDb, obtenerDb, type BaseDatos } from "./client";
import {
  almacen,
  caja,
  cliente,
  empresa,
  local,
  NUMERO_DOCUMENTO_VARIOS,
  politicaDescuento,
  politicaLiberacionCompra,
  proveedor,
  serie,
} from "./schema";
import { sembrarCatalogoBase, sembrarCatalogoDemo } from "./seed-catalogo";

type Transaccion = Parameters<Parameters<BaseDatos["transaction"]>[0]>[0];

function primera<T>(filas: T[], que: string): T {
  const [fila] = filas;
  if (fila === undefined) throw new Error(`No se encontró ${que} después de insertarlo.`);
  return fila;
}

async function sembrarBase(tx: Transaccion): Promise<void> {
  await tx
    .insert(almacen)
    .values({ nombre: "En tránsito", tipo: "transito" })
    .onConflictDoNothing();
  await sembrarCatalogoBase(tx);
  // docs/modulos/compras.md, sección 5. Si el admin ya los cambió, no se tocan.
  await tx
    .insert(politicaLiberacionCompra)
    .values([
      { nivel: 1, montoHasta: "1000.00" },
      { nivel: 2, montoHasta: "5000.00" },
    ])
    .onConflictDoNothing();
  // docs/modulos/pos.md, secciones 5 y 14. El admin no tiene fila: no tiene tope.
  await tx
    .insert(politicaDescuento)
    .values([
      { rol: "vendedora", porcentajeMaximo: "5.00" },
      { rol: "encargada", porcentajeMaximo: "15.00" },
    ])
    .onConflictDoNothing();
  await tx
    .insert(cliente)
    .values({ tipoDocumento: "0", numeroDocumento: NUMERO_DOCUMENTO_VARIOS, nombre: "VARIOS" })
    .onConflictDoNothing();
}

interface LocalDemo {
  codigo: string;
  nombre: string;
  tipo: "tienda" | "almacen" | "virtual";
  /** Solo los virtuales: chat o tienda web (pago-web.md, P9). */
  canalVirtual?: "chat" | "web";
  establecimiento: string;
  series: { tipo: "01" | "03" | "07" | "09"; serie: string; enCaja: boolean }[];
}

const LOCALES_DEMO: LocalDemo[] = [
  {
    codigo: "CEN",
    nombre: "Almacén central",
    tipo: "almacen",
    establecimiento: "0000",
    series: [{ tipo: "09", serie: "T001", enCaja: false }],
  },
  {
    codigo: "TDA1",
    nombre: "Tienda 1",
    tipo: "tienda",
    establecimiento: "0001",
    series: [
      { tipo: "01", serie: "F001", enCaja: true },
      { tipo: "03", serie: "B001", enCaja: true },
      { tipo: "07", serie: "F001", enCaja: true },
      { tipo: "07", serie: "B001", enCaja: true },
      { tipo: "09", serie: "T002", enCaja: false },
    ],
  },
  {
    codigo: "TDA2",
    nombre: "Tienda 2",
    tipo: "tienda",
    establecimiento: "0002",
    series: [
      { tipo: "01", serie: "F002", enCaja: true },
      { tipo: "03", serie: "B002", enCaja: true },
      { tipo: "07", serie: "F002", enCaja: true },
      { tipo: "07", serie: "B002", enCaja: true },
      { tipo: "09", serie: "T003", enCaja: false },
    ],
  },
  // Pedidos por mensaje (docs/modulos/pedidos-mensaje.md, sección 9): sin caja ni almacén propios.
  {
    codigo: "VIRTUAL",
    nombre: "Ventas por chat",
    tipo: "virtual",
    canalVirtual: "chat",
    establecimiento: "0003",
    series: [
      { tipo: "01", serie: "F003", enCaja: false },
      { tipo: "03", serie: "B003", enCaja: false },
      { tipo: "07", serie: "F003", enCaja: false },
      { tipo: "07", serie: "B003", enCaja: false },
    ],
  },
  // Tienda web (pago-web.md, sección 7, P9): sin caja ni almacén propios; vende desde el almacén
  // que reservó el pedido. En producción se registra con el contador.
  {
    codigo: "WEB",
    nombre: "Tienda web",
    tipo: "virtual",
    canalVirtual: "web",
    establecimiento: "0004",
    series: [
      { tipo: "01", serie: "F004", enCaja: false },
      { tipo: "03", serie: "B004", enCaja: false },
      { tipo: "07", serie: "F004", enCaja: false },
      { tipo: "07", serie: "B004", enCaja: false },
    ],
  },
];

const UBIGEO_LIMA = "150101";

/** Ficticios: RUC con dígito verificador válido que no corresponde a ninguna empresa real. */
const PROVEEDORES_DEMO = [
  { numeroDocumento: "20999999914", razonSocial: "MAYORISTA DEPORTIVO DEMO S.A.C." },
  { numeroDocumento: "20999999922", razonSocial: "DISTRIBUIDORA GAMARRA DEMO E.I.R.L." },
  { numeroDocumento: "10999999919", razonSocial: "PELOTAS Y ACCESORIOS DEMO" },
];

async function sembrarDemo(tx: Transaccion): Promise<void> {
  await tx
    .insert(empresa)
    .values({
      ruc: "20999999990", // Ficticio: dígito verificador válido, no corresponde a la empresa.
      razonSocial: "EMPRESA DEMO S.A.C.",
      nombreComercial: "Aspire (demo)",
      direccionFiscal: "Av. Ficticia 123, Lima",
      ubigeo: UBIGEO_LIMA,
      // Ficticios, para probar el mensaje de pago de los pedidos por chat.
      yapeNumero: "900000001",
      plinNumero: "900000002",
    })
    .onConflictDoNothing();

  for (const datos of LOCALES_DEMO) {
    await tx
      .insert(local)
      .values({
        codigo: datos.codigo,
        nombre: datos.nombre,
        tipo: datos.tipo,
        canalVirtual: datos.canalVirtual ?? null,
        direccion: `Dirección ficticia de ${datos.nombre}`,
        ubigeo: UBIGEO_LIMA,
        codigoEstablecimientoSunat: datos.establecimiento,
      })
      .onConflictDoNothing();
    const { id: localId } = primera(
      await tx.select({ id: local.id }).from(local).where(eq(local.codigo, datos.codigo)),
      `el local ${datos.codigo}`,
    );

    if (datos.tipo !== "virtual") {
      await tx
        .insert(almacen)
        .values({ localId, nombre: "Principal", tipo: "normal" })
        .onConflictDoNothing();
    }

    let cajaId: string | null = null;
    if (datos.tipo === "tienda") {
      await tx.insert(caja).values({ localId, nombre: "Caja 1" }).onConflictDoNothing();
      cajaId = primera(
        await tx
          .select({ id: caja.id })
          .from(caja)
          .where(and(eq(caja.localId, localId), eq(caja.nombre, "Caja 1"))),
        `la caja de ${datos.codigo}`,
      ).id;
    }

    for (const s of datos.series) {
      await tx
        .insert(serie)
        .values({
          localId,
          cajaId: s.enCaja ? cajaId : null,
          tipoDocumento: s.tipo,
          serie: s.serie,
        })
        .onConflictDoNothing();
    }
  }

  await tx
    .insert(proveedor)
    .values(
      PROVEEDORES_DEMO.map((p) => ({ ...p, direccion: "Dirección ficticia del proveedor, Lima" })),
    )
    .onConflictDoNothing();
}

async function main(): Promise<void> {
  const demo = process.argv.includes("--demo");
  if (demo && process.env.NODE_ENV === "production") {
    throw new Error("Los datos demo no se cargan en producción.");
  }

  const db = obtenerDb();
  try {
    await db.transaction(async (tx) => {
      await sembrarBase(tx);
      if (demo) {
        await sembrarDemo(tx);
        await sembrarCatalogoDemo(tx);
      }
    });

    const transito = await db
      .select({ id: almacen.id })
      .from(almacen)
      .where(and(eq(almacen.tipo, "transito"), isNull(almacen.localId)));
    const locales = await db.select({ codigo: local.codigo }).from(local);
    console.log(
      `Seed listo. Almacén de tránsito: ${transito.length === 1 ? "sí" : "no"}. Locales: ${
        locales.map((l) => l.codigo).join(", ") || "ninguno"
      }.`,
    );
  } finally {
    await cerrarDb();
  }
}

await main();
