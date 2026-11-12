import { anchoFila, armarEtiquetas, obtenerFormatoEtiqueta, puedeEnAlgunLocal } from "@aspire/core";
import type { Metadata } from "next";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { BotonImprimir } from "../boton-imprimir";
import { HojaEtiquetas } from "../hoja";

export const metadata: Metadata = { title: "Fila de prueba" };

/**
 * Una fila completa del rollo con una etiqueta de ejemplo en cada columna, cada una con un
 * marco 0.6 mm hacia adentro del borde: si un marco sale cortado o corrido, el formato en
 * Empresa (ancho, margen, separación) o el papel del driver no calzan con el rollo.
 */
export default async function PaginaEtiquetaPrueba() {
  const { actor } = await requerirSesion();
  if (
    !puedeEnAlgunLocal(actor, "maestros.gestionar") &&
    !puedeEnAlgunLocal(actor, "etiquetas.imprimir")
  ) {
    return (
      <main className="p-8">
        <SinPermiso />
      </main>
    );
  }
  const formato = await obtenerFormatoEtiqueta(actor);
  const { etiquetas } = armarEtiquetas(
    [{ skuId: "prueba", copias: formato.columnas }],
    [
      {
        id: "prueba",
        codigoSku: "PRUEBA",
        nombre: `Prueba ${String(formato.anchoMm)} × ${String(formato.altoMm)} mm Camiseta Pro Temporada 2026`,
        talla: "M",
        color: "Azul",
        activo: true,
        precioBase: "59.90",
        codigoPrincipal: { codigo: "2900000000018", tipo: "interno" },
      },
    ],
    formato,
  );

  return (
    <main>
      <div className="no-imprimir space-y-3 border-b bg-card p-6">
        <div className="flex flex-wrap items-center gap-4">
          <h1 className="font-display text-xl font-bold text-aspire-azul">
            Fila de prueba: {formato.columnas} × {formato.anchoMm} × {formato.altoMm} mm (
            {anchoFila(formato)} mm de ancho)
          </h1>
          <BotonImprimir texto="Imprimir prueba" />
        </div>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Cada marco debe verse completo y parejo dentro de su etiqueta. Si todos salen corridos
          hacia un lado, ajusta el margen izquierdo; si solo el de la derecha, la separación entre
          columnas. En el driver, el papel debe medir lo mismo que la fila. El nombre muestra cuánto
          texto cabe por línea.
        </p>
      </div>
      <HojaEtiquetas etiquetas={etiquetas} formato={formato} marco />
    </main>
  );
}
