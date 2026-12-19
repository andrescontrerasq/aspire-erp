/**
 * Solo desarrollo: unos 7 meses de ventas ficticias para probar Análisis (stock parado, margen,
 * curva de tallas) y el CRM (segmentos de clientes). Todo se crea con las funciones de `core`
 * —ventas de caja, pedidos por mensaje, devoluciones con nota de crédito, turnos de caja—, cada
 * una con su fecha pasada (`ahora`); nunca con inserts a las tablas de venta ni de kardex.
 *
 * Es determinista (semilla fija): las decisiones son siempre las mismas; las fechas se cuentan
 * hacia atrás desde el día en que se corre. Corre una sola vez: si ya existe, no hace nada.
 * Requiere `pnpm db:seed:demo` y `pnpm db:seed:usuarios` (el stock demo no hace falta). Las
 * cajas de las tiendas no deben tener un turno abierto. Con un error a medias, usa
 * `pnpm db:reset` y empieza de nuevo.
 *
 *   pnpm db:seed:historial
 */
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  almacen,
  caja,
  categoria,
  cliente,
  color,
  grupoTalla,
  listaPrecio,
  local,
  marca,
  sku,
  talla,
  turnoCaja,
  usuario,
  ventaLinea,
} from "@aspire/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { obtenerActor, type ActorConDatos } from "../acceso/servicio";
import { diaEnLima } from "../acceso/vigencia";
import { cerrarTurno } from "../caja/servicio-cierre";
import { desvincularEquipo, vincularEquipo } from "../caja/servicio-equipos";
import { abrirTurno } from "../caja/servicio-turnos";
import { crearProducto } from "../catalogo";
import { guardarEscalasEn } from "../catalogo/servicio-precios";
import { insertarFichaCliente } from "../clientes/servicio-ficha";
import { exigir } from "../errores";
import { StockInsuficiente } from "../inventario/errores";
import { aprobarAjuste } from "../inventario";
import { crearAjusteEn } from "../inventario/servicio-ajustes";
import {
  confirmarPago,
  crearPedido,
  despacharPedido,
  enviarAPago,
  obtenerPedido,
} from "../pedidos";
import { registrarDevolucion } from "../ventas/servicio-devolucion";
import { cotizarVenta } from "../ventas/servicio-carrito";
import { registrarVenta } from "../ventas/servicio-venta";

// --- Parámetros ---------------------------------------------------------------------------------

/** Días hacia atrás desde ayer. 215 deja a los dormidos (más de 6 meses) con 2 o más compras. */
const DIAS = 215;
const SEMILLA = 20261209;
const MIN = 60_000;
const HORA = 60 * MIN;

type Segmento = "frecuente" | "nuevo" | "en_riesgo" | "dormido" | "ocasional" | "empresa";
const POR_SEGMENTO: [Segmento, number][] = [
  ["frecuente", 10],
  ["nuevo", 12],
  ["en_riesgo", 8],
  ["dormido", 10],
  ["ocasional", 14],
  ["empresa", 4],
];

interface ProductoHistorial {
  codigo: string;
  nombre: string;
  categoria: string;
  grupo: string;
  tallas: string[];
  colores: string[];
  /** Con IGV. */
  precio: string;
  /** Sin IGV. */
  costo: string;
  /** Qué tanto se vende (peso relativo). */
  peso: number;
  /** Solo se vende hasta hace tantos días (descontinuado: queda stock parado). */
  vendeHastaHace?: number;
  /** Sube de precio hace tantos días, en este factor. */
  subeHace?: { dias: number; precio: string };
  /** Cantidad máxima por línea. */
  maxCantidad?: number;
}

const PRODUCTOS: ProductoHistorial[] = [
  {
    codigo: "HCAM1",
    nombre: "Camiseta Selección Retro",
    categoria: "Camisetas",
    grupo: "ROPA",
    tallas: ["S", "M", "L", "XL"],
    colores: ["Blanco", "Rojo"],
    precio: "79.90",
    costo: "32.00",
    peso: 10,
  },
  {
    codigo: "HCAM2",
    nombre: "Camiseta Entrenamiento Dry",
    categoria: "Camisetas",
    grupo: "ROPA",
    tallas: ["S", "M", "L", "XL", "XXL"],
    colores: ["Azul", "Negro"],
    precio: "59.90",
    costo: "22.00",
    peso: 14,
    subeHace: { dias: 110, precio: "65.90" },
  },
  {
    codigo: "HCAM3",
    nombre: "Camiseta Club Temporada Pasada",
    categoria: "Camisetas",
    grupo: "ROPA",
    tallas: ["S", "M", "L", "XL"],
    colores: ["Azul", "Blanco"],
    precio: "69.90",
    costo: "30.00",
    peso: 6,
    vendeHastaHace: 120,
  },
  {
    codigo: "HPEL1",
    nombre: "Pelota Fútbol N.° 5 Match",
    categoria: "Pelotas",
    grupo: "PELO",
    tallas: ["4", "5"],
    colores: ["Blanco"],
    precio: "89.90",
    costo: "38.00",
    peso: 9,
  },
  {
    codigo: "HPEL2",
    nombre: "Pelota Fútbol Entrenamiento",
    categoria: "Pelotas",
    grupo: "PELO",
    tallas: ["3", "4", "5"],
    colores: ["Naranja"],
    precio: "49.90",
    costo: "19.00",
    peso: 7,
  },
  {
    codigo: "HCAN1",
    nombre: "Canilleras Pro",
    categoria: "Canilleras",
    grupo: "ACCE",
    tallas: ["S", "M", "L"],
    colores: ["Negro", "Azul"],
    precio: "34.90",
    costo: "12.00",
    peso: 5,
  },
  {
    codigo: "HGUA1",
    nombre: "Guante de Box Pro",
    categoria: "Guantes",
    grupo: "GUAN",
    tallas: ["10OZ", "12OZ", "14OZ"],
    colores: ["Rojo", "Negro"],
    precio: "149.00",
    costo: "68.00",
    peso: 6,
  },
  {
    codigo: "HGUA2",
    nombre: "Guante de Box Iniciación",
    categoria: "Guantes",
    grupo: "GUAN",
    tallas: ["8OZ", "10OZ", "12OZ"],
    colores: ["Azul", "Negro"],
    precio: "99.90",
    costo: "42.00",
    peso: 5,
  },
  {
    codigo: "HVEN1",
    nombre: "Vendas de Box 4 m",
    categoria: "Vendas",
    grupo: "UNICA",
    tallas: ["UNI"],
    colores: ["Negro", "Blanco"],
    precio: "19.90",
    costo: "6.50",
    peso: 6,
    maxCantidad: 2,
  },
  {
    codigo: "HROD1",
    nombre: "Rodillera Deportiva",
    categoria: "Rodilleras",
    grupo: "ACCE",
    tallas: ["S", "M", "L", "XL"],
    colores: ["Negro"],
    precio: "44.90",
    costo: "17.00",
    peso: 5,
  },
  {
    codigo: "HTOB1",
    nombre: "Tobillera Elástica",
    categoria: "Tobilleras",
    grupo: "ACCE",
    tallas: ["S", "M", "L"],
    colores: ["Negro", "Gris"],
    precio: "29.90",
    costo: "10.00",
    peso: 4,
  },
  {
    codigo: "HZAP1",
    nombre: "Zapatilla Running",
    categoria: "Zapatillas",
    grupo: "CALZ",
    tallas: ["39", "40", "41", "42", "43"],
    colores: ["Negro", "Celeste"],
    precio: "199.00",
    costo: "85.00",
    peso: 8,
    subeHace: { dias: 80, precio: "215.00" },
  },
  {
    codigo: "HZAP2",
    nombre: "Zapatilla Fútbol Sala",
    categoria: "Zapatillas",
    grupo: "CALZ",
    tallas: ["38", "39", "40", "41", "42"],
    colores: ["Blanco", "Azul"],
    precio: "169.00",
    costo: "72.00",
    peso: 6,
  },
  {
    codigo: "HTAL1",
    nombre: "Talonera de Gel",
    categoria: "Taloneras",
    grupo: "ACCE",
    tallas: ["S", "M", "L"],
    colores: ["Gris"],
    precio: "24.90",
    costo: "8.00",
    peso: 3,
    vendeHastaHace: 90,
  },
];

/** Unidades iniciales por SKU en cada almacén. */
const STOCK_INICIAL: [codigoLocal: string, cantidad: number][] = [
  ["CEN", 120],
  ["TDA1", 60],
  ["TDA2", 50],
];

const NOMBRES = [
  "Rosa",
  "Luis",
  "Carmen",
  "Jorge",
  "Ana",
  "Miguel",
  "Lucía",
  "Carlos",
  "Elena",
  "Pedro",
  "Marta",
  "Diego",
  "Sofía",
  "Raúl",
  "Patricia",
  "Andrés",
  "Valeria",
  "Hugo",
  "Daniela",
  "Iván",
];
const APELLIDOS = [
  "Quispe",
  "Huamán",
  "Flores",
  "Rojas",
  "Mendoza",
  "Castillo",
  "Vargas",
  "Torres",
  "Ramos",
  "Chávez",
  "Salazar",
  "Paredes",
  "Cruz",
  "Núñez",
  "Ortiz",
  "Soto",
  "Reyes",
  "León",
  "Campos",
  "Ríos",
];
const DISTRITOS = [
  "Lince",
  "Miraflores",
  "San Borja",
  "Surco",
  "Jesús María",
  "Los Olivos",
  "San Miguel",
  "Callao",
];
const EMPRESAS = [
  "CLUB DEPORTIVO LOS LEONES",
  "ACADEMIA DE FÚTBOL LA PAMPA",
  "GIMNASIO FUERZA ANDINA",
  "COLEGIO SAN MARTÍN DE PORRES",
];

// --- Azar determinista ---------------------------------------------------------------------------

function crearAzar(semilla: number): () => number {
  let s = semilla >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const azar = crearAzar(SEMILLA);
const entre = (a: number, b: number): number => a + Math.floor(azar() * (b - a + 1));
const elegir = <T>(lista: readonly T[]): T => lista[Math.floor(azar() * lista.length)] as T;
function elegirPonderado<T>(lista: readonly T[], pesos: readonly number[]): T {
  const total = pesos.reduce((a, b) => a + b, 0);
  let r = azar() * total;
  for (const [i, p] of pesos.entries()) {
    r -= p;
    if (r <= 0) return lista[i] as T;
  }
  return lista[lista.length - 1] as T;
}
function unicos(cuantos: number, desde: number, hasta: number): number[] {
  const dias = new Set<number>();
  let intentos = 0;
  while (dias.size < cuantos && intentos++ < 1000) dias.add(entre(desde, hasta));
  return [...dias].sort((a, b) => b - a); // de la más antigua a la más reciente
}

// --- Tipos del plan ------------------------------------------------------------------------------

interface SkuInfo {
  id: string;
  productoIdx: number;
  tallaIdx: number;
  codigo: string;
}
interface ClientePlan {
  idx: number;
  segmento: Segmento;
  nombre: string;
  documento: { tipo: "1" | "6"; numero: string };
  telefono: string;
  /** Local donde compra en caja y donde se registró. */
  tienda: "TDA1" | "TDA2";
  canalMensaje: "whatsapp" | "instagram" | "telefono";
  /** Cuánto compra por mensaje: 0 = nunca, 1 = siempre. */
  prefiereMensaje: number;
  /** Talla preferida, de 0 a 1 sobre las tallas del producto. */
  tallaPref: number;
  productosFavoritos: number[];
  /** Días hacia atrás de cada compra, de la más antigua a la más reciente. */
  dias: number[];
  id?: string;
}
interface LineaPlan {
  sku: SkuInfo;
  cantidad: number;
}
type Evento =
  | {
      tipo: "venta";
      tienda: "TDA1" | "TDA2";
      minuto: number;
      cliente: ClientePlan | null;
      lineas: LineaPlan[];
      medio: "efectivo" | "yape" | "plin" | "tarjeta" | "transferencia";
      devolverEnDias: number | null;
      devolverMotivo: "cambio" | "falla";
    }
  | {
      tipo: "pedido";
      minuto: number;
      cliente: ClientePlan;
      lineas: LineaPlan[];
      medio: "yape" | "plin";
      despacho: boolean;
      tienda: "TDA1" | "TDA2";
    }
  | {
      tipo: "devolucion";
      tienda: "TDA1" | "TDA2";
      minuto: number;
      ventaId: string;
      motivo: "cambio" | "falla";
    };

// --- Utilidades de base de datos -----------------------------------------------------------------

async function actor(nombreUsuario: string): Promise<ActorConDatos> {
  const [fila] = await obtenerDb()
    .select({ id: usuario.id })
    .from(usuario)
    .where(eq(usuario.username, nombreUsuario));
  const encontrado = fila && (await obtenerActor(fila.id));
  if (!encontrado) throw new Error(`Falta ${nombreUsuario}: corre pnpm db:seed:usuarios.`);
  return encontrado;
}

function unico<T>(filas: T[], que: string): T {
  const [fila] = filas;
  if (!fila) throw new Error(`No se encontró ${que}: corre pnpm db:seed:demo.`);
  return fila;
}

/** El instante (UTC) de las 09:00 en Lima de hace `dias` días. */
function inicioDelDia(hoy: Date, dias: number): { dia: string; base: Date; domingo: boolean } {
  const dia = diaEnLima(new Date(hoy.getTime() - dias * 24 * HORA));
  const base = new Date(`${dia}T14:00:00.000Z`); // 09:00 en Lima (UTC-5, sin horario de verano)
  return { dia, base, domingo: base.getUTCDay() === 0 };
}

function digitoRuc(base10: string): string {
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const suma = pesos.reduce((acc, p, i) => acc + Number(base10[i]) * p, 0);
  const resto = 11 - (suma % 11);
  return String(resto === 10 ? 0 : resto === 11 ? 1 : resto);
}

// --- Plan ----------------------------------------------------------------------------------------

function planDeClientes(): ClientePlan[] {
  const clientes: ClientePlan[] = [];
  let idx = 0;
  for (const [segmento, cantidad] of POR_SEGMENTO) {
    for (let i = 0; i < cantidad; i++, idx++) {
      let dias: number[];
      switch (segmento) {
        case "frecuente":
          dias = unicos(entre(8, 14), 3, 205);
          dias.push(entre(2, 40));
          break;
        case "nuevo": {
          const primera = entre(4, 55);
          dias = [primera, ...(azar() < 0.4 ? [entre(1, Math.max(1, primera - 1))] : [])];
          break;
        }
        case "en_riesgo":
          dias = unicos(entre(3, 5), 100, 205);
          dias.push(entre(100, 165));
          break;
        case "dormido":
          dias = unicos(entre(2, 3), 186, 214);
          break;
        case "empresa":
          dias = unicos(entre(6, 9), 5, 200);
          break;
        case "ocasional":
          dias = unicos(entre(1, 2), 62, 170);
      }
      dias = [...new Set(dias)].sort((a, b) => b - a);
      const empresa = segmento === "empresa";
      const numeroBase = empresa ? `20${String(40_000_000 + idx * 7919).padStart(8, "0")}` : "";
      clientes.push({
        idx,
        segmento,
        nombre: empresa
          ? (EMPRESAS[i] ?? `EMPRESA DEMO ${String(i)}`)
          : `${NOMBRES[idx % NOMBRES.length] ?? "Cliente"} ${APELLIDOS[Math.floor(idx / 3) % APELLIDOS.length] ?? "Demo"} ${APELLIDOS[(idx * 7 + 3) % APELLIDOS.length] ?? "Demo"}`,
        documento: empresa
          ? { tipo: "6", numero: `${numeroBase}${digitoRuc(numeroBase)}` }
          : { tipo: "1", numero: String(70_000_000 + idx * 13_579) },
        telefono: `9${String(10_000_000 + idx * 104_729).slice(0, 8)}`,
        tienda: azar() < 0.55 ? "TDA1" : "TDA2",
        canalMensaje: elegir(["whatsapp", "whatsapp", "instagram", "telefono"] as const),
        prefiereMensaje: empresa ? 0 : elegirPonderado([0, 0.35, 1], [5, 3, 3]),
        tallaPref: azar(),
        productosFavoritos: [entre(0, PRODUCTOS.length - 1), entre(0, PRODUCTOS.length - 1)],
        dias,
      });
    }
  }
  return clientes;
}

function elegirSku(
  skus: SkuInfo[][],
  diasAtras: number,
  cliente: ClientePlan | null,
): LineaPlan | null {
  const vendibles = PRODUCTOS.map((p, i) => ({ p, i })).filter(
    ({ p }) => p.vendeHastaHace === undefined || diasAtras >= p.vendeHastaHace,
  );
  let productoIdx: number;
  const favorito = cliente?.productosFavoritos.filter((f) => vendibles.some((v) => v.i === f));
  if (cliente && favorito && favorito.length > 0 && azar() < 0.55) {
    productoIdx = elegir(favorito);
  } else {
    productoIdx = elegirPonderado(
      vendibles.map((v) => v.i),
      vendibles.map((v) => v.p.peso),
    );
  }
  const producto = PRODUCTOS[productoIdx];
  const delProducto = skus[productoIdx];
  if (!producto || !delProducto) return null;
  const n = producto.tallas.length;
  let tallaIdx: number;
  if (cliente && azar() < 0.7) {
    tallaIdx = Math.round(cliente.tallaPref * (n - 1));
  } else {
    const centro = (n - 1) / 2 + 0.3;
    const sigma = Math.max(0.8, n / 3.5);
    tallaIdx = elegirPonderado(
      [...Array(n).keys()],
      [...Array(n).keys()].map((t) => Math.exp(-((t - centro) ** 2) / (2 * sigma ** 2))),
    );
  }
  const candidatos = delProducto.filter((s) => s.tallaIdx === tallaIdx);
  const sku = elegir(candidatos.length > 0 ? candidatos : delProducto);
  const cantidad = azar() < 0.18 ? entre(2, producto.maxCantidad ?? 2) : 1;
  return { sku, cantidad };
}

function armarCanasta(
  skus: SkuInfo[][],
  diasAtras: number,
  cliente: ClientePlan | null,
): LineaPlan[] {
  const lineas: LineaPlan[] = [];
  const cuantas = azar() < 0.65 ? 1 : azar() < 0.8 ? 2 : 3;
  for (let i = 0; i < cuantas; i++) {
    const l = elegirSku(skus, diasAtras, cliente);
    if (l && !lineas.some((x) => x.sku.id === l.sku.id)) lineas.push(l);
  }
  // Una boleta a VARIOS no pasa de S/ 700: se reduce a una línea si se acerca.
  const total = lineas.reduce(
    (t, l) => t + Number(PRODUCTOS[l.sku.productoIdx]?.precio ?? 0) * 1.1 * l.cantidad,
    0,
  );
  if (!cliente && total > 600) return lineas.slice(0, 1).map((l) => ({ ...l, cantidad: 1 }));
  return lineas;
}

const MEDIOS = ["efectivo", "yape", "plin", "tarjeta", "transferencia"] as const;
const PESOS_MEDIOS = [45, 25, 8, 18, 4];

// --- Programa ------------------------------------------------------------------------------------

async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production") throw new Error("No se usa en producción.");
  const db = obtenerDb();
  const hoy = new Date();

  const admin = await actor("demo.admin");
  const operaciones = await actor("demo.operaciones");
  const encargada = await actor("demo.encargada");
  const vendedora = await actor("demo.vendedora");
  const online = await actor("demo.ventas_online");
  const gerente = await actor("demo.gerente");

  const clientes = planDeClientes();
  const primero = clientes[0];
  if (!primero) throw new Error("Sin clientes en el plan.");
  const [yaHay] = await db
    .select({ id: cliente.id })
    .from(cliente)
    .where(
      and(
        eq(cliente.tipoDocumento, primero.documento.tipo),
        eq(cliente.numeroDocumento, primero.documento.numero),
      ),
    );
  if (yaHay) {
    console.log("El historial de demo ya está cargado: no se hizo nada (pnpm db:reset lo borra).");
    return;
  }

  // Tiendas, almacenes y cajas.
  const locales = new Map<
    string,
    { localId: string; almacenId: string; cajaId: string; fondo: string }
  >();
  for (const codigo of ["TDA1", "TDA2"]) {
    const l = unico(
      await db.select({ id: local.id }).from(local).where(eq(local.codigo, codigo)),
      `el local ${codigo}`,
    );
    const a = unico(
      await db
        .select({ id: almacen.id })
        .from(almacen)
        .where(and(eq(almacen.localId, l.id), eq(almacen.tipo, "normal"))),
      `el almacén de ${codigo}`,
    );
    const c = unico(
      await db
        .select({ id: caja.id, fondo: caja.fondoFijo })
        .from(caja)
        .where(and(eq(caja.localId, l.id), eq(caja.nombre, "Caja 1"))),
      `la caja de ${codigo}`,
    );
    const [abierto] = await db
      .select({ id: turnoCaja.id })
      .from(turnoCaja)
      .where(and(eq(turnoCaja.cajaId, c.id), eq(turnoCaja.estado, "abierto")));
    if (abierto) throw new Error(`La caja de ${codigo} tiene un turno abierto: ciérralo antes.`);
    locales.set(codigo, { localId: l.id, almacenId: a.id, cajaId: c.id, fondo: c.fondo });
  }
  const central = unico(
    await db
      .select({ id: almacen.id })
      .from(almacen)
      .innerJoin(local, eq(local.id, almacen.localId))
      .where(eq(local.codigo, "CEN")),
    "el almacén central",
  );
  const base = unico(
    await db.select({ id: listaPrecio.id }).from(listaPrecio).where(eq(listaPrecio.tipo, "base")),
    "la lista base",
  );
  const marcas = await db
    .select({ id: marca.id, nombre: marca.nombre })
    .from(marca)
    .where(inArray(marca.nombre, ["Marca Demo", "Otra Marca Demo"]));
  if (marcas.length === 0) throw new Error("Faltan las marcas demo: corre pnpm db:seed:demo.");

  // Catálogo: productos, precios con fecha de inicio y stock inicial.
  const inicio = inicioDelDia(hoy, DIAS + 3).base;
  const skus: SkuInfo[][] = [];
  const skuIdsPorProducto: string[][] = [];
  for (const [productoIdx, p] of PRODUCTOS.entries()) {
    const grupo = unico(
      await db.select({ id: grupoTalla.id }).from(grupoTalla).where(eq(grupoTalla.codigo, p.grupo)),
      `el grupo ${p.grupo}`,
    );
    const tallas = await db
      .select({ id: talla.id, codigo: talla.codigo })
      .from(talla)
      .where(and(eq(talla.grupoId, grupo.id), inArray(talla.codigo, p.tallas)));
    const colores = await db
      .select({ id: color.id })
      .from(color)
      .where(inArray(color.nombre, p.colores));
    const productoId = await crearProducto(
      admin,
      {
        codigo: p.codigo,
        nombre: p.nombre,
        descripcion: null,
        categoriaId: unico(
          await db
            .select({ id: categoria.id })
            .from(categoria)
            .where(eq(categoria.nombre, p.categoria)),
          `la categoría ${p.categoria}`,
        ).id,
        marcaId: (marcas[productoIdx % marcas.length] ?? marcas[0])?.id ?? "",
        grupoTallaId: grupo.id,
        tallaIds: tallas.map((t) => t.id),
        colorIds: colores.map((c) => c.id),
        generarCodigos: true,
        precioBase: null,
      },
      null,
    );
    const filas = await db
      .select({ id: sku.id, codigo: sku.codigoSku, tallaCodigo: talla.codigo })
      .from(sku)
      .innerJoin(talla, eq(talla.id, sku.tallaId))
      .where(eq(sku.productoId, productoId));
    skus.push(
      filas.map((f) => ({
        id: f.id,
        productoIdx,
        tallaIdx: Math.max(0, p.tallas.indexOf(f.tallaCodigo)),
        codigo: f.codigo,
      })),
    );
    skuIdsPorProducto.push(filas.map((f) => f.id));
    for (const f of filas) {
      await db.transaction((tx) =>
        guardarEscalasEn(
          tx,
          admin,
          base.id,
          f.id,
          [{ cantidadMinima: 1, precio: p.precio }],
          null,
          inicio,
        ),
      );
    }
  }
  const todosLosSkus = skuIdsPorProducto.flat();
  const costos = new Map(
    PRODUCTOS.flatMap((p, i) => (skuIdsPorProducto[i] ?? []).map((id) => [id, p.costo] as const)),
  );
  for (const [codigoLocal, cantidad] of STOCK_INICIAL) {
    const almacenId =
      codigoLocal === "CEN"
        ? central.id
        : exigir(locales.get(codigoLocal)?.almacenId, `Falta el local ${codigoLocal}.`);
    const { id } = await db.transaction((tx) =>
      crearAjusteEn(tx, {
        actorId: operaciones.id,
        almacenId,
        motivo: "inventario_inicial",
        observacion: "Stock inicial del historial demo",
        lineas: todosLosSkus.map((skuId) => ({
          skuId,
          cantidadContada: cantidad,
          costoUnitario: exigir(costos.get(skuId), "Falta el costo de un SKU demo."),
          costoEstimado: false,
        })),
        ip: null,
        ahora: inicio,
      }),
    );
    await aprobarAjuste(admin, id, null, inicio);
  }
  console.log(
    `Catálogo del historial: ${PRODUCTOS.length} productos, ${todosLosSkus.length} SKU con stock inicial.`,
  );

  // Clientes (con la fecha de su primera compra) y agenda de eventos por día.
  const agenda = new Map<number, Evento[]>();
  const agregar = (dias: number, e: Evento): void => {
    const lista = agenda.get(dias) ?? [];
    lista.push(e);
    agenda.set(dias, lista);
  };
  for (const c of clientes) {
    const primera = c.dias[0] ?? 1;
    const creada = new Date(inicioDelDia(hoy, primera).base.getTime() - HORA);
    const mensajeria = c.prefiereMensaje >= 1;
    const creado = await insertarFichaCliente(
      admin,
      {
        tipoDocumento: c.documento.tipo,
        numeroDocumento: c.documento.numero,
        nombre: c.nombre,
        direccion: c.documento.tipo === "6" ? "Av. Ficticia 456, Lima" : null,
        telefono: c.telefono,
        email: azar() < 0.4 ? `cliente${String(c.idx)}@ejemplo.test` : null,
        aceptaMarketing: azar() < 0.7,
      },
      mensajeria
        ? { canal: "pedido" }
        : { canal: "caja", localId: locales.get(c.tienda)?.localId ?? null },
      creada,
    );
    c.id = creado.id;
    for (const dias of c.dias) {
      const lineas = armarCanasta(skus, dias, c);
      if (lineas.length === 0) continue;
      const medio = elegirPonderado(MEDIOS, PESOS_MEDIOS);
      if (azar() < c.prefiereMensaje && c.segmento !== "empresa") {
        agregar(dias, {
          tipo: "pedido",
          minuto: entre(60, 480),
          cliente: c,
          lineas,
          medio: azar() < 0.7 ? "yape" : "plin",
          despacho: azar() < 0.65,
          tienda: c.tienda,
        });
      } else {
        agregar(dias, {
          tipo: "venta",
          tienda: c.tienda,
          minuto: entre(60, 540),
          cliente: c,
          lineas,
          medio,
          devolverEnDias: azar() < 0.07 ? entre(1, 10) : null,
          devolverMotivo: azar() < 0.7 ? "cambio" : "falla",
        });
      }
    }
  }
  // Ventas a VARIOS: unas pocas por día y tienda, más en fin de semana y con una leve alza.
  for (let dias = DIAS; dias >= 1; dias--) {
    if (inicioDelDia(hoy, dias).domingo) continue;
    const sabado = inicioDelDia(hoy, dias).base.getUTCDay() === 6;
    const alza = 1 + (DIAS - dias) / (DIAS * 2.5);
    for (const tienda of ["TDA1", "TDA2"] as const) {
      const cuantas = Math.round(
        (tienda === "TDA1" ? 1.7 : 1.1) * (sabado ? 1.6 : 1) * alza * (0.5 + azar()),
      );
      for (let i = 0; i < cuantas; i++) {
        const lineas = armarCanasta(skus, dias, null);
        if (lineas.length === 0) continue;
        agregar(dias, {
          tipo: "venta",
          tienda,
          minuto: entre(60, 540),
          cliente: null,
          lineas,
          medio: elegirPonderado(MEDIOS, PESOS_MEDIOS),
          devolverEnDias: azar() < 0.015 ? entre(1, 8) : null,
          devolverMotivo: azar() < 0.7 ? "cambio" : "falla",
        });
      }
    }
  }

  // Ejecución, día por día, de la más antigua a la más reciente.
  const caja1 = new Map<string, { token: string; equipoId: string }>();
  for (const [codigo, datos] of locales) {
    const { token, equipoId } = await vincularEquipo(
      admin,
      { cajaId: datos.cajaId, nombre: "Equipo historial demo" },
      null,
    );
    caja1.set(codigo, { token, equipoId });
  }
  const cuenta = { ventas: 0, pedidos: 0, devoluciones: 0, sinStock: 0, turnos: 0 };
  let operacion = 0;
  const numeroOperacion = (): string => `H${String(++operacion).padStart(6, "0")}`;

  try {
    for (let dias = DIAS; dias >= 1; dias--) {
      const { base: base09, domingo } = inicioDelDia(hoy, dias);
      const horaDe = (minuto: number): Date => new Date(base09.getTime() + minuto * MIN);

      // Cambios de precio programados para este día (antes de la primera venta).
      for (const [i, p] of PRODUCTOS.entries()) {
        if (p.subeHace?.dias !== dias) continue;
        for (const skuId of skuIdsPorProducto[i] ?? []) {
          await db.transaction((tx) =>
            guardarEscalasEn(
              tx,
              admin,
              base.id,
              skuId,
              [{ cantidadMinima: 1, precio: p.subeHace?.precio ?? p.precio }],
              null,
              new Date(base09.getTime() - HORA),
            ),
          );
        }
      }

      const eventos = (agenda.get(dias) ?? []).sort((a, b) => a.minuto - b.minuto);
      // Las ventas del día corren dentro del turno de su tienda.
      for (const tienda of ["TDA1", "TDA2"] as const) {
        const delaTienda = eventos.filter((e) => e.tipo !== "pedido" && e.tienda === tienda);
        if (delaTienda.length === 0 || domingo) continue;
        const equipo = caja1.get(tienda);
        const datos = locales.get(tienda);
        if (!equipo || !datos) continue;
        const quienAbre = tienda === "TDA1" ? encargada : admin;
        const quienCobra = tienda === "TDA1" ? vendedora : admin;
        await abrirTurno(quienAbre, equipo.token, { fondoContado: datos.fondo }, null, base09);
        cuenta.turnos += 1;
        const esperado: Record<string, number> = {
          efectivo: Number(datos.fondo),
          yape: 0,
          plin: 0,
          tarjeta: 0,
          transferencia: 0,
        };

        for (const e of delaTienda) {
          const ahora = horaDe(e.minuto);
          if (e.tipo === "venta") {
            const clienteId = e.cliente?.id ?? null;
            const factura = e.cliente?.documento.tipo === "6";
            try {
              const lineasVenta = e.lineas.map((l) => ({ skuId: l.sku.id, cantidad: l.cantidad }));
              // Se paga exacto, con un solo medio: el total lo calcula `core`, igual que en caja.
              const { total } = await cotizarVenta(quienCobra, equipo.token, {
                clienteId,
                lineas: lineasVenta,
              });
              const venta = await registrarVenta(
                quienCobra,
                equipo.token,
                {
                  clienteId,
                  tipoComprobante: factura ? "01" : "03",
                  vendedoraId: null,
                  lineas: lineasVenta,
                  pagos: [
                    {
                      medio: e.medio,
                      monto: total,
                      ...(e.medio === "efectivo" ? {} : { numeroOperacion: numeroOperacion() }),
                    },
                  ],
                },
                null,
                ahora,
              );
              esperado[e.medio] = (esperado[e.medio] ?? 0) + Number(venta.total);
              cuenta.ventas += 1;
              if (e.devolverEnDias !== null) {
                const destino = dias - e.devolverEnDias;
                if (destino >= 1) {
                  agregar(destino, {
                    tipo: "devolucion",
                    tienda,
                    minuto: Math.min(560, e.minuto + 30 + entre(0, 240)),
                    ventaId: venta.ventaId,
                    motivo: e.devolverMotivo,
                  });
                }
              }
            } catch (error) {
              if (error instanceof StockInsuficiente) cuenta.sinStock += 1;
              else throw error;
            }
          } else if (e.tipo === "devolucion") {
            const filas = await db
              .select({ id: ventaLinea.id, cantidad: ventaLinea.cantidad })
              .from(ventaLinea)
              .where(eq(ventaLinea.ventaId, e.ventaId));
            const primera = filas[0];
            if (!primera) continue;
            await registrarDevolucion(
              tienda === "TDA1" ? encargada : admin,
              equipo.token,
              {
                ventaId: e.ventaId,
                lineas: [{ ventaLineaId: primera.id, cantidad: 1 }],
                motivo: e.motivo,
                condicionesConfirmadas: true,
              },
              null,
              ahora,
            );
            cuenta.devoluciones += 1;
          }
        }
        await cerrarTurno(
          quienAbre,
          equipo.token,
          {
            contado: {
              efectivo: (esperado.efectivo ?? 0).toFixed(2),
              yape: (esperado.yape ?? 0).toFixed(2),
              plin: (esperado.plin ?? 0).toFixed(2),
              tarjeta: (esperado.tarjeta ?? 0).toFixed(2),
              transferencia: (esperado.transferencia ?? 0).toFixed(2),
            },
          },
          null,
          new Date(base09.getTime() + 570 * MIN),
        );
      }

      // Pedidos por mensaje: no usan caja ni turno.
      for (const e of eventos.filter((x) => x.tipo === "pedido")) {
        if (e.tipo !== "pedido") continue;
        const ahora = horaDe(e.minuto);
        const datos = locales.get(e.tienda);
        const c = e.cliente;
        try {
          const id = await crearPedido(
            online,
            {
              canal: c.canalMensaje,
              clienteId: c.id ?? null,
              tipoComprobante: "03",
              entrega: e.despacho ? "despacho" : "recojo",
              localRecojoId: e.despacho ? null : (datos?.localId ?? null),
              almacenOrigenId: e.despacho ? central.id : (datos?.almacenId ?? central.id),
              nombre: c.nombre,
              telefono: c.telefono,
              direccion: e.despacho ? "Av. Ficticia 123, depto. 4" : null,
              distrito: e.despacho ? elegir(DISTRITOS) : null,
              costoEnvio: e.despacho ? "11.80" : "0.00",
              lineas: e.lineas.map((l) => ({ skuId: l.sku.id, cantidad: l.cantidad })),
            },
            null,
            { ahora },
          );
          await enviarAPago(online, id, null, { ahora: new Date(ahora.getTime() + 2 * MIN) });
          const { totales } = await obtenerPedido(admin, id);
          const pagoEn = new Date(ahora.getTime() + 15 * MIN);
          await confirmarPago(
            gerente,
            id,
            {
              medio: e.medio,
              numeroOperacion: numeroOperacion(),
              monto: totales.total,
              pagadoEn: pagoEn,
            },
            null,
            { ahora: pagoEn },
          );
          if (e.despacho) {
            await despacharPedido(
              operaciones,
              id,
              { courier: "Olva Courier", guia: `H-${String(operacion).padStart(6, "0")}` },
              null,
              { ahora: new Date(ahora.getTime() + 3 * HORA) },
            );
          }
          cuenta.pedidos += 1;
        } catch (error) {
          if (error instanceof StockInsuficiente) cuenta.sinStock += 1;
          else throw error;
        }
      }

      if (dias % 30 === 0) {
        console.log(
          `  … faltan ${String(dias)} días (${String(cuenta.ventas)} ventas, ${String(cuenta.pedidos)} pedidos).`,
        );
      }
    }
  } finally {
    for (const { equipoId } of caja1.values()) await desvincularEquipo(admin, equipoId, null);
  }
  console.log(
    `Historial listo: ${String(cuenta.ventas)} ventas de caja en ${String(cuenta.turnos)} turnos, ` +
      `${String(cuenta.pedidos)} pedidos por mensaje, ${String(cuenta.devoluciones)} devoluciones ` +
      `con nota de crédito, ${String(clientes.length)} clientes (${String(cuenta.sinStock)} ventas omitidas por falta de stock).`,
  );
}

try {
  await main();
} finally {
  await cerrarDb();
}
