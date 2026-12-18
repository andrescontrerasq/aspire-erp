import { cargarStockDePrueba, cerrarConexion, registrarVenta } from "@aspire/core";
import { expect, test, type Page } from "@playwright/test";
import writeExcelFile from "write-excel-file/node";
import {
  actorDe,
  cajaConTurnoYToken,
  ingresarComo,
  menu,
  prepararCompra,
  productoParaVender,
  registrarCompraSinOrden,
} from "./ayudas";
import { USUARIOS_E2E } from "./preparar";

// docs/modulos/inventario.md, sección 16: stock mínimo y reposición (16.8).

test.afterAll(async () => {
  await cerrarConexion();
});

/** Camiseta M con 6 en la TDA1 y 10 en el central; devuelve su nombre y el código del SKU. */
async function camisetaConStock() {
  const { nombre, skus } = await productoParaVender({ tallas: ["M"], precio: "59.90", stock: 6 });
  const m = skus.M;
  if (!m) throw new Error("Falta el SKU M.");
  await cargarStockDePrueba({
    codigoSku: m.codigoSku,
    codigoLocal: "CEN",
    cantidad: 10,
    costo: "20.00",
    creadoPor: USUARIOS_E2E.operaciones.usuario,
    aprobadoPor: USUARIOS_E2E.admin.usuario,
  });
  return { nombre, ...m };
}

async function abrirProducto(page: Page, nombre: string) {
  await page.getByRole("textbox", { name: "Buscar producto" }).fill(nombre);
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await page.getByRole("button", { name: new RegExp(nombre) }).click();
  await expect(page.getByTestId("grilla-minimos")).toBeVisible();
}

test("define un mínimo, ve la alerta tras una venta y crea la transferencia sugerida", async ({
  page,
}) => {
  const { token } = await cajaConTurnoYToken(page);
  const { nombre, skuId, codigoSku } = await camisetaConStock();

  await ingresarComo(page, "admin");
  await (await menu(page)).getByRole("link", { name: "Stock mínimo", exact: true }).click();
  await abrirProducto(page, nombre);
  await page.getByLabel(`Mínimo de ${codigoSku} en TDA1`).fill("5");
  await page.getByLabel(`Máximo de ${codigoSku} en TDA1`).fill("8");
  await expect(page.getByTestId("minimos-pendientes")).toHaveText("1 cambio por guardar.");
  await page.getByRole("button", { name: "Guardar mínimos" }).click();
  await expect(page.getByTestId("mensaje-ok")).toHaveText("Mínimos guardados: 1 nuevos.");
  await expect(page.getByLabel(`Mínimo de ${codigoSku} en TDA1`)).toHaveValue("5");

  // Con 6 en la tienda (mínimo 5) no hay alerta.
  await (await menu(page)).getByRole("link", { name: "Reposición", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Reposición", level: 1 })).toBeVisible();
  await expect(page.getByTestId(`reposicion-${codigoSku}-TDA1`)).toHaveCount(0);

  // Dos ventas dejan 4 disponibles: bajo mínimo.
  const vendedora = await actorDe("vendedora");
  for (let i = 0; i < 2; i++) {
    await registrarVenta(
      vendedora,
      token,
      {
        clienteId: null,
        tipoComprobante: "03",
        vendedoraId: null,
        lineas: [{ skuId, cantidad: 1 }],
        pagos: [{ medio: "efectivo", monto: "59.90" }],
      },
      null,
    );
  }
  await page.reload();
  const fila = page.getByTestId(`reposicion-${codigoSku}-TDA1`);
  await expect(fila).toBeVisible();
  // Disponible, reservado, en camino, mínimo, objetivo y faltante.
  await expect(fila.locator("td").nth(5)).toHaveText("4");
  await expect(fila.locator("td").nth(8)).toHaveText("5");
  await expect(fila.locator("td").nth(9)).toHaveText("8");
  await expect(fila.locator("td").nth(10)).toHaveText("4");

  // La pantalla «Stock» marca la cantidad.
  await page.goto(`/inventario/stock?texto=${codigoSku}`);
  await expect(page.getByTestId(`bajo-minimo-${codigoSku}-TDA1`)).toBeVisible();
  await expect(page.getByTestId(`bajo-minimo-${codigoSku}-CEN`)).toHaveCount(0);

  // La sugerencia: 4 del central a la tienda, sin comprar.
  await page.goto("/inventario/reposicion");
  const sugerencia = page.getByTestId("sugerencia-transferencia-TDA1");
  await expect(sugerencia).toContainText("CEN · Principal");
  await expect(sugerencia).toContainText(codigoSku);
  await sugerencia.getByRole("button", { name: "Crear transferencia" }).click();
  await expect(page).toHaveURL(/\/inventario\/transferencias\/[0-9a-f-]{36}\?creada=1$/);
  await expect(page.getByText("Borrador", { exact: false }).first()).toBeVisible();
  await expect(page.getByRole("main")).toContainText(codigoSku);
});

test("un Excel con un error no llena nada; corregido, llena la pantalla y se guarda", async ({
  page,
}) => {
  const { nombre, codigoSku } = await camisetaConStock();
  await ingresarComo(page, "operaciones");
  await page.goto("/inventario/stock-minimo");

  async function subir(filas: (string | number | null)[][]) {
    const buffer = await writeExcelFile(
      [["Código de SKU", "Descripción", "Almacén", "Mínimo", "Máximo"], ...filas].map((f) =>
        f.map((v) => (v === null ? null : { value: v })),
      ),
      { sheet: "Stock mínimo" },
    ).toBuffer();
    await page.getByLabel("Archivo .xlsx").setInputFiles({
      name: "minimos.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer,
    });
    await page.getByRole("button", { name: "Subir Excel" }).click();
  }

  // Máximo menor que el mínimo: se rechaza todo, con la fila.
  await subir([[codigoSku, null, "TDA1", 5, 3]]);
  await expect(page.getByTestId("minimos-excel-errores")).toContainText(
    "Fila 2: El máximo no puede ser menor que el mínimo.",
  );
  await expect(page.getByTestId("minimos-pendientes")).toHaveText("Sin cambios por guardar.");

  await subir([[codigoSku, null, "TDA1", 4, null]]);
  await expect(page.getByTestId("minimos-excel-leidos")).toBeVisible();
  await expect(page.getByTestId("minimos-pendientes")).toHaveText("1 cambio por guardar.");
  await abrirProducto(page, nombre);
  await expect(page.getByLabel(`Mínimo de ${codigoSku} en TDA1`)).toHaveValue("4");

  // «Aplicar a todas las tallas» copia el valor al central y se guarda todo junto.
  await page.getByLabel("Mínimo para todas las tallas en CEN").fill("2");
  await page.getByRole("button", { name: "Aplicar a todas las tallas en CEN" }).click();
  await expect(page.getByLabel(`Mínimo de ${codigoSku} en CEN`)).toHaveValue("2");
  await page.getByRole("button", { name: "Guardar mínimos" }).click();
  await expect(page.getByTestId("mensaje-ok")).toHaveText("Mínimos guardados: 2 nuevos.");

  await page.reload();
  await abrirProducto(page, nombre);
  await expect(page.getByLabel(`Mínimo de ${codigoSku} en TDA1`)).toHaveValue("4");
  await expect(page.getByLabel(`Mínimo de ${codigoSku} en CEN`)).toHaveValue("2");
});

test("la grilla rechaza un máximo menor que el mínimo y nada se guarda", async ({ page }) => {
  const { nombre, codigoSku } = await camisetaConStock();
  await ingresarComo(page, "admin");
  await page.goto("/inventario/stock-minimo");
  await abrirProducto(page, nombre);
  await page.getByLabel(`Mínimo de ${codigoSku} en TDA1`).fill("5");
  await page.getByLabel(`Máximo de ${codigoSku} en TDA1`).fill("4");
  await page.getByRole("button", { name: "Guardar mínimos" }).click();
  await expect(page.getByTestId("mensaje-error")).toContainText(
    "El máximo no puede ser menor que el mínimo.",
  );
  await page.reload();
  await abrirProducto(page, nombre);
  await expect(page.getByLabel(`Mínimo de ${codigoSku} en TDA1`)).toHaveValue("");
});

test("vendedora y contador no llegan a «Stock mínimo»; la encargada ve Reposición, no define", async ({
  page,
}) => {
  for (const quien of ["vendedora", "contador"] as const) {
    await ingresarComo(page, quien);
    await expect((await menu(page)).getByRole("link", { name: "Stock mínimo" })).toHaveCount(0);
    await page.goto("/inventario/stock-minimo");
    await expect(page.getByTestId("sin-permiso")).toBeVisible();
    await expect(page.getByRole("button", { name: "Guardar mínimos" })).toHaveCount(0);
    await page.goto("/inventario/reposicion");
    await expect(page.getByTestId("sin-permiso")).toBeVisible();
    // Ni el Excel ni la plantilla se entregan por URL.
    const excel = await page.request.get("/inventario/reposicion/excel");
    expect(excel.status()).toBe(403);
    const plantilla = await page.request.get(
      "/inventario/stock-minimo/plantilla?almacenId=00000000-0000-4000-8000-000000000000",
    );
    expect(plantilla.status()).toBe(403);
    await page.context().clearCookies();
  }

  await ingresarComo(page, "encargada");
  await expect((await menu(page)).getByRole("link", { name: "Stock mínimo" })).toHaveCount(0);
  await expect((await menu(page)).getByRole("link", { name: "Reposición" })).toBeVisible();
  await page.goto("/inventario/stock-minimo");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
  await page.goto("/inventario/reposicion");
  await expect(page.getByRole("heading", { name: "Reposición" })).toBeVisible();
  // La encargada ve la sugerencia para su tienda, pero no crea órdenes de compra.
  await expect(page.getByRole("button", { name: "Crear orden de compra" })).toHaveCount(0);
});

test("el central bajo su mínimo se repone comprando al último proveedor: crea el borrador de la orden", async ({
  page,
}) => {
  test.slow();
  const { codigoSku, proveedor } = await prepararCompra();
  // Compra sin orden de S/ 800 por 10 unidades; la libera operaciones y entran al central.
  await ingresarComo(page, "compras");
  const { numero } = await registrarCompraSinOrden(page, {
    proveedor,
    codigoSku,
    cantidad: 10,
    total: "800.00",
  });
  await page.context().clearCookies();
  await ingresarComo(page, "operaciones");
  await page.goto(`/compras/por-liberar`);
  await page.getByTestId(`por-liberar-${numero}`).getByRole("link", { name: numero }).click();
  await page.getByRole("button", { name: "Liberar", exact: true }).click();
  await expect(page.getByTestId("estado-recepcion")).toHaveText("En stock");

  // Mínimo 15 en el central (objetivo 30) con 10 disponibles: faltan 20 y solo se puede comprar.
  await page.goto("/inventario/stock-minimo");
  await abrirProducto(page, codigoSku.replace(/-M-VER$/, ""));
  await page.getByLabel(`Mínimo de ${codigoSku} en CEN`).fill("15");
  await page.getByRole("button", { name: "Guardar mínimos" }).click();
  await expect(page.getByTestId("mensaje-ok")).toHaveText("Mínimos guardados: 1 nuevos.");

  await page.goto("/inventario/reposicion");
  await expect(page.getByTestId(`reposicion-${codigoSku}-CEN`)).toBeVisible();
  const compra = page.locator('[data-testid^="sugerencia-compra-"]', { hasText: codigoSku });
  await expect(compra).toContainText(proveedor.split(" · ")[0] ?? "");
  // Costo de referencia sin IGV: S/ 800.00 con IGV entre 10 = S/ 67.7966.
  await expect(compra).toContainText("S/ 67.7966");
  await compra.getByRole("button", { name: "Crear orden de compra" }).click();
  await expect(page).toHaveURL(/\/compras\/ordenes\/[0-9a-f-]{36}\?creada=1$/);
  await expect(page.getByText("Borrador guardado.")).toBeVisible();
  await expect(page.getByRole("main")).toContainText(codigoSku);
  await expect(page.getByRole("main")).toContainText("20");
});
