// Pantallas del pedido web pagado (docs/modulos/pago-web.md, 5.3, DW-01, DW-02, DW-03, DW-08,
// DW-12; entrega 5.2b): despachar desde la tienda de salida, quién no ve el botón y a quién el
// servidor rechaza, la hoja de despacho y la cancelación del pagado por el admin.
import { cerrarConexion, despacharPedidoWeb, esErrorDeNegocio } from "@aspire/core";
import { expect, test } from "@playwright/test";
import { actorDe, ingresarComo } from "./ayudas";
import { pedidoWebPagado, tokenDeLaSpec } from "./pedido-web";

const token = tokenDeLaSpec();
let tokenId = "";

test.beforeAll(async () => {
  tokenId = await token.crear();
});

test.afterAll(async () => {
  await token.desactivar();
  await cerrarConexion();
});

test("la vendedora de TDA1 despacha un pedido web que sale de TDA1 y se ve su hoja", async ({
  page,
}) => {
  const p = await pedidoWebPagado(tokenId, { desde: "TDA1", entrega: "despacho" });
  await ingresarComo(page, "vendedora");
  await page.goto(`/ventas/pedidos/web/${p.id}`);
  await expect(page.getByTestId("estado-pedido")).toHaveText("Pagado");
  await expect(page.getByTestId("datos-pago")).toContainText("S/ 99.90");
  await expect(page.getByTestId("numero-comprobante")).toContainText("-");
  // Sin courier y guía no sale.
  await page.getByRole("button", { name: "Marcar como despachado" }).click();
  await expect(page.getByText("Anota el courier o motorizado.")).toBeVisible();
  await page.getByLabel("Courier o motorizado").fill("Olva Courier");
  await page.getByLabel("Número de guía").fill("OL-778");
  await page.getByRole("button", { name: "Marcar como despachado" }).click();
  await expect(page.getByTestId("estado-pedido")).toHaveText("Despachado");
  await expect(page.getByTestId("datos-despacho")).toContainText("Olva Courier");
  await expect(page.getByTestId("datos-despacho")).toContainText("OL-778");
  // Ya salió: ni se despacha otra vez ni se cancela.
  await expect(page.getByRole("button", { name: "Marcar como despachado" })).toHaveCount(0);
  await expect(page.getByTestId("explica-cancelar")).toHaveCount(0);

  // La hoja A4: número PW-, comprobante, dirección y ubigeo con nombre; sin precios ni costos.
  await page.goto(`/hojas/despacho-web/${p.id}`);
  await expect(page.getByTestId("numero-hoja")).toHaveText(p.numero);
  await expect(page.getByTestId("hoja-comprobante")).toContainText("Boleta");
  await expect(page.getByTestId("hoja-direccion")).toHaveText("Av. Larco 123");
  await expect(page.getByTestId("hoja-ubigeo")).toContainText("Miraflores");
  await expect(page.getByTestId("hoja-ubigeo")).toContainText("150122");
  await expect(page.getByTestId("hoja-lineas")).toBeVisible();
  await expect(page.locator("main")).not.toContainText("S/");
});

test("quien no despacha ese origen no ve el botón y el servidor lo rechaza", async ({ page }) => {
  const deTda1 = await pedidoWebPagado(tokenId, { desde: "TDA1", entrega: "despacho" });
  const deTda2 = await pedidoWebPagado(tokenId, { desde: "TDA2", entrega: "despacho" });

  // Operaciones ve el pedido de TDA1 pero despacha solo el del central.
  await ingresarComo(page, "operaciones");
  await page.goto(`/ventas/pedidos/web/${deTda1.id}`);
  await expect(page.getByTestId("estado-pedido")).toHaveText("Pagado");
  await expect(page.getByRole("button", { name: "Marcar como despachado" })).toHaveCount(0);
  // Aunque llegue a la acción por otro camino, el servidor lo rechaza (DW-02).
  const operaciones = await actorDe("operaciones");
  const error = await despacharPedidoWeb(
    operaciones,
    deTda1.id,
    { courier: "Olva", guia: "X-1" },
    null,
  ).catch((e: unknown) => e);
  expect(esErrorDeNegocio(error) ? error.codigo : error).toBe("NO_AUTORIZADO");

  // La encargada de TDA1 no ve ni abre el pedido que sale de TDA2.
  await ingresarComo(page, "encargada");
  await page.goto(`/ventas/pedidos/web/${deTda2.id}`);
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
  const encargada = await actorDe("encargada");
  const rechazo = await despacharPedidoWeb(
    encargada,
    deTda2.id,
    { courier: "Olva", guia: "X-2" },
    null,
  ).catch((e: unknown) => e);
  expect(esErrorDeNegocio(rechazo) ? rechazo.codigo : rechazo).toBe("NO_AUTORIZADO");

  // La misma encargada sí despacha el de su tienda, pero no puede cancelarlo (solo admin y gerente).
  await page.goto(`/ventas/pedidos/web/${deTda1.id}`);
  await expect(page.getByRole("button", { name: "Marcar como despachado" })).toBeVisible();
  await expect(page.getByTestId("explica-cancelar")).toHaveCount(0);
});

test("el admin cancela un pedido web pagado con motivo: nota de crédito y estado cancelado", async ({
  page,
}) => {
  const p = await pedidoWebPagado(tokenId, { desde: "TDA1", entrega: "despacho" });
  await ingresarComo(page, "admin");
  await page.goto(`/ventas/pedidos/web/${p.id}`);
  await expect(page.getByTestId("explica-cancelar")).toContainText("nota de crédito");
  await expect(page.getByTestId("explica-cancelar")).toContainText("tarjeta");
  page.on("dialog", (d) => void d.accept());
  // El motivo es obligatorio.
  await page.getByRole("button", { name: "Cancelar y devolver el dinero" }).click();
  await expect(page.getByText("Escribe el motivo de la cancelación.")).toBeVisible();
  await page.getByLabel("Motivo").fill("La clienta se arrepintió");
  await page.getByRole("button", { name: "Cancelar y devolver el dinero" }).click();
  await expect(page.getByTestId("estado-pedido")).toHaveText("Cancelado");
  await expect(page.getByTestId("numero-nota-credito")).toContainText("-");
  await expect(page.getByRole("button", { name: "Cancelar y devolver el dinero" })).toHaveCount(0);
});
