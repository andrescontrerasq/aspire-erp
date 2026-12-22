import { puedeEnAlgunLocal } from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { hoyLima } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionCrearImportacion } from "../acciones";
import { CamposImportacion } from "../campos-importacion";
import { opcionesImportacion } from "../datos-formulario";

export const metadata: Metadata = { title: "Nuevo expediente de importación" };

export default async function PaginaNuevaImportacion() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "importaciones.gestionar")) return <SinPermiso />;
  const { proveedores, almacenes } = await opcionesImportacion(actor);

  return (
    <div className="space-y-6">
      <Link href="/compras/importaciones" className="text-sm text-aspire-indigo hover:underline">
        ← Importaciones
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">
        Nuevo expediente de importación
      </h1>
      <Tarjeta>
        <p className="mb-5 max-w-3xl text-sm text-muted-foreground">
          Se guarda como borrador con la factura comercial. Después registras la DUA y los gastos, y
          lo envías a liberación: según el FOB en soles lo liberan una, dos o tres personas.
        </p>
        <FormularioAccion
          accion={accionCrearImportacion}
          boton="Guardar borrador"
          className="grid grid-cols-1 gap-4"
        >
          <CamposImportacion
            proveedores={proveedores}
            almacenes={almacenes}
            cabecera={{
              proveedorId: "",
              moneda: "USD",
              incoterm: "FOB",
              almacenDestinoId: almacenes[0]?.id ?? "",
              fechaPedido: hoyLima(),
              fechaEmbarque: "",
              fechaLlegada: "",
              observacion: "",
            }}
            lineasIniciales={[]}
          />
        </FormularioAccion>
      </Tarjeta>
    </div>
  );
}
