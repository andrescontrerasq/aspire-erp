// Quién atendió la venta (docs/modulos/pos.md, sección 4). Función pura.
import { autorizar, ErrorNoAutorizado, type Actor } from "../acceso";
import { ErrorDeNegocio } from "../errores";

/**
 * La vendedora que atendió. Sin elección, atendió quien cobra. Si se elige a otra, debe estar
 * activa y tener `ventas.vender` en la tienda de la caja. Devuelve su id o lanza
 * `ErrorDeNegocio` (`VENDEDORA_INVALIDA`).
 */
export function vendedoraQueAtendio(datos: {
  cobra: Actor;
  /** `null` = la misma persona que cobra. */
  elegida: Actor | null;
  localId: string;
  ahora: Date;
}): string {
  if (datos.elegida === null) return datos.cobra.id;
  try {
    autorizar(datos.elegida, "ventas.vender", { localId: datos.localId, ahora: datos.ahora });
  } catch (error) {
    if (error instanceof ErrorNoAutorizado) {
      throw new ErrorDeNegocio(
        "VENDEDORA_INVALIDA",
        "Quien atendió debe ser una vendedora activa de esta tienda.",
        { cause: error },
      );
    }
    throw error;
  }
  return datos.elegida.id;
}
