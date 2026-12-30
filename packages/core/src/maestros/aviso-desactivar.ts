// Aviso antes de desactivar un local con pedidos o turnos pendientes (docs/modulos/recojo-tienda.md,
// sección 8). Función pura.

export interface PendientesDeLocal {
  /** Por chat y de la web, pagados: por despachar o por recoger. */
  porEntregar: number;
  /** Por chat y de la web, con la reserva vigente: si pagan, también salen de este local. */
  esperandoPago: number;
  /** De personalización, sin entregar ni cerrar. */
  personalizacion: number;
  /** Turnos de caja sin cerrar. */
  turnosAbiertos: number;
}

const contar = (n: number, uno: string, varios: string) => `${String(n)} ${n === 1 ? uno : varios}`;

/** La pregunta que se muestra antes de desactivar; nulo si no hay nada pendiente. */
export function avisoAlDesactivarLocal(nombre: string, p: PendientesDeLocal): string | null {
  const partes: string[] = [];
  if (p.porEntregar > 0) {
    partes.push(
      `${contar(p.porEntregar, "pedido pagado", "pedidos pagados")} por despachar o recoger. Desactivar no impide atenderlos desde Pedidos.`,
    );
  }
  if (p.esperandoPago > 0) {
    partes.push(
      `${contar(p.esperandoPago, "pedido", "pedidos")} esperando pago. Si pagan a tiempo, también saldrán de aquí.`,
    );
  }
  if (p.personalizacion > 0) {
    partes.push(
      `${contar(p.personalizacion, "pedido", "pedidos")} de personalización sin entregar. Se entregan en la caja, que deja de funcionar al desactivar el local.`,
    );
  }
  if (p.turnosAbiertos > 0) {
    partes.push(
      `${contar(p.turnosAbiertos, "turno de caja abierto", "turnos de caja abiertos")}. Ciérralo antes: con el local desactivado no se puede cerrar.`,
    );
  }
  if (partes.length === 0) return null;
  return [
    `${nombre} tiene pendiente:`,
    ...partes.map((x) => `• ${x}`),
    "",
    "¿Desactivar igual?",
  ].join("\n");
}
