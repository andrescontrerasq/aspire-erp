// Pantalla de venta y cobro con ticket (docs/modulos/pos.md, secciones 5, 6 y 12; entrega C2a).
import { cerrarConexion } from "@aspire/core";
import { expect, test, type Page } from "@playwright/test";
import { cajaConTurno, esperarTicketDe80mm, ingresarComo, productoParaVender } from "./ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

/** El diálogo de impresión no se abre en las pruebas: se cuenta cuántas veces se pidió. */
async function contarImpresiones(page: Page) {
  await page.addInitScript(() => {
    const w = window as typeof window & { impresiones?: number };
    w.impresiones = 0;
    w.print = () => {
      w.impresiones = (w.impresiones ?? 0) + 1;
    };
  });
}

async function escanear(page: Page, codigo: string) {
  const lector = page.getByTestId("lector");
  await expect(lector).toBeFocused();
  await lector.fill(codigo);
  await lector.press("Enter");
  await expect(lector).toHaveValue("");
}

test("la vendedora vende con el lector: escala por volumen, cobro mixto y ticket", async ({
  page,
}) => {
  const { skus } = await productoParaVender({
    tallas: ["S", "M"],
    precio: "59.90",
    escala6: "54.90",
    stock: 10,
  });
  const s = skus.S;
  const m = skus.M;
  if (!s || !m) throw new Error("Faltan los SKUs S y M.");
  await cajaConTurno(page);
  await contarImpresiones(page);
  await ingresarComo(page, "vendedora");
  await page.goto("/caja");
  await page.getByRole("link", { name: "Vender", exact: true }).click();
  await expect(page.getByTestId("carrito-vacio")).toBeVisible();

  // S: una unidad escaneada y luego 6 escritas → precio por volumen.
  await escanear(page, s.codigoBarras);
  const lineaS = page.getByTestId(`linea-${s.codigoSku}`);
  await expect(lineaS.getByTestId("total-linea")).toHaveText("S/ 59.90");
  await lineaS.getByRole("textbox").fill("6");
  await lineaS.getByRole("textbox").press("Enter");
  await expect(lineaS.getByTestId("escala")).toBeVisible();
  await expect(lineaS.getByTestId("total-linea")).toHaveText("S/ 329.40");

  // M: escanear dos veces suma en la misma línea.
  await escanear(page, m.codigoBarras);
  await escanear(page, m.codigoBarras);
  const lineaM = page.getByTestId(`linea-${m.codigoSku}`);
  await expect(lineaM.getByRole("textbox")).toHaveValue("2");
  await expect(lineaM.getByTestId("total-linea")).toHaveText("S/ 119.80");
  await expect(page.getByTestId("unidades")).toHaveText("8");
  await expect(page.getByTestId("total-venta")).toHaveText("S/ 449.20");

  // Cobro mixto: S/ 450 en efectivo y S/ 49.20 con Yape → vuelto S/ 50.00.
  await page.keyboard.press("F4");
  const cobro = page.getByTestId("cobro");
  await expect(cobro.getByTestId("cobro-total")).toHaveText("S/ 449.20");
  await cobro.getByLabel("Recibido (S/)").fill("400");
  await expect(cobro.getByTestId("cobro-problema")).toHaveText(
    "Faltan S/ 49.20 para completar el total.",
  );
  await cobro.getByRole("button", { name: "+ Otro medio" }).click();
  await expect(cobro.getByLabel("Monto (S/)")).toHaveValue("49.20");
  await expect(cobro.getByTestId("cobro-problema")).toContainText("número de operación");
  await cobro.getByLabel("N.º de operación").fill("778899");
  await cobro.getByLabel("Recibido (S/)").fill("450");
  await expect(cobro.getByTestId("vuelto")).toHaveText("S/ 50.00");
  await cobro.getByRole("button", { name: "Confirmar cobro" }).click();

  // Ticket: se imprime solo y deja el foco en «Nueva venta».
  await expect(page).toHaveURL(/\/hojas\/ticket\/[0-9a-f-]+\?imprimir=1$/);
  await expect(page.getByTestId("vuelto-pantalla")).toHaveText("Vuelto S/ 50.00");
  const ticket = page.getByTestId("ticket");
  await expect(ticket).toContainText("BOLETA DE VENTA ELECTRÓNICA");
  // El cobro emitió contra el doble de Nubefact (aceptado): QR, hash y la leyenda (facturacion.md, E1).
  await expect(ticket).not.toContainText("SIN VALOR TRIBUTARIO");
  await expect(ticket.getByTestId("ticket-qr").locator("svg")).toBeVisible();
  await expect(ticket.getByTestId("ticket-hash")).toContainText("Hash:");
  await expect(ticket).toContainText("Representación impresa de la BOLETA DE VENTA ELECTRÓNICA");
  await expect(ticket.getByTestId("ticket-en-proceso")).toHaveCount(0);
  await esperarTicketDe80mm(page);
  await expect(ticket.getByTestId("ticket-linea")).toHaveCount(2);
  await expect(ticket.getByTestId("ticket-total")).toContainText("S/ 449.20");
  await expect(ticket).toContainText("Yape (op. 778899)");
  await expect(ticket.getByTestId("ticket-vuelto")).toContainText("S/ 50.00");
  await expect(ticket.getByTestId("ticket-atendio")).toContainText("E2E vendedora");
  await expect(ticket).toContainText("Cambios y devoluciones");
  await expect
    .poll(() =>
      page.evaluate(() => (window as typeof window & { impresiones?: number }).impresiones),
    )
    .toBe(1);
  await expect(page.getByTestId("nueva-venta")).toBeFocused();

  await page.getByTestId("nueva-venta").click();
  await expect(page.getByTestId("carrito-vacio")).toBeVisible();
});

test("lo que no tiene stock no se cobra y el carrito sobrevive a una recarga", async ({ page }) => {
  const { skus } = await productoParaVender({ tallas: ["L"], precio: "39.90", stock: 2 });
  const l = skus.L;
  if (!l) throw new Error("Falta el SKU L.");
  await cajaConTurno(page);
  await ingresarComo(page, "vendedora");
  await page.goto("/caja/vender");

  // Por el código del SKU también va directo.
  await escanear(page, l.codigoSku);
  const linea = page.getByTestId(`linea-${l.codigoSku}`);
  await linea.getByRole("textbox").fill("3");
  await linea.getByRole("textbox").press("Enter");
  await expect(linea.getByTestId("problema")).toHaveText("Stock insuficiente: hay 2");
  await expect(page.getByRole("button", { name: "Cobrar (F4)" })).toBeDisabled();

  await page.reload();
  await expect(linea.getByRole("textbox")).toHaveValue("3");
  await expect(page.getByTestId("total-venta")).toHaveText("S/ 119.70");

  // Esc con el lector vacío quita la línea marcada.
  await expect(page.getByTestId("lector")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("carrito-vacio")).toBeVisible();
});

test("F4 apenas se escanea no se pierde: el cobro se abre cuando llega la cotización", async ({
  page,
}) => {
  const { skus } = await productoParaVender({ tallas: ["S"], precio: "45.90", stock: 3 });
  const s = skus.S;
  if (!s) throw new Error("Falta el SKU S.");
  await cajaConTurno(page);
  await ingresarComo(page, "vendedora");
  await page.goto("/caja/vender");

  // Como el lector: el código, Enter y F4 seguidos, sin esperar el total.
  const lector = page.getByTestId("lector");
  await expect(lector).toBeFocused();
  await lector.fill(s.codigoBarras);
  await lector.press("Enter");
  await page.keyboard.press("F4");
  await expect(page.getByTestId("cobro-total")).toHaveText("S/ 45.90");
});

test("desde un navegador sin vincular no se vende", async ({ page }) => {
  await ingresarComo(page, "vendedora");
  await page.goto("/caja/vender");
  await expect(page).toHaveURL(/\/caja$/);
  await expect(page.getByTestId("caja-sin-equipo")).toBeVisible();
});
