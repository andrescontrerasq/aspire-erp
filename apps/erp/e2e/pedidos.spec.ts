// Pedidos por mensaje (docs/modulos/pedidos-mensaje.md, sección 12; entrega C1a): la bandeja, el
// detalle, enviar a pago con el mensaje para copiar, cancelar y las cuentas de pago en Empresa.
// Los pedidos se arman con `core` (el formulario de pedido llega con la C1b).
import {
  almacenesParaTransferir,
  crearPedido,
  enviarAPago,
  guardarCuentasDePago,
  obtenerPedido,
  registrarClienteParaPedido,
  vencerReservas,
} from "@aspire/core";
import { expect, test } from "@playwright/test";
import { actorDe, ingresarComo, menu, productoParaVender, sufijo } from "./ayudas";

const HORA = 3_600_000;

/** Un pedido de despacho de 2 unidades a S/ 59.90 con S/ 11.80 de envío (total S/ 131.60). */
async function pedidoNuevo(
  opciones: { quien?: "ventas_online" | "operaciones"; central?: boolean } = {},
) {
  const quien = opciones.quien ?? "ventas_online";
  const arma = await actorDe(quien);
  const admin = await actorDe("admin");
  const { skus } = await productoParaVender({ tallas: ["M"], precio: "59.90", stock: 5 });
  const sku = skus.M;
  if (!sku) throw new Error("Falta el SKU.");
  const almacenes = (await almacenesParaTransferir(admin)).destinos;
  const origen = almacenes.find((a) => a.local === (opciones.central ? "CEN" : "TDA1"));
  if (!origen) throw new Error("Falta el almacén de origen.");
  const dni = String(10_000_000 + Math.floor(Math.random() * 89_999_999));
  const clienteDelPedido = await registrarClienteParaPedido(arma, {
    tipoDocumento: "1",
    numeroDocumento: dni,
    nombre: `Cliente ${sufijo(4)}`,
    direccion: null,
    telefono: "999111222",
    email: null,
    aceptaMarketing: false,
  });
  const id = await crearPedido(
    arma,
    {
      canal: "whatsapp",
      clienteId: clienteDelPedido.id,
      tipoComprobante: "03",
      entrega: "despacho",
      localRecojoId: null,
      almacenOrigenId: origen.id,
      nombre: "Rosa Quispe",
      telefono: "999111222",
      direccion: "Av. Arequipa 1234",
      distrito: "Lince",
      costoEnvio: "11.80",
      lineas: [{ skuId: sku.skuId, cantidad: 2 }],
    },
    null,
  );
  const { numero } = await obtenerPedido(arma, id);
  return { id, numero, arma };
}

test.beforeAll(async () => {
  // Las pruebas de pedidos necesitan una cuenta de pago en Empresa.
  const admin = await actorDe("admin");
  await guardarCuentasDePago(admin, { yape: "987654321", plin: "912345678" }, null);
});

test("la vendedora online envía a pago, copia el mensaje y cancela el pedido", async ({
  page,
  context,
  baseURL,
}) => {
  const { id, numero } = await pedidoNuevo();
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseURL });
  await ingresarComo(page, "ventas_online");

  await (await menu(page)).getByRole("link", { name: "Pedidos", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Pedidos", exact: true })).toBeVisible();
  await expect(page.getByTestId("columna-nuevo").getByTestId(`pedido-${numero}`)).toBeVisible();

  await page.getByTestId(`pedido-${numero}`).click();
  await expect(page.getByTestId("estado-pedido")).toHaveText("Nuevo");
  await expect(page.getByTestId("total-productos")).toHaveText("S/ 119.80");
  await expect(page.getByTestId("total-envio")).toHaveText("S/ 11.80");
  await expect(page.getByTestId("total-pedido")).toHaveText("S/ 131.60");
  await expect(page.getByTestId("texto-pago")).toHaveCount(0);

  await page.getByRole("button", { name: "Reservar y enviar a pago" }).click();
  // Al reservar, el botón desaparece y aparece el mensaje para copiar.
  await expect(page.getByTestId("estado-pedido")).toHaveText("Esperando pago");
  const mensaje = page.getByTestId("texto-pago");
  await expect(mensaje).toContainText("S/ 131.60");
  await expect(mensaje).toContainText(numero);
  await expect(mensaje).toContainText("Yape: 987654321");
  await expect(page.getByTestId("tiempo-restante").first()).toContainText("Quedan");

  await page.getByTestId("copiar-texto-pago").click();
  await expect(page.getByTestId("copiar-texto-pago")).toHaveText("Copiado");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("S/ 131.60");

  // En la bandeja está en «Esperando pago», con el tiempo que le queda.
  await page.goto("/ventas/pedidos");
  const tarjeta = page.getByTestId("columna-esperando_pago").getByTestId(`pedido-${numero}`);
  await expect(tarjeta).toBeVisible();
  await expect(tarjeta.getByTestId("tiempo-restante")).toHaveAttribute("data-pronto", "no");

  await page.goto(`/ventas/pedidos/${id}`);
  await page.getByLabel("Motivo").fill("La cliente ya no lo quiere");
  await page.getByRole("button", { name: "Cancelar pedido" }).click();
  await expect(page.getByTestId("motivo-cancelacion")).toContainText("La cliente ya no lo quiere");
  await expect(page.getByTestId("texto-pago")).toHaveCount(0);
  await expect(page.getByTestId("historial")).toContainText("Cancelado");

  await page.goto("/ventas/pedidos");
  await expect(page.getByTestId("columna-cancelado").getByTestId(`pedido-${numero}`)).toBeVisible();
});

test("sin motivo no se cancela", async ({ page }) => {
  const { id } = await pedidoNuevo();
  await ingresarComo(page, "ventas_online");
  await page.goto(`/ventas/pedidos/${id}`);
  await page.getByRole("button", { name: "Cancelar pedido" }).click();
  await expect(page.getByText("Escribe el motivo de la cancelación.")).toBeVisible();
  await expect(page.getByTestId("estado-pedido")).toHaveText("Nuevo");
});

test("una reserva vencida se ve como vencida y ya no ofrece el mensaje", async ({ page }) => {
  const { id, numero, arma } = await pedidoNuevo();
  // Enviado a pago hace 4 horas: su reserva ya venció aunque la tarea no haya corrido.
  await enviarAPago(arma, id, null, { ahora: new Date(Date.now() - 4 * HORA) });
  await ingresarComo(page, "ventas_online");
  await page.goto("/ventas/pedidos");
  const enEspera = page.getByTestId("columna-esperando_pago").getByTestId(`pedido-${numero}`);
  await expect(enEspera.getByTestId("tiempo-restante")).toHaveText("Venció");
  await page.goto(`/ventas/pedidos/${id}`);
  await expect(page.getByTestId("texto-pago")).toHaveCount(0);

  await vencerReservas();
  await page.goto("/ventas/pedidos");
  await expect(page.getByTestId("columna-vencido").getByTestId(`pedido-${numero}`)).toBeVisible();
  await page.goto(`/ventas/pedidos/${id}`);
  await expect(page.getByTestId("aviso-vencido")).toBeVisible();
  await expect(page.getByTestId("historial")).toContainText("Sistema");
});

test("quién ve qué: la vendedora online solo los suyos; el gerente todos, sin crear ni cancelar", async ({
  page,
}) => {
  const suyo = await pedidoNuevo({ quien: "ventas_online" });
  const ajeno = await pedidoNuevo({ quien: "operaciones" });

  await ingresarComo(page, "ventas_online");
  await page.goto("/ventas/pedidos");
  await expect(page.getByTestId(`pedido-${suyo.numero}`)).toBeVisible();
  await expect(page.getByTestId(`pedido-${ajeno.numero}`)).toHaveCount(0);
  await page.goto(`/ventas/pedidos/${ajeno.id}`);
  await expect(page.getByTestId("sin-permiso")).toBeVisible();

  await ingresarComo(page, "gerente");
  await page.goto("/ventas/pedidos");
  await expect(page.getByTestId(`pedido-${suyo.numero}`)).toBeVisible();
  await expect(page.getByTestId(`pedido-${ajeno.numero}`)).toBeVisible();
  await page.goto(`/ventas/pedidos/${suyo.id}`);
  await expect(page.getByTestId("estado-pedido")).toHaveText("Nuevo");
  await expect(page.getByRole("button", { name: "Reservar y enviar a pago" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cancelar pedido" })).toHaveCount(0);
});

test("la encargada y la vendedora solo ven los pedidos de su tienda (PW10)", async ({ page }) => {
  const deTienda = await pedidoNuevo({ central: false });
  const deCentral = await pedidoNuevo({ central: true });

  await ingresarComo(page, "encargada");
  await page.goto("/ventas/pedidos");
  await expect(page.getByTestId(`pedido-${deTienda.numero}`)).toBeVisible();
  await expect(page.getByTestId(`pedido-${deCentral.numero}`)).toHaveCount(0);

  // La vendedora ve los de su tienda, como la encargada (pedido-web.md, PW10).
  await ingresarComo(page, "vendedora");
  await expect(
    (await menu(page)).getByRole("link", { name: "Pedidos", exact: true }),
  ).toBeVisible();
  await page.goto("/ventas/pedidos");
  await expect(page.getByTestId(`pedido-${deTienda.numero}`)).toBeVisible();
  await expect(page.getByTestId(`pedido-${deCentral.numero}`)).toHaveCount(0);
});

test("el admin guarda las cuentas de Yape y Plin de la empresa", async ({ page }) => {
  await ingresarComo(page, "admin");
  await page.goto("/maestros/empresa");
  await page.getByLabel("Yape").fill("12345");
  await page.getByRole("button", { name: "Guardar cuentas" }).click();
  await expect(page.getByText("Escribe 9 dígitos que empiecen en 9.")).toBeVisible();

  await page.getByLabel("Yape").fill("987654321");
  await page.getByLabel("Plin").fill("912345678");
  await page.getByRole("button", { name: "Guardar cuentas" }).click();
  await expect(page.getByText("Cuentas de pago guardadas.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Yape")).toHaveValue("987654321");
  await expect(page.getByLabel("Plin")).toHaveValue("912345678");
});
