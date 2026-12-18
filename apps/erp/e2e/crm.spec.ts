// CRM (docs/modulos/crm.md, entrega 7.3d): lista para contactar con WhatsApp y resultado, el
// contacto en la ficha, el segmento en la caja y quién ve cada pantalla.
import { cerrarConexion, crearCliente, registrarVenta } from "@aspire/core";
import { expect, test } from "@playwright/test";
import {
  actorDe,
  cajaConTurnoYToken,
  ingresarComo,
  menu,
  productoParaVender,
  sufijo,
} from "./ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

const dniAlAzar = () => String(10_000_000 + Math.floor(Math.random() * 89_999_999));
const celularAlAzar = () => `9${String(10_000_000 + Math.floor(Math.random() * 89_999_999))}`;

test("ventas_online contacta a un cliente nuevo por WhatsApp; la ficha y la caja lo muestran", async ({
  page,
}) => {
  // Una compra alta y reciente: el cliente queda «nuevo» y arriba de su grupo en la lista.
  const { skus } = await productoParaVender({ tallas: ["M"], precio: "4500.00", stock: 2 });
  const m = skus.M;
  if (!m) throw new Error("Falta el SKU M.");
  const admin = await actorDe("admin");
  const nombre = `Cliente CRM E2E ${sufijo(5)}`;
  const dni = dniAlAzar();
  const celular = celularAlAzar();
  const cliente = await crearCliente(admin, {
    tipoDocumento: "1",
    numeroDocumento: dni,
    nombre,
    telefono: celular,
    email: null,
    direccion: null,
    aceptaMarketing: true,
  });
  const { token } = await cajaConTurnoYToken(page);
  await registrarVenta(
    await actorDe("vendedora"),
    token,
    {
      clienteId: cliente.id,
      tipoComprobante: "03",
      vendedoraId: null,
      lineas: [{ skuId: m.skuId, cantidad: 1 }],
      pagos: [{ medio: "efectivo", monto: "4500.00" }],
    },
    null,
  );

  // Lista para contactar: el botón abre WhatsApp con el celular en formato internacional.
  await ingresarComo(page, "ventas_online");
  await (await menu(page)).getByRole("link", { name: "Para contactar" }).click();
  await expect(page.getByRole("heading", { name: "Para contactar" })).toBeVisible();
  await page.goto("/clientes/contactar?segmento=nuevo");
  const fila = page.getByTestId("fila-contactar").filter({ hasText: nombre });
  await expect(fila).toBeVisible();
  await expect(fila).toContainText("Nuevo");
  await expect(fila).toContainText("S/ 4,500.00");
  await expect(fila.getByTestId("boton-whatsapp")).toHaveAttribute(
    "href",
    new RegExp(`^https://wa\\.me/51${celular}\\?text=`),
  );

  await fila.getByLabel("Resultado").selectOption({ label: "Respondió" });
  await fila.getByLabel("Nota").fill("Pregunta por zapatillas talla 42");
  await fila.getByRole("button", { name: "Guardar resultado" }).click();
  await expect(page.getByText("Contacto registrado.")).toBeVisible();

  // Recién contactado: sale de la lista por la pausa y queda en su ficha.
  await page.goto("/clientes/contactar?segmento=nuevo");
  await expect(page.getByTestId("fila-contactar").filter({ hasText: nombre })).toHaveCount(0);
  await page.goto(`/clientes/${cliente.id}`);
  await expect(page.getByTestId("ficha-comercial")).toContainText("Nuevo");
  await expect(page.getByTestId("contactos")).toContainText("Respondió");
  await expect(page.getByTestId("contactos")).toContainText("zapatillas talla 42");

  // En la caja, la vendedora ve el segmento bajo el nombre, sin totales ni teléfono.
  await ingresarComo(page, "vendedora");
  await page.goto("/caja/vender");
  const lector = page.getByTestId("lector");
  await expect(lector).toBeFocused();
  await lector.fill(m.codigoBarras);
  await lector.press("Enter");
  await expect(page.getByTestId("total-venta")).toHaveText("S/ 4,500.00");
  await page.keyboard.press("F2");
  const dialogo = page.getByTestId("dialogo-cliente");
  await dialogo.getByTestId("cliente-numero").fill(dni);
  await dialogo.getByTestId("cliente-numero").press("Enter");
  await expect(dialogo.getByTestId("cliente-encontrado")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialogo).toBeHidden();
  const crm = page.getByTestId("cliente-crm");
  await expect(crm).toContainText("Nuevo");
  await expect(crm).not.toContainText("S/");
  await expect(crm).not.toContainText(celular);
});

test("quién ve el CRM: admin ve segmentos y parámetros; el gerente no contacta", async ({
  page,
}) => {
  await ingresarComo(page, "admin");
  await expect((await menu(page)).getByRole("link", { name: "Clientes por segmento" })).toHaveCount(
    1,
  );
  await expect((await menu(page)).getByRole("link", { name: "Parámetros del CRM" })).toHaveCount(1);
  await page.goto("/analisis/clientes");
  await expect(page.getByRole("heading", { name: "Clientes por segmento" })).toBeVisible();
  await expect(page.getByTestId("segmento-frecuente")).toBeVisible();
  await page.goto("/maestros/crm");
  await expect(page.getByRole("heading", { name: "Parámetros del CRM" })).toBeVisible();

  await ingresarComo(page, "gerente");
  await expect((await menu(page)).getByRole("link", { name: "Clientes por segmento" })).toHaveCount(
    1,
  );
  await expect((await menu(page)).getByRole("link", { name: "Para contactar" })).toHaveCount(0);
  await expect((await menu(page)).getByRole("link", { name: "Parámetros del CRM" })).toHaveCount(0);
  await page.goto("/clientes/contactar");
  await expect(page.getByRole("heading", { name: "Para contactar" })).toHaveCount(0);
});
