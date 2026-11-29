// Límite de solicitudes por token y ruta (docs/modulos/tienda.md, sección 11). Ventana fija en
// memoria: la API corre en una sola instancia. Puro: la hora se recibe, no se lee.

export interface ResultadoLimite {
  permitido: boolean;
  /** Segundos hasta que se libera la ventana (solo si no se permitió). */
  reintentarEnSegundos: number;
}

export class LimiteDeSolicitudes {
  private readonly ventanas = new Map<string, { desde: number; usadas: number }>();

  constructor(private readonly ventanaMs: number = 60_000) {}

  intentar(clave: string, maximo: number, ahoraMs: number): ResultadoLimite {
    this.limpiar(ahoraMs);
    const actual = this.ventanas.get(clave);
    if (!actual || ahoraMs - actual.desde >= this.ventanaMs) {
      this.ventanas.set(clave, { desde: ahoraMs, usadas: 1 });
      return { permitido: true, reintentarEnSegundos: 0 };
    }
    if (actual.usadas >= maximo) {
      const falta = this.ventanaMs - (ahoraMs - actual.desde);
      return { permitido: false, reintentarEnSegundos: Math.max(1, Math.ceil(falta / 1000)) };
    }
    actual.usadas += 1;
    return { permitido: true, reintentarEnSegundos: 0 };
  }

  /** Olvida las ventanas vencidas para que el mapa no crezca sin fin. */
  private limpiar(ahoraMs: number): void {
    if (this.ventanas.size < 1000) return;
    for (const [clave, v] of this.ventanas) {
      if (ahoraMs - v.desde >= this.ventanaMs) this.ventanas.delete(clave);
    }
  }
}
