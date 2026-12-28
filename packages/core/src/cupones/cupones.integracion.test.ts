// Cupones contra el PostgreSQL local (docs/modulos/cupones.md, casos de integración de la
// sección 4). Requiere `pnpm db:migrate`, `pnpm db:seed:demo` y `pnpm db:seed:usuarios`.
import { obtenerDb } from "@aspire/db";
import {
  categoria,
  cupon,
  cuponUso,
  listaPrecio,
  precio,
  producto,
  registroAuditoria,
  sku,
} from "@aspire/db/schema";
import { and, eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import {
  aprobarCuponBajoCosto,
  crearCupon,
  desactivarCupon,
  editarCupon,
  lineasParaCupon,
  registrarUsoCupon,
  validarCuponEnTransaccion,
  type CanalCupon,
  type DocumentoCupon,
  type EntradaCupon,
  type LineaParaCupon,
} from ".";
import type { ActorConDatos } from "../acceso/servicio";
import { cargarStockDePrueba } from "../inventario/stock-de-prueba";
import {
  actorDemo,
  almacenDeLocal,
  codigoDe,
  crearSkuDePrueba,
  esperar,
  vigenteHaceUnMinuto,
} from "../pruebas/integracion";

const db = () => obtenerDb();
const sufijo = () => randomBytes(3).toString("hex").toUpperCase();

let admin: ActorConDatos;
let gerente: ActorConDatos;
let ropa: string;
let camisetas: string;
let skuCamiseta: string;
let almacenTda2: string;

/** Un SKU de «Ropa > Camisetas» a S/ 59.90, con stock en TDA2 a costo 25.00 (la C de la spec). */
async function prepararCatalogo(): Promise<void> {
  const s = sufijo();
  const [padre] = await db()
    .insert(categoria)
    .values({ nombre: `IT Ropa ${s}`, createdBy: admin.id })
    .returning({ id: categoria.id });
  const [hijo] = await db()
    .insert(categoria)
    .values({ nombre: `IT Camisetas ${s}`, padreId: padre?.id, createdBy: admin.id })
    .returning({ id: categoria.id });
  if (!padre || !hijo) throw new Error("No se crearon las categorías.");
  ropa = padre.id;
  camisetas = hijo.id;

  skuCamiseta = await crearSkuDePrueba(admin.id);
  const [fila] = await db()
    .select({ productoId: sku.productoId, codigo: sku.codigoSku })
    .from(sku)
    .where(eq(sku.id, skuCamiseta));
  if (!fila) throw new Error("Falta el SKU.");
  await db()
    .update(producto)
    .set({ categoriaId: camisetas })
    .where(eq(producto.id, fila.productoId));
  const [base] = await db()
    .select({ id: listaPrecio.id })
    .from(listaPrecio)
    .where(eq(listaPrecio.tipo, "base"));
  if (!base) throw new Error("Falta la lista base.");
  await db()
    .insert(precio)
    .values({
      listaPrecioId: base.id,
      skuId: skuCamiseta,
      precio: "59.90",
      vigenteDesde: vigenteHaceUnMinuto(),
      createdBy: admin.id,
    });
  await cargarStockDePrueba({
    codigoSku: fila.codigo,
    codigoLocal: "TDA2",
    cantidad: 50,
    costo: "25.00",
    creadoPor: "demo.operaciones",
    aprobadoPor: "demo.admin",
  });
  almacenTda2 = await almacenDeLocal("TDA2");
}

function entrada(cambios: Partial<EntradaCupon> = {}): EntradaCupon {
  return {
    codigo: `IT-${sufijo()}`,
    descripcion: "Prueba de integración",
    tipo: "porcentaje",
    valor: "10.00",
    alcance: "pedido",
    categoriaId: null,
    marcaId: null,
    canalWeb: true,
    canalTienda: true,
    canalChat: true,
    vigenteDesde: null,
    vigenteHasta: null,
    usosMaximos: null,
    usosPorDocumento: null,
    compraMinima: null,
    topeDescuento: null,
    ...cambios,
  };
}

/** Crea el cupón con un `admin` y devuelve su código. */
async function cuponNuevo(cambios: Partial<EntradaCupon> = {}): Promise<string> {
  const datos = entrada(cambios);
  await crearCupon(admin, datos, null);
  return datos.codigo;
}

async function lineasCamiseta(cantidad: number): Promise<LineaParaCupon[]> {
  return lineasParaCupon(db(), [
    {
      skuId: skuCamiseta,
      cantidad,
      precioUnitario: "59.90",
      afectacionIgv: "10",
      almacenId: almacenTda2,
      descuentoManual: null,
    },
  ]);
}

/**
 * Valida el cupón y registra el uso consumido en una transacción, como el cobro.
 * `pausaMs` mantiene el candado un rato antes de registrar, para que dos compras se crucen.
 */
async function usar(datos: {
  codigo: string;
  canal: CanalCupon;
  documento: DocumentoCupon | null;
  ahora?: Date;
  estado?: "consumido" | "reservado";
  venceEn?: Date;
  pausaMs?: number;
}): Promise<string> {
  const ahora = datos.ahora ?? new Date();
  const lineas = await lineasCamiseta(1);
  return db().transaction(async (tx) => {
    const { cupon: c, resultado } = await validarCuponEnTransaccion(tx, {
      codigo: datos.codigo,
      canal: datos.canal,
      ahora,
      documento: datos.documento,
      lineas,
      envio: null,
    });
    if (!resultado.aplicado) throw new Error("debía aplicar");
    if (datos.pausaMs) await esperar(datos.pausaMs);
    return registrarUsoCupon(tx, {
      cuponId: c.id,
      canal: datos.canal,
      documento: datos.documento,
      clienteId: null,
      estado: datos.estado ?? "consumido",
      venceEn: datos.venceEn,
      descuentoTotal: resultado.descuentoTotal,
      actorId: admin.id,
      ahora,
    });
  });
}

async function usosDe(codigo: string): Promise<number> {
  const filas = await db()
    .select({ id: cuponUso.id })
    .from(cuponUso)
    .innerJoin(cupon, eq(cupon.id, cuponUso.cuponId))
    .where(eq(cupon.codigo, codigo));
  return filas.length;
}

const DNI = (numero: string): DocumentoCupon => ({ tipo: "1", numero });

beforeAll(async () => {
  admin = await actorDemo("demo.admin");
  gerente = await actorDemo("demo.gerente");
  await prepararCatalogo();
}, 60_000);

describe("alta, bajo costo y auditoría (CU-57 a CU-59, CU-69)", () => {
  it("un gerente guarda 60 % en Ropa: la subcategoría queda bajo costo y espera al admin", async () => {
    const datos = entrada({ valor: "60.00", alcance: "categoria", categoriaId: ropa });
    const r = await crearCupon(gerente, datos, null);
    expect(r.estado).toBe("por_aprobar");
    expect(r.skusBajoCosto).toContain(skuCamiseta);
    expect(await codigoDe(usar({ codigo: datos.codigo, canal: "web", documento: null }))).toBe(
      "CUPON_INVALIDO",
    );

    await aprobarCuponBajoCosto(admin, r.id, null);
    const [fila] = await db().select().from(cupon).where(eq(cupon.id, r.id));
    expect(fila).toMatchObject({ estado: "activo", aprobadoBajoCostoPor: admin.id });

    const auditoria = await db()
      .select({ accion: registroAuditoria.accion, usuarioId: registroAuditoria.usuarioId })
      .from(registroAuditoria)
      .where(and(eq(registroAuditoria.entidad, "cupon"), eq(registroAuditoria.entidadId, r.id)));
    expect(auditoria).toEqual(
      expect.arrayContaining([
        { accion: "crear", usuarioId: gerente.id },
        { accion: "aprobar", usuarioId: admin.id },
      ]),
    );
  });

  it("un admin guarda 60 %: queda activo con su aprobación", async () => {
    const r = await crearCupon(
      admin,
      entrada({ valor: "60.00", alcance: "categoria", categoriaId: camisetas }),
      null,
    );
    expect(r.estado).toBe("activo");
    const [fila] = await db().select().from(cupon).where(eq(cupon.id, r.id));
    expect(fila?.aprobadoBajoCostoPor).toBe(admin.id);
  });

  it("un gerente guarda 10 % sin choque: activo; editar el valor a 60 % lo devuelve a revisión", async () => {
    const datos = entrada({ alcance: "categoria", categoriaId: ropa });
    const r = await crearCupon(gerente, datos, null);
    expect(r).toMatchObject({ estado: "activo", skusBajoCosto: [] });

    const editado = await editarCupon(gerente, r.id, { ...datos, valor: "60.00" }, null);
    expect(editado.estado).toBe("por_aprobar");

    await desactivarCupon(gerente, r.id, null);
    const acciones = await db()
      .select({ accion: registroAuditoria.accion })
      .from(registroAuditoria)
      .where(and(eq(registroAuditoria.entidad, "cupon"), eq(registroAuditoria.entidadId, r.id)));
    expect(acciones.map((a) => a.accion).sort()).toEqual(["crear", "desactivar", "modificar"]);
  });

  it("el código no se repite (sin distinguir mayúsculas)", async () => {
    const codigo = await cuponNuevo();
    expect(await codigoDe(crearCupon(admin, entrada({ codigo: codigo.toLowerCase() }), null))).toBe(
      "CUPON_CODIGO_DUPLICADO",
    );
  });

  it("solo admin y gerente gestionan cupones", async () => {
    const vendedora = await actorDemo("demo.vendedora");
    expect(await codigoDe(crearCupon(vendedora, entrada(), null))).toBe("NO_AUTORIZADO");
  });
});

describe("usos por documento entre canales (CU-45, CU-46, CU-48)", () => {
  it("usado en la caja por un DNI: en la web y en el chat ya lo usó; otro DNI sí", async () => {
    const codigo = await cuponNuevo({ usosPorDocumento: 1 });
    await usar({ codigo, canal: "tienda", documento: DNI("40123456") });
    expect(await codigoDe(usar({ codigo, canal: "web", documento: DNI("40123456") }))).toBe(
      "CUPON_YA_USADO",
    );
    expect(await codigoDe(usar({ codigo, canal: "chat", documento: DNI("40123456") }))).toBe(
      "CUPON_YA_USADO",
    );
    await usar({ codigo, canal: "web", documento: DNI("40123457") });
    // CE con el mismo número es otra persona.
    await usar({ codigo, canal: "web", documento: { tipo: "4", numero: "40123456" } });
  });

  it("un uso reservado en el chat bloquea la web hasta que vence", async () => {
    const codigo = await cuponNuevo({ usosPorDocumento: 1 });
    const ahora = new Date();
    const venceEn = new Date(ahora.getTime() + 3 * 3_600_000);
    await usar({ codigo, canal: "chat", documento: DNI("40999999"), estado: "reservado", venceEn });
    expect(await codigoDe(usar({ codigo, canal: "web", documento: DNI("40999999"), ahora }))).toBe(
      "CUPON_YA_USADO",
    );
    const despues = new Date(venceEn.getTime() + 60_000);
    await usar({ codigo, canal: "web", documento: DNI("40999999"), ahora: despues });
  });
});

describe("candado contra usos simultáneos (CU-50, CU-51)", () => {
  it("dos compras con el último uso a la vez: gana una; nunca pasa el límite", async () => {
    const codigo = await cuponNuevo({ usosMaximos: 1 });
    const resultados = await Promise.allSettled([
      usar({ codigo, canal: "web", documento: null, pausaMs: 300 }),
      usar({ codigo, canal: "tienda", documento: null, pausaMs: 300 }),
    ]);
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rechazo = resultados.find((r) => r.status === "rejected");
    expect((rechazo as PromiseRejectedResult).reason).toMatchObject({
      codigo: "CUPON_AGOTADO",
      message: "Este cupón ya se agotó",
    });
    expect(await usosDe(codigo)).toBe(1);
  });

  it("dos ventas de caja a la vez con el mismo DNI y un uso por documento: una se rechaza", async () => {
    const codigo = await cuponNuevo({ usosPorDocumento: 1 });
    const resultados = await Promise.allSettled([
      usar({ codigo, canal: "tienda", documento: DNI("41111111"), pausaMs: 300 }),
      usar({ codigo, canal: "tienda", documento: DNI("41111111"), pausaMs: 300 }),
    ]);
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(
      (resultados.find((r) => r.status === "rejected") as PromiseRejectedResult).reason,
    ).toMatchObject({ codigo: "CUPON_YA_USADO" });
    expect(await usosDe(codigo)).toBe(1);
  });

  it("CU-67: si el cobro falla, no queda uso", async () => {
    const codigo = await cuponNuevo();
    const lineas = await lineasCamiseta(1);
    await expect(
      db().transaction(async (tx) => {
        const { cupon: c, resultado } = await validarCuponEnTransaccion(tx, {
          codigo,
          canal: "tienda",
          ahora: new Date(),
          documento: null,
          lineas,
          envio: null,
        });
        if (!resultado.aplicado) throw new Error("debía aplicar");
        await registrarUsoCupon(tx, {
          cuponId: c.id,
          canal: "tienda",
          documento: null,
          clienteId: null,
          estado: "consumido",
          descuentoTotal: resultado.descuentoTotal,
          actorId: admin.id,
          ahora: new Date(),
        });
        throw new Error("falla el cobro");
      }),
    ).rejects.toThrow("falla el cobro");
    expect(await usosDe(codigo)).toBe(0);
  });
});

describe("compra mínima, tope y alcance con datos reales", () => {
  async function aplicar(codigo: string, cantidad: number, canal: CanalCupon = "tienda") {
    const lineas = await lineasCamiseta(cantidad);
    return db().transaction((tx) =>
      validarCuponEnTransaccion(tx, {
        codigo,
        canal,
        ahora: new Date(),
        documento: null,
        lineas,
        envio: null,
      }),
    );
  }

  it("la línea conoce su categoría padre, su costo y la casilla de liquidación", async () => {
    const [l] = await lineasCamiseta(1);
    expect(l).toMatchObject({ costoPromedio: "25.000000", enLiquidacion: false });
    expect(l?.categorias).toEqual(expect.arrayContaining([camisetas, ropa]));
  });

  it("compra mínima S/ 150.00: 2 camisetas (119.80) no llegan; 3 (179.70) sí", async () => {
    const codigo = await cuponNuevo({ compraMinima: "150.00" });
    expect(await codigoDe(aplicar(codigo, 2))).toBe("CUPON_MINIMO");
    const { resultado } = await aplicar(codigo, 3);
    expect(resultado).toMatchObject({ aplicado: true, descuentoTotal: "17.90" });
  });

  it("tope S/ 50.00: 10 camisetas (599.00) al 10 % dan 50.00 y no 59.90", async () => {
    const codigo = await cuponNuevo({ topeDescuento: "50.00" });
    const { resultado } = await aplicar(codigo, 10);
    expect(resultado).toMatchObject({ aplicado: true, descuentoTotal: "50.00" });
  });

  it("un cupón de Ropa vale para la camiseta de «Ropa > Camisetas»; la liquidación la saca", async () => {
    const codigo = await cuponNuevo({ alcance: "categoria", categoriaId: ropa });
    expect((await aplicar(codigo, 1)).resultado.aplicado).toBe(true);

    const [fila] = await db()
      .select({ productoId: sku.productoId })
      .from(sku)
      .where(eq(sku.id, skuCamiseta));
    await db()
      .update(producto)
      .set({ enLiquidacion: true })
      .where(eq(producto.id, fila?.productoId ?? ""));
    try {
      expect(await codigoDe(aplicar(codigo, 1))).toBe("CUPON_SIN_ALCANCE");
    } finally {
      await db()
        .update(producto)
        .set({ enLiquidacion: false })
        .where(eq(producto.id, fila?.productoId ?? ""));
    }
  });
});
