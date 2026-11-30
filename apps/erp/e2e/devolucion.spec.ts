// Devolución con nota de crédito en la caja (docs/modulos/pos.md, secciones 9 y 12; entrega C3b):
// la vendedora la registra con el PIN de la encargada, la nota se imprime y su saldo paga una
// venta nueva (cambio de talla); la encargada reembolsa una falla; el lector reconoce la nota.
import { cerrarConexion, procesarComprobante, registrarVenta } from "@aspire/core";
import { crearProveedorFalso } from "@aspire/sunat/falso";
import { expect, test, type Page } from "@playwright/test";
import {
  actorDe,
  cajaConTurnoYToken,
  esperarTicketDe80mm,
  ingresarComo,
  notaDeCreditoDePrueba,
  productoParaVender,
} from "./ayudas";
import { pinDe } from "./preparar";

test.afterAll(async () => {
  await cerrarConexion();
});

async function sinImprimir(page: Page) {
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
}

async function escanear(page: Page, codigo: string) {
  const lector = page.getByTestId("lector");
  await expect(lector).toBeFocused();
  await lector.fill(codigo);
  await lector.press("Enter");
  await expect(lector).toHaveValue("");
}

/** Venta de una unidad de M y una de S (S/ 59.90 cada una) en la caja del token. */
async function ventaDeDosTallas(token: string) {
  const { skus } = await productoParaVender({ tallas: ["S", "M", "L"], precio: "59.90", stock: 5 });
  const { S: s, M: m, L: l } = skus;
  if (!s || !m || !l) throw new Error("Faltan las tallas.");
  const vendida = await registrarVenta(
    await actorDe("vendedora"),
    token,
    {
      clienteId: null,
      tipoComprobante: "03",
      vendedoraId: null,
      lineas: [
        { skuId: m.skuId, cantidad: 1 },
        { skuId: s.skuId, cantidad: 1 },
      ],
      pagos: [{ medio: "efectivo", monto: "119.80" }],
    },
    null,
  );
  return { numero: `${vendida.serie}-${String(vendida.correlativo)}`, l };
}

test("cambio de talla: la vendedora devuelve con el PIN de la encargada y paga la nueva con la nota", async ({
  page,
}) => {
  const { token } = await cajaConTurnoYToken(page);
  const { numero, l } = await ventaDeDosTallas(token);
  await sinImprimir(page);
  await ingresarComo(page, "vendedora");
  await page.goto("/caja");
  await page.getByRole("link", { name: "Devolución" }).click();

  // Se escanea el ticket (el lector escribe su número y Enter).
  const buscar = page.getByTestId("buscar-comprobante");
  await expect(buscar).toBeFocused();
  await buscar.fill("B999-987654");
  await buscar.press("Enter");
  await expect(page.getByTestId("error-buscar")).toHaveText(
    "No hay una venta con ese comprobante.",
  );
  await buscar.fill(numero);
  await buscar.press("Enter");

  // Empieza sin líneas marcadas.
  const lineas = page.getByTestId("linea-devolver");
  await expect(lineas).toHaveCount(2);
  await expect(page.getByTestId("nota-sin-lineas")).toBeVisible();
  const registrar = page.getByRole("button", { name: "Registrar devolución" });
  await expect(registrar).toBeDisabled();

  const lineaM = lineas.filter({ hasText: " M Azul" });
  await lineaM.getByRole("checkbox").check();
  await expect(page.getByTestId("monto-nota")).toHaveText("S/ 59.90");
  await expect(page.getByTestId("vista-nota")).toContainText("Vale hasta el");
  // Falta confirmar las condiciones y el PIN.
  await expect(registrar).toBeDisabled();
  await page.getByText("Revisé que la prenda está").click();
  await page.getByLabel("Aprueba").selectOption({ label: "E2E aprobadora (encargada)" });
  await page.getByLabel("PIN").fill("000000");
  await registrar.click();
  await expect(page.getByTestId("error-pin")).toHaveText("El PIN no es correcto.");
  await page.getByLabel("PIN").fill(pinDe());
  await registrar.click();

  // La nota impresa: referencia a la boleta, saldo y su código.
  await expect(page).toHaveURL(/\/hojas\/nota-credito\/[0-9a-f-]+\?imprimir=1$/);
  const nota = page.getByTestId("nota-credito");
  await expect(nota.getByTestId("nota-referencia")).toContainText(`Boleta ${numero}`);
  await expect(nota.getByTestId("nota-total")).toContainText("S/ 59.90");
  await expect(nota.getByTestId("nota-saldo")).toContainText("SALDO S/ 59.90");
  await expect(nota.getByTestId("nota-codigo").locator("svg")).toBeVisible();
  await expect(nota.getByTestId("nota-linea")).toHaveCount(1);
  const numeroNota = (await nota.getByTestId("nota-numero").textContent())?.trim() ?? "";
  expect(numeroNota).toMatch(/^B[A-Z0-9]{3}-\d+$/);
  const ancho = await nota.evaluate((e) => e.getBoundingClientRect().width);
  expect(ancho).toBeGreaterThan(290);
  expect(ancho).toBeLessThan(310);

  // Cambio de talla: la nueva (L) se paga con la nota.
  const usar = page.getByTestId("usar-saldo");
  await expect(usar).toBeFocused();
  await usar.click();
  await expect(page).toHaveURL(/\/caja\/vender$/);
  await expect(page.getByTestId("nota-credito-activa")).toContainText(numeroNota);
  await escanear(page, l.codigoBarras);
  await expect(page.getByTestId("total-venta")).toHaveText("S/ 59.90");
  await page.keyboard.press("F4");
  const cobro = page.getByTestId("cobro");
  await expect(cobro.getByTestId("pago-nota")).toContainText(numeroNota);
  await cobro.getByRole("button", { name: "Confirmar cobro" }).click();
  await expect(page).toHaveURL(/\/hojas\/ticket\/[0-9a-f-]+\?imprimir=1$/);
  await expect(page.getByTestId("ticket")).toContainText(`Nota de crédito ${numeroNota}`);
  await esperarTicketDe80mm(page);

  // La misma venta: la línea M ya se devolvió.
  await page.goto("/caja/devolucion");
  await page.getByTestId("buscar-comprobante").fill(numero);
  await page.getByTestId("buscar-comprobante").press("Enter");
  await expect(lineas.filter({ hasText: " M Azul" })).toContainText("Ya se devolvió todo.");
});

test("falla: la encargada devuelve el dinero en efectivo, sin PIN, y la nota no deja saldo", async ({
  page,
}) => {
  const { token } = await cajaConTurnoYToken(page);
  const { numero } = await ventaDeDosTallas(token);
  await sinImprimir(page);
  await ingresarComo(page, "encargada");
  await page.goto("/caja/devolucion");
  await page.getByTestId("buscar-comprobante").fill(numero.replace("-", " "));
  await page.getByTestId("buscar-comprobante").press("Enter");

  await page
    .getByTestId("linea-devolver")
    .filter({ hasText: " S Azul" })
    .getByRole("checkbox")
    .check();
  await page.getByText("Falla del producto").click();
  await expect(page.getByText("Revisé que la prenda está")).toHaveCount(0);
  await expect(page.getByLabel("PIN")).toHaveCount(0);
  await page.getByText("la devolución del dinero").click();
  await expect(page.getByLabel("Se devuelve con")).toHaveValue("efectivo");
  await expect(page.getByTestId("vista-nota")).toContainText("Se devuelve en efectivo");
  await page.getByRole("button", { name: "Registrar devolución" }).click();

  await expect(page).toHaveURL(/\/hojas\/nota-credito\/[0-9a-f-]+\?imprimir=1$/);
  await expect(page.getByTestId("nota-reembolso")).toContainText(
    "Se devolvió S/ 59.90 en efectivo",
  );
  await expect(page.getByTestId("nota-saldo")).toHaveCount(0);
  await expect(page.getByTestId("usar-saldo")).toHaveCount(0);
  // Todavía no se envió a SUNAT: sale sin valor tributario y sin QR.
  await expect(page.getByTestId("nota-sin-valor")).toBeVisible();
  await expect(page.getByTestId("nota-qr")).toHaveCount(0);

  // El worker la envía y SUNAT la acepta: al reimprimirla lleva su hash y su QR (E2b).
  const notaId = /\/hojas\/nota-credito\/([0-9a-f-]+)/.exec(page.url())?.[1];
  if (!notaId) throw new Error("Falta el id de la nota en la URL.");
  await procesarComprobante(notaId, {
    proveedor: crearProveedorFalso().proveedor,
    origen: "worker",
  });
  await page.goto(`/hojas/nota-credito/${notaId}?desde=devoluciones`);
  await expect(page.getByTestId("nota-qr").locator("svg")).toBeVisible();
  await expect(page.getByTestId("nota-hash")).toContainText("Hash:");
  await expect(page.getByTestId("nota-sin-valor")).toHaveCount(0);
});

test("el lector de la venta reconoce la nota de crédito impresa", async ({ page }) => {
  const { token } = await cajaConTurnoYToken(page);
  const nota = await notaDeCreditoDePrueba(token, "45.00");
  await ingresarComo(page, "vendedora");
  await page.goto("/caja/vender");
  await escanear(page, nota.numero);
  await expect(page.getByTestId("nota-credito-activa")).toContainText(nota.numero);
  await expect(page.getByTestId("nota")).toContainText(`Paga con la nota ${nota.numero}`);
});
