// Personalización (docs/modulos/personalizacion.md, sección 9; entrega 10.1d1): tarifas, bandeja
// y detalle con los pasos del taller. Registrar con el adelanto y entregar en la caja van en 10.1d2:
// aquí el pedido se registra con `core`.
import {
  cerrarConexion,
  crearCliente,
  crearProveedor,
  crearTarifa,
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
  await menu(page).getByRole("link", { name: "Tarifas de personalización" }).click();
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
  await menu(page).getByRole("link", { name: "Personalización" }).click();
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
