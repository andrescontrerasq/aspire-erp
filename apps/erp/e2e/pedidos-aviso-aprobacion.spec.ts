// Aviso en el encabezado de las aprobaciones respondidas de un pedido por mensaje (entrega 2.3 del
// roadmap maestro): la vendedora online se entera en cualquier página y el aviso se limpia al
// abrir el pedido. Otros pedidos de la misma usuaria pueden estar en el aviso: se mira el propio.
import { expect, test } from "@playwright/test";
import { guardarCuentasDePago } from "@aspire/core";
import { actorDe, ingresarComo, pedidoPorCore } from "./ayudas";

test.beforeAll(async () => {
  const admin = await actorDe("admin");
  await guardarCuentasDePago(admin, { yape: "987654321", plin: "912345678" }, null);
});

test("la online ve en otra página que le aprobaron y el aviso se limpia al abrir el pedido", async ({
  page,
}) => {
  const { id, numero } = await pedidoPorCore({ descuentoPorcentaje: "10" });
  const avisoDelPedido = () =>
    page.getByTestId("aviso-aprobacion-pedido").filter({ hasText: numero });

  await ingresarComo(page, "ventas_online");
  await page.goto(`/ventas/pedidos/${id}`);
  await page.getByTestId("pedir-aprobacion").getByRole("button").click();
  await expect(page.getByTestId("aprobacion-pendiente")).toBeVisible();
  // Mientras espera respuesta no hay aviso.
  await page.goto("/ventas/pedidos");
  await expect(avisoDelPedido()).toHaveCount(0);

  await ingresarComo(page, "encargada");
  await page.goto("/ventas/por-aprobar");
  const tarjeta = page.getByTestId("solicitud-pedido").filter({ hasText: numero });
  await tarjeta.getByRole("button", { name: "Aprobar" }).click();
  await expect(tarjeta).toContainText("Aprobada: ya se puede enviar el pedido a pago.");
  // A quien aprobó no se le avisa.
  await expect(avisoDelPedido()).toHaveCount(0);

  await ingresarComo(page, "ventas_online");
  await page.goto("/");
  await expect(avisoDelPedido()).toBeVisible();
  await expect(page.getByTestId("aviso-aprobaciones-pedido")).toContainText(`${numero} (aprobada)`);

  // Abrir el pedido desde el aviso lo limpia, ahí mismo y en las demás páginas.
  await avisoDelPedido().click();
  await expect(page.getByTestId("aprobacion-aprobada")).toContainText("Aprobada por");
  await expect(avisoDelPedido()).toHaveCount(0);
  await page.goto("/ventas/pedidos");
  await expect(page.getByRole("heading", { name: "Pedidos", exact: true })).toBeVisible();
  await expect(avisoDelPedido()).toHaveCount(0);
});
