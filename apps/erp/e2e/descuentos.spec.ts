// Descuentos y aprobaciones en la caja, y «Por aprobar» del admin (docs/modulos/pos.md,
// secciones 5, 7 y 13; entrega C2b).
import { cerrarConexion } from "@aspire/core";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { cajaConTurno, ingresarComo, productoParaVender } from "./ayudas";
import { pinDe } from "./preparar";

test.afterAll(async () => {
  await cerrarConexion();
});

async function escanear(page: Page, codigo: string) {
  const lector = page.getByTestId("lector");
  await expect(lector).toBeFocused();
  await lector.fill(codigo);
  await lector.press("Enter");
  await expect(lector).toHaveValue("");
}

/** La vendedora con la caja abierta y la pantalla de venta lista. */
async function vendedoraEnCaja(page: Page) {
  await cajaConTurno(page);
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  await ingresarComo(page, "vendedora");
  await page.goto("/caja/vender");
  await expect(page.getByTestId("carrito-vacio")).toBeVisible();
}

/** F3 sobre la línea marcada: porcentaje y motivo. */
async function descontar(page: Page, porcentaje: string, motivo: string) {
  // F3 sin una línea marcada no abre nada: el escaneo devuelve el control al lector antes de
  // que la línea llegue al carrito, así que se espera a que esté marcada. (El atajo de la caja lee
  // el estado del último render: ya no se pierde un F3 que llega antes que el efecto.)
  await expect(page.locator('[data-testid^="linea-"][aria-selected="true"]')).toBeVisible();
  await page.keyboard.press("F3");
  const dialogo = page.getByTestId("dialogo-descuento");
  // El foco va directo al campo: se escribe sin tocar el mouse.
  const campo = dialogo.getByLabel("Descuento (%)");
  await expect(campo).toBeFocused();
  await campo.press("ControlOrMeta+a");
  await page.keyboard.type(porcentaje);
  await dialogo.getByLabel("Motivo").selectOption({ label: motivo });
  return dialogo;
}

async function cobrarEnEfectivo(page: Page, total: string) {
  await page.keyboard.press("F4");
  const cobro = page.getByTestId("cobro");
  await expect(cobro.getByTestId("cobro-total")).toHaveText(total);
  await cobro.getByRole("button", { name: "Exacto" }).click();
  await cobro.getByRole("button", { name: "Confirmar cobro" }).click();
  await expect(page).toHaveURL(/\/hojas\/ticket\/[0-9a-f-]+\?imprimir=1$/);
  await expect(page.getByTestId("ticket").getByTestId("ticket-total")).toContainText(total);
}

/** El admin, en otra sesión (su celular), abre «Por aprobar». */
async function adminEnPorAprobar(browser: Browser): Promise<Page> {
  const contexto = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
    locale: "es-PE",
    timezoneId: "America/Lima",
  });
  const admin = await contexto.newPage();
  await ingresarComo(admin, "admin");
  await admin.goto("/ventas/por-aprobar");
  return admin;
}

test("descuento dentro del tope sin aprobación; sobre el tope lo aprueba la encargada con su PIN", async ({
  page,
}) => {
  const { skus } = await productoParaVender({ tallas: ["M"], precio: "100.00", stock: 5 });
  const m = skus.M;
  if (!m) throw new Error("Falta el SKU M.");
  await vendedoraEnCaja(page);
  await escanear(page, m.codigoBarras);
  const linea = page.getByTestId(`linea-${m.codigoSku}`);

  // 5 %: el tope exacto de quien vende.
  let dialogo = await descontar(page, "5", "Cliente frecuente");
  await expect(dialogo.getByTestId("vista-total")).toHaveText("S/ 95.00");
  await expect(dialogo).toContainText("Dentro de tu tope");
  await dialogo.getByRole("button", { name: "Aplicar descuento" }).click();
  await expect(linea.getByTestId("total-linea")).toHaveText("S/ 95.00");
  await expect(linea.getByTestId("problema")).toHaveCount(0);

  // 10 %: necesita a una encargada.
  dialogo = await descontar(page, "10", "Cliente frecuente");
  await expect(dialogo.getByTestId("vista-total")).toHaveText("S/ 90.00");
  await expect(dialogo).toContainText("requiere aprobación de una encargada");
  await dialogo.getByRole("button", { name: "Aplicar descuento" }).click();
  await expect(linea.getByTestId("problema")).toHaveText(
    "El descuento requiere aprobación de una encargada",
  );
  await expect(page.getByRole("button", { name: "Cobrar (F4)" })).toBeDisabled();

  await page.getByTestId("pedir-aprobacion").click();
  const aprobacion = page.getByTestId("dialogo-aprobacion");
  await aprobacion.getByLabel("Aprueba").selectOption({ label: "E2E aprobadora (encargada)" });
  await aprobacion.getByLabel("PIN").fill(pinDe());
  await aprobacion.getByRole("button", { name: "Aprobar" }).click();
  await expect(linea.getByTestId("aprobada")).toBeVisible();
  await expect(page.getByTestId("nota")).toHaveText("Aprobado: ya se puede cobrar.");

  await cobrarEnEfectivo(page, "S/ 90.00");
});

test("el quinto PIN errado bloquea el PIN en esta caja, y bloqueado no acepta ni el correcto", async ({
  page,
  browser,
}) => {
  const { skus } = await productoParaVender({ tallas: ["L"], precio: "100.00", stock: 5 });
  const l = skus.L;
  if (!l) throw new Error("Falta el SKU L.");
  await vendedoraEnCaja(page);
  await escanear(page, l.codigoBarras);
  const dialogo = await descontar(page, "10", "Ajuste de precio");
  await dialogo.getByRole("button", { name: "Aplicar descuento" }).click();

  await page.getByTestId("pedir-aprobacion").click();
  const aprobacion = page.getByTestId("dialogo-aprobacion");
  await aprobacion.getByLabel("Aprueba").selectOption({ label: "E2E pinbloqueo (encargada)" });
  const pin = aprobacion.getByLabel("PIN");
  const error = aprobacion.getByTestId("error-aprobacion");
  for (let i = 0; i < 4; i++) {
    await pin.fill("000000");
    await aprobacion.getByRole("button", { name: "Aprobar" }).click();
    await expect(error).toHaveText("El PIN no es correcto.");
    await expect(pin).toHaveValue("");
  }
  await pin.fill("000000");
  await aprobacion.getByRole("button", { name: "Aprobar" }).click();
  await expect(error).toContainText("bloqueado en esta caja por 15 minutos");
  await pin.fill(pinDe());
  await aprobacion.getByRole("button", { name: "Aprobar" }).click();
  await expect(error).toContainText("bloqueado en esta caja por 15 minutos");
  await expect(page.getByTestId(`linea-${l.codigoSku}`).getByTestId("aprobada")).toHaveCount(0);

  // El bloqueo deja un aviso en el encabezado del admin (pos.md, sección 7, «Bloqueo del PIN por
  // caja»); al marcarlo como visto desaparece.
  const admin = await adminEnPorAprobar(browser);
  const aviso = admin.getByTestId("aviso-bloqueo-pin");
  await expect(
    aviso.getByTestId("bloqueo-pin").filter({ hasText: "5 PIN errados para E2E pinbloqueo" }),
  ).toContainText(", por ");
  await aviso.getByTestId("marcar-bloqueo-pin-visto").click();
  await expect(admin.getByTestId("aviso-bloqueo-pin")).toHaveCount(0);
  await admin.context().close();
});

test("venta bajo costo: la caja espera y el admin la aprueba desde «Por aprobar» en su celular", async ({
  page,
  browser,
}) => {
  // Costo S/ 20.00; a S/ 20.00 con IGV, el valor sin IGV (16.95) queda bajo costo.
  const { skus } = await productoParaVender({ tallas: ["S"], precio: "20.00", stock: 5 });
  const s = skus.S;
  if (!s) throw new Error("Falta el SKU S.");
  await vendedoraEnCaja(page);
  await escanear(page, s.codigoBarras);
  const linea = page.getByTestId(`linea-${s.codigoSku}`);
  await expect(linea.getByTestId("problema")).toHaveText("Requiere aprobación de admin");
  // Nadie ve el costo en el POS.
  await expect(page.locator('[data-pantalla="venta"]')).not.toContainText(/costo unit|margen/i);

  await page.getByTestId("pedir-aprobacion").click();
  await page
    .getByTestId("dialogo-aprobacion")
    .getByRole("button", { name: "Pedir al admin desde su celular" })
    .click();
  await expect(page.getByTestId("esperando-aprobacion")).toBeVisible();
  await expect(linea.getByTestId("problema")).toHaveText("Esperando aprobación de admin");

  const admin = await adminEnPorAprobar(browser);
  const tarjeta = admin
    .getByTestId("solicitud")
    .filter({ has: admin.getByTestId(`solicitud-${s.codigoSku}`) });
  await expect(tarjeta).toContainText("Bajo costo");
  await expect(tarjeta.getByTestId("margen")).toHaveText("-S/ 3.05");
  await tarjeta.getByRole("button", { name: "Aprobar" }).click();
  await expect(tarjeta).toContainText("Aprobada");
  await admin.context().close();

  // La caja se entera sola.
  await expect(linea.getByTestId("aprobada")).toBeVisible();
  await expect(page.getByTestId("esperando-aprobacion")).toHaveCount(0);
  await cobrarEnEfectivo(page, "S/ 20.00");

  // La vendedora no entra a «Por aprobar», ni por URL.
  await page.goto("/ventas/por-aprobar");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});

test("descuento sobre el total: se reparte y el admin lo aprueba desde «Por aprobar»", async ({
  page,
  browser,
}) => {
  const { skus } = await productoParaVender({ tallas: ["S", "M"], precio: "100.00", stock: 5 });
  const s = skus.S;
  const m = skus.M;
  if (!s || !m) throw new Error("Faltan los SKUs S y M.");
  await vendedoraEnCaja(page);
  await escanear(page, s.codigoBarras);
  await escanear(page, m.codigoBarras);
  await expect(page.getByTestId("total-venta")).toHaveText("S/ 200.00");

  // S/ 150 por las dos: 25 %, sobre el tope de la encargada.
  await page.keyboard.press("F6");
  const dialogo = page.getByTestId("dialogo-descuento-total");
  await dialogo.getByLabel("Total final (S/)").fill("150");
  await dialogo.getByLabel("Motivo").selectOption({ label: "Liquidación" });
  await expect(dialogo.getByTestId("vista-total")).toHaveText("S/ 150.00");
  await expect(dialogo).toContainText("requiere aprobación de admin");
  await dialogo.getByRole("button", { name: "Aplicar descuento" }).click();
  await expect(page.getByTestId("total-venta")).toHaveText("S/ 150.00");
  await expect(page.getByTestId(`linea-${s.codigoSku}`).getByTestId("total-linea")).toHaveText(
    "S/ 75.00",
  );

  await expect(page.getByTestId("pedir-aprobacion")).toHaveText("Pedir aprobación (2 líneas)");
  await page.getByTestId("pedir-aprobacion").click();
  await page
    .getByTestId("dialogo-aprobacion")
    .getByRole("button", { name: "Pedir al admin desde su celular" })
    .click();
  await expect(page.getByTestId("esperando-aprobacion")).toBeVisible();

  // Una sola tarjeta con las dos líneas, que se aprueba de una vez.
  const admin = await adminEnPorAprobar(browser);
  const tarjeta = admin
    .getByTestId("solicitud")
    .filter({ has: admin.getByTestId(`solicitud-${s.codigoSku}`) });
  await expect(tarjeta.getByTestId(`solicitud-${m.codigoSku}`)).toBeVisible();
  await expect(tarjeta).toContainText("S/ 150.00");
  await tarjeta.getByRole("button", { name: "Aprobar" }).click();
  await expect(tarjeta).toContainText("Aprobada");
  await admin.context().close();

  await expect(page.getByTestId("aprobada")).toHaveCount(2);
  await cobrarEnEfectivo(page, "S/ 150.00");
});
