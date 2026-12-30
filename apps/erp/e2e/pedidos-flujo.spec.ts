// Del pago al despacho desde el detalle del pedido por mensaje (docs/modulos/pedidos-mensaje.md,
// secciones 6 a 9; entrega C2a): confirmar el pago, el pago tardío, despachar, entregar un recojo
// y cancelar un pedido pagado. Los pedidos se arman con `core`.
import {
  confirmarPago,
  enviarAPago,
  guardarCuentasDePago,
  obtenerPedido,
  vencerReservas,
} from "@aspire/core";
import { expect, test } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { actorDe, ingresarComo, menu, pedidoPorCore } from "./ayudas";

const HORA = 3_600_000;

test.beforeAll(async () => {
  const admin = await actorDe("admin");
  await guardarCuentasDePago(admin, { yape: "987654321", plin: "912345678" }, null);
});

// Confirmar el pago y cancelar con reembolso piden confirmación.
test.beforeEach(({ page }) => {
  page.on("dialog", (d) => void d.accept());
});

// Único aunque dos workers lo pidan en el mismo milisegundo (el contador es de cada worker).
const numeroOperacion = () => `E2E${randomBytes(6).toString("hex")}`;

/** El gerente confirma el pago por core: deja el pedido `pagado`. */
async function pagar(id: string) {
  const gerente = await actorDe("gerente");
  const { totales } = await obtenerPedido(gerente, id);
  await confirmarPago(
    gerente,
    id,
    {
      medio: "yape",
      numeroOperacion: numeroOperacion(),
      monto: totales.total,
      pagadoEn: new Date(),
    },
    null,
  );
}

test("el gerente confirma el pago y nacen la venta y el comprobante", async ({ page }) => {
  const { id, arma, total } = await pedidoPorCore();
  await enviarAPago(arma, id, null);

  // La vendedora que atendió no confirma su propio cobro.
  await ingresarComo(page, "ventas_online");
  await page.goto(`/ventas/pedidos/${id}`);
  await expect(page.getByTestId("estado-pedido")).toHaveText("Esperando pago");
  await expect(page.getByRole("button", { name: "Confirmar pago" })).toHaveCount(0);

  await ingresarComo(page, "gerente");
  await page.goto(`/ventas/pedidos/${id}`);
  await expect(page.getByRole("heading", { name: "Confirmar el pago" })).toBeVisible();
  await expect(page.getByLabel("Monto pagado (S/)")).toHaveValue(total);

  // Un monto distinto no se confirma.
  await page.getByLabel("Número de operación").fill(numeroOperacion());
  await page.getByLabel("Monto pagado (S/)").fill("1.00");
  await page.getByRole("button", { name: "Confirmar pago" }).click();
  await expect(page.getByText("El monto pagado debe ser igual al total del pedido.")).toBeVisible();
  await expect(page.getByTestId("estado-pedido")).toHaveText("Esperando pago");

  await page.getByLabel("Monto pagado (S/)").fill(total);
  await page.getByRole("button", { name: "Confirmar pago" }).click();
  await expect(page.getByTestId("estado-pedido")).toHaveText("Pagado");
  await expect(page.getByTestId("datos-pago")).toContainText("Yape");
  await expect(page.getByTestId("datos-pago")).toContainText("E2E gerente");
  await expect(page.getByTestId("numero-comprobante")).toHaveText(/^B003-\d+$/);
  await expect(
    page.getByTestId("datos-comprobante").getByTestId("estado-comprobante"),
  ).toBeVisible();
  await expect(page.getByTestId("texto-pago")).toHaveCount(0);

  // Su boleta se abre desde el pedido, también para quien la atendió (sección 17.2).
  await ingresarComo(page, "ventas_online");
  await page.goto(`/ventas/pedidos/${id}`);
  await page.getByRole("link", { name: "Ver boleta" }).click();
  await expect(page.getByTestId("ticket-numero")).toHaveText(/^B003-\d+$/);
  await expect(page.getByTestId("ticket-total")).toContainText(total);
  await expect(page.getByTestId("ticket-pago")).toContainText("Yape");
  await page.getByTestId("volver-pedido").click();
  await expect(page.getByTestId("estado-pedido")).toHaveText("Pagado");
});

test("operaciones despacha con courier y guía", async ({ page }) => {
  const { id } = await pedidoPorCore();
  await enviarAPago(await actorDe("ventas_online"), id, null);
  await pagar(id);

  await ingresarComo(page, "operaciones");
  await page.goto(`/ventas/pedidos/${id}`);
  await expect(page.getByTestId("estado-pedido")).toHaveText("Pagado");
  await expect(page.getByRole("button", { name: "Marcar como despachado" })).toBeVisible();
  // Sin courier o sin guía no se despacha.
  await page.getByRole("button", { name: "Marcar como despachado" }).click();
  await expect(page.getByText("Anota el courier o motorizado.")).toBeVisible();
  await page.getByLabel("Courier o motorizado").fill("Olva Courier");
  await page.getByRole("button", { name: "Marcar como despachado" }).click();
  await expect(page.getByText("Anota el número de guía.")).toBeVisible();
  await page.getByLabel("Número de guía").fill("OLV-123456");
  await page.getByRole("button", { name: "Marcar como despachado" }).click();
  await expect(page.getByTestId("estado-pedido")).toHaveText("Despachado");
  await expect(page.getByTestId("datos-despacho")).toContainText("Olva Courier");
  await expect(page.getByTestId("datos-despacho")).toContainText("OLV-123456");
  await expect(page.getByRole("button", { name: "Marcar como despachado" })).toHaveCount(0);
});

test("la encargada de la tienda entrega un recojo; quien no puede, no ve el botón", async ({
  page,
}) => {
  const { id } = await pedidoPorCore({ entrega: "recojo" });
  await enviarAPago(await actorDe("ventas_online"), id, null);
  await pagar(id);

  await ingresarComo(page, "operaciones");
  await page.goto(`/ventas/pedidos/${id}`);
  await expect(page.getByRole("button", { name: "Marcar como entregado" })).toHaveCount(0);

  await ingresarComo(page, "encargada");
  await page.goto(`/ventas/pedidos/${id}`);
  await page.getByRole("button", { name: "Marcar como entregado" }).click();
  await expect(page.getByTestId("estado-pedido")).toHaveText("Despachado");
  await expect(page.getByRole("heading", { name: "Entrega del recojo" })).toBeVisible();
});

test("el gerente cancela un pedido pagado: nota de crédito y reembolso anotado", async ({
  page,
}) => {
  const { id } = await pedidoPorCore();
  await enviarAPago(await actorDe("ventas_online"), id, null);
  await pagar(id);

  await ingresarComo(page, "gerente");
  await page.goto(`/ventas/pedidos/${id}`);
  await expect(page.getByRole("heading", { name: "Cancelar con reembolso" })).toBeVisible();
  await page.getByLabel("Número de operación del reembolso").fill(numeroOperacion());
  await page.getByRole("button", { name: "Cancelar y emitir la nota de crédito" }).click();
  await expect(page.getByText("Escribe el motivo de la cancelación.")).toBeVisible();
  await page.getByLabel("Motivo", { exact: true }).fill("La cliente ya no lo quiere");
  await page.getByRole("button", { name: "Cancelar y emitir la nota de crédito" }).click();
  await expect(page.getByTestId("estado-pedido")).toHaveText("Cancelado");
  await expect(page.getByTestId("motivo-cancelacion")).toContainText("La cliente ya no lo quiere");
  await expect(page.getByTestId("numero-nota-credito")).toHaveText(/^B003-\d+$/);
});

test("pago tardío: con stock se reabre y se confirma", async ({ page }) => {
  const { id, arma } = await pedidoPorCore();
  await enviarAPago(arma, id, null, { ahora: new Date(Date.now() - 4 * HORA) });
  await vencerReservas();

  await ingresarComo(page, "gerente");
  await page.goto(`/ventas/pedidos/${id}`);
  await expect(page.getByTestId("estado-pedido")).toHaveText("Vencido");
  await expect(page.getByRole("heading", { name: "Pago tardío" })).toBeVisible();
  await page.getByLabel("Número de operación").fill(numeroOperacion());
  await page.getByRole("button", { name: "Reabrir y confirmar" }).click();
  await expect(page.getByTestId("estado-pedido")).toHaveText("Pagado");
  await expect(page.getByTestId("numero-comprobante")).toHaveText(/^B003-\d+$/);
});

test("pago tardío sin stock: se cancela y avisa que se devuelva el dinero", async ({ page }) => {
  const tardio = await pedidoPorCore({ cantidad: 5, stock: 5 });
  await enviarAPago(tardio.arma, tardio.id, null, { ahora: new Date(Date.now() - 4 * HORA) });
  await vencerReservas();
  // Mientras tanto, otro pedido toma las 5 unidades del mismo producto.
  const otro = await pedidoPorCore({ skuId: tardio.skuId, cantidad: 5 });
  await enviarAPago(otro.arma, otro.id, null);

  await ingresarComo(page, "gerente");
  await page.goto(`/ventas/pedidos/${tardio.id}`);
  await page.getByLabel("Número de operación").fill(numeroOperacion());
  await page.getByRole("button", { name: "Reabrir y confirmar" }).click();
  await expect(page.getByTestId("estado-pedido")).toHaveText("Cancelado");
  await expect(page.getByTestId("motivo-cancelacion")).toContainText("pago tardío sin stock");
  await expect(page.getByTestId("motivo-cancelacion")).toContainText("devuélvele el dinero");
});

test("quién ve las acciones del pago y del despacho", async ({ page }) => {
  const { id } = await pedidoPorCore();
  await enviarAPago(await actorDe("ventas_online"), id, null);
  await pagar(id);

  await ingresarComo(page, "ventas_online");
  await (await menu(page)).getByRole("link", { name: "Pedidos", exact: true }).click();
  await page.goto(`/ventas/pedidos/${id}`);
  await expect(page.getByTestId("estado-pedido")).toHaveText("Pagado");
  await expect(page.getByTestId("datos-pago")).toBeVisible();
  for (const nombre of [
    "Confirmar pago",
    "Marcar como despachado",
    "Marcar como entregado",
    "Cancelar y emitir la nota de crédito",
  ]) {
    await expect(page.getByRole("button", { name: nombre })).toHaveCount(0);
  }
});
