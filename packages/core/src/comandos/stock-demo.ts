/**
 * Solo desarrollo: tres productos demo con stock en el central y las dos tiendas, cargado como
 * inventario inicial que crea operaciones y aprueba el admin (igual que en la tienda real), y el
 * tarifario de envío de demo (`envios-demo.ts`).
 * Es idempotente: no repite productos ni carga inventario inicial donde ya hay movimientos.
 * Requiere `pnpm db:seed:demo` y `pnpm db:seed:usuarios` antes.
 *
 *   pnpm db:seed:stock
 */
import { cerrarDb, obtenerDb } from "@aspire/db";
import { sembrarEnviosDemo } from "./envios-demo";
import {
  almacen,
  categoria,
  color,
  existencia,
  grupoTalla,
  local,
  marca,
  producto,
  sku,
  talla,
  usuario,
} from "@aspire/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { obtenerActor, type ActorConDatos } from "../acceso/servicio";
import { crearProducto } from "../catalogo";
import { aprobarAjuste } from "../inventario";
import { crearAjusteEn } from "../inventario/servicio-ajustes";

interface ProductoDemo {
  codigo: string;
  nombre: string;
  categoria: string;
  grupo: string;
  tallas: string[];
  colores: string[];
  precio: string;
  /** Sin IGV. */
  costo: string;
  costoEstimado: boolean;
}

const PRODUCTOS: ProductoDemo[] = [
  {
    codigo: "DEMOCAM",
    nombre: "Camiseta Demo Pro",
    categoria: "Camisetas",
    grupo: "ROPA",
    tallas: ["S", "M", "L"],
    colores: ["Azul", "Blanco"],
    precio: "59.90",
    costo: "25.00",
    costoEstimado: false,
  },
  {
    codigo: "DEMOPEL",
    nombre: "Pelota Demo Match",
    categoria: "Pelotas",
    grupo: "PELO",
    tallas: ["4", "5"],
    colores: ["Blanco"],
    precio: "89.90",
    costo: "38.00",
    // Una con costo estimado, como pasará con parte del inventario real.
    costoEstimado: true,
  },
  {
    codigo: "DEMOGUA",
    nombre: "Guante Demo Box",
    categoria: "Guantes",
    grupo: "GUAN",
    tallas: ["10OZ", "12OZ"],
    colores: ["Rojo", "Negro"],
    precio: "149.00",
    costo: "70.00",
    costoEstimado: false,
  },
];

/** Unidades por SKU en cada local. */
const STOCK_POR_LOCAL: [codigoLocal: string, cantidad: number][] = [
  ["CEN", 12],
  ["TDA1", 4],
  ["TDA2", 2],
];

async function actor(nombreUsuario: string): Promise<ActorConDatos> {
  const [fila] = await obtenerDb()
    .select({ id: usuario.id })
    .from(usuario)
    .where(eq(usuario.username, nombreUsuario));
  const encontrado = fila && (await obtenerActor(fila.id));
  if (!encontrado) throw new Error(`Falta ${nombreUsuario}: corre pnpm db:seed:usuarios.`);
  return encontrado;
}

async function idDe<T extends { id: string }>(filas: Promise<T[]>, que: string): Promise<string> {
  const [fila] = await filas;
  if (!fila) throw new Error(`No se encontró ${que}: corre pnpm db:seed:demo.`);
  return fila.id;
}

async function asegurarProducto(admin: ActorConDatos, p: ProductoDemo): Promise<string> {
  const db = obtenerDb();
  const [existente] = await db
    .select({ id: producto.id })
    .from(producto)
    .where(eq(producto.codigo, p.codigo));
  if (existente) return existente.id;

  const grupoId = await idDe(
    db.select({ id: grupoTalla.id }).from(grupoTalla).where(eq(grupoTalla.codigo, p.grupo)),
    `el grupo de tallas ${p.grupo}`,
  );
  const tallas = await db
    .select({ id: talla.id })
    .from(talla)
    .where(and(eq(talla.grupoId, grupoId), inArray(talla.codigo, p.tallas)));
  const colores = await db
    .select({ id: color.id })
    .from(color)
    .where(inArray(color.nombre, p.colores));
  return crearProducto(
    admin,
    {
      codigo: p.codigo,
      nombre: p.nombre,
      descripcion: null,
      categoriaId: await idDe(
        db.select({ id: categoria.id }).from(categoria).where(eq(categoria.nombre, p.categoria)),
        `la categoría ${p.categoria}`,
      ),
      marcaId: await idDe(
        db.select({ id: marca.id }).from(marca).where(eq(marca.nombre, "Marca Demo")),
        "la marca demo",
      ),
      grupoTallaId: grupoId,
      tallaIds: tallas.map((t) => t.id),
      colorIds: colores.map((c) => c.id),
      generarCodigos: true,
      precioBase: p.precio,
    },
    null,
  );
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production") throw new Error("No se usa en producción.");
  const admin = await actor("demo.admin");
  const operaciones = await actor("demo.operaciones");
  const db = obtenerDb();

  let ajustes = 0;
  for (const p of PRODUCTOS) {
    const productoId = await asegurarProducto(admin, p);
    const skus = await db.select({ id: sku.id }).from(sku).where(eq(sku.productoId, productoId));

    for (const [codigoLocal, cantidad] of STOCK_POR_LOCAL) {
      const almacenId = await idDe(
        db
          .select({ id: almacen.id })
          .from(almacen)
          .innerJoin(local, eq(local.id, almacen.localId))
          .where(and(eq(local.codigo, codigoLocal), eq(almacen.tipo, "normal"))),
        `el almacén de ${codigoLocal}`,
      );
      const conMovimientos = await db
        .select({ skuId: existencia.skuId })
        .from(existencia)
        .where(eq(existencia.almacenId, almacenId));
      const yaTienen = new Set(conMovimientos.map((e) => e.skuId));
      const pendientes = skus.filter((s) => !yaTienen.has(s.id));
      if (pendientes.length === 0) continue;

      const { id } = await db.transaction((tx) =>
        crearAjusteEn(tx, {
          actorId: operaciones.id,
          almacenId,
          motivo: "inventario_inicial",
          observacion: `Stock demo de ${p.nombre}`,
          lineas: pendientes.map((s) => ({
            skuId: s.id,
            cantidadContada: cantidad,
            costoUnitario: p.costo,
            costoEstimado: p.costoEstimado,
          })),
          ip: null,
        }),
      );
      await aprobarAjuste(admin, id, null);
      ajustes += 1;
    }
  }
  const zonas = await sembrarEnviosDemo(admin);
  console.log(
    `Stock demo listo: ${PRODUCTOS.length} productos, ${ajustes} inventarios iniciales, ${zonas} zonas de envío nuevas.`,
  );
}

try {
  await main();
} finally {
  await cerrarDb();
}
