// Personalización (docs/modulos/personalizacion.md, sección 9; entrega 10.1d1): tarifas, bandeja
// y detalle con los pasos del taller (10.1d1); registrar con el adelanto y entregar con el saldo en
// la caja (10.1d2).
import {
  cerrarConexion,
  crearCliente,
  crearProveedor,
  crearTarifa,
  enviarAlTaller,
  recibirDelTaller,
  registrarPedidoPersonalizacion,
} from "@aspire/core";
import { expect, test } from "@playwright/test";
import {
  actorDe,
  cajaConTurnoYToken,
  ingresarComo,
  menu,
  productoParaVender,
  rucAlAzar,
  sufijo,
} from "./ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

const dniAlAzar = () => String(10_000_000 + Math.floor(Math.random() * 89_999_999));

test("el admin crea una tarifa y la desactiva", async ({ page }) => {
  const nombre = `Sublimado E2E ${sufijo(5)}`;
  await ingresarComo(page, "admin");
  await (await menu(page)).getByRole("link", { name: "Tarifas de personalización" }).click();
  await expect(page.getByRole("heading", { name: "Tarifas de personalización" })).toBeVisible();
  const nueva = page.locator("section").filter({ hasText: "Nueva tarifa" });
  await nueva.getByLabel("Servicio").fill(nombre);
  await nueva.getByLabel("Precio (S/)").fill("25.05");
  await nueva.getByRole("button", { name: "Crear tarifa" }).click();
  await expect(nueva).toContainText("múltiplo de S/ 0.10");
  await nueva.getByLabel("Precio (S/)").fill("25.00");
  await nueva.getByRole("button", { name: "Crear tarifa" }).click();
  const fila = page.getByTestId(`tarifa-${nombre}`);
  await expect(fila).toBeVisible();
  await fila.getByLabel("Activa").uncheck();
  await fila.getByRole("button", { name: "Guardar" }).click();
  await expect(fila).toContainText("Tarifa guardada");
});

test("la encargada lleva el pedido al taller y lo recibe; la vendedora no ve el costo", async ({
  page,
}) => {
  const admin = await actorDe("admin");
  const { token } = await cajaConTurnoYToken(page);
  const { skus } = await productoParaVender({ tallas: ["M"], precio: "59.90", stock: 1 });
  const tarifaId = await crearTarifa(
    admin,
    { nombre: `Nombre y número E2E ${sufijo(5)}`, precio: "25.00" },
    null,
  );
  const taller = `Taller E2E ${sufijo(5)}`;
  await crearProveedor(
    admin,
    {
      ruc: rucAlAzar(),
      razonSocial: taller,
      contacto: null,
      telefono: null,
      email: null,
      direccion: null,
    },
    null,
  );
  const clienta = `Clienta PZ E2E ${sufijo(5)}`;
  const cliente = await crearCliente(admin, {
    tipoDocumento: "1",
    numeroDocumento: dniAlAzar(),
    nombre: clienta,
    telefono: "987654321",
    email: null,
    direccion: null,
    aceptaMarketing: false,
  });
  const pedido = await registrarPedidoPersonalizacion(
    await actorDe("vendedora"),
    token,
    {
      clienteId: cliente.id,
      tipoComprobante: "03",
      vendedoraId: null,
      lineas: [
        { tipo: "prenda_stock", skuId: skus.M?.skuId ?? "", cantidad: 1, detalle: "ANA 10" },
        { tipo: "servicio", tarifaId, cantidad: 1 },
      ],
      adelanto: "45.00",
      pagos: [{ medio: "efectivo", monto: "45.00" }],
    },
    null,
  );

  await ingresarComo(page, "encargada");
  await (await menu(page)).getByRole("link", { name: "Personalización" }).click();
  await page.getByRole("textbox", { name: "Buscar" }).fill(clienta);
  await page.getByRole("button", { name: "Buscar" }).click();
  const fila = page.getByTestId(`pz-${pedido.numero}`);
  await expect(fila).toContainText("Registrado");
  await expect(fila).toContainText("39.90");
  await fila.getByRole("link", { name: pedido.numero }).click();

  await expect(page.getByRole("heading", { name: pedido.numero })).toBeVisible();
  await expect(page.getByText("ANA 10")).toBeVisible();
  await page.getByLabel("Taller").selectOption({ label: taller });
  await page.getByRole("button", { name: "Enviar al taller" }).click();
  await expect(page.getByText("En el taller ·")).toBeVisible();

  await page.getByLabel("Lo que cobró el taller (S/)").fill("8.00");
  await page.getByRole("button", { name: "Marcar listo" }).click();
  await expect(page.getByText("Listo para recoger ·")).toBeVisible();
  await expect(page.getByRole("link", { name: "Avisar por WhatsApp" })).toHaveAttribute(
    "href",
    /wa\.me\/51987654321/,
  );
  await expect(page.getByText("S/ 8.00 sin factura")).toBeVisible();
  await expect(page.getByText("Enviado al taller")).toBeVisible();
  await expect(page.getByText("Recibido del taller")).toBeVisible();

  // La vendedora ve el pedido, pero no el costo ni los pasos del taller.
  await page.context().clearCookies();
  await ingresarComo(page, "vendedora");
  await page.goto(`/ventas/personalizacion/${pedido.pedidoId}`);
  await expect(page.getByRole("heading", { name: pedido.numero })).toBeVisible();
  await expect(page.getByText("sin factura")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Devolver al taller" })).toHaveCount(0);
});

test("en la caja se registra con el adelanto y se entrega cobrando el saldo", async ({ page }) => {
  const admin = await actorDe("admin");
  await cajaConTurnoYToken(page);
  const { skus } = await productoParaVender({ tallas: ["M"], precio: "59.90", stock: 2 });
  const servicio = `Sublimado caja E2E ${sufijo(5)}`;
  await crearTarifa(admin, { nombre: servicio, precio: "25.00" }, null);
  const dni = dniAlAzar();
  const clienta = `Clienta Caja PZ ${sufijo(5)}`;
  await crearCliente(admin, {
    tipoDocumento: "1",
    numeroDocumento: dni,
    nombre: clienta,
    telefono: "987654321",
    email: null,
    direccion: null,
    aceptaMarketing: false,
  });
  const taller = await crearProveedor(
    admin,
    {
      ruc: rucAlAzar(),
      razonSocial: `Taller caja E2E ${sufijo(5)}`,
      contacto: null,
      telefono: null,
      email: null,
      direccion: null,
    },
    null,
  );

  await ingresarComo(page, "vendedora");
  await page.goto("/caja");
  await page.getByRole("link", { name: "Personalización" }).first().click();
  await page.getByRole("link", { name: "Nuevo pedido" }).click();

  await page.getByRole("button", { name: "Elegir clienta" }).click();
  const dialogo = page.getByTestId("dialogo-cliente");
  await dialogo.getByTestId("cliente-numero").fill(dni);
  await dialogo.getByTestId("cliente-numero").press("Enter");
  await expect(dialogo.getByTestId("cliente-encontrado")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("clienta-elegida")).toContainText(clienta);

  await page.getByLabel("Prenda del stock").fill(skus.M?.codigoSku ?? "");
  await page.getByRole("button", { name: "Buscar prenda" }).click();
  await page.getByRole("button", { name: "Agregar", exact: true }).click();
  await page.getByLabel("Servicio").selectOption({ label: `${servicio} · S/ 25.00` });
  await page.getByRole("button", { name: "Agregar servicio" }).click();
  await page.getByLabel("Detalle 2").fill("ANA 10 en la espalda");
  await expect(page.getByTestId("total-pedido")).toHaveText("S/ 84.90");
  await expect(page.getByLabel("Adelanto (S/)")).toHaveValue("42.50");

  await page.getByLabel("Monto (S/)").fill("50");
  await expect(page.getByTestId("resumen-pago")).toHaveText("Vuelto S/ 7.50");
  await page.getByRole("button", { name: "Cobrar adelanto S/ 42.50" }).click();
  await expect(page.getByTestId("ticket")).toBeVisible();
  await expect(page.getByTestId("ticket")).toContainText("Anticipo pedido de personalización PZ-");
  const numero = /PZ-\d{6}/.exec((await page.getByTestId("ticket").textContent()) ?? "")?.[0] ?? "";
  expect(numero).not.toBe("");

  // El taller, con `core` (la pantalla se prueba arriba).
  const encargada = await actorDe("encargada");
  await page.goto(`/caja/personalizacion?buscar=${numero}`);
  await expect(page.getByTestId(`por-entregar-${numero}`)).toHaveCount(0);
  const enlace = await page.goto(`/ventas/personalizacion?vista=registrado&buscar=${numero}`);
  expect(enlace?.ok()).toBe(true);
  const href = await page.getByRole("link", { name: numero }).getAttribute("href");
  const pedidoId = href?.split("/").at(-1) ?? "";
  await enviarAlTaller(encargada, pedidoId, { tallerId: taller.id }, null);
  await recibirDelTaller(encargada, pedidoId, { monto: "10.00", conFactura: false }, null);

  await page.goto(`/caja/personalizacion?buscar=${numero}`);
  await page.getByTestId(`por-entregar-${numero}`).getByRole("link", { name: "Entregar" }).click();
  await expect(page.getByTestId("saldo-entrega")).toHaveText("S/ 42.40");
  await page.getByLabel("Medio 1").selectOption("yape");
  await page.getByLabel("Monto (S/)").fill("42.40");
  await page.getByLabel("N.° de operación").fill("778899");
  await page.getByRole("button", { name: "Cobrar S/ 42.40 y entregar" }).click();
  await expect(page.getByTestId("ticket")).toBeVisible();
  await expect(page.getByTestId("ticket")).toContainText(servicio);

  await page.goto(`/ventas/personalizacion/${pedidoId}`);
  await expect(page.getByText("Entregado ·")).toBeVisible();
});
