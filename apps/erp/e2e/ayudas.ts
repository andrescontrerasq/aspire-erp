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
