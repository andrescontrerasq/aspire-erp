import { armarEtiquetas, obtenerTamanoEtiqueta, puedeEnAlgunLocal } from "@aspire/core";
import type { Metadata } from "next";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { BotonImprimir } from "../boton-imprimir";
import { HojaEtiquetas } from "../hoja";

export const metadata: Metadata = { title: "Etiqueta de prueba" };

/**
 * Una etiqueta de ejemplo con un marco 0.6 mm hacia adentro del borde: si el marco sale
 * cortado o corrido, el tamaño en Empresa o la configuración del driver no calzan con el rollo.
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
  const tamano = await obtenerTamanoEtiqueta(actor);
  const { etiquetas } = armarEtiquetas(
    [{ skuId: "prueba", copias: 1 }],
    [
      {
        id: "prueba",
        codigoSku: "PRUEBA",
        nombre: `Prueba ${String(tamano.anchoMm)} × ${String(tamano.altoMm)} mm Camiseta Pro Temporada 2026`,
        talla: "M",
        color: "Azul",
        activo: true,
        precioBase: "59.90",
        codigoPrincipal: { codigo: "2900000000018", tipo: "interno" },
      },
    ],
    tamano,
  );

  return (
    <main>
      <div className="no-imprimir space-y-3 border-b bg-card p-6">
        <div className="flex flex-wrap items-center gap-4">
          <h1 className="font-display text-xl font-bold text-aspire-azul">
            Etiqueta de prueba de {tamano.anchoMm} × {tamano.altoMm} mm
          </h1>
          <BotonImprimir texto="Imprimir prueba" />
        </div>
        <p className="max-w-3xl text-sm text-muted-foreground">
          El marco debe verse completo y parejo dentro de la etiqueta. Si sale cortado, revisa el
          tamaño en Empresa y, en el driver de la Xprinter, el tamaño de papel. El nombre muestra
          cuánto texto cabe por línea.
        </p>
      </div>
      <HojaEtiquetas etiquetas={etiquetas} tamano={tamano} marco />
    </main>
  );
}
