import { cerrarConexion } from "@aspire/core";
import { expect, test } from "@playwright/test";
import { crearBorrador, ingresarComo, menu, prepararCompra } from "./ayudas";

// docs/modulos/compras.md, sección 6: recepción ciega contra una orden y sus etiquetas.
// Los montos asumen los límites vigentes de S/ 1,000 y S/ 5,000 (los del seed).

test.afterAll(async () => {
  await cerrarConexion();
});

test("S/ 3,000 de compras: la liberan operaciones y el admin, la encargada la recibe en dos partes sin ver costos", async ({
  page,
}) => {
  // Flujo largo (cuatro personas y dos recepciones): más de los 60 s por prueba (ADR 0009).
  test.slow();
  const { codigoSku, proveedor } = await prepararCompra();

  // 30 unidades por S/ 3,000.00 con IGV: costo sin IGV de S/ 84.745763 por unidad.
  await ingresarComo(page, "compras");
  const numero = await crearBorrador(page, {
    proveedor,
    codigoSku,
    cantidad: 30,
    total: "3000.00",
    almacen: "TDA1 · Principal",
  });
  await page.getByRole("button", { name: "Enviar a liberación" }).click();
  await expect(page.getByText("Necesita 2 liberaciones.")).toBeVisible();
  // Quien compra no recibe.
  await expect((await menu(page)).getByRole("link", { name: "Por recibir" })).toHaveCount(0);
  await page.context().clearCookies();

  // Mientras no esté liberada, la tienda no la ve.
  await ingresarComo(page, "encargada");
  await (await menu(page)).getByRole("link", { name: "Por recibir" }).click();
  await expect(page.getByTestId(`por-recibir-${numero}`)).toHaveCount(0);
  await page.context().clearCookies();

  for (const quien of ["operaciones", "admin"] as const) {
    await ingresarComo(page, quien);
    await (await menu(page)).getByRole("link", { name: "Por liberar" }).click();
    await page.getByTestId(`por-liberar-${numero}`).getByRole("link", { name: numero }).click();
    await page.getByRole("button", { name: "Liberar", exact: true }).click();
    await expect(page.getByTestId("historial-liberaciones")).toContainText(
      quien === "operaciones" ? "nivel 1" : "nivel 2",
    );
    await page.context().clearCookies();
  }

  // Primera parte: 12 de los 30, sumados desde los productos de la orden.
  await ingresarComo(page, "encargada");
  await (await menu(page)).getByRole("link", { name: "Por recibir" }).click();
  const fila = page.getByTestId(`por-recibir-${numero}`);
  await expect(fila).toContainText("Emitida");
  await fila.getByRole("link", { name: numero }).click();
  await expect(page.getByRole("heading", { name: `Recibir ${numero}` })).toBeVisible();
  // Ciega: ni lo pedido ni montos.
  await expect(page.locator("main")).not.toContainText("S/");
  await page.getByText("Productos de la orden (1)").click();
  await page.getByRole("button", { name: `Sumar 1 de ${codigoSku}` }).click();
  await page.getByLabel(`Cantidad de ${codigoSku}`).fill("12");
  await page.getByLabel("Guía o comprobante del proveedor").fill("T001-4521");
  await page.getByRole("button", { name: "Confirmar recepción" }).click();

  await expect(page.getByTestId("mensaje-ok")).toHaveText(
    "Entraron al stock 12 unidades. La orden quedó recibida en parte.",
  );
  await expect(page.getByTestId(`entro-${codigoSku}`)).toContainText("12");
  await expect(page.getByTestId("no-entro")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText("S/");

  // Etiquetas: una por unidad que entró, con el precio de venta.
  await page.getByRole("link", { name: "Imprimir etiquetas" }).click();
  await expect(page.getByTestId("de-recepcion")).toContainText("una por unidad que entró");
  await expect(page.getByLabel(`Copias de ${codigoSku}`)).toHaveValue("12");

  // Segunda parte: llegan 20, pero solo faltaban 18; los 2 de más no entran.
  await (await menu(page)).getByRole("link", { name: "Por recibir" }).click();
  await expect(fila).toContainText("Recibida en parte");
  await fila.getByRole("link", { name: numero }).click();
  await page.getByRole("textbox", { name: "Escanear lo recibido" }).fill(codigoSku);
  await page.getByRole("button", { name: "Buscar" }).click();
  await page.getByRole("button", { name: `Agregar ${codigoSku}` }).click();
  await page.getByLabel(`Cantidad de ${codigoSku}`).fill("20");
  await page.getByRole("button", { name: "Confirmar recepción" }).click();
  await expect(page.getByTestId("mensaje-ok")).toHaveText(
    "Entraron al stock 18 unidades. La orden quedó recibida completa.",
  );
  await expect(page.getByTestId("no-entro")).toContainText(`${codigoSku} × 2 de más`);
  await (await menu(page)).getByRole("link", { name: "Por recibir" }).click();
  await expect(fila).toHaveCount(0);
  await page.context().clearCookies();

  // El admin ve las 30 en la tienda, al costo de la orden.
  await ingresarComo(page, "admin");
  await page.goto(`/inventario/stock?texto=${codigoSku}`);
  await expect(page.getByTestId(`stock-${codigoSku}-TDA1`)).toHaveText("30");
  await page.getByRole("link", { name: `Kardex de ${codigoSku} en TDA1: 30` }).click();
  const movimientos = page.getByTestId("movimiento");
  await expect(movimientos).toHaveCount(2);
  for (const m of await movimientos.all()) {
    await expect(m).toContainText("Compra");
    await expect(m).toContainText("S/ 84.7458");
  }
});

test("la encargada no recibe órdenes de otro local ni ve las órdenes de compra; compras no recibe", async ({
  page,
}) => {
  test.slow();
  const { codigoSku, proveedor } = await prepararCompra();
  await ingresarComo(page, "compras");
  const numero = await crearBorrador(page, { proveedor, codigoSku, cantidad: 2, total: "100.00" });
  const id = page.url().split("?")[0]?.split("/").pop() ?? "";
  await page.getByRole("button", { name: "Enviar a liberación" }).click();
  await expect(page.getByText("Necesita 1 liberación.")).toBeVisible();
  await page.goto("/compras/por-recibir");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
  await page.context().clearCookies();

  await ingresarComo(page, "operaciones");
  await page.goto(`/compras/ordenes/${id}`);
  await page.getByRole("button", { name: "Liberar", exact: true }).click();
  await expect(page.getByTestId("estado-orden")).toHaveText("Emitida");
  // Operaciones recibe en todos los locales: la orden le ofrece recibirla.
  await expect(page.getByRole("link", { name: "Recibir", exact: true })).toBeVisible();
  await page.context().clearCookies();

  // La orden llega al central: la encargada de la tienda no la ve ni la abre por URL.
  await ingresarComo(page, "encargada");
  await page.goto("/compras/por-recibir");
  await expect(page.getByTestId(`por-recibir-${numero}`)).toHaveCount(0);
  for (const ruta of [`/compras/por-recibir/${id}`, `/compras/ordenes/${id}`]) {
    await page.goto(ruta);
    await expect(page.getByTestId("sin-permiso")).toBeVisible();
  }
});
