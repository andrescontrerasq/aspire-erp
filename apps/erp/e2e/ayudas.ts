import {
  buscarUsuarioParaIngreso,
  crearProducto as crearProductoEnCore,
  crearProveedor,
  listarCategorias,
  listarColores,
  listarGruposTalla,
  listarMarcas,
  obtenerActor,
  type ActorConDatos,
} from "@aspire/core";
import { expect, type Cookie, type Page } from "@playwright/test";
import { USUARIOS_E2E, claveDe, type ClaveUsuarioE2E } from "./preparar";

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
    await expect(page.getByTestId("usuario-actual")).toBeVisible();
    const cookies = await page.context().cookies();
    const deSesion = cookies.filter((c) => COOKIE_DE_SESION.test(c.name));
    sesiones.set(quien, deSesion);
  }
  await expect(page.getByTestId("usuario-actual")).toContainText(`E2E ${quien}`);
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

export const menu = (page: Page) => page.getByRole("navigation", { name: "Menú principal" });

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
async function actorDe(quien: ClaveUsuarioE2E): Promise<ActorConDatos> {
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
}

/**
 * Lo que crea el formulario de producto nuevo: categoría Camisetas, grupo de tallas Ropa y un
 * código interno por SKU. Sin `precio`, los SKUs quedan sin precio base.
 */
async function crearProductoConCore({ tallas, colores, precio, marca }: DatosProducto) {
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
  { tallas, colores, precio, marca }: DatosProducto,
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
