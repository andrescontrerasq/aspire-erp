// «Saldos de notas de crédito» y «Devoluciones» en el ERP (docs/modulos/pos.md, pantallas 12 y
// 13; entrega C5): la encargada ve el saldo vigente, abre la nota y vuelve; una nota usada sale en
// «Usados» con la venta que pagó; el contador filtra las devoluciones por SKU y ve las de falla;
// el gerente las ve en el celular sin abrir la nota (no tiene `comprobantes.ver`). La vendedora
// no entra. Que la encargada no vea otra tienda y el vencimiento lo cubren las de integración.
import {
  buscarVentaParaDevolver,
  cerrarConexion,
  registrarDevolucion,
  registrarVenta,
} from "@aspire/core";
import { expect, test, type Page } from "@playwright/test";
import { actorDe, cajaConTurnoYToken, ingresarComo, menu, productoParaVender } from "./ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

/** Vende una unidad a `precio` en la caja del `token` y la encargada la devuelve. */
async function devolucionDePrueba(
  token: string,
  datos: { precio: string; motivo: "cambio" | "falla" },
) {
  const { nombre, skus } = await productoParaVender({
    tallas: ["M"],
    precio: datos.precio,
    stock: 2,
  });
  const m = skus.M;
  if (!m) throw new Error("Falta el SKU M.");
  const vendida = await registrarVenta(
    await actorDe("vendedora"),
    token,
    {
      clienteId: null,
      tipoComprobante: "03",
      vendedoraId: null,
      lineas: [{ skuId: m.skuId, cantidad: 1 }],
      pagos: [{ medio: "efectivo", monto: datos.precio }],
    },
    null,
  );
  const encargada = await actorDe("encargada");
  const venta = await buscarVentaParaDevolver(encargada, {
    serie: vendida.serie,
    correlativo: vendida.correlativo,
  });
  const linea = venta.lineas[0];
  if (!linea) throw new Error("La venta no tiene líneas.");
  const nota = await registrarDevolucion(
    encargada,
    token,
    {
      ventaId: venta.ventaId,
      lineas: [{ ventaLineaId: linea.ventaLineaId, cantidad: 1 }],
      motivo: datos.motivo,
      condicionesConfirmadas: datos.motivo === "cambio",
      ...(datos.motivo === "falla" ? { reembolso: { medio: "efectivo" as const } } : {}),
    },
    null,
  );
  return {
    nombre,
    codigoSku: m.codigoSku,
    venta: `${vendida.serie}-${String(vendida.correlativo)}`,
    notaCreditoId: nota.notaCreditoId,
    nota: `${nota.serie}-${String(nota.correlativo)}`,
  };
}

const notaEnLista = (page: Page, id: string) => page.locator(`[data-nota-id="${id}"]`);

test("la encargada ve el saldo vigente, abre la nota y vuelve a la lista", async ({ page }) => {
  const { token } = await cajaConTurnoYToken(page);
  const d = await devolucionDePrueba(token, { precio: "45.90", motivo: "cambio" });
  await ingresarComo(page, "encargada");
  await page.goto("/");
  await (await menu(page)).getByRole("link", { name: "Saldos de notas" }).click();
  await expect(page).toHaveURL(/\/ventas\/saldos-notas/);
  await expect(page.getByTestId("estado-vigente")).toHaveAttribute("aria-current", "page");

  const nota = notaEnLista(page, d.notaCreditoId);
  await expect(nota).toContainText(`Nota ${d.nota}`);
  await expect(nota).toContainText(d.venta);
  await expect(nota.getByTestId("saldo-total")).toHaveText("S/ 45.90");
  await expect(nota.getByTestId("vence")).toBeVisible();

  await nota.getByTestId("ver-nota").click();
  await expect(page.getByTestId("nota-registrada")).toContainText(d.nota);
  // Desde el reporte no se ofrece usar el saldo: se vuelve a la lista.
  await expect(page.getByTestId("usar-saldo")).toHaveCount(0);
  await expect(page.getByTestId("volver-reporte")).toBeFocused();
  await page.getByTestId("volver-reporte").click();
  await expect(page).toHaveURL(/\/ventas\/saldos-notas/);
  await expect(notaEnLista(page, d.notaCreditoId)).toBeVisible();
});

test("una nota usada sale en «Usados» con la venta que pagó", async ({ page }) => {
  const { token } = await cajaConTurnoYToken(page);
  const d = await devolucionDePrueba(token, { precio: "30.00", motivo: "cambio" });
  const { skus } = await productoParaVender({ tallas: ["L"], precio: "30.00", stock: 1 });
  const l = skus.L;
  if (!l) throw new Error("Falta el SKU L.");
  const pagada = await registrarVenta(
    await actorDe("vendedora"),
    token,
    {
      clienteId: null,
      tipoComprobante: "03",
      vendedoraId: null,
      lineas: [{ skuId: l.skuId, cantidad: 1 }],
      pagos: [{ medio: "nota_credito", monto: "30.00", notaCreditoId: d.notaCreditoId }],
    },
    null,
  );
  await ingresarComo(page, "encargada");
  await page.goto("/ventas/saldos-notas");
  await expect(notaEnLista(page, d.notaCreditoId)).toHaveCount(0);
  await page.getByTestId("estado-usada").click();
  await expect(page.getByTestId("estado-usada")).toHaveAttribute("aria-current", "page");
  await expect(notaEnLista(page, d.notaCreditoId).getByTestId("usada-en")).toContainText(
    `${pagada.serie}-${String(pagada.correlativo)}`,
  );
});

test("el contador filtra las devoluciones por SKU y ve las de falla", async ({ page }) => {
  const { token } = await cajaConTurnoYToken(page);
  const falla = await devolucionDePrueba(token, { precio: "52.00", motivo: "falla" });
  await ingresarComo(page, "contador");
  await page.goto("/");
  await (await menu(page)).getByRole("link", { name: "Devoluciones" }).click();
  await expect(page).toHaveURL(/\/ventas\/devoluciones/);

  await page.getByRole("textbox", { name: "SKU o producto" }).fill(falla.codigoSku);
  await page.getByRole("button", { name: "Buscar" }).click();
  const filas = page.getByTestId("devolucion-linea");
  await expect(filas).toHaveCount(1);
  await expect(filas.first()).toContainText(falla.codigoSku);
  await expect(filas.first()).toContainText("Falla · reembolso");
  await expect(filas.first()).toContainText("S/ 52.00");
  await expect(page.getByTestId("total-devoluciones")).toHaveText("1");
  await expect(page.getByTestId("total-falla")).toHaveText("1 (1 prenda)");

  await page.getByRole("combobox", { name: "Motivo" }).selectOption("cambio");
  await page.getByRole("button", { name: "Buscar" }).click();
  await expect(page.getByTestId("sin-devoluciones")).toBeVisible();
});

test.describe("en el celular", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("el gerente ve las devoluciones sin abrir la nota", async ({ page }) => {
    const { token } = await cajaConTurnoYToken(page);
    const d = await devolucionDePrueba(token, { precio: "39.90", motivo: "cambio" });
    await ingresarComo(page, "gerente");
    await page.goto(`/ventas/devoluciones?sku=${encodeURIComponent(d.codigoSku)}`);
    const fila = page.getByTestId("devolucion-linea");
    await expect(fila).toHaveCount(1);
    await expect(fila).toContainText(d.nota);
    await expect(fila.getByTestId("ver-nota")).toHaveCount(0);
    // La tabla se desliza dentro de su caja: la página no se desborda.
    const desborda = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(desborda).toBe(false);
  });
});

test("la vendedora no tiene los reportes ni entra por URL", async ({ page }) => {
  await ingresarComo(page, "vendedora");
  await page.goto("/");
  await expect((await menu(page)).getByRole("link", { name: "Saldos de notas" })).toHaveCount(0);
  await expect((await menu(page)).getByRole("link", { name: "Devoluciones" })).toHaveCount(0);
  for (const ruta of ["/ventas/saldos-notas", "/ventas/devoluciones"]) {
    await page.goto(ruta);
    await expect(page.getByTestId("sin-permiso")).toBeVisible();
  }
});
