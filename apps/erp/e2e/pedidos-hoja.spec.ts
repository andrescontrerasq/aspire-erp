// La hoja de despacho y la devolución en caja de un pedido por mensaje (docs/modulos/pedidos-mensaje.md,
// secciones 8, 12 y 14; entrega C2b).
import {
  cerrarConexion,
  confirmarPago,
  despacharPedido,
  enviarAPago,
  guardarCuentasDePago,
  obtenerPedido,
} from "@aspire/core";
import { expect, test, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { actorDe, cajaConTurnoYToken, ingresarComo, pedidoPorCore } from "./ayudas";

test.beforeAll(async () => {
  const admin = await actorDe("admin");
  await guardarCuentasDePago(admin, { yape: "987654321", plin: "912345678" }, null);
});

test.afterAll(async () => {
  await cerrarConexion();
});

async function sinImprimir(page: Page) {
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
}

/** Pedido por core, enviado a pago y pagado; con `despachar`, también despachado. */
async function pedidoPagado(opciones: Parameters<typeof pedidoPorCore>[0] = {}, despachar = false) {
  const p = await pedidoPorCore(opciones);
  await enviarAPago(p.arma, p.id, null);
  const gerente = await actorDe("gerente");
  await confirmarPago(
    gerente,
    p.id,
    {
      medio: "yape",
      numeroOperacion: `HOJA${randomBytes(6).toString("hex")}`,
      monto: p.total,
      pagadoEn: new Date(),
    },
    null,
  );
  if (despachar) {
    await despacharPedido(
      await actorDe("operaciones"),
      p.id,
      { courier: "Olva", guia: `G${randomBytes(6).toString("hex")}` },
      null,
    );
  }
  const detalle = await obtenerPedido(gerente, p.id);
  return { ...p, comprobante: detalle.comprobante?.numero ?? "" };
}

test.describe("hoja de despacho", () => {
  test("lleva a quién y a dónde, y qué se empaca, sin precios", async ({ page }) => {
    const p = await pedidoPagado();
    await ingresarComo(page, "operaciones");
    await page.goto(`/ventas/pedidos/${p.id}`);
    await expect(page.getByTestId("hoja-despacho")).toHaveText("Hoja de despacho");
    await page.goto(`/hojas/despacho/${p.id}`);
    await expect(page.getByRole("heading", { name: "Hoja de despacho" })).toBeVisible();
    await expect(page.getByTestId("numero-hoja")).toHaveText(p.numero);
    await expect(page.getByTestId("hoja-destinatario")).toHaveText("Rosa Quispe");
    await expect(page.getByText("Av. Arequipa 1234, Lince")).toBeVisible();
    await expect(page.getByText("Teléfono: 999111222")).toBeVisible();
    await expect(page.getByText(`Comprobante ${p.comprobante}`)).toBeVisible();
    await expect(page.getByTestId("hoja-lineas")).toContainText("Total de unidades");
    // Sin precios ni totales en dinero.
    const cuerpo = (await page.locator("main").textContent()) ?? "";
    expect(cuerpo).not.toMatch(/S\/|59\.90|71\.70|11\.80/);
  });

  test("un recojo imprime una constancia de entrega", async ({ page }) => {
    const p = await pedidoPagado({ entrega: "recojo" });
    await ingresarComo(page, "encargada");
    await page.goto(`/ventas/pedidos/${p.id}`);
    await expect(page.getByTestId("hoja-despacho")).toHaveText("Constancia de recojo");
    await page.goto(`/hojas/despacho/${p.id}`);
    await expect(page.getByRole("heading", { name: "Constancia de recojo" })).toBeVisible();
    await expect(page.getByText("Recibió", { exact: true })).toBeVisible();
  });

  test("un pedido sin pagar no tiene hoja; quien no ve pedidos, tampoco", async ({ page }) => {
    const nuevo = await pedidoPorCore();
    await ingresarComo(page, "operaciones");
    await page.goto(`/ventas/pedidos/${nuevo.id}`);
    await expect(page.getByTestId("hoja-despacho")).toHaveCount(0);
    await page.goto(`/hojas/despacho/${nuevo.id}`);
    await expect(page.getByTestId("hoja-no-disponible")).toBeVisible();

    // El contador no ve pedidos (la vendedora sí ve los de su tienda desde PW10).
    await ingresarComo(page, "contador");
    await page.goto(`/hojas/despacho/${nuevo.id}`);
    await expect(page.getByTestId("sin-permiso")).toBeVisible();
  });
});

test.describe("devolución en caja de un pedido por mensaje", () => {
  async function aLaDevolucion(page: Page, numero: string) {
    await sinImprimir(page);
    await ingresarComo(page, "encargada");
    await page.goto("/caja");
    await page.getByRole("link", { name: "Devolución" }).click();
    const buscar = page.getByTestId("buscar-comprobante");
    await buscar.fill(numero);
    await buscar.press("Enter");
  }

  test("un cambio: entra a la tienda, el envío no se ofrece y la nota sale de la caja", async ({
    page,
  }) => {
    await cajaConTurnoYToken(page);
    const p = await pedidoPagado({}, true);
    await aLaDevolucion(page, p.comprobante);

    await expect(page.getByTestId("venta-chat")).toBeVisible();
    await expect(page.getByTestId("devolucion-fecha")).toContainText("hoy");
    await expect(page.getByTestId("linea-devolver")).toHaveCount(1);
    await expect(page.getByTestId("incluir-envio")).toHaveCount(0);
    await page.getByTestId("linea-devolver").getByRole("checkbox").check();
    await expect(page.getByTestId("monto-nota")).toHaveText("S/ 59.90");
    await expect(page.getByTestId("vista-nota")).toContainText("cualquier tienda");
    await page.getByText("Revisé que la prenda está").click();
    await page.getByRole("button", { name: "Registrar devolución" }).click();

    await expect(page).toHaveURL(/\/hojas\/nota-credito\/[0-9a-f-]+\?imprimir=1$/);
    const nota = page.getByTestId("nota-credito");
    await expect(nota.getByTestId("nota-referencia")).toContainText(`Boleta ${p.comprobante}`);
    await expect(nota.getByTestId("nota-total")).toContainText("S/ 59.90");
  });

  test("una falla: el envío se devuelve con el producto y el reembolso es por Yape", async ({
    page,
  }) => {
    await cajaConTurnoYToken(page);
    const p = await pedidoPagado({}, true);
    await aLaDevolucion(page, p.comprobante);

    await page.getByTestId("linea-devolver").getByRole("checkbox").check();
    await page.getByLabel("Falla del producto").check();
    await expect(page.getByTestId("monto-nota")).toHaveText("S/ 59.90");
    await page.getByTestId("incluir-envio").check();
    await expect(page.getByTestId("monto-nota")).toHaveText("S/ 71.70");
    await page.getByText("El cliente pide").click();
    // El dinero de un pedido por chat no pasó por la caja: solo Yape o Plin, nunca efectivo.
    const medios = page.getByLabel("Se devuelve con").locator("option");
    await expect(medios).toHaveText(["Yape"]);
    await expect(page.getByTestId("vista-nota")).toContainText("No sale de la caja de este turno");
    const registrar = page.getByRole("button", { name: "Registrar devolución" });
    await expect(registrar).toBeDisabled();
    await page.getByLabel("Número de operación").fill(`REEMB-${randomBytes(6).toString("hex")}`);
    await registrar.click();

    await expect(page).toHaveURL(/\/hojas\/nota-credito\/[0-9a-f-]+\?imprimir=1$/);
    await expect(page.getByTestId("nota-credito").getByTestId("nota-total")).toContainText(
      "S/ 71.70",
    );
  });

  test("un pedido que todavía no salió no se devuelve en tienda", async ({ page }) => {
    await cajaConTurnoYToken(page);
    const p = await pedidoPagado();
    await aLaDevolucion(page, p.comprobante);
    await expect(page.getByTestId("pedido-no-salio")).toContainText("todavía no salió");
    await expect(page.getByRole("button", { name: "Registrar devolución" })).toHaveCount(0);
  });
});
