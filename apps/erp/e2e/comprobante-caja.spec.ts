// El comprobante en la caja (docs/modulos/facturacion.md, sección 8, entrega E1): el cobro con
// correo emite al momento contra el doble de Nubefact (las e2e fuerzan NUBEFACT_MODO=falso); una
// venta que no pasó por la caja sale «en proceso» y, emitida después, aparece aceptada en «Ventas
// del turno» y su ticket se reimprime con QR.
import { cerrarConexion, procesarComprobante, registrarVenta } from "@aspire/core";
import { crearProveedorFalso } from "@aspire/sunat/falso";
import { expect, test } from "@playwright/test";
import {
  actorDe,
  cajaConTurno,
  cajaConTurnoYToken,
  esperarTicketDe80mm,
  ingresarComo,
  productoParaVender,
} from "./ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

test("cobro con correo: la cliente acepta y el ticket sale aceptado con QR", async ({ page }) => {
  const { skus } = await productoParaVender({ tallas: ["M"], precio: "45.00", stock: 3 });
  const m = skus.M;
  if (!m) throw new Error("Falta el SKU M.");
  await cajaConTurno(page);
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  await ingresarComo(page, "vendedora");
  await page.goto("/caja/vender");
  const lector = page.getByTestId("lector");
  await expect(lector).toBeFocused();
  await lector.fill(m.codigoBarras);
  await lector.press("Enter");
  await expect(page.getByTestId("total-venta")).toHaveText("S/ 45.00");

  await page.keyboard.press("F4");
  const cobro = page.getByTestId("cobro");
  await cobro.getByLabel("Recibido (S/)").fill("50");
  await cobro.getByRole("button", { name: "Enviar al correo" }).click();
  const correo = cobro.getByTestId("cobro-correo");
  await correo.getByLabel("Correo de la cliente").fill("ana.quispe@correo");
  await expect(correo.getByTestId("correo-problema")).toHaveText("Revisa el correo.");
  await correo.getByLabel("Correo de la cliente").fill("ana.quispe@correo.pe");
  await expect(correo.getByTestId("correo-problema")).toContainText("acepta recibir");
  await expect(cobro.getByRole("button", { name: "Confirmar cobro" })).toBeDisabled();
  await correo.getByLabel("La cliente acepta recibir su comprobante en este correo.").check();
  await cobro.getByRole("button", { name: "Confirmar cobro" }).click();

  await expect(page).toHaveURL(/\/hojas\/ticket\/[0-9a-f-]+\?imprimir=1$/);
  const ticket = page.getByTestId("ticket");
  await esperarTicketDe80mm(page);
  await expect(ticket.getByTestId("ticket-qr").locator("svg")).toBeVisible();
  await expect(ticket).toContainText("Enviado a a***@correo.pe");
  // El correo completo nunca va impreso.
  await expect(ticket).not.toContainText("ana.quispe");
  await expect(page.getByTestId("aviso-en-proceso")).toHaveCount(0);
});

test("una venta en proceso se ve en Ventas del turno y, ya aceptada, se reimprime con QR", async ({
  page,
}) => {
  const { token } = await cajaConTurnoYToken(page);
  const { skus } = await productoParaVender({ tallas: ["M"], precio: "29.90", stock: 2 });
  const m = skus.M;
  if (!m) throw new Error("Falta el SKU M.");
  // Registrada con `core`, sin pasar por la caja: nadie la envió a Nubefact todavía.
  const vendida = await registrarVenta(
    await actorDe("vendedora"),
    token,
    {
      clienteId: null,
      tipoComprobante: "03",
      vendedoraId: null,
      lineas: [{ skuId: m.skuId, cantidad: 1 }],
      pagos: [{ medio: "efectivo", monto: "29.90" }],
    },
    null,
  );
  const numero = `${vendida.serie}-${String(vendida.correlativo)}`;

  await ingresarComo(page, "vendedora");
  await page.goto("/caja/ventas");
  const fila = page.locator(`[data-comprobante="${numero}"]`);
  await expect(fila.getByTestId("estado-comprobante")).toHaveText("En proceso");

  await fila.getByRole("link", { name: "Ticket" }).click();
  await expect(page.getByTestId("ticket-numero")).toHaveText(numero);
  await expect(page.getByTestId("ticket-en-proceso")).toContainText("COMPROBANTE EN PROCESO");
  await expect(page.getByTestId("ticket-qr")).toHaveCount(0);
  await page.goBack();

  // El worker la emite (aquí, con el doble de Nubefact) y la caja actualiza la lista.
  await procesarComprobante(vendida.comprobanteId, {
    proveedor: crearProveedorFalso().proveedor,
    origen: "worker",
  });
  await page.getByTestId("actualizar-ventas").click();
  await expect(fila.getByTestId("estado-comprobante")).toHaveText("Aceptado");
  await fila.getByRole("link", { name: "Ticket" }).click();
  await expect(page.getByTestId("ticket-qr").locator("svg")).toBeVisible();
  await expect(page.getByTestId("ticket-en-proceso")).toHaveCount(0);
});
