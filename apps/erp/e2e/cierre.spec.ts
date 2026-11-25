// Cierre del turno con arqueo ciego (docs/modulos/pos.md, secciones 10 y 12; entrega C4a): la
// encargada cuenta sin ver lo esperado, anota la diferencia, ve el arqueo, imprime el reporte y
// «Terminar» cierra la sesión. La vendedora no cierra ni ve el reporte, ni por URL.
import { cerrarConexion, cerrarTurno, registrarVenta } from "@aspire/core";
import { expect, test, type Page } from "@playwright/test";
import { actorDe, cajaConTurnoYToken, ingresarComo, productoParaVender } from "./ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

async function sinImprimir(page: Page) {
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
}

/** Una venta en efectivo y una por Yape de S/ 59.90 en la caja del token. */
async function dosVentas(token: string) {
  const { skus } = await productoParaVender({ tallas: ["M"], precio: "59.90", stock: 5 });
  const m = skus.M;
  if (!m) throw new Error("Falta el SKU M.");
  const vendedora = await actorDe("vendedora");
  const venta = (pago: { medio: "efectivo" | "yape"; monto: string; numeroOperacion?: string }) =>
    registrarVenta(
      vendedora,
      token,
      {
        clienteId: null,
        tipoComprobante: "03",
        vendedoraId: null,
        lineas: [{ skuId: m.skuId, cantidad: 1 }],
        pagos: [pago],
      },
      null,
    );
  await venta({ medio: "efectivo", monto: "59.90" });
  await venta({ medio: "yape", monto: "59.90", numeroOperacion: "556677" });
}

test("cierre con arqueo ciego y una diferencia en efectivo", async ({ page }) => {
  const { token } = await cajaConTurnoYToken(page);
  await dosVentas(token);
  await sinImprimir(page);
  await ingresarComo(page, "encargada");
  await page.goto("/caja");
  await page.getByRole("link", { name: "Cerrar turno" }).click();

  // Ciego: lo esperado (100 + 59.90 = 159.90) no está en la página.
  const formulario = page.getByTestId("form-cierre");
  await expect(formulario).toBeVisible();
  await expect(page.getByTestId("contado-efectivo")).toBeFocused();
  await expect(page.locator("main")).not.toContainText("159.90");

  await page.getByTestId("contado-efectivo").fill("150.00");
  await page.getByTestId("contado-yape").fill("59.90");
  await page.getByTestId("cerrar-turno").click();
  // Dice el medio, sin el monto ni si falta o sobra.
  await expect(page.getByTestId("error-cierre")).toHaveText(
    "Hay una diferencia en Efectivo: cuenta de nuevo o anota qué pasó.",
  );
  await expect(page.getByTestId("observacion-cierre")).toBeFocused();
  await expect(page.locator("main")).not.toContainText("159.90");

  await page.getByTestId("observacion-cierre").fill("Faltan billetes, se revisa con la vendedora");
  await page.getByTestId("cerrar-turno").click();

  await expect(page.getByTestId("cierre-hecho")).toContainText("Turno cerrado con diferencias");
  await expect(page.getByTestId("diferencia-efectivo")).toHaveText("-S/ 9.90 (falta)");
  await expect(page.getByTestId("diferencia-yape")).toHaveText("—");
  await expect(page.getByTestId("fondo-queda")).toHaveText("S/ 100.00");
  await expect(page.getByTestId("retiro-boveda")).toHaveText("S/ 50.00");
  // La cabecera ya no dice «Turno abierto», sin refrescar la página.
  await expect(page.getByTestId("caja-actual")).toContainText("Turno cerrado");

  // Reporte de cierre de 80 mm.
  await page.getByTestId("imprimir-cierre").click();
  const reporte = page.getByTestId("reporte-cierre");
  await expect(reporte).toBeVisible();
  const ancho = await reporte.evaluate((e) => e.getBoundingClientRect().width);
  expect(ancho).toBeGreaterThan(290);
  expect(ancho).toBeLessThan(310);
  await expect(page.getByTestId("cierre-ventas")).toContainText("2 venta(s)");
  await expect(page.getByTestId("cierre-ventas")).toContainText("S/ 119.80");
  await expect(page.getByTestId("cierre-arqueo-efectivo")).toContainText("S/ 159.90");
  await expect(page.getByTestId("cierre-arqueo-efectivo")).toContainText("-S/ 9.90");
  await expect(page.getByTestId("cierre-observacion")).toContainText("Faltan billetes");
  await expect(page.getByTestId("cierre-retiro")).toContainText("S/ 50.00");

  // «Terminar» cierra la sesión.
  await expect(page.getByTestId("terminar")).toBeFocused();
  await page.getByTestId("terminar").click();
  await expect(page).toHaveURL(/\/ingresar/);

  // La caja quedó cerrada.
  await ingresarComo(page, "vendedora");
  await page.goto("/caja");
  await expect(page.getByTestId("caja-cerrada")).toBeVisible();
});

test("la vendedora no cierra ni ve el reporte, ni por URL", async ({ page }) => {
  const { token } = await cajaConTurnoYToken(page);
  await ingresarComo(page, "vendedora");
  await page.goto("/caja");
  await expect(page.getByRole("link", { name: "Vender" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Cerrar turno" })).toHaveCount(0);
  await page.goto("/caja/cerrar");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();

  const { turnoId } = await cerrarTurno(
    await actorDe("encargada"),
    token,
    { contado: { efectivo: "100", yape: "", plin: "", tarjeta: "", transferencia: "" } },
    null,
  );
  await page.goto(`/hojas/cierre/${turnoId}`);
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
  await expect(page.getByTestId("reporte-cierre")).toHaveCount(0);
});
