import {
  abrirTurno,
  almacenesParaTransferir,
  crearPedido,
  obtenerPedido,
  registrarClienteParaPedido,
  buscarUsuarioParaIngreso,
  buscarVentaParaDevolver,
  cargarStockDePrueba,
  crearCaja,
  crearProducto as crearProductoEnCore,
  crearProveedor,
  crearSerie,
  esErrorDeNegocio,
  guardarEscalas,
  listarLocales,
  obtenerListaBase,
  obtenerLocal,
  obtenerProducto,
  registrarDevolucion,
  registrarVenta,
  vincularEquipo,
  listarCategorias,
  listarColores,
  listarGruposTalla,
  listarMarcas,
  obtenerActor,
  codigoTotp,
  type ActorConDatos,
} from "@aspire/core";
import { expect, test, type Cookie, type Page } from "@playwright/test";
import { USUARIOS_E2E, claveDe, claveTotpDe, type ClaveUsuarioE2E } from "./preparar";

// ── Sesiones (ADR 0015) ─────────────────────────────────────────────────────

/** Cookies de la sesión de Better Auth; en el build llevan el prefijo `__Secure-` (ADR 0014). */
const COOKIE_DE_SESION = /^(__Secure-)?aspire\./;

/**
 * La sesión de cada rol, en la memoria de este worker: nunca en disco. Se pierde con el worker,
 * que Playwright reinicia después de una prueba fallida.
 */
const sesiones = new Map<ClaveUsuarioE2E, Cookie[]>();

/**
 * Deja la página en el inicio con la sesión de `quien`. La primera vez de cada rol en el worker
 * entra por la pantalla; después reutiliza esa sesión. Para probar el ingreso no sirve: esas
 * pruebas entran por la pantalla sin esta ayuda (`acceso.spec.ts`).
 */
export async function ingresarComo(page: Page, quien: ClaveUsuarioE2E) {
  // Solo se cambia la sesión: el equipo de caja y la tienda activa son de la prueba.
  await page.context().clearCookies({ name: COOKIE_DE_SESION });
  if (!(await reutilizarSesion(page, quien))) {
    await page.goto("/ingresar");
    await page.getByLabel("Usuario o correo").fill(USUARIOS_E2E[quien].usuario);
    await page.getByLabel("Contraseña").fill(claveDe(quien));
    await page.getByRole("button", { name: "Ingresar" }).click();
    await escribirCodigoSiLoPide(page, quien);
    await expect(page.getByTestId("usuario-actual")).toBeVisible();
    const cookies = await page.context().cookies();
    const deSesion = cookies.filter((c) => COOKIE_DE_SESION.test(c.name));
    sesiones.set(quien, deSesion);
  }
  await expect(page.getByTestId("usuario-actual")).toContainText(`E2E ${quien}`);
}

/**
 * Admin, contador y gerente entran con doble factor (acceso.md, sección 13): tras la contraseña, la
 * prueba hace de celular y escribe el código de la app con la clave de la corrida. La regla no se
 * salta: es el mismo paso que da la persona.
 */
export async function escribirCodigoSiLoPide(page: Page, quien: ClaveUsuarioE2E) {
  const campo = page.getByLabel("Código de 6 dígitos");
  await expect(
    page.getByTestId("usuario-actual").or(campo).or(page.getByTestId("mensaje-error")),
  ).toBeVisible();
  if (!(await campo.isVisible())) return;
  const clave = claveTotpDe(quien);
  if (!clave) throw new Error(`${quien} no tiene la clave de su app en las e2e.`);
  await campo.fill(codigoTotp(clave));
  await page.getByRole("button", { name: "Verificar" }).click();
}

/**
 * Pone la sesión guardada de `quien` y abre el inicio. Devuelve `false` si no hay o si ya no vale
 * (una prueba cerró sesión): el servidor la revisa en cada solicitud y manda a /ingresar.
 */
async function reutilizarSesion(page: Page, quien: ClaveUsuarioE2E): Promise<boolean> {
  const guardada = sesiones.get(quien);
  if (!guardada) return false;
  await page.context().addCookies(guardada);
  await page.goto("/");
  const usuario = page.getByTestId("usuario-actual");
  await expect(usuario.or(page.getByLabel("Usuario o correo"))).toBeVisible();
  if (await usuario.isVisible()) return true;
  sesiones.delete(quien);
  await page.context().clearCookies({ name: COOKIE_DE_SESION });
  return false;
}

/**
 * El menú lateral con todos sus módulos abiertos. Los módulos arrancan plegados salvo el de la
 * pantalla actual (ADR 0018, revisión 2026-12-18): se abren todos para que buscar un enlace, o
 * comprobar que no está, mire el menú completo y no solo lo visible.
 */
export async function menu(page: Page) {
  const nav = page.getByRole("navigation", { name: "Menú principal" });
  await expect(nav).toBeVisible();
  const plegados = nav.locator("details:not([open]) > summary");
  while ((await plegados.count()) > 0) {
    await plegados.first().click();
  }
  return nav;
}

/** «Mi espacio», bajo el nombre en el encabezado: Mi cuenta, Mi asistencia, Mi comisión y salir. */
export async function miEspacio(page: Page) {
  const usuario = page.getByTestId("usuario-actual");
  const desplegable = page.locator("details:has([data-testid='usuario-actual'])");
  if ((await desplegable.getAttribute("open")) === null) await usuario.click();
  return desplegable;
}

/** Cierra la sesión: en el ERP está en «Mi espacio»; en la caja, a la vista en su encabezado. */
export async function cerrarSesion(page: Page) {
  const boton = page.getByRole("button", { name: "Cerrar sesión" });
  if (!(await boton.isVisible())) await miEspacio(page);
  await boton.click();
}

/** Código corto y casi único por corrida (las pruebas no pueden borrar lo que crean). */
export function sufijo(largo: number): string {
  const alfabeto = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from(
    { length: largo },
    () => alfabeto[Math.floor(Math.random() * alfabeto.length)],
  ).join("");
}

// ── Datos con `core` (ADR 0015) ─────────────────────────────────────────────
// Las mismas funciones públicas que usan las acciones del servidor, con el admin de las e2e:
// se verifican los permisos y queda la auditoría. La spec que las use cierra la conexión en
// `test.afterAll(cerrarConexion)`.

/** El actor de `core` de un usuario de las e2e, armado desde la base como lo arma el ERP. */
export async function actorDe(quien: ClaveUsuarioE2E): Promise<ActorConDatos> {
  const fila = await buscarUsuarioParaIngreso({
    tipo: "usuario",
    valor: USUARIOS_E2E[quien].usuario,
  });
  const actor = fila ? await obtenerActor(fila.id) : null;
  if (!actor) throw new Error(`No existe el usuario e2e ${quien}: ¿corrió preparar.ts?`);
  return actor;
}

/** El único activo con ese nombre, como lo elegiría el formulario. */
function unico<T extends { nombre: string; activo?: boolean }>(
  lista: readonly T[],
  nombre: string,
  que: string,
): T {
  const encontrados = lista.filter((x) => x.activo !== false && x.nombre === nombre);
  const [elegido] = encontrados;
  if (!elegido || encontrados.length > 1) {
    throw new Error(`${que} «${nombre}»: hay ${String(encontrados.length)} activos.`);
  }
  return elegido;
}

interface DatosProducto {
  tallas: string[];
  colores: string[];
  precio?: string;
  marca?: string;
  /** Marca la casilla «Publicar en la web» del alta (entrega 1.4). */
  publicar?: boolean;
}

/**
 * Lo que crea el formulario de producto nuevo: categoría Camisetas, grupo de tallas Ropa y un
 * código interno por SKU. Sin `precio`, los SKUs quedan sin precio base.
 */
export async function crearProductoConCore({ tallas, colores, precio, marca }: DatosProducto) {
  const actor = await actorDe("admin");
  const [categorias, grupos, todosLosColores, marcas] = await Promise.all([
    listarCategorias(actor),
    listarGruposTalla(actor),
    listarColores(actor),
    listarMarcas(actor),
  ]);
  // `listarGruposTalla` ya trae solo los grupos activos.
  const grupo = unico(grupos, "Ropa", "Grupo de tallas");
  const codigo = `E2E${sufijo(5)}`;
  const id = await crearProductoEnCore(
    actor,
    {
      codigo,
      nombre: `Camiseta ${codigo}`,
      descripcion: null,
      categoriaId: unico(
        categorias.flatMap((c) => [c, ...c.hijas]),
        "Camisetas",
        "Categoría",
      ).id,
      marcaId: marca === undefined ? null : unico(marcas, marca, "Marca").id,
      grupoTallaId: grupo.id,
      tallaIds: tallas.map((t) => unico(grupo.tallas, t, "Talla").id),
      colorIds: colores.map((c) => unico(todosLosColores, c, "Color").id),
      generarCodigos: true,
      precioBase: precio ?? null,
    },
    null,
  );
  return { id, codigo };
}

/**
 * Crea un producto de ropa con las tallas y colores dados (con `core`, como el admin) y abre su
 * ficha. La página debe tener una sesión que vea el catálogo. Devuelve el código del producto.
 */
export async function crearProducto(page: Page, datos: DatosProducto): Promise<string> {
  const { id, codigo } = await crearProductoConCore(datos);
  await page.goto(`/catalogo/productos/${id}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`Camiseta ${codigo}`);
  return codigo;
}

/**
 * Crea el producto con el formulario de producto nuevo, con la sesión de la página: solo para las
 * pruebas de ese formulario. Termina en la ficha del producto. Devuelve su código.
 */
export async function crearProductoPorPantalla(
  page: Page,
  { tallas, colores, precio, marca, publicar }: DatosProducto,
): Promise<string> {
  const codigo = `E2E${sufijo(5)}`;
  await page.goto("/catalogo/productos/nuevo");
  await page.getByLabel("Código", { exact: true }).fill(codigo);
  await page.getByLabel("Nombre", { exact: true }).fill(`Camiseta ${codigo}`);
  await page.getByLabel("Categoría").selectOption({ label: "Camisetas" });
  if (marca) await page.getByLabel("Marca (opcional)").selectOption({ label: marca });
  await page.getByLabel("Grupo de tallas").selectOption({ label: "Ropa" });
  for (const t of tallas) await page.getByLabel(t, { exact: true }).check();
  for (const c of colores) await page.getByLabel(c, { exact: true }).check();
  if (precio !== undefined) await page.getByLabel(/Precio base/).fill(precio);
  if (publicar) await page.getByLabel(/Publicar en la web/).check();
  await page.getByRole("button", { name: "Crear producto" }).click();
  await expect(page.getByText("Producto creado con sus SKUs.")).toBeVisible();
  return codigo;
}

/** RUC válido al azar (empresa, prefijo 20), con su dígito verificador. */
export function rucAlAzar(): string {
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const base = `20${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
  const suma = pesos.reduce((acc, peso, i) => acc + Number(base[i]) * peso, 0);
  const resto = 11 - (suma % 11);
  return `${base}${resto === 10 ? 0 : resto === 11 ? 1 : resto}`;
}

// Compras (docs/modulos/compras.md).

/**
 * El admin crea, con `core`, un producto (M, Verde) y un proveedor para la prueba. No toca la
 * página. Devuelve el SKU y el proveedor como aparece en los selectores.
 */
export async function prepararCompra() {
  const { codigo } = await crearProductoConCore({
    tallas: ["M"],
    colores: ["Verde"],
    precio: "149.90",
  });
  const ruc = rucAlAzar();
  const razonSocial = `Mayorista ${sufijo(5)} S.A.C.`;
  await crearProveedor(
    await actorDe("admin"),
    { ruc, razonSocial, contacto: null, telefono: null, email: null, direccion: null },
    null,
  );
  return { codigoSku: `${codigo}-M-VER`, proveedor: `${razonSocial} · ${ruc}` };
}

/** Arma y guarda el borrador con una línea. Devuelve el número de la orden. */
export async function crearBorrador(
  page: Page,
  datos: {
    proveedor: string;
    codigoSku: string;
    cantidad: number;
    total: string;
    /** Por defecto, el central. */
    almacen?: string;
  },
): Promise<string> {
  await page.goto("/compras/ordenes/nueva");
  await page.getByLabel("Proveedor").selectOption({ label: datos.proveedor });
  await page
    .getByLabel("Almacén de destino")
    .selectOption({ label: datos.almacen ?? "CEN · Principal" });
  await page.getByRole("textbox", { name: "Agregar producto" }).fill(datos.codigoSku);
  await page.getByRole("button", { name: "Buscar" }).click();
  await page.getByRole("button", { name: `Agregar ${datos.codigoSku}` }).click();
  await page.getByLabel(`Cantidad de ${datos.codigoSku}`).fill(String(datos.cantidad));
  await page
    .getByLabel(`Precio escrito de ${datos.codigoSku}`)
    .selectOption({ label: "Total de la línea" });
  await page.getByLabel(`Monto de ${datos.codigoSku}`).fill(datos.total);
  await expect(page.getByTestId("total-orden")).toBeVisible();
  await page.getByRole("button", { name: "Guardar borrador" }).click();
  await expect(page.getByText("Borrador guardado.")).toBeVisible();
  const titulo = (await page.getByRole("heading", { level: 1 }).textContent()) ?? "";
  const numero = /Orden (\S+)/.exec(titulo)?.[1];
  if (!numero) throw new Error(`No se encontró el número de la orden en «${titulo}».`);
  return numero;
}

/** Registra la compra sin orden con una línea. Devuelve su número y su id. */
export async function registrarCompraSinOrden(
  page: Page,
  datos: { proveedor: string; codigoSku: string; cantidad: number; total: string },
) {
  await page.goto("/compras/recepciones");
  await page.getByRole("link", { name: "Compra sin orden" }).click();
  await expect(page.getByRole("heading", { name: "Compra sin orden" })).toBeVisible();
  await page.getByLabel("Proveedor", { exact: true }).selectOption({ label: datos.proveedor });
  await page.getByLabel("Almacén donde entra").selectOption({ label: "CEN · Principal" });
  await page.getByLabel("Guía o comprobante del proveedor (opcional)").fill("F001-8890");
  await page.getByRole("textbox", { name: "Agregar producto" }).fill(datos.codigoSku);
  await page.getByRole("button", { name: "Buscar" }).click();
  await page.getByRole("button", { name: `Agregar ${datos.codigoSku}` }).click();
  await page.getByLabel(`Cantidad de ${datos.codigoSku}`).fill(String(datos.cantidad));
  await page
    .getByLabel(`Precio escrito de ${datos.codigoSku}`)
    .selectOption({ label: "Total de la línea" });
  await page.getByLabel(`Monto de ${datos.codigoSku}`).fill(datos.total);
  await expect(page.getByTestId("total-orden")).toBeVisible();
  await page.getByRole("button", { name: "Registrar compra" }).click();
  await expect(page.getByTestId("estado-recepcion")).toHaveText("Por liberar");
  const titulo = (await page.getByRole("heading", { level: 1 }).textContent()) ?? "";
  const numero = /Recepción (\S+)/.exec(titulo)?.[1];
  if (!numero) throw new Error(`No se encontró el número de la recepción en «${titulo}».`);
  const id = page.url().split("?")[0]?.split("/").pop() ?? "";
  return { numero, id };
}

// POS (docs/modulos/pos.md).

/** La cookie del equipo de caja (apps/erp/src/servidor/caja.ts). */
const COOKIE_EQUIPO = "aspire-equipo-caja";

/**
 * Prepara con `core` una caja nueva en TDA1 con sus series (boleta, factura y notas de crédito),
 * la vincula a este navegador (pone la cookie del equipo) y la encargada abre su turno con
 * S/ 100.00. Cada prueba la suya: un turno abierto queda abierto. Devuelve el nombre de la caja.
 */
export async function cajaConTurno(page: Page): Promise<string> {
  return (await cajaConTurnoYToken(page)).nombre;
}

/** Como `cajaConTurno`, y además el token del equipo para preparar datos con `core`. */
export async function cajaConTurnoYToken(page: Page): Promise<{ nombre: string; token: string }> {
  const admin = await actorDe("admin");
  const encargada = await actorDe("encargada");
  const tienda = (await listarLocales(admin)).find((l) => l.codigo === "TDA1");
  if (!tienda) throw new Error("Falta TDA1: corre pnpm db:seed:demo.");
  const nombre = `Caja E2E ${sufijo(4)}`;
  await crearCaja(admin, tienda.id, { nombre }, null);
  const cajaId = (await obtenerLocal(admin, tienda.id)).cajas.find((c) => c.nombre === nombre)?.id;
  if (!cajaId) throw new Error(`No se creó la caja ${nombre}.`);
  for (const [tipoDocumento, letra] of [
    ["03", "B"],
    ["01", "F"],
    ["07", "B"],
    ["07", "F"],
  ] as const) {
    // Las corridas se acumulan en la base: si la serie al azar ya existe, se prueba otra.
    for (let intento = 0; ; intento++) {
      try {
        await crearSerie(
          admin,
          tienda.id,
          { tipoDocumento, serie: `${letra}${sufijo(3)}`, cajaId },
          null,
        );
        break;
      } catch (error) {
        if (!esErrorDeNegocio(error) || error.codigo !== "SERIE_DUPLICADA" || intento > 20) {
          throw error;
        }
      }
    }
  }
  const { token } = await vincularEquipo(admin, { cajaId, nombre: "Laptop E2E" }, null);
  const base = test.info().project.use.baseURL;
  if (!base) throw new Error("Falta baseURL en playwright.config.ts.");
  await page
    .context()
    .addCookies([
      { name: COOKIE_EQUIPO, value: token, url: base, httpOnly: true, sameSite: "Lax" },
    ]);
  await abrirTurno(encargada, token, { fondoContado: "100.00" }, null);
  return { nombre, token };
}

/** Un SKU listo para vender: su código y el código de barras interno que lee el lector. */
export interface SkuParaVenderE2E {
  skuId: string;
  codigoSku: string;
  codigoBarras: string;
}

/**
 * Una nota de crédito con saldo en TDA1, hecha con `core` en la caja del `token`: la vendedora
 * vende una unidad a `precio` y la encargada la devuelve por cambio. Devuelve su número y total.
 */
export async function notaDeCreditoDePrueba(
  token: string,
  precio: string,
): Promise<{ numero: string; total: string }> {
  const { skus } = await productoParaVender({ tallas: ["M"], precio, stock: 1 });
  const m = skus.M;
  if (!m) throw new Error("Falta el SKU M.");
  const vendida = await registrarVenta(
    await actorDe("vendedora"),
    token,
    {
      clienteId: null,
      tipoComprobante: "03",
      vendedoraId: null,
      lineas: [{ skuId: m.skuId, cantidad: 1 }],
      pagos: [{ medio: "efectivo", monto: precio }],
    },
    null,
  );
  const encargada = await actorDe("encargada");
  const venta = await buscarVentaParaDevolver(encargada, {
    serie: vendida.serie,
    correlativo: vendida.correlativo,
  });
  const linea = venta.lineas[0];
  if (!linea) throw new Error("La venta no tiene líneas.");
  const nota = await registrarDevolucion(
    encargada,
    token,
    {
      ventaId: venta.ventaId,
      lineas: [{ ventaLineaId: linea.ventaLineaId, cantidad: 1 }],
      motivo: "cambio",
      condicionesConfirmadas: true,
    },
    null,
  );
  return { numero: `${nota.serie}-${String(nota.correlativo)}`, total: nota.total };
}

/**
 * Producto de ropa con las tallas dadas (color Azul), precio base, escala opcional desde 6 y
 * stock en TDA1 (costo S/ 20.00). Devuelve su nombre y, por talla, el SKU y su código de barras.
 */
export async function productoParaVender(datos: {
  tallas: string[];
  precio: string;
  escala6?: string;
  stock: number;
  /** Por unidad, sin IGV; S/ 20.00 si no se dice. */
  costo?: string;
}): Promise<{ id: string; nombre: string; skus: Record<string, SkuParaVenderE2E> }> {
  const { id, codigo } = await crearProductoConCore({
    tallas: datos.tallas,
    colores: ["Azul"],
    precio: datos.precio,
  });
  const admin = await actorDe("admin");
  const lista = datos.escala6 ? await obtenerListaBase(admin) : null;
  const skus: Record<string, SkuParaVenderE2E> = {};
  for (const s of (await obtenerProducto(admin, id)).skus) {
    const codigoBarras = s.codigos.find((c) => c.principal)?.codigo ?? s.codigos[0]?.codigo;
    if (!s.talla || !codigoBarras)
      throw new Error(`El SKU ${s.codigoSku} no tiene talla o código.`);
    skus[s.talla] = { skuId: s.id, codigoSku: s.codigoSku, codigoBarras };
    await cargarStockDePrueba({
      codigoSku: s.codigoSku,
      codigoLocal: "TDA1",
      cantidad: datos.stock,
      costo: datos.costo ?? "20.00",
      creadoPor: USUARIOS_E2E.operaciones.usuario,
      aprobadoPor: USUARIOS_E2E.admin.usuario,
    });
    if (lista && datos.escala6) {
      await guardarEscalas(
        admin,
        lista.id,
        s.id,
        [
          { cantidadMinima: 1, precio: datos.precio },
          { cantidadMinima: 6, precio: datos.escala6 },
        ],
        null,
      );
    }
  }
  return { id, nombre: `Camiseta ${codigo}`, skus };
}

/**
 * El ticket se ve con sus estilos de 80 mm (unos 302 px en pantalla). Si se llegó a él navegando
 * en el cliente, la CSP bloquea su <style> y sale a todo el ancho.
 */
export async function esperarTicketDe80mm(page: Page) {
  const ancho = await page.getByTestId("ticket").evaluate((e) => e.getBoundingClientRect().width);
  expect(ancho).toBeGreaterThan(290);
  expect(ancho).toBeLessThan(310);
}

/**
 * Un pedido por mensaje armado con `core` (el formulario se prueba aparte): 1 producto de S/ 59.90
 * con stock en TDA1, cliente nueva con DNI y envío de S/ 11.80 (en un recojo, sin envío).
 * `cantidad` y `stock` permiten probar el último producto.
 */
export async function pedidoPorCore(
  opciones: {
    quien?: "ventas_online" | "operaciones";
    entrega?: "despacho" | "recojo";
    cantidad?: number;
    stock?: number;
    /** Un producto que ya existe (para que dos pedidos compitan por el mismo stock). */
    skuId?: string;
    /** Un descuento por porcentaje en la línea (por ejemplo "10"), con motivo de liquidación. */
    descuentoPorcentaje?: string;
    /** El correo de la cliente (el código de puntos llega ahí). */
    email?: string;
  } = {},
): Promise<{
  id: string;
  numero: string;
  arma: ActorConDatos;
  skuId: string;
  total: string;
  clienteId: string;
}> {
  const arma = await actorDe(opciones.quien ?? "ventas_online");
  const admin = await actorDe("admin");
  const skuId =
    opciones.skuId ??
    (await productoParaVender({ tallas: ["M"], precio: "59.90", stock: opciones.stock ?? 5 })).skus
      .M?.skuId;
  if (!skuId) throw new Error("Falta el SKU.");
  const origen = (await almacenesParaTransferir(admin)).destinos.find((a) => a.local === "TDA1");
  const tienda = (await listarLocales(admin)).find((l) => l.codigo === "TDA1");
  if (!origen || !tienda) throw new Error("Falta TDA1: corre pnpm db:seed:demo.");
  const cliente = await registrarClienteParaPedido(arma, {
    tipoDocumento: "1",
    numeroDocumento: String(10_000_000 + Math.floor(Math.random() * 89_999_999)),
    nombre: `Cliente ${sufijo(4)}`,
    direccion: null,
    telefono: "999111222",
    email: opciones.email ?? null,
    aceptaMarketing: false,
  });
  const recojo = opciones.entrega === "recojo";
  const id = await crearPedido(
    arma,
    {
      canal: "whatsapp",
      clienteId: cliente.id,
      tipoComprobante: "03",
      entrega: recojo ? "recojo" : "despacho",
      localRecojoId: recojo ? tienda.id : null,
      almacenOrigenId: origen.id,
      nombre: "Rosa Quispe",
      telefono: "999111222",
      direccion: recojo ? null : "Av. Arequipa 1234",
      distrito: recojo ? null : "Lince",
      costoEnvio: recojo ? "0" : "11.80",
      lineas: [
        {
          skuId,
          cantidad: opciones.cantidad ?? 1,
          ...(opciones.descuentoPorcentaje
            ? {
                descuento: { tipo: "porcentaje" as const, valor: opciones.descuentoPorcentaje },
                motivo: "liquidacion" as const,
              }
            : {}),
        },
      ],
    },
    null,
  );
  const detalle = await obtenerPedido(arma, id);
  return {
    id,
    numero: detalle.numero,
    arma,
    skuId,
    total: detalle.totales.total,
    clienteId: cliente.id,
  };
}
