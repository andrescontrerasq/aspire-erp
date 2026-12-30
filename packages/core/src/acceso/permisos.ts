import { ErrorDeNegocio } from "../errores";
import { estaVigente } from "./vigencia";

export const ROLES = [
  "admin",
  "operaciones",
  "encargada",
  "vendedora",
  "contador",
  "compras",
  "gerente",
  "ventas_online",
] as const;
export type Rol = (typeof ROLES)[number];

/** Roles que operan solo los locales asignados en `usuario_local`. El resto ve todos. */
export const ROLES_CON_LOCAL: readonly Rol[] = ["encargada", "vendedora"];

/** "todos" = cualquier local · "local" = solo los locales asignados. Sin entrada = no permitido. */
type Alcance = "todos" | "local";
type Permiso = Partial<Record<Rol, Alcance>>;

const T = "todos";
const L = "local";

/**
 * Matriz de permisos aprobada en docs/modulos/acceso.md, sección 4.
 * `compras` compra y no libera; `gerente` libera y consulta, pero no administra;
 * `ventas_online` atiende los pedidos por chat y no cambia precios ni ve costos
 * (docs/modulos/pedidos-mensaje.md, sección 10).
 * Cambiarla exige cambiar primero el documento y la prueba `permisos.test.ts`.
 */
const PERMISOS = {
  // Acceso
  "usuarios.ver": { admin: T, encargada: L },
  "usuarios.gestionar": { admin: T },
  "maestros.gestionar": { admin: T },
  "auditoria.ver": { admin: T, contador: T },
  // Catálogo
  "catalogo.ver": {
    admin: T,
    operaciones: T,
    encargada: T,
    vendedora: T,
    compras: T,
    gerente: T,
    ventas_online: T,
  },
  "catalogo.gestionar": { admin: T, operaciones: T },
  "etiquetas.imprimir": { admin: T, operaciones: T, encargada: L, compras: T },
  "precios.gestionar": { admin: T },
  "costos.ver": { admin: T, operaciones: T, compras: T, gerente: T },
  // Clientes
  "clientes.gestionar": { admin: T, encargada: L, vendedora: L, ventas_online: T },
  /** Lista y ficha con datos mínimos. La ficha es de la empresa, no de una tienda (clientes.md, sección 5). */
  "clientes.ver": { admin: T, encargada: T, gerente: T, ventas_online: T },
  /** Teléfono, correo, dirección, fecha de nacimiento, marketing e historial de contacto. */
  "clientes.ver_contacto": { admin: T, encargada: T, ventas_online: T },
  /** Editar la ficha, desactivar, reactivar y los consentimientos. */
  "clientes.editar": { admin: T, encargada: T, ventas_online: T },
  "clientes.asignar_lista": { admin: T },
  "clientes.exportar": { admin: T },
  /** Quitar el vínculo de la ficha con una cuenta de la web («Mis compras», mis-compras.md, regla 9). */
  "clientes.quitar_vinculo_web": { admin: T },
  /** Unir dos fichas duplicadas (clientes.md, sección 13, F1 y FU-P1; aprobada el 2026-12-16). */
  "clientes.fusionar": { admin: T },
  // Derecho de cancelación (clientes.md, C1 y CA-P1; aprobada el 2026-12-16): solo admin.
  "clientes.cancelar_datos": { admin: T },
  // CRM (crm.md, sección 5; aprobada el 2026-12-15). «L» de la encargada: clientes con tienda
  // principal en una de sus tiendas o que compraron en ellas en 365 días (CR-P1).
  /** Ficha comercial, segmentos y resumen. */
  "crm.ver": { admin: T, encargada: L, gerente: T, ventas_online: T },
  /** Margen por cliente. */
  "crm.ver_margen": { admin: T, gerente: T },
  /** Lista con teléfono, WhatsApp y registrar el resultado. Exige `clientes.ver_contacto`. */
  "crm.contactar": { admin: T, encargada: L, ventas_online: T },
  /** Segmentos, pausa entre contactos y plantillas. */
  "crm.parametros": { admin: T },
  /** Segmento y lo que suele comprar, en la caja. */
  "crm.ver_en_caja": { admin: T, encargada: L, vendedora: L },
  // Seguimiento y campañas (crm.md, sección 13.9; aprobada el 2026-12-16, SG-P1).
  /** Ver y cerrar tareas y crear manuales. Vendedora y ventas_online: solo las suyas (lo filtra el servicio). */
  "crm.tareas": { admin: T, encargada: L, vendedora: L, ventas_online: T },
  /** Reasignar, ver las del equipo y crear tareas para otra persona. */
  "crm.tareas_asignar": { admin: T, encargada: L },
  /** Recordatorios de temporada. */
  "crm.recordatorios": { admin: T },
  /** Crear y lanzar campañas (con puntos de regalo, solo admin: S21). */
  "crm.campanas": { admin: T },
  // Puntos (puntos.md, sección 3; aprobada el 2026-12-15).
  /** Saldo y movimientos de un cliente. */
  "puntos.ver": { admin: T, encargada: L, vendedora: L, gerente: T, ventas_online: T },
  /** Inscribir y retirar. */
  "puntos.inscribir": { admin: T, encargada: L, vendedora: L, ventas_online: T },
  /** Pedir el código y aplicar el canje. */
  "puntos.canjear": { admin: T, encargada: L, vendedora: L, ventas_online: T },
  /** Ajuste a mano con motivo (P10). */
  "puntos.ajustar": { admin: T },
  "puntos.parametros": { admin: T },
  /** Pasivo y costo del programa, sin datos de clientes. */
  "puntos.reportes": { admin: T, contador: T, gerente: T },
  // Proveedores
  "proveedores.gestionar": { admin: T, operaciones: T, compras: T },
  // Inventario
  "stock.ver": {
    admin: T,
    operaciones: T,
    encargada: T,
    vendedora: T,
    compras: T,
    gerente: T,
    ventas_online: T,
  },
  "inventario.contar": { admin: T, operaciones: T, encargada: L, vendedora: L },
  "inventario.ajustar": { admin: T, operaciones: T, encargada: L },
  "inventario.aprobar_ajuste": { admin: T, operaciones: T },
  "transferencias.gestionar": { admin: T, operaciones: T, encargada: L },
  "transferencias.recibir": { admin: T, operaciones: T, encargada: L },
  /** Definir el mínimo y el máximo por SKU y almacén (inventario.md, sección 16.4). */
  "stock_minimo.gestionar": { admin: T, operaciones: T },
  // Compras
  "compras.gestionar": { admin: T, operaciones: T, compras: T },
  // Los niveles (quién da la 1.ª, 2.ª y 3.ª según el monto) son reglas del módulo de compras.
  "compras.liberar": { admin: T, operaciones: T, gerente: T },
  "compras.recibir": { admin: T, operaciones: T, encargada: L },
  "compras.ver_documentos": { admin: T, operaciones: T, contador: T, compras: T, gerente: T },
  // Caja y POS
  "caja.abrir_cerrar": { admin: T, encargada: L },
  "caja.movimientos": { admin: T, encargada: L },
  "ventas.vender": { admin: T, encargada: L, vendedora: L },
  "ventas.aprobar": { admin: T, encargada: L },
  "ventas.aprobar_bajo_costo": { admin: T },
  "ventas.devolver": { admin: T, encargada: L },
  // Comprobantes
  "comprobantes.ver": { admin: T, encargada: L, vendedora: L, contador: T },
  "comprobantes.reintentar": { admin: T, contador: T },
  /** Reanudar la cola de envío a SUNAT pausada por la cuenta de Nubefact (facturacion.md, E2b). */
  "comprobantes.reanudar": { admin: T },
  // Guías de remisión de las transferencias (docs/modulos/facturacion.md, 13.11)
  /** Una encargada, las que salen de su tienda o llegan a ella (hasta recibir, solo lo justo). */
  "guias.ver": { admin: T, operaciones: T, encargada: L, contador: T },
  /** Emitir, descartar, consultar y reintentar: por el local de partida. */
  "guias.emitir": { admin: T, operaciones: T, encargada: L },
  /** Registrar una guía hecha en SUNAT, una baja o un evento. */
  "guias.registrar_sunat": { admin: T, operaciones: T, contador: T },
  /** Documento y licencia del conductor, y el PDF: por el local de partida. */
  "guias.ver_conductor": { admin: T, operaciones: T, encargada: L, contador: T },
  // Tienda virtual (docs/modulos/tienda.md, sección 8, punto 29)
  /** Ver el aviso de eventos a la tienda que fallaron y volver a enviarlos. */
  "tienda.eventos": { admin: T, operaciones: T },
  // Cupones (docs/modulos/cupones.md, sección 5; tienda.md 11b, punto 12)
  /** Crear, editar, desactivar y ver los usos de los cupones. Usarlos no pide esta acción. */
  "cupones.gestionar": { admin: T, gerente: T },
  /** Zonas, destinos, tarifas y plazos de envío (envios.md, sección 5). Ver el tarifario no la pide. */
  "envios.gestionar": { admin: T },
  // Personalización con adelanto (personalizacion.md, sección 9; aprobada el 2026-12-17)
  /** Armar el pedido, cobrar el adelanto y el saldo en la caja, y entregarlo. */
  "personalizacion.registrar": { admin: T, encargada: L, vendedora: L },
  /** Enviar al taller, recibir con el costo del sublimado, rehacer y corregir el detalle. */
  "personalizacion.gestionar": { admin: T, operaciones: T, encargada: L },
  /** Cancelar con devolución del adelanto y marcar abandonado. */
  "personalizacion.cancelar": { admin: T, encargada: L },
  "personalizacion.tarifas": { admin: T },
  // Personal y asistencia (trabajador.md, sección 9; aprobada el 2026-12-17)
  /** Crear y editar fichas, cese, PIN de asistencia y feriados. */
  "personal.fichas": { admin: T },
  /** Ver documento, teléfono y contacto de emergencia del trabajador. */
  "personal.datos_personales": { admin: T, contador: T },
  /** Horarios y cambios de un día. */
  "personal.horarios": { admin: T, encargada: L },
  /** Corregir y anular marcas, autorizar horas extra (nunca las propias: lo verifica core). */
  "personal.corregir": { admin: T, encargada: L },
  /** Ver asistencia y resúmenes y bajar el Excel. */
  "personal.asistencia": { admin: T, encargada: L, contador: T, gerente: T },
  /** Análisis → Personal (ventas por hora-persona). */
  "personal.analisis": { admin: T, gerente: T },
  // Comisiones (comisiones.md, sección 9; aprobada el 2026-12-18)
  /** Esquema y tasas. */
  "comisiones.esquema": { admin: T },
  /** Metas del mes (la encargada, de su tienda y hasta fin del mes anterior: lo verifica core). */
  "comisiones.metas": { admin: T, encargada: L },
  /** Comisiones de otras, su detalle y el Excel. */
  "comisiones.ver": { admin: T, encargada: L, contador: T, gerente: T },
  /** Cerrar el mes y ajustes. */
  "comisiones.cerrar": { admin: T },
  // Impuestos del mes y límite del RER (contabilidad.md §12, RE-P5; aprobada el 2026-12-30)
  /** IGV y cuota del RER estimados y lo acumulado del año frente al tope. */
  "impuestos.ver": { admin: T, contador: T, gerente: T },
  /** Registros de ventas y compras para el contador: llevan DNI y nombres (§12.5; Ley 29733). */
  "impuestos.registros": { admin: T, contador: T },
  // Cuadro de banco y efectivo (contabilidad.md §12.6, CB-P3; aprobado el 2026-12-30)
  /** Ver el cuadro y los saldos de cada cuenta de dinero. */
  "dinero.ver": { admin: T, contador: T, gerente: T },
  /** Anotar, sustentar y anular movimientos manuales. */
  "dinero.registrar": { admin: T, contador: T },
  /** Cuentas de dinero, a qué cuenta va cada medio y saldos iniciales. */
  "dinero.cuentas": { admin: T },
  // Importaciones (importaciones.md, sección 11; aprobada el 2026-12-19). Liberar y recibir usan
  // `compras.liberar` y `compras.recibir`; los montos, `compras.ver_documentos` y `costos.ver`.
  /** Expediente, factura comercial, DUA y gastos. */
  "importaciones.gestionar": { admin: T, operaciones: T, compras: T },
  /** Liquidar (IM-P12): distinto de quien creó el expediente (separación de funciones). */
  "importaciones.liquidar": { admin: T, gerente: T },
  // Número de serie y garantía (garantias.md, sección 11; aprobada el 2026-12-19). Capturar series
  // no tiene permiso aparte: lo hace quien ya puede recibir, transferir, contar, vender o despachar.
  /**
   * Consulta de garantía por serie o comprobante. La serie y el plazo, en todas las tiendas; la
   * venta con su cliente, solo la de su tienda (lo filtra core).
   */
  "series.consultar": { admin: T, operaciones: T, encargada: T, vendedora: T, ventas_online: T },
  /** `controla_serie`, registro de series existentes y desactivación (GS-P4). */
  "series.activar": { admin: T },
  /** Ver casos: compras, en lectura y sin datos del cliente (11.1 y 11.3). */
  "garantias.ver": {
    admin: T,
    operaciones: T,
    encargada: L,
    vendedora: L,
    compras: T,
    ventas_online: T,
  },
  /** Abrir el caso y la constancia (ventas_online, el de un pedido por chat). */
  "garantias.recibir": { admin: T, encargada: L, vendedora: L, ventas_online: T },
  /** Enviar al proveedor, anotar la respuesta, costos y la unidad en el almacén de garantía. */
  "garantias.gestionar": { admin: T, operaciones: T, encargada: L },
  /** Resolver y cerrar con el cliente; la nota de crédito pide además `ventas.devolver`. */
  "garantias.resolver": { admin: T, encargada: L },
  /** Abrir un caso vencido o sin garantía (GS-P10). */
  "garantias.excepcion": { admin: T },
  /** Plazos de garantía en marca y producto. */
  "garantias.plazos": { admin: T },
  /** Análisis → Garantías (operaciones, sin montos de venta: lo filtra core). */
  "garantias.analisis": { admin: T, operaciones: T, gerente: T },
  // Pedidos por mensaje (docs/modulos/pedidos-mensaje.md, sección 10)
  "pedidos.crear": { admin: T, operaciones: T, encargada: L, ventas_online: T },
  /** La vendedora, los de su tienda (pedido-web.md, PW10; tienda.md 11b). */
  "pedidos.ver": {
    admin: T,
    operaciones: T,
    encargada: L,
    vendedora: L,
    gerente: T,
    ventas_online: T,
  },
  /** Confirma el Yape o Plin (hoy el área de cuentas por cobrar la cubren admin y gerente). */
  "pedidos.confirmar_pago": { admin: T, gerente: T },
  /** Despacho desde el almacén central (logística; hoy la cubre operaciones). */
  "pedidos.despachar": { admin: T, operaciones: T },
  /**
   * Despacha un pedido web que sale del almacén de su tienda (pago-web.md, sección 6, DW-02;
   * tienda.md 11b). Solo del local del almacén de salida. **Revisión manual.**
   */
  "pedidos.despachar_tienda": { admin: T, encargada: L, vendedora: L },
  "pedidos.entregar_recojo": { admin: T, encargada: L, vendedora: L },
  "pedidos.cancelar": { admin: T, operaciones: T, encargada: L },
  /** Cancela un pedido ya pagado que no salió (nota de crédito y reembolso; sección 14). */
  "pedidos.cancelar_pagado": { admin: T, gerente: T },
  /** «Pago a revisar» y devolución fallida por la pasarela (pago-web.md, sección 6, P14). */
  "pagos_web.resolver": { admin: T },
  // Reportes
  "reportes.ventas": { admin: T, operaciones: T, encargada: L, contador: T, gerente: T },
  "reportes.margen": { admin: T, operaciones: T, gerente: T },
  "reportes.stock": { admin: T, operaciones: T, encargada: L, compras: T, gerente: T },
} as const satisfies Record<string, Permiso>;

export type Accion = keyof typeof PERMISOS;
export const ACCIONES = Object.keys(PERMISOS) as readonly Accion[];

/** Acciones en las que quien creó el documento no puede aprobarlo o recibirlo. */
const CON_SEPARACION_DE_FUNCIONES: ReadonlySet<Accion> = new Set<Accion>([
  "inventario.aprobar_ajuste",
  "transferencias.recibir",
  "compras.liberar",
  "pedidos.confirmar_pago",
  "importaciones.liquidar",
]);

/** Quién actúa. Se arma en el servidor a partir de la sesión, nunca con datos del cliente. */
export interface Actor {
  id: string;
  rol: Rol;
  locales: readonly string[];
  activo: boolean;
  /** Último día (calendario de Lima, `YYYY-MM-DD`) en que puede entrar. `null` = sin fin. */
  vigenteHasta: string | null;
}

export interface ContextoAutorizacion {
  /** Local del recurso que se toca (la tienda de la caja, el almacén del ajuste…). */
  localId?: string;
  /** Usuario que creó el documento; obligatorio en acciones con separación de funciones. */
  creadoPor?: string;
  ahora?: Date;
}

export type MotivoRechazo = "inactivo" | "vencido" | "rol" | "local" | "separacion_funciones";

const MENSAJES: Record<MotivoRechazo, string> = {
  inactivo: "Tu usuario está desactivado.",
  vencido: "Tu acceso venció. Pide a la central que lo renueve.",
  rol: "Tu rol no permite esta acción.",
  local: "No tienes permiso para esta acción en este local.",
  separacion_funciones: "Quien creó el documento no puede aprobarlo ni recibirlo.",
};

export class ErrorNoAutorizado extends ErrorDeNegocio {
  override readonly name = "ErrorNoAutorizado";
  readonly accion: Accion;
  readonly motivo: MotivoRechazo;

  constructor(accion: Accion, motivo: MotivoRechazo) {
    super("NO_AUTORIZADO", MENSAJES[motivo]);
    this.accion = accion;
    this.motivo = motivo;
  }
}

function alcanceDe(rol: Rol, accion: Accion): Alcance | undefined {
  const permiso: Permiso = PERMISOS[accion];
  return permiso[rol];
}

function puedeEntrar(actor: Actor, ahora: Date): MotivoRechazo | undefined {
  if (!actor.activo) return "inactivo";
  if (!estaVigente(actor.vigenteHasta, ahora)) return "vencido";
  return undefined;
}

/**
 * Verifica que el actor pueda hacer la acción. No devuelve nada si puede;
 * si no, lanza `ErrorNoAutorizado` con el motivo.
 */
export function autorizar(actor: Actor, accion: Accion, contexto: ContextoAutorizacion = {}): void {
  const { localId, creadoPor, ahora = new Date() } = contexto;

  const bloqueo = puedeEntrar(actor, ahora);
  if (bloqueo) throw new ErrorNoAutorizado(accion, bloqueo);

  const alcance = alcanceDe(actor.rol, accion);
  if (!alcance) throw new ErrorNoAutorizado(accion, "rol");

  if (alcance === "local" && (localId === undefined || !actor.locales.includes(localId))) {
    throw new ErrorNoAutorizado(accion, "local");
  }

  if (CON_SEPARACION_DE_FUNCIONES.has(accion)) {
    if (creadoPor === undefined) {
      // Error de programación: la acción no se puede evaluar sin saber quién creó el documento.
      throw new Error(`autorizar("${accion}") requiere creadoPor en el contexto`);
    }
    if (creadoPor === actor.id) throw new ErrorNoAutorizado(accion, "separacion_funciones");
  }
}

/**
 * Locales en los que el actor puede hacer la acción, para filtrar listados en el servidor.
 * `"todos"` si no hay que filtrar; lista vacía si no puede en ninguno.
 */
export function localesPermitidos(
  actor: Actor,
  accion: Accion,
  ahora: Date = new Date(),
): "todos" | readonly string[] {
  if (puedeEntrar(actor, ahora)) return [];
  const alcance = alcanceDe(actor.rol, accion);
  if (!alcance) return [];
  return alcance === "todos" ? "todos" : actor.locales;
}

/** Si el actor puede hacer la acción en al menos un local (para mostrar menús y botones). */
export function puedeEnAlgunLocal(actor: Actor, accion: Accion, ahora: Date = new Date()): boolean {
  const alcance = localesPermitidos(actor, accion, ahora);
  return alcance === "todos" || alcance.length > 0;
}
