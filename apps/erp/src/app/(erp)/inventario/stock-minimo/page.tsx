import { listarAlmacenes, puedeEnAlgunLocal } from "@aspire/core";
import type { Metadata } from "next";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { EditorStockMinimo } from "./editor";

export const metadata: Metadata = { title: "Stock mínimo" };

export default async function PaginaStockMinimo() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "stock_minimo.gestionar")) return <SinPermiso />;
  // El almacén de tránsito no lleva mínimos (spec 16.2).
  const almacenes = (await listarAlmacenes(actor))
    .filter((a) => a.tipo === "normal" && a.local !== null)
    .map((a) => ({ id: a.id, etiqueta: `${a.local ?? ""} · ${a.nombre}` }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Stock mínimo</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Cuántas unidades de cada talla y color deben quedar, como mínimo, en cada almacén. Cuando
          lo disponible baja del mínimo, aparece en Reposición. El máximo es opcional: sin él se
          repone hasta el doble del mínimo. Dejar el mínimo vacío lo quita.
        </p>
      </div>
      <EditorStockMinimo almacenes={almacenes} />
    </div>
  );
}
