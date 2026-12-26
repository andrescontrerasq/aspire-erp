// «Turnos» en el ERP (docs/modulos/pos.md, pantalla 9 y punto 49; entrega C4b): la encargada ve
// los turnos de su tienda con sus diferencias y vuelve a abrir el reporte de cierre; el gerente,
// en el celular, los de todas las tiendas. La vendedora no entra, ni por URL. Que la encargada no
// vea otra tienda lo cubren las pruebas de integración (las e2e solo tienen usuarios en TDA1).
import { cerrarConexion, cerrarTurno, registrarVenta } from "@aspire/core";
import { expect, test } from "@playwright/test";
import { actorDe, cajaConTurnoYToken, ingresarComo, menu, productoParaVender } from "./ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

/** Un turno de TDA1 con una venta en efectivo de S/ 59.90, cerrado con S/ 150.00 contados. */
async function turnoCerradoConDiferencia(page: Parameters<typeof cajaConTurnoYToken>[0]) {
  const { nombre, token } = await cajaConTurnoYToken(page);
  const { skus } = await productoParaVender({ tallas: ["M"], precio: "59.90", stock: 3 });
  const m = skus.M;
  if (!m) throw new Error("Falta el SKU M.");
  await registrarVenta(
    await actorDe("vendedora"),
    token,
    {
      clienteId: null,
      tipoComprobante: "03",
      vendedoraId: null,
      lineas: [{ skuId: m.skuId, cantidad: 1 }],
      pagos: [{ medio: "efectivo", monto: "59.90" }],
    },
    null,
  );
  const { turnoId } = await cerrarTurno(
    await actorDe("encargada"),
    token,
    {
      contado: { efectivo: "150.00", yape: "", plin: "", tarjeta: "", transferencia: "" },
      observacion: "Faltan billetes",
    },
    null,
  );
  return { nombre, turnoId };
}

test("la encargada ve el turno con su diferencia y abre el reporte de cierre", async ({ page }) => {
  const { nombre, turnoId } = await turnoCerradoConDiferencia(page);
  await ingresarComo(page, "encargada");
  await page.goto("/");
  await (await menu(page)).getByRole("link", { name: "Turnos" }).click();
  await expect(page).toHaveURL(/\/ventas\/turnos/);

  const turno = page.locator(`[data-turno-id="${turnoId}"]`);
  await expect(turno).toContainText(nombre);
  await expect(turno).toContainText("Con diferencias");
  await expect(turno.getByTestId("turno-ventas")).toHaveText("1 · S/ 59.90");
  await expect(turno.getByTestId("turno-diferencias")).toContainText("Efectivo: faltó");
  await expect(turno.getByTestId("turno-diferencias")).toContainText("-S/ 9.90");
  await expect(turno).toContainText("Observación: Faltan billetes");
  // Sin la tienda en cada fila ni el selector: la encargada solo tiene la suya.
  await expect(page.getByRole("combobox", { name: "Tienda", exact: true })).toHaveCount(0);

  await turno.getByTestId("ver-reporte").click();
  await expect(page.getByTestId("reporte-cierre")).toBeVisible();
  await expect(page.getByTestId("cierre-arqueo-efectivo")).toContainText("-S/ 9.90");
  // Desde «Turnos» no se cierra la sesión: se vuelve a la lista.
  await expect(page.getByTestId("terminar")).toHaveCount(0);
  await expect(page.getByTestId("volver-turnos")).toBeFocused();
  await page.getByTestId("volver-turnos").click();
  await expect(page).toHaveURL(/\/ventas\/turnos/);
  await expect(page.locator(`[data-turno-id="${turnoId}"]`)).toBeVisible();
});

test("un turno abierto sale como «Abierto», sin ventas ni reporte", async ({ page }) => {
  const { nombre } = await cajaConTurnoYToken(page);
  await ingresarComo(page, "encargada");
  await page.goto("/ventas/turnos");
  const turno = page.getByTestId("turno").filter({ hasText: nombre });
  await expect(turno).toContainText("Abierto");
  await expect(turno.getByTestId("turno-ventas")).toHaveCount(0);
  await expect(turno.getByTestId("ver-reporte")).toHaveCount(0);
});

test.describe("en el celular", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("el gerente ve los turnos de todas las tiendas", async ({ page }) => {
    const { turnoId } = await turnoCerradoConDiferencia(page);
    await ingresarComo(page, "gerente");
    await page.goto("/ventas/turnos");
    await expect(page.getByRole("combobox", { name: "Tienda", exact: true })).toHaveValue("");
    const turno = page.locator(`[data-turno-id="${turnoId}"]`);
    await expect(turno).toContainText("Con diferencias");
    // Sin desborde horizontal.
    const desborda = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(desborda).toBe(false);
  });
});

test("la vendedora no tiene «Turnos» ni entra por URL", async ({ page }) => {
  const { turnoId } = await turnoCerradoConDiferencia(page);
  await ingresarComo(page, "vendedora");
  await page.goto("/");
  await expect((await menu(page)).getByRole("link", { name: "Turnos" })).toHaveCount(0);
  await page.goto("/ventas/turnos");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
  await page.goto(`/hojas/cierre/${turnoId}?desde=turnos`);
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});
