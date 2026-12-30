// Número de serie en las pantallas (docs/modulos/garantias.md 4.3 y 4.6, entrega 10.5e): el admin
// activa la serie en el producto; la compra sin orden pide una serie por unidad; el ajuste y la
// transferencia mueven unidades por su serie.
import {
  activarSerie,
  aprobarAjuste,
  cargarStockDePrueba,
  cerrarConexion,
  confirmarPago,
  crearLocalDePrueba,
  crearProveedor,
  enviarAPago,
  liberarRecepcion,
  obtenerProducto,
} from "@aspire/core";
import { expect, test, type Page } from "@playwright/test";
import {
  actorDe,
  cajaConTurno,
  crearProductoConCore,
  ingresarComo,
  pedidoPorCore,
  rucAlAzar,
  sufijo,
} from "./ayudas";
import { llenarTraslado } from "./guias-ayudas";
import { USUARIOS_E2E } from "./preparar";

test.afterAll(async () => {
  await cerrarConexion();
});

async function escanear(page: Page, etiqueta: string, series: readonly string[]) {
  const campo = page.getByLabel(etiqueta, { exact: true });
  for (const s of series) {
    await campo.fill(s);
    await campo.press("Enter");
  }
}

async function agregarSku(page: Page, codigoSku: string) {
  await page
    .getByRole("textbox", { name: /Agregar producto|Escanear lo recibido/ })
    .fill(codigoSku);
  await page.getByRole("button", { name: "Buscar" }).click();
  await page.getByRole("button", { name: `Agregar ${codigoSku}` }).click();
}

test("serie de punta a punta: activar, comprar, ajustar y transferir por serie", async ({
  page,
}) => {
  test.slow();
  const { id, codigo } = await crearProductoConCore({
    tallas: ["M"],
    colores: ["Verde"],
    precio: "999.00",
  });
  const codigoSku = `${codigo}-M-VER`;
  const ruc = rucAlAzar();
  const razonSocial = `Tecnología ${sufijo(5)} S.A.C.`;
  await crearProveedor(
    await actorDe("admin"),
    { ruc, razonSocial, contacto: null, telefono: null, email: null, direccion: null },
    null,
  );
  const s = sufijo(6);
  const series = [`SN-${s}-1`, `SN-${s}-2`, `SN-${s}-3`];

  // 1. El admin activa la serie (sin stock no hay nada que registrar).
  await ingresarComo(page, "admin");
  await page.goto(`/catalogo/productos/${id}`);
  await expect(page.getByTestId("estado-serie")).toContainText("No controla");
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Activar número de serie" }).click();
  await expect(page.getByTestId("estado-serie")).toContainText("Controla número de serie");
  await page.context().clearCookies();

  // 2. Compra sin orden: 3 unidades, una serie por unidad (en minúsculas: se guardan en mayúsculas).
  await ingresarComo(page, "compras");
  await page.goto("/compras/recepciones/nueva");
  await page
    .getByLabel("Proveedor", { exact: true })
    .selectOption({ label: `${razonSocial} · ${ruc}` });
  await page.getByLabel("Almacén donde entra").selectOption({ label: "CEN · Principal" });
  await agregarSku(page, codigoSku);
  await page.getByLabel(`Cantidad de ${codigoSku}`).fill("3");
  await page
    .getByLabel(`Precio escrito de ${codigoSku}`)
    .selectOption({ label: "Total de la línea" });
  await page.getByLabel(`Monto de ${codigoSku}`).fill("900.00");
  await escanear(page, `Series de ${codigoSku}`, [series[0] ?? "", series[1] ?? ""]);
  await expect(page.getByTestId(`series-Series de ${codigoSku}`)).toContainText("2 de 3 series");
  await page.getByRole("button", { name: "Registrar compra" }).click();
  await expect(page.getByTestId("mensaje-error")).toBeVisible();
  await escanear(page, `Series de ${codigoSku}`, [(series[2] ?? "").toLowerCase()]);
  await expect(page.getByTestId(`series-Series de ${codigoSku}`)).toContainText("3 de 3 series");
  await page.getByRole("button", { name: "Registrar compra" }).click();
  await expect(page.getByTestId("estado-recepcion")).toHaveText("Por liberar");
  const recepcionId = page.url().split("?")[0]?.split("/").pop() ?? "";
  await liberarRecepcion(await actorDe("operaciones"), recepcionId, null);
  await page.context().clearCookies();

  // 3. Merma de una unidad por su serie; la aprueba el admin.
  await ingresarComo(page, "operaciones");
  await page.goto("/inventario/ajustes/nuevo");
  await page.getByLabel("Almacén").selectOption({ label: "CEN · Principal" });
  await page.getByLabel("Motivo").selectOption({ label: "Merma" });
  await agregarSku(page, codigoSku);
  await escanear(page, `Series de ${codigoSku}`, [series[2] ?? ""]);
  await page.getByRole("button", { name: "Crear ajuste" }).click();
  await expect(page.getByTestId("mensaje-ok")).toContainText("Ajuste creado");
  const ajusteId = page.url().split("?")[0]?.split("/").pop() ?? "";
  await aprobarAjuste(await actorDe("admin"), ajusteId, null);

  // 4. Transferencia de una unidad a TDA1: sale con su serie y se recibe escaneándola.
  await page.goto("/inventario/transferencias/nueva");
  await page.getByLabel("Origen", { exact: true }).selectOption({ label: "CEN · Principal" });
  await page.getByLabel("Destino", { exact: true }).selectOption({ label: "TDA1 · Principal" });
  await agregarSku(page, codigoSku);
  await page.getByRole("button", { name: "Crear transferencia" }).click();
  await expect(page.getByTestId("mensaje-ok")).toContainText("Transferencia creada en borrador");
  const url = page.url().split("?")[0] ?? "";
  // La guía electrónica aún no lleva series (GUIA_CON_SERIE): se registra la hecha en SUNAT.
  await page.getByRole("link", { name: "Registrar guía hecha en SUNAT" }).click();
  await page.getByLabel("Serie").fill(`E${sufijo(3)}`);
  await page.getByLabel("Número", { exact: true }).fill("25");
  await llenarTraslado(page);
  await page.getByRole("checkbox", { name: /SUNAT muestra esta guía/ }).check();
  await page.getByRole("button", { name: "Registrar guía" }).click();
  await expect(page.getByTestId("mensaje-ok")).toContainText("Guía registrada");
  // La serie que salió por merma ya no está en el central.
  await escanear(page, `Series de ${codigoSku}`, [series[2] ?? ""]);
  await page.getByRole("button", { name: "Enviar transferencia" }).click();
  await expect(page.getByTestId("mensaje-error")).toBeVisible();
  await page.getByRole("button", { name: `Quitar la serie ${series[2] ?? ""}` }).click();
  await escanear(page, `Series de ${codigoSku}`, [series[0] ?? ""]);
  await page.getByRole("button", { name: "Enviar transferencia" }).click();
  await expect(page.getByTestId("estado-transferencia")).toContainText("En camino");
  await page.context().clearCookies();

  await ingresarComo(page, "encargada");
  await page.goto(`${url}/recibir`);
  await agregarSku(page, codigoSku);
  await escanear(page, `Series de ${codigoSku}`, [series[0] ?? ""]);
  await page.getByRole("button", { name: "Confirmar recepción" }).click();
  await expect(page.getByTestId("mensaje-ok")).toContainText("Recibida");
});

test("toma por serie: la que no apareció sale y la que sobró entra", async ({ page }) => {
  test.slow();
  const { id, codigo } = await crearProductoConCore({
    tallas: ["M"],
    colores: ["Verde"],
    precio: "999.00",
  });
  const codigoSku = `${codigo}-M-VER`;
  await activarSerie(await actorDe("admin"), { productoId: id, series: [] }, null);
  const codigoLocal = `E2S${sufijo(4)}`;
  await crearLocalDePrueba({ codigo: codigoLocal, creadoPor: USUARIOS_E2E.admin.usuario });
  const s = sufijo(6);
  const [estaba, falta, sobra] = [`TS-${s}-1`, `TS-${s}-2`, `TS-${s}-3`];
  await cargarStockDePrueba({
    codigoSku,
    codigoLocal,
    cantidad: 2,
    costo: "500.00",
    creadoPor: USUARIOS_E2E.operaciones.usuario,
    aprobadoPor: USUARIOS_E2E.admin.usuario,
    series: [estaba, falta],
  });

  await ingresarComo(page, "operaciones");
  await page.goto("/inventario/tomas/nueva");
  await page
    .getByLabel("Almacén", { exact: true })
    .selectOption({ label: `${codigoLocal} · Principal` });
  await page
    .getByLabel("Tipo", { exact: true })
    .selectOption({ label: "Completa (con la tienda cerrada)" });
  await page.getByLabel("Zonas").fill("Vitrina");
  await page.getByRole("button", { name: "Abrir toma" }).click();
  await expect(page.getByTestId("estado-toma")).toContainText("Contando");
  const urlToma = page.url();
  await page.getByRole("link", { name: "Contar Vitrina" }).click();

  // El código del producto pide la serie; cada serie cuenta 1.
  await page.getByLabel("Código").fill(codigoSku);
  await page.getByRole("button", { name: "Sumar" }).click();
  await expect(page.getByTestId("lectura-serie")).toBeVisible();
  for (const [i, serie] of [estaba, sobra.toLowerCase()].entries()) {
    await page.getByLabel(`Serie de ${codigoSku}`).fill(serie);
    await page.getByRole("button", { name: "Sumar" }).click();
    await expect(page.getByTestId("lectura-ok")).toContainText(`${codigoSku} ·`);
    await expect(page.getByTestId("total-contado")).toContainText(String(i + 1));
    await expect(page.getByLabel(`Serie de ${codigoSku}`)).toHaveValue("");
  }
  await page.getByLabel(`Serie de ${codigoSku}`).fill(estaba);
  await page.getByRole("button", { name: "Sumar" }).click();
  await expect(page.getByTestId("lectura-error")).toContainText("ya se contó");
  await expect(page.getByTestId(`contado-${codigoSku}`)).toContainText("2");
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Terminé esta zona" }).click();
  await expect(page.getByTestId("zona-Vitrina")).toContainText("contada por");

  await page.goto(urlToma);
  await page.getByRole("button", { name: "Cerrar conteo" }).click();
  const terminar = page.getByRole("button", { name: "Terminar recuento y cerrar" });
  if (await terminar.isVisible()) await terminar.click();
  await expect(page.getByTestId("estado-toma")).toContainText("Cerrada");
  await page.getByTestId("ajuste-toma").getByRole("link").click();
  const series = page.getByTestId(`series-${codigoSku}`);
  await expect(series).toContainText(`Series que salen: ${falta}`);
  await expect(series).toContainText(`Series que entran: ${sobra}`);
});

test("caja por serie: se vende con la serie sola o tras el producto, va en el ticket y vuelve", async ({
  page,
}) => {
  test.slow();
  const { id, codigo } = await crearProductoConCore({
    tallas: ["M"],
    colores: ["Verde"],
    precio: "299.00",
  });
  const admin = await actorDe("admin");
  await activarSerie(admin, { productoId: id, series: [] }, null);
  const [skuP] = (await obtenerProducto(admin, id)).skus;
  const codigoBarras = skuP?.codigos[0]?.codigo ?? "";
  const codigoSku = `${codigo}-M-VER`;
  const s = sufijo(6);
  const [primera, segunda, otra] = [`CJ-${s}-1`, `CJ-${s}-2`, `CJ-${s}-3`];
  await cargarStockDePrueba({
    codigoSku,
    codigoLocal: "TDA1",
    cantidad: 3,
    costo: "150.00",
    creadoPor: USUARIOS_E2E.operaciones.usuario,
    aprobadoPor: USUARIOS_E2E.admin.usuario,
    series: [primera, segunda, otra],
  });
  await cajaConTurno(page);
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  await ingresarComo(page, "vendedora");
  await page.goto("/caja/vender");
  const lector = page.getByTestId("lector");
  const leer = async (texto: string) => {
    await expect(lector).toBeFocused();
    await lector.fill(texto);
    await lector.press("Enter");
    await expect(lector).toHaveValue("");
  };

  // La serie sola agrega su producto; el código del producto suma una unidad que pide su serie.
  await leer(primera.toLowerCase());
  const linea = page.getByTestId(`linea-${codigoSku}`);
  await expect(linea.getByTestId(`series-Series de ${codigoSku}`)).toContainText(primera);
  await leer(codigoBarras);
  await expect(linea.getByRole("textbox", { name: /Cantidad/ })).toHaveValue("2");
  await expect(linea.getByTestId("cuenta-series")).toContainText("1 de 2 series");
  await leer(segunda);
  await expect(linea.getByRole("textbox", { name: /Cantidad/ })).toHaveValue("2");
  await expect(linea.getByTestId("cuenta-series")).toContainText("2 de 2 series");
  await leer(segunda);
  await expect(page.getByText(`La serie ${segunda} ya está en esta venta.`)).toBeVisible();

  await page.keyboard.press("F4");
  const cobro = page.getByTestId("cobro");
  await cobro.getByLabel("Recibido (S/)").fill("598");
  await cobro.getByRole("button", { name: "Confirmar cobro" }).click();
  await expect(page).toHaveURL(/\/hojas\/ticket\/[0-9a-f-]+\?imprimir=1$/);
  await expect(page.getByTestId("ticket-linea-series")).toHaveText(
    `Series: ${primera}, ${segunda}`,
  );
  const numero = (await page.getByTestId("ticket-numero").textContent())?.trim() ?? "";
  // Otra persona en el mismo equipo: se va la sesión, no el vínculo de la caja.
  const equipo = (await page.context().cookies()).filter((c) => c.name === "aspire-equipo-caja");
  await page.context().clearCookies();
  await page.context().addCookies(equipo);

  // Devolución por falla: solo vuelve una serie de esa venta.
  await ingresarComo(page, "encargada");
  await page.goto("/caja/devolucion");
  await page.getByTestId("buscar-comprobante").fill(numero);
  await page.getByTestId("buscar-comprobante").press("Enter");
  const devolver = page.getByTestId("linea-devolver");
  await devolver.getByRole("checkbox").check();
  await expect(devolver).toContainText(`Vendidas en esta compra: ${primera}, ${segunda}`);
  await page.getByText("Falla del producto").click();
  await page.getByText("la devolución del dinero").click();
  const campo = page.getByLabel(
    `Series que vuelven de ${(await devolver.getAttribute("data-descripcion")) ?? ""}`,
    { exact: true },
  );
  await campo.fill(otra);
  await campo.press("Enter");
  await page.getByRole("button", { name: "Registrar devolución" }).click();
  await expect(page.getByText(`La serie ${otra} no se vendió en esta venta.`)).toBeVisible();
  await page.getByRole("button", { name: `Quitar la serie ${otra}` }).click();
  await campo.fill(segunda);
  await campo.press("Enter");
  await page.getByRole("button", { name: "Registrar devolución" }).click();
  await expect(page).toHaveURL(/\/hojas\/nota-credito\/[0-9a-f-]+\?imprimir=1$/);
});

test("pedido por chat con serie: se escanea al despachar y al entregar el recojo", async ({
  page,
}) => {
  test.slow();
  const { id: productoId, codigo } = await crearProductoConCore({
    tallas: ["M"],
    colores: ["Verde"],
    precio: "299.00",
  });
  const admin = await actorDe("admin");
  await activarSerie(admin, { productoId, series: [] }, null);
  const codigoSku = `${codigo}-M-VER`;
  const s = sufijo(6);
  const [paraDespacho, paraRecojo] = [`PD-${s}-1`, `PD-${s}-2`];
  await cargarStockDePrueba({
    codigoSku,
    codigoLocal: "TDA1",
    cantidad: 2,
    costo: "150.00",
    creadoPor: USUARIOS_E2E.operaciones.usuario,
    aprobadoPor: USUARIOS_E2E.admin.usuario,
    series: [paraDespacho, paraRecojo],
  });
  const skuId = (await obtenerProducto(admin, productoId)).skus[0]?.id ?? "";
  const gerente = await actorDe("gerente");
  const pagado = async (entrega: "despacho" | "recojo") => {
    const p = await pedidoPorCore({ skuId, entrega });
    await enviarAPago(p.arma, p.id, null);
    await confirmarPago(
      gerente,
      p.id,
      { medio: "yape", numeroOperacion: `E2E${sufijo(10)}`, monto: p.total, pagadoEn: new Date() },
      null,
    );
    return p.id;
  };
  const despacho = await pagado("despacho");
  const recojo = await pagado("recojo");

  await ingresarComo(page, "operaciones");
  await page.goto(`/ventas/pedidos/${despacho}`);
  await page.getByLabel("Courier o motorizado").fill("Olva Courier");
  await page.getByLabel("Número de guía").fill("OLV-123456");
  await page.getByRole("button", { name: "Marcar como despachado" }).click();
  await expect(page.getByTestId("mensaje-error")).toBeVisible();
  await escanear(page, `Series de ${codigoSku}`, [paraDespacho]);
  await page.getByLabel("Courier o motorizado").fill("Olva Courier");
  await page.getByLabel("Número de guía").fill("OLV-123456");
  await page.getByRole("button", { name: "Marcar como despachado" }).click();
  await expect(page.getByTestId("estado-pedido")).toHaveText("Despachado");
  await page.context().clearCookies();

  await ingresarComo(page, "encargada");
  await page.goto(`/ventas/pedidos/${recojo}`);
  // La serie que ya salió en el despacho no está en la tienda.
  await escanear(page, `Series de ${codigoSku}`, [paraDespacho]);
  await page.getByRole("button", { name: "Marcar como entregado" }).click();
  await expect(page.getByTestId("mensaje-error")).toBeVisible();
  await page.getByRole("button", { name: `Quitar la serie ${paraDespacho}` }).click();
  await escanear(page, `Series de ${codigoSku}`, [paraRecojo]);
  await page.getByRole("button", { name: "Marcar como entregado" }).click();
  await expect(page.getByTestId("estado-pedido")).toHaveText("Despachado");
});
