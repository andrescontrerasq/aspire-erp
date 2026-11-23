// Ventas del turno (docs/modulos/pos.md, secciones 6, 8 y 12, pantalla 5; entrega C3a): ticket de
// nuevo, corregir el medio de pago y anular, las dos con el PIN de otra persona.
import { cerrarConexion, registrarVenta } from "@aspire/core";
import { expect, test } from "@playwright/test";
import {
  actorDe,
  cajaConTurnoYToken,
  esperarTicketDe80mm,
  ingresarComo,
  productoParaVender,
} from "./ayudas";
import { pinDe } from "./preparar";

test.afterAll(async () => {
  await cerrarConexion();
});

test("la vendedora corrige un pago y anula una venta con el PIN de la encargada", async ({
  page,
}) => {
  const { token } = await cajaConTurnoYToken(page);
  const { skus } = await productoParaVender({ tallas: ["M"], precio: "39.90", stock: 5 });
  const m = skus.M;
  if (!m) throw new Error("Falta el SKU M.");
  const vendedora = await actorDe("vendedora");
  const vender = (pago: Parameters<typeof registrarVenta>[2]["pagos"]) =>
    registrarVenta(
      vendedora,
      token,
      {
        clienteId: null,
        tipoComprobante: "03",
        vendedoraId: null,
        lineas: [{ skuId: m.skuId, cantidad: 1 }],
        pagos: pago,
      },
      null,
    );
  const enEfectivo = await vender([{ medio: "efectivo", monto: "50" }]);
  const conYape = await vender([{ medio: "yape", monto: "39.90", numeroOperacion: "556677" }]);
  const numero = (v: typeof enEfectivo) => `${v.serie}-${String(v.correlativo)}`;

  await ingresarComo(page, "vendedora");
  await page.goto("/caja");
  await page.getByRole("link", { name: "Ventas del turno" }).click();
  const filas = page.getByTestId("venta-turno");
  await expect(filas).toHaveCount(2);
  // La más reciente primero.
  await expect(filas.first()).toHaveAttribute("data-comprobante", numero(conYape));
  const filaYape = page.locator(`[data-comprobante="${numero(conYape)}"]`);
  const filaEfectivo = page.locator(`[data-comprobante="${numero(enEfectivo)}"]`);
  await expect(filaYape.getByTestId("venta-pagos")).toHaveText("Yape S/ 39.90");

  // Corregir: se marcó Yape y pagó en efectivo.
  await filaYape.getByRole("button", { name: "Corregir pago" }).click();
  const corregir = page.getByTestId("dialogo-corregir");
  await corregir.getByLabel("Se pagó con").selectOption("efectivo");
  await corregir.getByLabel("Motivo").fill("Se marcó Yape y pagó en efectivo");
  await corregir.getByLabel("Aprueba").selectOption({ label: "E2E aprobadora (encargada)" });
  await corregir.getByLabel("PIN").fill("000000");
  await corregir.getByRole("button", { name: "Corregir pago" }).click();
  await expect(corregir.getByTestId("error-pin")).toHaveText("El PIN no es correcto.");
  await expect(corregir.getByLabel("PIN")).toHaveValue("");
  await corregir.getByLabel("PIN").fill(pinDe());
  await corregir.getByRole("button", { name: "Corregir pago" }).click();
  await expect(page.getByTestId("aviso-ventas")).toContainText("corregido a Efectivo");
  await expect(filaYape.getByTestId("venta-pagos")).toHaveText("Efectivo S/ 39.90 (corregido)");

  // Anular la de efectivo.
  await filaEfectivo.getByRole("button", { name: "Anular" }).click();
  const anular = page.getByTestId("dialogo-anular");
  await expect(anular.getByRole("button", { name: "Anular venta" })).toBeDisabled();
  await anular.getByLabel("Motivo").fill("Se cobró otro modelo");
  await anular.getByLabel("Aprueba").selectOption({ label: "E2E aprobadora (encargada)" });
  await anular.getByLabel("PIN").fill(pinDe());
  await anular.getByRole("button", { name: "Anular venta" }).click();
  await expect(page.getByTestId("aviso-ventas")).toContainText(
    `Venta ${numero(enEfectivo)} anulada`,
  );
  await expect(filaEfectivo).toContainText("Anulada");
  await expect(filaEfectivo.getByRole("button", { name: "Anular" })).toHaveCount(0);
  await expect(filaEfectivo.getByRole("button", { name: "Corregir pago" })).toHaveCount(0);

  // El ticket de nuevo dice que está anulada, lleva su código de barras y vuelve a la lista.
  await filaEfectivo.getByRole("link", { name: "Ticket" }).click();
  await expect(page.getByTestId("ticket-numero")).toHaveText(numero(enEfectivo));
  await expect(page.getByTestId("ticket")).toContainText("VENTA ANULADA");
  await esperarTicketDe80mm(page);
  await expect(page.getByTestId("ticket-codigo").locator("svg")).toBeVisible();
  const volver = page.getByTestId("volver-ventas-turno");
  await expect(volver).toBeFocused();
  await volver.click();
  await expect(page.getByTestId("ventas-del-turno")).toBeVisible();
});
