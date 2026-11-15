import { expect, test, type Page } from "@playwright/test";
import { crearProducto, ingresarComo, menu, rucAlAzar, sufijo } from "./ayudas";

// docs/modulos/compras.md, sección 5: orden de compra, liberación por monto y hoja A4.
// Los montos asumen los límites vigentes de S/ 1,000 y S/ 5,000 (los del seed).

/** El admin crea un producto y un proveedor para la prueba. Devuelve el SKU y el proveedor. */
async function prepararCompra(page: Page) {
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
async function crearBorrador(
  page: Page,
  datos: { proveedor: string; codigoSku: string; cantidad: number; total: string },
): Promise<string> {
  await page.goto("/compras/ordenes/nueva");
  await page.getByLabel("Proveedor").selectOption({ label: datos.proveedor });
  await page.getByLabel("Almacén de destino").selectOption({ label: "CEN · Principal" });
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

async function abrirPorLiberar(page: Page, numero: string) {
  await menu(page).getByRole("link", { name: "Por liberar" }).click();
  await page.getByTestId(`por-liberar-${numero}`).getByRole("link", { name: numero }).click();
}

test("S/ 1,298 creada por compras: la libera operaciones y luego el gerente, y se imprime", async ({
  page,
}) => {
  // Flujo largo (cuatro personas): más de los 60 s por prueba (ADR 0009).
  test.slow();
  const { codigoSku, proveedor } = await prepararCompra(page);

  await ingresarComo(page, "compras");
  await menu(page).getByRole("link", { name: "Órdenes de compra" }).click();
  await page.getByRole("link", { name: "Nueva orden" }).click();
  await page.getByLabel("Proveedor").selectOption({ label: proveedor });
  await page.getByRole("textbox", { name: "Agregar producto" }).fill(codigoSku);
  await page.getByRole("button", { name: "Buscar" }).click();
  await page.getByRole("button", { name: `Agregar ${codigoSku}` }).click();
  await page.getByLabel(`Cantidad de ${codigoSku}`).fill("12");
  await page
    .getByLabel(`Precio escrito de ${codigoSku}`)
    .selectOption({ label: "Total de la línea" });

  // Una coma decimal no se adivina: se pide el punto.
  await page.getByLabel(`Monto de ${codigoSku}`).fill("1298,00");
  await expect(page.getByTestId("error-linea")).toContainText("Escribe un monto válido");

  // 12 unidades por S/ 1,298.00 en total: base 1,100.00, IGV 198.00, unitario 91.6667.
  await page.getByLabel(`Monto de ${codigoSku}`).fill("1298.00");
  const linea = page.getByTestId(`linea-${codigoSku}`);
  await expect(linea.getByTestId("total-linea")).toHaveText("S/ 1,298.00");
  await expect(linea).toContainText("S/ 91.6667");
  await expect(page.getByTestId("totales-orden")).toContainText("S/ 1,100.00");
  await expect(page.getByTestId("totales-orden")).toContainText("S/ 198.00");
  await page.getByRole("button", { name: "Guardar borrador" }).click();
  await expect(page.getByText("Borrador guardado.")).toBeVisible();
  const titulo = (await page.getByRole("heading", { level: 1 }).textContent()) ?? "";
  const numero = /Orden (\S+)/.exec(titulo)?.[1] ?? "";
  await expect(page.getByTestId("total-orden")).toHaveText("S/ 1,298.00");

  // Borrador: aún no hay hoja para el proveedor.
  await expect(page.getByRole("link", { name: "Hoja para el proveedor" })).toHaveCount(0);
  await page.getByRole("button", { name: "Enviar a liberación" }).click();
  await expect(page.getByText("Necesita 2 liberaciones.")).toBeVisible();
  await expect(page.getByTestId("estado-orden")).toHaveText("Por liberar");
  // Quien compra no libera.
  await expect(page.getByText("Te toca liberarla")).toHaveCount(0);
  await expect(menu(page).getByRole("link", { name: "Por liberar" })).toHaveCount(0);
  const url = page.url().split("?")[0] ?? "";
  await page.context().clearCookies();

  // La primera es de operaciones: el gerente todavía no la ve.
  await ingresarComo(page, "gerente");
  await menu(page).getByRole("link", { name: "Por liberar" }).click();
  await expect(page.getByTestId(`por-liberar-${numero}`)).toHaveCount(0);
  await page.goto(url);
  await expect(page.getByText("Te toca liberarla")).toHaveCount(0);
  await page.context().clearCookies();

  await ingresarComo(page, "operaciones");
  await abrirPorLiberar(page, numero);
  await expect(page.getByText("Darías la liberación 1 de 2.")).toBeVisible();
  await page.getByRole("button", { name: "Liberar", exact: true }).click();
  await expect(page.getByText("Diste tu liberación. Falta la siguiente.")).toBeVisible();
  await expect(page.getByTestId("estado-orden")).toHaveText("Por liberar");
  await page.context().clearCookies();

  await ingresarComo(page, "gerente");
  await abrirPorLiberar(page, numero);
  await page.getByRole("button", { name: "Liberar", exact: true }).click();
  await expect(page.getByText("Liberada. La orden quedó emitida.")).toBeVisible();
  await expect(page.getByTestId("estado-orden")).toHaveText("Emitida");
  await expect(page.getByTestId("historial-liberaciones")).toContainText("nivel 2");

  await page.getByRole("link", { name: "Hoja para el proveedor" }).click();
  await expect(page.getByTestId("numero-hoja")).toHaveText(numero);
  await expect(page.getByTestId("total-hoja")).toHaveText("S/ 1,298.00");
  await expect(page.getByText(proveedor.split(" · ")[0] ?? "")).toBeVisible();
});

test("rechazada con motivo, copiada a un borrador, editada y anulada", async ({ page }) => {
  test.slow();
  const { codigoSku, proveedor } = await prepararCompra(page);

  await ingresarComo(page, "compras");
  const numero = await crearBorrador(page, { proveedor, codigoSku, cantidad: 3, total: "75.00" });
  await page.getByRole("button", { name: "Enviar a liberación" }).click();
  await expect(page.getByText("Necesita 1 liberación.")).toBeVisible();
  await page.context().clearCookies();

  await ingresarComo(page, "operaciones");
  await abrirPorLiberar(page, numero);
  await page.getByRole("button", { name: "Rechazar" }).click();
  await expect(page.getByTestId("mensaje-error")).toHaveText("Escribe el motivo del rechazo.");
  await page.getByLabel("Motivo del rechazo").fill("El precio subió desde la cotización");
  await page.getByRole("button", { name: "Rechazar" }).click();
  await expect(page.getByTestId("estado-orden")).toHaveText("Rechazada");
  await expect(page.getByTestId("historial-liberaciones")).toContainText(
    "El precio subió desde la cotización",
  );
  await page.context().clearCookies();

  await ingresarComo(page, "compras");
  await page.goto(`/compras/ordenes?estado=rechazada`);
  await page.getByTestId(`orden-${numero}`).getByRole("link", { name: numero }).click();
  await page.getByRole("button", { name: "Copiar a un borrador nuevo" }).click();
  await expect(page.getByText("Copia creada como borrador nuevo.")).toBeVisible();
  await expect(page.getByTestId("estado-orden")).toHaveText("Borrador");

  // Al editar, la línea vuelve como se escribió: 3 por S/ 75.00 en total.
  await page.getByRole("link", { name: "Editar" }).click();
  await expect(page.getByLabel(`Monto de ${codigoSku}`)).toHaveValue("75.00");
  await page.getByLabel(`Cantidad de ${codigoSku}`).fill("4");
  await page.getByLabel(`Monto de ${codigoSku}`).fill("100.00");
  await expect(page.getByTestId("total-orden")).toHaveText("S/ 100.00");
  await page.getByRole("button", { name: "Guardar borrador" }).click();
  await expect(page.getByText("Cambios guardados.")).toBeVisible();
  await expect(page.getByTestId(`linea-${codigoSku}`).locator("td").nth(2)).toHaveText("4");
  await expect(page.getByTestId("total-orden")).toHaveText("S/ 100.00");

  // Anular pide confirmación: primero se cancela y no pasa nada.
  page.once("dialog", (d) => void d.dismiss());
  await page.getByRole("button", { name: "Anular orden" }).click();
  await expect(page.getByTestId("estado-orden")).toHaveText("Borrador");
  page.once("dialog", (d) => {
    expect(d.message()).toContain("No se puede deshacer.");
    void d.accept();
  });
  await page.getByRole("button", { name: "Anular orden" }).click();
  await expect(page.getByText("Orden anulada.")).toBeVisible();
  await expect(page.getByTestId("estado-orden")).toHaveText("Anulada");
});

test("el contador consulta las órdenes, pero no las crea ni libera", async ({ page }) => {
  await ingresarComo(page, "contador");
  await menu(page).getByRole("link", { name: "Órdenes de compra" }).click();
  await expect(page.getByRole("heading", { name: "Órdenes de compra" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Nueva orden" })).toHaveCount(0);
  await expect(menu(page).getByRole("link", { name: "Por liberar" })).toHaveCount(0);
  for (const ruta of ["/compras/ordenes/nueva", "/compras/por-liberar"]) {
    await page.goto(ruta);
    await expect(page.getByTestId("sin-permiso")).toBeVisible();
  }
});

for (const rol of ["encargada", "vendedora"] as const) {
  test(`${rol}: no ve órdenes de compra`, async ({ page }) => {
    await ingresarComo(page, rol);
    await expect(menu(page).getByRole("link", { name: "Órdenes de compra" })).toHaveCount(0);
    for (const ruta of ["/compras/ordenes", "/compras/por-liberar"]) {
      await page.goto(ruta);
      await expect(page.getByTestId("sin-permiso")).toBeVisible();
    }
  });
}
