"use server";

import {
  activarSerie,
  desactivarSerie,
  agregarCodigoBarras,
  agregarSkus,
  cambiarEstadoCategoria,
  cambiarEstadoProducto,
  cambiarEstadoSku,
  cambiarEstadoValor,
  crearCategoria,
  crearColor,
  cambiarEstadoDeporte,
  crearDeporte,
  crearMarca,
  editarDeporte,
  PUBLICOS_PRODUCTO,
  crearProducto,
  crearTalla,
  editarProducto,
  marcarCodigoPrincipal,
  marcarEnLiquidacion,
  marcarPagaIcbper,
  publicarEnWeb,
  quitarCodigoBarras,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// Los id llegan ligados desde el servidor (`.bind`), pero viajan por el cliente: se validan.
const id = z.uuid();
const ids = (f: FormData, campo: string) =>
  f.getAll(campo).filter((v): v is string => typeof v === "string" && v !== "");

async function contexto() {
  const { actor } = await requerirSesion();
  return { actor, ip: await obtenerIp() };
}

// ── Productos ───────────────────────────────────────────────────────────────

/** El público elegido en el formulario; sin dato, `core` deja el que ya tenía (o unisex). */
function publico(f: FormData) {
  const valor = texto(f, "publico");
  return valor === null ? undefined : z.enum(PUBLICOS_PRODUCTO).parse(valor);
}

export async function accionCrearProducto(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  let nuevo = "";
  const resultado = await ejecutar(async () => {
    nuevo = await crearProducto(
      actor,
      {
        codigo: texto(f, "codigo") ?? "",
        nombre: texto(f, "nombre") ?? "",
        descripcion: texto(f, "descripcion"),
        categoriaId: texto(f, "categoriaId") ?? "",
        marcaId: texto(f, "marcaId"),
        grupoTallaId: texto(f, "grupoTallaId"),
        tallaIds: ids(f, "tallaIds"),
        colorIds: ids(f, "colorIds"),
        generarCodigos: f.get("generarCodigos") === "on",
        precioBase: texto(f, "precioBase"),
        publico: publico(f),
        deporteIds: ids(f, "deporteIds"),
        publicarWeb: f.get("publicarWeb") === "on",
        enLiquidacion: f.get("enLiquidacion") === "on",
      },
      ip,
    );
  });
  if (resultado.error) return resultado;
  revalidatePath("/catalogo/productos");
  redirect(`/catalogo/productos/${nuevo}?creado=1`);
}

export async function accionEditarProducto(
  productoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () =>
      editarProducto(
        actor,
        id.parse(productoId),
        {
          nombre: texto(f, "nombre") ?? "",
          descripcion: texto(f, "descripcion"),
          categoriaId: texto(f, "categoriaId") ?? "",
          marcaId: texto(f, "marcaId"),
          publico: publico(f),
          deporteIds: ids(f, "deporteIds"),
        },
        ip,
      ),
    "Cambios guardados.",
  );
  revalidatePath(`/catalogo/productos/${productoId}`);
  return resultado;
}

export async function accionAgregarSkus(
  productoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  let creados = 0;
  const resultado = await ejecutar(async () => {
    creados = await agregarSkus(
      actor,
      id.parse(productoId),
      {
        tallaIds: ids(f, "tallaIds"),
        colorIds: ids(f, "colorIds"),
        generarCodigos: f.get("generarCodigos") === "on",
      },
      ip,
    );
  });
  revalidatePath(`/catalogo/productos/${productoId}`);
  if (resultado.error) return resultado;
  return { ok: creados ? `${String(creados)} SKU agregados.` : "Esas combinaciones ya existían." };
}

export async function accionEstadoProducto(
  productoId: string,
  activo: boolean,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () => cambiarEstadoProducto(actor, id.parse(productoId), z.boolean().parse(activo), ip),
    activo ? "Producto reactivado." : "Producto y sus SKUs desactivados.",
  );
  revalidatePath(`/catalogo/productos/${productoId}`);
  return resultado;
}

/** Marca o retira el producto de la tienda web (docs/modulos/tienda.md, punto 2). */
export async function accionPublicarEnWeb(
  productoId: string,
  publicado: boolean,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () => publicarEnWeb(actor, id.parse(productoId), z.boolean().parse(publicado), ip),
    publicado ? "Producto publicado en la web." : "Producto retirado de la web.",
  );
  revalidatePath(`/catalogo/productos/${productoId}`);
  return resultado;
}

/** Marca o desmarca «En liquidación»: un cupón nunca le aplica (cupones.md P1). */
export async function accionEnLiquidacion(
  productoId: string,
  enLiquidacion: boolean,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () => marcarEnLiquidacion(actor, id.parse(productoId), z.boolean().parse(enLiquidacion), ip),
    enLiquidacion ? "Producto marcado en liquidación." : "Producto fuera de liquidación.",
  );
  revalidatePath(`/catalogo/productos/${productoId}`);
  revalidatePath("/catalogo/productos");
  return resultado;
}

export async function accionPagaIcbper(
  productoId: string,
  pagaIcbper: boolean,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () => marcarPagaIcbper(actor, id.parse(productoId), z.boolean().parse(pagaIcbper), ip),
    pagaIcbper ? "Producto marcado como bolsa plástica." : "Producto ya no es bolsa plástica.",
  );
  revalidatePath(`/catalogo/productos/${productoId}`);
  return resultado;
}

export async function accionEstadoSku(
  productoId: string,
  skuId: string,
  activo: boolean,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () => cambiarEstadoSku(actor, id.parse(skuId), z.boolean().parse(activo), ip),
    activo ? "SKU reactivado." : "SKU desactivado.",
  );
  revalidatePath(`/catalogo/productos/${productoId}`);
  return resultado;
}

export async function accionAgregarCodigo(
  productoId: string,
  skuId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  let valor = "";
  const resultado = await ejecutar(async () => {
    valor = await agregarCodigoBarras(actor, id.parse(skuId), { codigo: texto(f, "codigo") }, ip);
  });
  revalidatePath(`/catalogo/productos/${productoId}`);
  return resultado.error ? resultado : { ok: `Código ${valor} agregado.` };
}

export async function accionCodigoPrincipal(
  productoId: string,
  codigoId: string,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(() => marcarCodigoPrincipal(actor, id.parse(codigoId), ip));
  revalidatePath(`/catalogo/productos/${productoId}`);
  return resultado;
}

export async function accionQuitarCodigo(
  productoId: string,
  codigoId: string,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(() => quitarCodigoBarras(actor, id.parse(codigoId), ip));
  revalidatePath(`/catalogo/productos/${productoId}`);
  return resultado;
}

// ── Categorías, marcas, tallas y colores ────────────────────────────────────

const RUTA_VALORES = "/catalogo/valores";

export async function accionCrearCategoria(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () =>
      crearCategoria(actor, { nombre: texto(f, "nombre") ?? "", padreId: texto(f, "padreId") }, ip),
    "Categoría creada.",
  );
  revalidatePath(RUTA_VALORES);
  return resultado;
}

export async function accionEstadoCategoria(
  categoriaId: string,
  activo: boolean,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(() =>
    cambiarEstadoCategoria(actor, id.parse(categoriaId), z.boolean().parse(activo), ip),
  );
  revalidatePath(RUTA_VALORES);
  return resultado;
}

export async function accionCrearMarca(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () => crearMarca(actor, { nombre: texto(f, "nombre") ?? "" }, ip),
    "Marca creada.",
  );
  revalidatePath(RUTA_VALORES);
  return resultado;
}

export async function accionCrearTalla(
  grupoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () =>
      crearTalla(
        actor,
        id.parse(grupoId),
        { codigo: texto(f, "codigo") ?? "", nombre: texto(f, "nombre") ?? "" },
        ip,
      ),
    "Talla agregada.",
  );
  revalidatePath(RUTA_VALORES);
  return resultado;
}

export async function accionCrearColor(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () =>
      crearColor(
        actor,
        {
          nombre: texto(f, "nombre") ?? "",
          abreviatura: texto(f, "abreviatura") ?? "",
          hex: texto(f, "hex"),
        },
        ip,
      ),
    "Color creado.",
  );
  revalidatePath(RUTA_VALORES);
  return resultado;
}

export async function accionEstadoValor(
  tipo: "marca" | "talla" | "color",
  valorId: string,
  activo: boolean,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(() =>
    cambiarEstadoValor(
      actor,
      z.enum(["marca", "talla", "color"]).parse(tipo),
      id.parse(valorId),
      z.boolean().parse(activo),
      ip,
    ),
  );
  revalidatePath(RUTA_VALORES);
  return resultado;
}

// ── Deportes ────────────────────────────────────────────────────────────────

export async function accionCrearDeporte(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(async () => {
    await crearDeporte(actor, { nombre: texto(f, "nombre") ?? "" }, ip);
  }, "Deporte creado.");
  revalidatePath(RUTA_VALORES);
  return resultado;
}

export async function accionEditarDeporte(
  deporteId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const orden = Number(texto(f, "orden") ?? "");
  const resultado = await ejecutar(
    () =>
      editarDeporte(
        actor,
        id.parse(deporteId),
        { nombre: texto(f, "nombre") ?? "", orden: Number.isInteger(orden) ? orden : -1 },
        ip,
      ),
    "Deporte guardado.",
  );
  revalidatePath(RUTA_VALORES);
  return resultado;
}

export async function accionEstadoDeporte(
  deporteId: string,
  activo: boolean,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(() =>
    cambiarEstadoDeporte(actor, id.parse(deporteId), z.boolean().parse(activo), ip),
  );
  revalidatePath(RUTA_VALORES);
  return resultado;
}

const esquemaSeriesActivacion = z
  .array(
    z.object({
      skuId: z.uuid(),
      almacenId: z.uuid(),
      series: z.array(z.string().max(60)).max(9999),
    }),
  )
  .max(2000);

/** Activa el número de serie con el registro de las series que ya hay (garantias.md 4.6). */
export async function accionActivarSerie(
  productoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  let series: z.infer<typeof esquemaSeriesActivacion> = [];
  try {
    series = esquemaSeriesActivacion.parse(JSON.parse(texto(f, "seriesExistentes") ?? "[]"));
  } catch {
    return { error: "No se pudieron leer las series escaneadas. Vuelve a escanearlas." };
  }
  const resultado = await ejecutar(
    () => activarSerie(actor, { productoId: id.parse(productoId), series }, ip),
    "Número de serie activado: desde ahora cada movimiento pide la serie de cada unidad.",
  );
  revalidatePath(`/catalogo/productos/${productoId}`);
  return resultado;
}

export async function accionDesactivarSerie(
  productoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () => desactivarSerie(actor, id.parse(productoId), texto(f, "motivo") ?? "", ip),
    "Número de serie desactivado.",
  );
  revalidatePath(`/catalogo/productos/${productoId}`);
  return resultado;
}
