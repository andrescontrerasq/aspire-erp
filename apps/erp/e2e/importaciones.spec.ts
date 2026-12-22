import { cerrarConexion, crearProveedorExterior } from "@aspire/core";
import { expect, test, type Page } from "@playwright/test";
import { actorDe, ingresarComo, menu, prepararCompra, sufijo } from "./ayudas";

// docs/modulos/importaciones.md: expediente → DUA y gastos → liberación → recepción ciega →
// liquidación, y quién ve los costos (IM-38, IM-39). Los montos asumen los límites vigentes de
// S/ 1,000 y S/ 5,000 (los del seed): USD 1,000.00 al TC 3.760 son S/ 3,760.00, dos liberaciones.

test.afterAll(async () => {
  await cerrarConexion();
});

async function registrarGasto(
  page: Page,
  datos: {
    concepto: string;
    moneda: "USD" | "PEN";
    tipoCambio?: string;
    base: string;
    igv?: string;
    numero?: string;
    estimado?: boolean;
    reemplazaA?: string;
  },
) {
  // El desplegable queda abierto después de registrar un gasto.
  if (!(await page.locator("#gasto-concepto").isVisible())) {
    await page.getByText("Registrar un gasto", { exact: true }).click();
  }
  await page.locator("#gasto-concepto").selectOption(datos.concepto);
  await page.locator("#gasto-moneda").selectOption(datos.moneda);
  if (datos.tipoCambio) await page.locator("#gasto-tc").fill(datos.tipoCambio);
  await page.locator("#gasto-base").fill(datos.base);
  if (datos.estimado) {
    await page.getByLabel("Es un monto estimado").check();
  } else {
    await page.locator("#gasto-igv").fill(datos.igv ?? "0");
    if (datos.numero) await page.locator("#gasto-numero").fill(datos.numero);
  }
  if (datos.reemplazaA)
    await page.locator("#gasto-reemplaza").selectOption({ label: datos.reemplazaA });
  await page.getByRole("button", { name: "Registrar gasto", exact: true }).click();
  await expect(
    page.getByTestId("mensaje-ok").filter({ hasText: "Gasto registrado." }),
  ).toBeVisible();
}

test("importación de USD 1,000: se libera, se recibe a ciegas y la liquida el gerente; contador y encargada no ven costos", async ({
  page,
}) => {
  // Flujo largo (cinco personas): más de los 60 s por prueba (ADR 0009).
  test.slow();
  const { codigoSku } = await prepararCompra();
  const razonSocial = `Fábrica ${sufijo(5)} Ltd.`;
  await crearProveedorExterior(
    await actorDe("admin"),
    {
      razonSocial,
      pais: "CN",
      identificadorFiscal: null,
      contacto: null,
      telefono: null,
      email: null,
      direccion: null,
    },
    null,
  );

  // 1. Compras crea el expediente: 100 pelotas a USD 10.00 FOB.
  await ingresarComo(page, "compras");
  await (await menu(page)).getByRole("link", { name: "Importaciones", exact: true }).click();
  await page.getByRole("link", { name: "Nuevo expediente" }).click();
  await page.getByLabel("Proveedor del exterior").selectOption({ label: `${razonSocial} · CN` });
  await page.getByLabel("Almacén de destino").selectOption({ label: "TDA1 · Principal" });
  await page.getByRole("textbox", { name: "Agregar producto" }).fill(codigoSku);
  await page.getByRole("button", { name: "Buscar" }).click();
  await page.getByRole("button", { name: `Agregar ${codigoSku}` }).click();
  await page.getByLabel(`Cantidad de ${codigoSku}`).fill("100");
  await page.getByLabel(`Monto de ${codigoSku}`).fill("10.00");
  await page.getByRole("button", { name: "Guardar borrador" }).click();
  await expect(page.getByText("Borrador guardado.")).toBeVisible();
  const titulo = (await page.getByRole("heading", { level: 1 }).textContent()) ?? "";
  const numero = /Expediente (\S+)/.exec(titulo)?.[1] ?? "";
  await expect(page.getByTestId(`linea-${codigoSku}`)).toContainText("US$ 1,000.00");
  const url = page.url().split("?")[0] ?? "";

  // 2. DUA (TC 3.750, ad valorem S/ 50.00) y gastos: flete real, agente estimado.
  await page.getByLabel("Número de la DUA").fill(`118-2026-10-${sufijo(6)}`);
  await page.getByLabel("Tipo de cambio de la DUA").fill("3.750");
  await page.getByLabel("Ad valorem de la serie 1").fill("50.00");
  await page.getByRole("button", { name: "Guardar DUA" }).click();
  await expect(page.getByTestId("dua")).toContainText("Todo el expediente");

  await registrarGasto(page, {
    concepto: "flete",
    moneda: "USD",
    tipoCambio: "3.760",
    base: "100.00",
    numero: "F001-100",
  });
  await registrarGasto(page, {
    concepto: "agente_aduanas",
    moneda: "PEN",
    base: "200.00",
    estimado: true,
  });
  await expect(page.getByTestId("aviso-estimados")).toBeVisible();
  // Flete: USD 100.00 × 3.760 = S/ 376.00 al costo.
  await expect(page.getByTestId("gasto-flete")).toContainText("S/ 376.00");

  // 3. Envía a liberación con el TC de hoy: S/ 3,760.00 → dos liberaciones.
  await page.reload();
  await page.getByLabel("Tipo de cambio de hoy (SUNAT venta)").fill("3.760");
  await page.getByRole("button", { name: "Enviar a liberación" }).click();
  await expect(page.getByText("Necesita 2 liberaciones.")).toBeVisible();
  await expect(page.getByTestId("estado-importacion")).toHaveText("Por liberar");
  // Quien registra no libera lo suyo, ni recibe.
  await expect(page.getByText("Te toca liberarlo")).toHaveCount(0);
  await page.context().clearCookies();

  // 4. Operaciones y luego el gerente liberan.
  for (const quien of ["operaciones", "gerente"] as const) {
    await ingresarComo(page, quien);
    await (await menu(page)).getByRole("link", { name: "Por liberar" }).click();
    await page.getByTestId(`por-liberar-${numero}`).getByRole("link", { name: numero }).click();
    await page.getByRole("button", { name: "Liberar", exact: true }).click();
    await expect(page.getByTestId("historial-liberaciones")).toContainText(
      quien === "operaciones" ? "nivel 1" : "nivel 2",
    );
    await page.context().clearCookies();
  }

  // 5. La encargada recibe a ciegas en su tienda.
  await ingresarComo(page, "encargada");
  await expect(
    (await menu(page)).getByRole("link", { name: "Importaciones", exact: true }),
  ).toHaveCount(0);
  await page.goto(url);
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
  await (await menu(page)).getByRole("link", { name: "Por recibir" }).click();
  await page.getByTestId(`por-recibir-${numero}`).getByRole("link", { name: numero }).click();
  await expect(page.getByRole("heading", { name: `Recibir ${numero}` })).toBeVisible();
  await expect(page.locator("main")).not.toContainText("S/");
  await expect(page.locator("main")).not.toContainText("US$");
  await page.getByText("Productos del expediente (1)").click();
  await page.getByRole("button", { name: `Sumar 1 de ${codigoSku}` }).click();
  await page.getByLabel(`Cantidad de ${codigoSku}`).fill("100");
  await page.getByRole("button", { name: "Confirmar recepción" }).click();
  await expect(page.getByTestId("mensaje-ok")).toContainText(
    "Entraron al stock 100 unidades. El expediente quedó recibido completo.",
  );
  await expect(page.locator("main")).not.toContainText("S/");
  await page.context().clearCookies();

  // 6. Compras reemplaza el estimado por la factura real del agente (S/ 180.00 + IGV).
  await ingresarComo(page, "compras");
  await page.goto(url);
  await expect(page.getByTestId("estado-importacion")).toHaveText("Recibida");
  await expect(page.getByTestId("costo-provisional")).toBeVisible();
  await registrarGasto(page, {
    concepto: "agente_aduanas",
    moneda: "PEN",
    base: "180.00",
    igv: "32.40",
    numero: "F001-9",
    reemplazaA: "Agente de aduanas · estimado S/ 200.00",
  });
  await page.reload();
  await expect(page.getByTestId("aviso-estimados")).toHaveCount(0);
  await page.context().clearCookies();

  // 7. El contador ve la DUA y los gastos con su IGV, pero no los costos por SKU (IM-38).
  await ingresarComo(page, "contador");
  await page.goto(url);
  await expect(page.getByTestId("dua")).toBeVisible();
  await expect(page.getByTestId("gasto-agente_aduanas")).toContainText("S/ 32.40");
  await expect(page.getByText("Costo provisional por SKU")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Liquidar" })).toHaveCount(0);
  await page.goto(`${url}/liquidar`);
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
  await page.context().clearCookies();

  // 8. El gerente liquida, viendo antes el costo por SKU.
  await ingresarComo(page, "gerente");
  await page.goto(url);
  await expect(page.getByTestId("costo-provisional")).toBeVisible();
  await page.getByRole("link", { name: "Liquidar" }).click();
  const fila = page.getByTestId(`liquidacion-${codigoSku}`);
  await expect(fila).toBeVisible();
  // FOB 3,750.00 + flete 376.00 + ad valorem 50.00 + agente 180.00 = 4,356.00.
  await expect(fila).toContainText("S/ 4,356.00");
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Confirmar liquidación" }).click();
  await expect(page.getByText("Expediente liquidado.")).toBeVisible();
  await expect(page.getByTestId("estado-importacion")).toHaveText("Liquidada");
  await expect(page.getByTestId("costo-final")).toContainText("S/ 4,356.00");

  // 9. Análisis → Importaciones lo muestra.
  await (await menu(page)).getByRole("link", { name: "Costeo de importaciones" }).click();
  await expect(page.getByTestId(`liquidado-${numero}`)).toContainText(razonSocial);
});
