/**
 * Plantillas del correo transaccional (docs/modulos/correo.md, sección 2). Son funciones puras:
 * reciben datos ya listos y devuelven `{ asunto, html, texto }`. Los tipos de entrada no tienen
 * campos de costo, margen ni almacén, y el documento de la clienta llega y sale enmascarado.
 * Marca: docs/marca/marca.md (tono de tú, azul Aspire, verde solo como fondo, índigo en enlaces).
 */
import {
  enlaceSeguro,
  enmascararDocumento,
  escapar,
  esCero,
  fechaCorta,
  importe,
  limpiarAsunto,
  soles,
} from "./formato";

export interface CorreoArmado {
  asunto: string;
  html: string;
  texto: string;
}

export interface LineaPedido {
  nombre: string;
  talla: string;
  color: string;
  cantidad: number;
  precioUnitario: string;
  total: string;
}

export type EntregaPedido =
  | { tipo: "domicilio"; direccion: string; plazo?: string }
  | { tipo: "recojo"; local: string; direccion: string; horario: string };

export interface DatosPedidoConfirmado {
  nombre: string;
  numero: string;
  lineas: LineaPedido[];
  descuento: string;
  envio: string;
  total: string;
  entrega: EntregaPedido;
  /** El número completo se enmascara aquí; nunca sale entero. */
  documento?: { tipo: string; numero: string };
}

export interface DatosComprobante {
  nombre: string;
  numeroPedido: string;
  /** Serie y número, por ejemplo B004-00000001. */
  comprobante: string;
  total: string;
  urlPdf: string;
}

export interface DatosPedidoDespachado {
  nombre: string;
  numero: string;
  /** Courier o motorizado. */
  transportista: string;
  guia: string;
  plazo: string;
}

export interface DatosRecojo {
  nombre: string;
  numero: string;
  local: string;
  direccion: string;
  horario: string;
  fechaLimite: Date;
}

export interface DatosRecordatorioRecojo extends DatosRecojo {
  /** Por defecto 2 («quedan 2 días»). */
  diasRestantes?: number;
}

export type MotivoCancelacion = "recojo_vencido" | "pago_tardio_sin_stock" | "cancelado_desde_erp";

export interface DatosPedidoCancelado {
  nombre: string;
  numero: string;
  motivo: MotivoCancelacion;
  montoDevuelto: string;
  /** En cuántos días la clienta ve la devolución. */
  diasDevolucion: number;
}

/** Un cobro web que quedó «a revisar» (pago-web.md, sección 12). Sin la causa ni la transacción. */
export interface DatosPagoEnRevision {
  nombre: string;
  numero: string;
  /** Lo que cobró la pasarela, que puede no ser el total del pedido. */
  monto: string;
  moneda: string;
}

export interface DatosPagoResuelto extends DatosPagoEnRevision {
  resolucion: "devuelto" | "atendido";
  /** Hasta en cuántos días la clienta ve la devolución. */
  diasDevolucion: number;
}

export interface DatosAlertaTienda {
  /** Resumen operativo. Nunca datos de clientes (C4). */
  resumen: string;
  urlErp: string;
}

/**
 * Código para vincular la cuenta de la web con las compras de tienda («Mis compras»,
 * mis-compras.md, regla 2). Sin nombre ni documento: el correo solo lleva el código.
 */
export interface DatosCodigoVerificacion {
  codigo: string;
  /** Minutos que dura el código (10). */
  minutos: number;
}

/** Código para canjear puntos (puntos.md, regla 17). Sin el documento ni el saldo del cliente. */
export interface DatosCodigoPuntos {
  codigo: string;
  /** Minutos que dura el código (10). */
  minutos: number;
  puntos: number;
  /** Soles que descuenta el canje. */
  monto: string;
}

/** Términos del programa al inscribirse en caja o chat (puntos.md, regla 2; P4). */
export interface DatosTerminosPuntos {
  nombre: string;
  version: string;
  /** Párrafos de los términos vigentes. */
  parrafos: readonly string[];
}

/** Aviso de vencimiento (puntos.md, regla 24). */
export interface DatosAvisoVencimientoPuntos {
  nombre: string;
  puntos: number;
  /** Lo que valen hoy, en soles. */
  valor: string;
  /** Fecha legible en Lima, por ejemplo «15 dic. 2026». */
  vencen: string;
}

export type DatosCorreo =
  | { tipo: "pedido_confirmado"; datos: DatosPedidoConfirmado }
  | { tipo: "comprobante"; datos: DatosComprobante }
  | { tipo: "pedido_despachado"; datos: DatosPedidoDespachado }
  | { tipo: "listo_para_recoger"; datos: DatosRecojo }
  | { tipo: "recordatorio_recojo"; datos: DatosRecordatorioRecojo }
  | { tipo: "pedido_cancelado"; datos: DatosPedidoCancelado }
  | { tipo: "alerta_tienda"; datos: DatosAlertaTienda }
  | { tipo: "codigo_verificacion"; datos: DatosCodigoVerificacion }
  | { tipo: "codigo_puntos"; datos: DatosCodigoPuntos }
  | { tipo: "terminos_puntos"; datos: DatosTerminosPuntos }
  | { tipo: "aviso_vencimiento_puntos"; datos: DatosAvisoVencimientoPuntos };

export type TipoCorreo = DatosCorreo["tipo"];

/**
 * Los correos del cobro «a revisar». Van aparte hasta que la cola los admita (migración 0062): la
 * lista de `DatosCorreo` es la misma que la de la base.
 */
export type DatosCorreoCobro =
  | { tipo: "pago_en_revision"; datos: DatosPagoEnRevision }
  | { tipo: "pago_resuelto"; datos: DatosPagoResuelto };

const AZUL = "#000970";
const VERDE = "#90EFC1";
const LAVANDA = "#EDEFFD";
const TEXTO = "#14153F";
const FUENTE = "Montserrat, Arial, Helvetica, sans-serif";

/** Bloque de HTML y su equivalente en texto plano, para no desalinear las dos versiones. */
interface Bloque {
  html: string;
  texto: string;
}

const parrafo = (t: string): Bloque => ({
  html: `<p style="margin:0 0 16px;font-size:15px;line-height:22px;">${escapar(t)}</p>`,
  texto: t,
});

const filas = (items: Array<[string, string]>): Bloque => ({
  html:
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;background:${LAVANDA};border-radius:8px;">` +
    items
      .map(
        ([k, v]) =>
          `<tr><td style="padding:8px 14px;font-size:14px;color:${TEXTO};"><strong>${escapar(k)}</strong></td>` +
          `<td align="right" style="padding:8px 14px;font-size:14px;color:${TEXTO};">${escapar(v)}</td></tr>`,
      )
      .join("") +
    `</table>`,
  texto: items.map(([k, v]) => `${k}: ${v}`).join("\n"),
});

const boton = (etiqueta: string, url: string): Bloque => {
  const u = enlaceSeguro(url);
  return {
    html: `<p style="margin:0 0 16px;"><a href="${escapar(u)}" style="display:inline-block;background:${AZUL};color:#FFFFFF;text-decoration:none;font-weight:bold;font-size:15px;padding:12px 22px;border-radius:8px;">${escapar(etiqueta)}</a></p>`,
    texto: `${etiqueta}: ${u}`,
  };
};

function armar(titulo: string, asunto: string, bloques: Bloque[]): CorreoArmado {
  const cuerpo = bloques.map((b) => b.html).join("");
  const html =
    `<!DOCTYPE html><html lang="es-PE"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapar(asunto)}</title></head>` +
    `<body style="margin:0;padding:0;background:#FFFFFF;font-family:${FUENTE};color:${TEXTO};">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:16px;">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;">` +
    `<tr><td style="background:${AZUL};padding:20px 24px;border-radius:8px 8px 0 0;">` +
    `<span style="font-family:${FUENTE};font-size:22px;font-weight:900;letter-spacing:1px;color:#FFFFFF;">ASPIRE</span></td></tr>` +
    `<tr><td style="height:4px;background:${VERDE};font-size:0;line-height:0;">&nbsp;</td></tr>` +
    `<tr><td style="padding:24px;border:1px solid ${LAVANDA};border-top:0;">` +
    `<h1 style="margin:0 0 16px;font-family:Ubuntu, ${FUENTE};font-size:22px;line-height:28px;color:${AZUL};">${escapar(titulo)}</h1>` +
    cuerpo +
    `<p style="margin:24px 0 0;font-size:12px;line-height:18px;color:${TEXTO};">Desafía los límites. Si tienes dudas, responde este correo.</p>` +
    `</td></tr></table></td></tr></table></body></html>`;
  const texto = [
    titulo,
    "",
    ...bloques.map((b) => b.texto),
    "",
    "Desafía los límites. Si tienes dudas, responde este correo.",
  ]
    .join("\n\n")
    .replace(/\n{3,}/g, "\n\n");
  return { asunto: limpiarAsunto(asunto), html, texto };
}

const saludo = (nombre: string): Bloque => parrafo(`Hola, ${nombre}.`);

function bloqueEntrega(e: EntregaPedido): Bloque {
  if (e.tipo === "domicilio") {
    const items: Array<[string, string]> = [["Entrega a domicilio", e.direccion]];
    if (e.plazo) items.push(["Plazo", e.plazo]);
    return filas(items);
  }
  return filas([
    ["Recojo en", e.local],
    ["Dirección", e.direccion],
    ["Horario", e.horario],
  ]);
}

export function pedidoConfirmado(d: DatosPedidoConfirmado): CorreoArmado {
  const lineasHtml =
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;border-collapse:collapse;">` +
    d.lineas
      .map(
        (l) =>
          `<tr><td style="padding:8px 0;border-bottom:1px solid ${LAVANDA};font-size:14px;">` +
          `<strong>${escapar(l.nombre)}</strong><br>` +
          `<span style="font-size:13px;">Talla ${escapar(l.talla)} · ${escapar(l.color)} · ${l.cantidad} × ${escapar(soles(l.precioUnitario))}</span></td>` +
          `<td align="right" valign="top" style="padding:8px 0;border-bottom:1px solid ${LAVANDA};font-size:14px;">${escapar(soles(l.total))}</td></tr>`,
      )
      .join("") +
    `</table>`;
  const lineasTexto = d.lineas
    .map(
      (l) =>
        `- ${l.nombre} (Talla ${l.talla}, ${l.color}) ${l.cantidad} × ${soles(l.precioUnitario)} = ${soles(l.total)}`,
    )
    .join("\n");
  const montos: Array<[string, string]> = [];
  if (!esCero(d.descuento)) montos.push(["Descuento", `- ${soles(d.descuento)}`]);
  montos.push(["Envío", esCero(d.envio) ? "Gratis" : soles(d.envio)]);
  montos.push(["Total", soles(d.total)]);
  const bloques: Bloque[] = [
    saludo(d.nombre),
    parrafo(`Recibimos tu pago y tu pedido ${d.numero} está confirmado.`),
    { html: lineasHtml, texto: lineasTexto },
    filas(montos),
    bloqueEntrega(d.entrega),
  ];
  if (d.documento) {
    bloques.push(
      parrafo(`Documento: ${enmascararDocumento(d.documento.tipo, d.documento.numero)}`),
    );
  }
  return armar(
    `Tu pedido ${d.numero} está confirmado`,
    `Tu pedido ${d.numero} está confirmado`,
    bloques,
  );
}

export function comprobante(d: DatosComprobante): CorreoArmado {
  return armar(
    `Tu comprobante ${d.comprobante}`,
    `Tu comprobante ${d.comprobante} (pedido ${d.numeroPedido})`,
    [
      saludo(d.nombre),
      parrafo(`SUNAT aceptó el comprobante de tu pedido ${d.numeroPedido}.`),
      filas([
        ["Comprobante", d.comprobante],
        ["Total", soles(d.total)],
      ]),
      boton("Ver comprobante (PDF)", d.urlPdf),
    ],
  );
}

export function pedidoDespachado(d: DatosPedidoDespachado): CorreoArmado {
  return armar(`Tu pedido ${d.numero} va en camino`, `Tu pedido ${d.numero} va en camino`, [
    saludo(d.nombre),
    parrafo("Ya despachamos tu pedido."),
    filas([
      ["Envío por", d.transportista],
      ["Guía", d.guia],
      ["Plazo", d.plazo],
    ]),
  ]);
}

export function listoParaRecoger(d: DatosRecojo): CorreoArmado {
  return armar(
    `Tu pedido ${d.numero} está listo para recoger`,
    `Tu pedido ${d.numero} está listo para recoger`,
    [
      saludo(d.nombre),
      parrafo(
        `Ya puedes recoger tu pedido ${d.numero}. Lo guardamos hasta el ${fechaCorta(d.fechaLimite)}.`,
      ),
      filas([
        ["Local", d.local],
        ["Dirección", d.direccion],
        ["Horario", d.horario],
        ["Fecha límite", fechaCorta(d.fechaLimite)],
      ]),
    ],
  );
}

export function recordatorioRecojo(d: DatosRecordatorioRecojo): CorreoArmado {
  const dias = d.diasRestantes ?? 2;
  const quedan = dias === 1 ? "queda 1 día" : `quedan ${dias} días`;
  return armar(
    `Recoge tu pedido ${d.numero}: ${quedan}`,
    `Recoge tu pedido ${d.numero}: ${quedan}`,
    [
      saludo(d.nombre),
      parrafo(
        `Tu pedido ${d.numero} sigue esperándote y ${quedan} para recogerlo (hasta el ${fechaCorta(d.fechaLimite)}).`,
      ),
      filas([
        ["Local", d.local],
        ["Dirección", d.direccion],
        ["Horario", d.horario],
      ]),
    ],
  );
}

const MOTIVOS: Record<MotivoCancelacion, string> = {
  recojo_vencido: "No recogiste tu pedido dentro del plazo.",
  pago_tardio_sin_stock: "Tu pago llegó cuando ya no teníamos stock disponible de tus productos.",
  cancelado_desde_erp: "Tuvimos que cancelar tu pedido.",
};

export function pedidoCancelado(d: DatosPedidoCancelado): CorreoArmado {
  const dias = d.diasDevolucion === 1 ? "1 día" : `${d.diasDevolucion} días`;
  return armar(`Cancelamos tu pedido ${d.numero}`, `Cancelamos tu pedido ${d.numero}`, [
    saludo(d.nombre),
    parrafo(MOTIVOS[d.motivo]),
    parrafo(
      `Te devolvemos ${soles(d.montoDevuelto)}. Lo verás en tu medio de pago en unos ${dias}.`,
    ),
  ]);
}

/** No promete un plazo de respuesta (RV-P2). */
export function pagoEnRevision(d: DatosPagoEnRevision): CorreoArmado {
  return armar("Estamos revisando tu pago", `Estamos revisando el pago de tu pedido ${d.numero}`, [
    saludo(d.nombre),
    parrafo(
      `Recibimos un pago de ${importe(d.monto, d.moneda)} por tu pedido ${d.numero}, pero todavía no podemos confirmarlo. Lo estamos revisando.`,
    ),
    parrafo("Por favor, no pagues otra vez. Te avisaremos por este correo cuando esté resuelto."),
  ]);
}

export function pagoResuelto(d: DatosPagoResuelto): CorreoArmado {
  const monto = importe(d.monto, d.moneda);
  if (d.resolucion === "atendido") {
    return armar("Ya atendimos tu pago", `Ya atendimos el pago de tu pedido ${d.numero}`, [
      saludo(d.nombre),
      parrafo(`Terminamos de revisar tu pago de ${monto} por el pedido ${d.numero}.`),
    ]);
  }
  return armar("Devolvimos tu pago", `Devolvimos el pago de tu pedido ${d.numero}`, [
    saludo(d.nombre),
    parrafo(`Te devolvimos ${monto} del pago de tu pedido ${d.numero}.`),
    parrafo(
      `Puede tardar hasta ${String(d.diasDevolucion)} días en verse en tu medio de pago: depende de tu banco.`,
    ),
  ]);
}

/** Arma el correo de un cobro «a revisar» según su tipo. */
export function armarCorreoCobro(entrada: DatosCorreoCobro): CorreoArmado {
  return entrada.tipo === "pago_en_revision"
    ? pagoEnRevision(entrada.datos)
    : pagoResuelto(entrada.datos);
}

export function alertaTienda(d: DatosAlertaTienda): CorreoArmado {
  return armar("Alerta de la tienda virtual", "Alerta de la tienda virtual", [
    parrafo(d.resumen),
    boton("Abrir en el ERP", d.urlErp),
  ]);
}

export function codigoVerificacion(d: DatosCodigoVerificacion): CorreoArmado {
  return armar("Tu código para ver tus compras", "Tu código para ver tus compras en Aspire", [
    parrafo("Hola."),
    parrafo("Escribe este código en la web para ver las compras que hiciste en nuestras tiendas:"),
    {
      html: `<p style="margin:0 0 16px;font-size:32px;font-weight:bold;letter-spacing:8px;color:${AZUL};">${escapar(d.codigo)}</p>`,
      texto: d.codigo,
    },
    parrafo(`Vence en ${d.minutos} minutos y sirve una sola vez.`),
    parrafo("Si no lo pediste, ignora este correo: nadie verá tus compras sin el código."),
  ]);
}

export function codigoPuntos(d: DatosCodigoPuntos): CorreoArmado {
  return armar("Tu código para usar tus puntos", "Tu código para usar tus puntos Aspire", [
    parrafo("Hola."),
    parrafo(
      `Dale este código a quien te atiende para usar ${String(d.puntos)} puntos (${soles(d.monto)} de descuento):`,
    ),
    {
      html: `<p style="margin:0 0 16px;font-size:32px;font-weight:bold;letter-spacing:8px;color:${AZUL};">${escapar(d.codigo)}</p>`,
      texto: d.codigo,
    },
    parrafo(`Vence en ${d.minutos} minutos y sirve una sola vez.`),
    parrafo("Si no lo pediste, no lo compartas con nadie: sin el código nadie usa tus puntos."),
  ]);
}

export function terminosPuntos(d: DatosTerminosPuntos): CorreoArmado {
  return armar("Te inscribiste en Puntos Aspire", "Bienvenida a Puntos Aspire", [
    saludo(d.nombre),
    parrafo("Ya estás en Puntos Aspire. Estos son los términos que aceptaste:"),
    ...d.parrafos.map((p) => parrafo(p)),
    parrafo(`Versión de los términos: ${d.version}.`),
  ]);
}

export function avisoVencimientoPuntos(d: DatosAvisoVencimientoPuntos): CorreoArmado {
  return armar(`Tus ${String(d.puntos)} puntos vencen pronto`, `Tus puntos vencen el ${d.vencen}`, [
    saludo(d.nombre),
    parrafo(
      `Tus ${String(d.puntos)} puntos (${soles(d.valor)}) vencen el ${d.vencen}. Una compra en cualquiera de nuestras tiendas o en la web los mantiene vigentes.`,
    ),
  ]);
}

/** Punto de entrada único para el worker: arma el correo según su tipo. */
export function armarCorreo(entrada: DatosCorreo): CorreoArmado {
  switch (entrada.tipo) {
    case "pedido_confirmado":
      return pedidoConfirmado(entrada.datos);
    case "comprobante":
      return comprobante(entrada.datos);
    case "pedido_despachado":
      return pedidoDespachado(entrada.datos);
    case "listo_para_recoger":
      return listoParaRecoger(entrada.datos);
    case "recordatorio_recojo":
      return recordatorioRecojo(entrada.datos);
    case "pedido_cancelado":
      return pedidoCancelado(entrada.datos);
    case "alerta_tienda":
      return alertaTienda(entrada.datos);
    case "codigo_verificacion":
      return codigoVerificacion(entrada.datos);
    case "codigo_puntos":
      return codigoPuntos(entrada.datos);
    case "terminos_puntos":
      return terminosPuntos(entrada.datos);
    case "aviso_vencimiento_puntos":
      return avisoVencimientoPuntos(entrada.datos);
  }
}
