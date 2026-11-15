import { expect, type Page } from "@playwright/test";
import { USUARIOS_E2E, claveDe, type ClaveUsuarioE2E } from "./preparar";

export async function ingresarComo(page: Page, quien: ClaveUsuarioE2E) {
  await page.goto("/ingresar");
  await page.getByLabel("Usuario o correo").fill(USUARIOS_E2E[quien].usuario);
  await page.getByLabel("Contraseña").fill(claveDe(quien));
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page.getByTestId("usuario-actual")).toBeVisible();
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

/** Crea un producto de ropa con las tallas y colores dados. Devuelve su código. */
export async function crearProducto(
  page: Page,
  {
    tallas,
    colores,
    precio,
    marca,
  }: { tallas: string[]; colores: string[]; precio?: string; marca?: string },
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

/** El admin crea un producto y un proveedor para la prueba. Devuelve el SKU y el proveedor. */
export async function prepararCompra(page: Page) {
  await ingresarComo(page, "admin");
  const codigo = await crearProducto(page, { tallas: ["M"], colores: ["Verde"], precio: "149.90" });
  const ruc = rucAlAzar();
  const razonSocial = `Mayorista ${sufijo(5)} S.A.C.`;
  await page.goto("/compras/proveedores/nuevo");
  await page.getByLabel("RUC").fill(ruc);
  await page.getByLabel("Razón social").fill(razonSocial);
  await page.getByRole("button", { name: "Crear proveedor" }).click();
  await expect(page.getByText("Proveedor creado.")).toBeVisible();
  await page.context().clearCookies();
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
