// Pagos web pendientes del admin (docs/modulos/pago-web.md, P5, P14, P18; migraciones 0041 y 0062):
// cierra un cobro «a revisar» con cómo terminó y marca hecha a mano una devolución que la pasarela no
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

test("el admin cierra un pago a revisar que ya devolvió en el panel", async ({ page }) => {
  const p = await pedidoWebCobroARevisar(tokenId);
  await ingresarComo(page, "admin");
  await page.goto("/");
  await page.getByTestId("aviso-pago-a-revisar").getByRole("link").click();
  await expect(page).toHaveURL(/\/ventas\/pedidos\/web\/pagos$/);

  const fila = page.getByTestId("pago-a-revisar").filter({ hasText: p.numero });
  await expect(fila).toContainText("S/ 100.90");
  await expect(fila).toContainText("no coincide con el total");
  const cerrar = async () => {
    page.once("dialog", (d) => {
      expect(d.message()).toContain("Le enviaremos un correo a la clienta");
      void d.accept();
    });
    await fila.getByRole("button", { name: "Cerrar pago" }).click();
  };
  // Sin decir cómo terminó, sin el número de la devolución o sin la nota, no se cierra.
  await expect(fila.getByLabel("Número de la devolución")).toHaveCount(0);
  await cerrar();
  await expect(fila.getByText("Elige si ya devolviste el dinero")).toBeVisible();
  await fila.getByLabel("Ya devolví el dinero").check();
  await cerrar();
  await expect(fila.getByText("Escribe el número de la devolución")).toBeVisible();
  await fila.getByLabel("Número de la devolución").fill("445566");
  await cerrar();
  await expect(fila.getByText("Escribe qué se hizo con el pago")).toBeVisible();
  await fila.getByLabel("Qué se hizo").fill("Devuelto en el panel");
  await cerrar();
  await expect(page.getByTestId("pago-a-revisar").filter({ hasText: p.numero })).toHaveCount(0);
});

test("el admin cierra un pago a revisar que atendió de otra forma", async ({ page }) => {
  const p = await pedidoWebCobroARevisar(tokenId);
  await ingresarComo(page, "admin");
  await page.goto("/ventas/pedidos/web/pagos");
  const fila = page.getByTestId("pago-a-revisar").filter({ hasText: p.numero });
  await fila.getByLabel("Lo atendí de otra forma").check();
  await expect(fila.getByLabel("Número de la devolución")).toHaveCount(0);
  await fila.getByLabel("Qué se hizo").fill("Recogió su pedido en la tienda");
  page.once("dialog", (d) => void d.accept());
  await fila.getByRole("button", { name: "Cerrar pago" }).click();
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
