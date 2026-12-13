// Pagos web pendientes del admin (docs/modulos/pago-web.md, P5, P14, P18; migración 0041): cierra
// un cobro «a revisar» sin devolverlo y marca hecha a mano una devolución que la pasarela no
// aceptó. Quien no es admin no entra a la pantalla.
import { cancelarPedidoWebPagado, cerrarConexion } from "@aspire/core";
import { expect, test } from "@playwright/test";
import { actorDe, ingresarComo } from "./ayudas";
import {
  fallarDevolucionesPendientes,
  pedidoWebCobroARevisar,
  pedidoWebPagado,
  tokenDeLaSpec,
} from "./pedido-web";

const token = tokenDeLaSpec();
let tokenId = "";

test.beforeAll(async () => {
  tokenId = await token.crear();
});

test.afterAll(async () => {
  await token.desactivar();
  await cerrarConexion();
});

test("el admin cierra un pago a revisar sin devolverlo", async ({ page }) => {
  const p = await pedidoWebCobroARevisar(tokenId);
  await ingresarComo(page, "admin");
  await page.goto("/");
  await page.getByTestId("aviso-pago-a-revisar").getByRole("link").click();
  await expect(page).toHaveURL(/\/ventas\/pedidos\/web\/pagos$/);

  const fila = page.getByTestId("pago-a-revisar").filter({ hasText: p.numero });
  await expect(fila).toContainText("S/ 100.90");
  await expect(fila).toContainText("no coincide con el total");
  // Sin motivo no se cierra.
  page.once("dialog", (d) => void d.accept());
  await fila.getByRole("button", { name: "Cerrar sin devolver" }).click();
  await expect(fila.getByText("Escribe por qué se cierra el pago")).toBeVisible();
  await fila.getByLabel("Qué se hizo").fill("Devuelto en el panel, operación 445566");
  page.once("dialog", (d) => void d.accept());
  await fila.getByRole("button", { name: "Cerrar sin devolver" }).click();
  await expect(page.getByTestId("pago-a-revisar").filter({ hasText: p.numero })).toHaveCount(0);
});

test("el admin marca hecha a mano una devolución que la pasarela no aceptó", async ({ page }) => {
  const p = await pedidoWebPagado(tokenId, { desde: "TDA1", entrega: "despacho" });
  await cancelarPedidoWebPagado(await actorDe("admin"), p.id, { motivo: "Prueba e2e" }, null);
  await fallarDevolucionesPendientes();

  await ingresarComo(page, "admin");
  await page.goto("/");
  await page.getByTestId("aviso-devolucion-fallida").getByRole("link").click();
  const fila = page.getByTestId("devolucion-fallida").filter({ hasText: p.numero });
  await expect(fila).toContainText("S/ 99.90");
  await expect(fila).toContainText("3 intentos");
  await fila.getByLabel("Número de la devolución").fill("DEV-99812");
  page.once("dialog", (d) => void d.accept());
  await fila.getByRole("button", { name: "Marcar como devuelta" }).click();
  await expect(page.getByTestId("devolucion-fallida").filter({ hasText: p.numero })).toHaveCount(0);
});

test("la encargada no entra a los pagos web pendientes", async ({ page }) => {
  await ingresarComo(page, "encargada");
  await page.goto("/ventas/pedidos/web/pagos");
  await expect(page.getByTestId("pagos-a-revisar")).toHaveCount(0);
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});
