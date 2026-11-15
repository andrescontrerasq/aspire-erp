"use client";

import { useSyncExternalStore } from "react";

const sinSuscripcion = () => () => {};

/**
 * `false` en el HTML que manda el servidor y hasta que React toma la página; luego `true`.
 * Los formularios que envían con `onSubmit` deshabilitan su botón mientras sea `false`: si se
 * pulsa antes, el navegador envía el formulario por su cuenta (GET con los campos en la URL) y
 * la acción no se ejecuta, o se salta la confirmación.
 */
export function usePaginaLista(): boolean {
  return useSyncExternalStore(
    sinSuscripcion,
    () => true,
    () => false,
  );
}
