// Programa de puntos en la caja (docs/modulos/puntos.md, entrega 7.1d): inscribir al cliente con
// los términos, canjear con el código que llega a su correo, cobrar con «Canje de puntos» y ver
// lo ganado en el ticket. El código sale del correo con un envío de prueba.
import {
  ajustarPuntos,
  cerrarConexion,
  crearCliente,
  enviarCorreosPendientes,
  leerClaveCodigos,
} from "@aspire/core";
import { expect, test } from "@playwright/test";
import { actorDe, cajaConTurno, ingresarComo, productoParaVender, sufijo } from "./ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

const dniAlAzar = () => String(10_000_000 + Math.floor(Math.random() * 89_999_999));

/**
 * El código que le llegaría a `para`: se mandan los correos pendientes con un envío de prueba que
 * los anota (las e2e no mandan correos de verdad), como hace la integración de puntos.
 */
async function codigoEnviadoA(para: string): Promise<string> {
  const enviados: { para: string; texto: string }[] = [];
  for (let tanda = 0; tanda < 20 && !enviados.some((e) => e.para === para); tanda++) {
    const antes = enviados.length;
    await enviarCorreosPendientes(
      {
        enviar: (c) => {
          enviados.push({ para: c.para, texto: c.texto });
          return Promise.resolve({ proveedorId: `e2e-${sufijo(8)}` });
        },
      },
      { clavesCodigos: leerClaveCodigos(), limite: 50 },
    );
    if (enviados.length === antes) break;
  }
  const codigo = /\b(\d{6})\b/.exec(enviados.filter((e) => e.para === para).at(-1)?.texto ?? "");
  if (!codigo?.[1]) throw new Error("No llegó el código.");
  return codigo[1];
}

test("la vendedora inscribe al cliente, canjea 250 puntos con el código y el ticket lo dice", async ({
  page,
}) => {
  const { skus } = await productoParaVender({ tallas: ["M"], precio: "100.00", stock: 2 });
  const m = skus.M;
  if (!m) throw new Error("Falta el SKU M.");
  const email = `puntos.e2e.${sufijo(6).toLowerCase()}@example.com`;
  const dni = dniAlAzar();
  const cliente = await crearCliente(await actorDe("admin"), {
    tipoDocumento: "1",
    numeroDocumento: dni,
    nombre: `Cliente Puntos E2E ${sufijo(5)}`,
    telefono: null,
    email,
    direccion: null,
    aceptaMarketing: false,
  });

  await cajaConTurno(page);
  await ingresarComo(page, "vendedora");
  await page.goto("/caja/vender");
  const lector = page.getByTestId("lector");
  await expect(lector).toBeFocused();
  await lector.fill(m.codigoBarras);
  await lector.press("Enter");
  await expect(page.getByTestId("total-venta")).toHaveText("S/ 100.00");
  await page.keyboard.press("F2");
  const dialogo = page.getByTestId("dialogo-cliente");
  await dialogo.getByTestId("cliente-numero").fill(dni);
  await dialogo.getByTestId("cliente-numero").press("Enter");
  await expect(dialogo.getByTestId("cliente-encontrado")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialogo).toBeHidden();

  // Inscribir: sin marcar los términos no se puede (PT-38).
  const panel = page.getByTestId("puntos-cliente");
  await panel.getByTestId("puntos-inscribir").click();
  await expect(panel.getByTestId("puntos-inscribir-confirmar")).toBeDisabled();
  await panel.getByTestId("puntos-acepta").check();
  await panel.getByTestId("puntos-inscribir-confirmar").click();
  await expect(panel.getByTestId("puntos-nota")).toContainText("Le enviamos los términos");
  await expect(panel.getByTestId("puntos-saldo")).toContainText("0 puntos");

  // Saldo de 250 (un ajuste del admin) y la caja lo lee de nuevo.
  await ajustarPuntos(await actorDe("admin"), cliente.id, {
    puntos: 250,
    motivo: "Saldo de prueba e2e",
  });
  await page.reload();
  await expect(page.getByTestId("total-venta")).toHaveText("S/ 100.00");
  await expect(panel.getByTestId("puntos-saldo")).toContainText("250 puntos");
  await panel.getByTestId("puntos-canjear").click();
  await expect(panel.getByTestId("puntos-cantidad")).toHaveValue("250");
  await panel.getByTestId("puntos-pedir").click();
  await expect(panel).toContainText("Enviamos un código");
  await panel.getByTestId("puntos-codigo").fill(await codigoEnviadoA(email));
  await panel.getByTestId("puntos-confirmar").click();

  // PT-09: S/ 5.00 de descuento y total S/ 95.00.
  await expect(panel.getByTestId("puntos-canje")).toContainText("−S/ 5.00");
  await expect(panel.getByTestId("puntos-saldo")).toContainText("0 puntos");
  await expect(page.getByTestId("descuento-puntos")).toHaveText("−S/ 5.00");
  await expect(page.getByTestId("total-venta")).toHaveText("S/ 95.00");

  await page.keyboard.press("F4");
  const cobro = page.getByTestId("cobro");
  await expect(cobro.getByTestId("cobro-total")).toHaveText("S/ 95.00");
  await cobro.getByLabel("Recibido (S/)").fill("95");
  await cobro.getByRole("button", { name: "Confirmar cobro" }).click();

  await expect(page).toHaveURL(/\/hojas\/ticket\/[0-9a-f-]+\?imprimir=1$/);
  const ticket = page.getByTestId("ticket");
  await expect(ticket.getByTestId("ticket-total")).toContainText("S/ 95.00");
  await expect(ticket.getByTestId("ticket-canje-puntos")).toContainText("Canje de puntos (250)");
  await expect(ticket.getByTestId("ticket-puntos-ganados")).toContainText("Ganaste 95 puntos");
});
