// Aprobaciones de un pedido por mensaje (docs/modulos/pedidos-mensaje.md, sección 15; entrega 3):
// la vendedora online pide la aprobación de un descuento, la encargada o el admin la responden en
// «Por aprobar» y el pedido se envía a pago. Los pedidos se arman con `core`.
import { expect, test } from "@playwright/test";
import { guardarCuentasDePago } from "@aspire/core";
import { actorDe, ingresarComo, menu, pedidoPorCore } from "./ayudas";

test.beforeAll(async () => {
  const admin = await actorDe("admin");
  await guardarCuentasDePago(admin, { yape: "987654321", plin: "912345678" }, null);
});

test("la online pide, la encargada aprueba sin ver costos y el pedido se envía a pago", async ({
  page,
}) => {
  const { id, numero } = await pedidoPorCore({ descuentoPorcentaje: "10" });

  await ingresarComo(page, "ventas_online");
  await page.goto(`/ventas/pedidos/${id}`);
  // Sin aprobación no se reserva.
  await expect(page.getByTestId("enviar-bloqueado")).toBeDisabled();
  await page.getByTestId("pedir-aprobacion").getByRole("button").click();
  await expect(page.getByTestId("aprobacion-pendiente")).toContainText("Esperando respuesta");
  await expect(page.getByTestId("pedir-aprobacion")).toHaveCount(0);

  await ingresarComo(page, "encargada");
  await expect((await menu(page)).getByRole("link", { name: "Por aprobar" })).toBeVisible();
  await page.goto("/ventas/por-aprobar");
  const tarjeta = page.getByTestId("solicitud-pedido").filter({ hasText: numero });
  await expect(tarjeta).toBeVisible();
  await expect(tarjeta).toContainText("Descuento sobre el tope");
  // La encargada no ve costos ni márgenes.
  await expect(tarjeta.getByTestId("margen")).toHaveCount(0);
  await expect(tarjeta).not.toContainText("Costo unit.");
  await tarjeta.getByRole("button", { name: "Aprobar" }).click();
  await expect(tarjeta).toContainText("Aprobada: ya se puede enviar el pedido a pago.");

  await ingresarComo(page, "ventas_online");
  await page.goto(`/ventas/pedidos/${id}`);
  await expect(page.getByTestId("aprobacion-aprobada")).toContainText("Aprobada por");
  await page.getByRole("button", { name: "Reservar y enviar a pago" }).click();
  await expect(page.getByTestId("estado-pedido")).toHaveText("Esperando pago");
});

test("el admin rechaza con motivo: la online lo lee y puede volver a pedir", async ({ page }) => {
  const { id, numero } = await pedidoPorCore({ descuentoPorcentaje: "10" });
  await ingresarComo(page, "ventas_online");
  await page.goto(`/ventas/pedidos/${id}`);
  await page.getByTestId("pedir-aprobacion").getByRole("button").click();
  await expect(page.getByTestId("aprobacion-pendiente")).toBeVisible();

  await ingresarComo(page, "admin");
  await page.goto("/ventas/por-aprobar");
  const tarjeta = page.getByTestId("solicitud-pedido").filter({ hasText: numero });
  // El admin sí ve el margen.
  await expect(tarjeta.getByTestId("margen")).toBeVisible();
  await tarjeta.getByRole("button", { name: "Rechazar…" }).click();
  await tarjeta.getByLabel("Motivo del rechazo").fill("Es mucho para esa prenda.");
  await tarjeta.getByRole("button", { name: "Rechazar", exact: true }).click();
  await expect(tarjeta).toContainText("Rechazada");

  await ingresarComo(page, "ventas_online");
  await page.goto(`/ventas/pedidos/${id}`);
  await expect(page.getByTestId("aprobacion-rechazada")).toContainText("Es mucho para esa prenda.");
  await expect(page.getByTestId("pedir-aprobacion")).toBeVisible();
});

test("un descuento alto solo lo ve el admin; la vendedora no entra a «Por aprobar»", async ({
  page,
}) => {
  const { id, numero } = await pedidoPorCore({ descuentoPorcentaje: "30" });
  await ingresarComo(page, "ventas_online");
  await page.goto(`/ventas/pedidos/${id}`);
  await page.getByTestId("pedir-aprobacion").getByRole("button").click();
  await expect(page.getByTestId("aprobacion-pendiente")).toBeVisible();

  await ingresarComo(page, "encargada");
  await page.goto("/ventas/por-aprobar");
  await expect(page.getByRole("heading", { name: "Por aprobar" })).toBeVisible();
  await expect(page.getByTestId("solicitud-pedido").filter({ hasText: numero })).toHaveCount(0);

  await ingresarComo(page, "admin");
  await page.goto("/ventas/por-aprobar");
  await expect(page.getByTestId("solicitud-pedido").filter({ hasText: numero })).toBeVisible();

  await ingresarComo(page, "vendedora");
  await expect((await menu(page)).getByRole("link", { name: "Por aprobar" })).toHaveCount(0);
  await page.goto("/ventas/por-aprobar");
  await expect(page.getByRole("heading", { name: "Por aprobar" })).toHaveCount(0);
});
