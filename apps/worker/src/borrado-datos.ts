// Borrado automático de datos personales (docs/modulos/clientes.md, sección 14.8, C20 y C26; Ley
// 29733): una vez al día vacía los pedidos web que nunca llegaron a venta y el contacto de los casos
// de garantía cerrados, cuando cumplen su plazo.
//
// Apagado por defecto (CA-P13): mientras `BORRADO_DATOS_AUTOMATICO` no sea `si`, la tarea solo cuenta
// lo que borraría y lo escribe en el registro. No se puede deshacer, así que se mira ese número antes
// de encenderlo. La regla vive en `core`; los registros llevan cuántos, nunca datos.

export const COLA_BORRADO_DATOS = "borrar_datos_vencidos";
/** Cada día a las 5 a. m. de Lima, después de las otras limpiezas. */
export const CRON_BORRADO_DATOS = "0 5 * * *";

/** Lee el interruptor. Un valor que no es `si`, `no` ni vacío no arranca: no se adivina. */
export function leerBorradoAutomatico(entorno: Record<string, string | undefined>): boolean {
  const valor = entorno.BORRADO_DATOS_AUTOMATICO?.trim() ?? "";
  if (valor === "si") return true;
  if (valor === "" || valor === "no") return false;
  throw new Error("BORRADO_DATOS_AUTOMATICO debe ser «si» o «no».");
}

type Opciones = { soloContar: boolean };

export interface DependenciasBorradoDatos {
  activo: boolean;
  pedidos: (o: Opciones) => Promise<{ pedidos: number }>;
  casos: (o: Opciones) => Promise<{ casos: number }>;
  registro: (linea: string) => void;
}

/** Pedidos y casos: si uno falla, el otro igual corre y el error sube. */
export async function manejarBorradoDatos(deps: DependenciasBorradoDatos): Promise<void> {
  const opciones = { soloContar: !deps.activo };
  const [pedidos, casos] = await Promise.allSettled([deps.pedidos(opciones), deps.casos(opciones)]);
  const p = pedidos.status === "fulfilled" ? pedidos.value.pedidos : 0;
  const c = casos.status === "fulfilled" ? casos.value.casos : 0;
  if (p + c > 0) {
    const cuantos = `${String(p)} pedido(s) web y ${String(c)} caso(s) de garantía`;
    deps.registro(
      deps.activo
        ? `[worker] datos personales borrados por plazo: ${cuantos}.`
        : `[worker] borrado automático apagado: ${cuantos} ya cumplieron su plazo.`,
    );
  }
  if (pedidos.status === "rejected") throw pedidos.reason as Error;
  if (casos.status === "rejected") throw casos.reason as Error;
}

export const COLAS_BORRADO_DATOS = {
  borrar: {
    name: COLA_BORRADO_DATOS,
    // Una a la vez; si falla, la del día siguiente la repite (lo ya vaciado no se toca otra vez).
    options: { policy: "exclusive", retryLimit: 0 },
  },
  cron: CRON_BORRADO_DATOS,
  zonaHoraria: "America/Lima",
} as const;
