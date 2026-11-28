// «Comprobantes» (docs/modulos/facturacion.md, sección 8, entrega E2): un comprobante detenido sale
// arriba, el detalle muestra sus intentos y el contador lo reintenta (contra el doble de Nubefact:
// las e2e fuerzan NUBEFACT_MODO=falso). La encargada lo ve sin «Reintentar»; la vendedora no entra.
import { cerrarConexion, procesarComprobante, registrarVenta } from "@aspire/core";
import { crearProveedorFalso } from "@aspire/sunat/falso";
import { expect, test } from "@playwright/test";
import { actorDe, cajaConTurnoYToken, ingresarComo, productoParaVender } from "./ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

test("el contador reintenta un comprobante detenido y la encargada solo lo ve", async ({
  page,
}) => {
  const { token } = await cajaConTurnoYToken(page);
  const { skus } = await productoParaVender({ tallas: ["M"], precio: "35.00", stock: 2 });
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
      pagos: [{ medio: "efectivo", monto: "35" }],
    },
    null,
  );
  const numero = `${vendida.serie}-${String(vendida.correlativo)}`;
  // El worker lo intentó y Nubefact contestó «formato» (20): queda detenido para corregir.
  const falso = crearProveedorFalso();
  falso.fallarProximas({ tipo: "nubefact", codigo: 20 });
  await procesarComprobante(vendida.comprobanteId, {
    proveedor: falso.proveedor,
    origen: "worker",
  });

  // La encargada de la tienda: lo ve detenido, sin «Reintentar».
  await ingresarComo(page, "encargada");
  await page.goto(`/ventas/comprobantes?estado=por_revisar&numero=${numero}`);
  const fila = page.locator(`[data-comprobante="${numero}"]`);
  await expect(fila.getByTestId("detenido")).toBeVisible();
  await expect(fila).toContainText("Defecto del documento");
  await fila.getByRole("link", { name: numero }).click();
  await expect(page.getByTestId("aviso-detenido")).toBeVisible();
  await expect(page.getByTestId("intento")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Reintentar" })).toHaveCount(0);

  // El contador lo reintenta.
  await ingresarComo(page, "contador");
  await page.goto(`/ventas/comprobantes?numero=${numero}`);
  await page.locator(`[data-comprobante="${numero}"]`).getByRole("link", { name: numero }).click();
  await page.getByRole("button", { name: "Reintentar" }).click();
  await expect(page.getByText("Se detuvo por: Defecto del documento")).toBeVisible();
  await page.getByRole("button", { name: "Sí, reintentar" }).click();
  await expect(page.getByTestId("reintento-ok")).toHaveText("SUNAT lo aceptó.");
  await expect(page.getByTestId("estado-comprobante")).toHaveText("Aceptado");
  await expect(page.getByTestId("aviso-detenido")).toHaveCount(0);
  await expect(page.getByTestId("intento")).toHaveCount(2);
  await expect(page.getByTestId("intento").first()).toContainText("Manual");
  await expect(page.getByTestId("intento").first()).toContainText("E2E contador");
  await expect(page.getByRole("button", { name: "Reintentar" })).toHaveCount(0);

  // El ticket se abre desde aquí y vuelve a la lista.
  await page.getByRole("link", { name: "Ver ticket" }).click();
  await expect(page.getByTestId("ticket-qr").locator("svg")).toBeVisible();
  await page.getByTestId("volver-comprobantes").click();
  await expect(page.getByRole("heading", { name: "Comprobantes" })).toBeVisible();
});

test("la vendedora no ve Comprobantes en el menú ni entra por la URL", async ({ page }) => {
  await ingresarComo(page, "vendedora");
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Comprobantes" })).toHaveCount(0);
  await page.goto("/ventas/comprobantes");
  await expect(page.getByRole("heading", { name: "Comprobantes" })).toHaveCount(0);
});
