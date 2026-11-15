import { puedeEnAlgunLocal } from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { hoyLima } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { CamposOrden } from "../../ordenes/campos-orden";
import { opcionesOrden } from "../../ordenes/datos-formulario";
import { accionCrearCompraSinOrden } from "../acciones";

export const metadata: Metadata = { title: "Compra sin orden" };

/** La compra hecha en el momento en el mayorista (sección 6 de compras.md). No es ciega. */
export default async function PaginaCompraSinOrden() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "compras.gestionar")) return <SinPermiso />;
  const { proveedores, almacenes } = await opcionesOrden(actor);

  return (
    <div className="space-y-6">
      <Link href="/compras/recepciones" className="text-sm text-aspire-indigo hover:underline">
        ← Recepciones
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Compra sin orden</h1>
      <Tarjeta>
        <p className="mb-5 max-w-3xl text-sm text-muted-foreground">
          Para lo que se compró en el momento. Escribe lo que llegó tal como está en el papel. Queda
          por liberar y <strong>no entra al stock</strong> (no se vende ni se transfiere) hasta que
          la liberen. Según su total, la liberan una, dos o tres personas, igual que una orden.
        </p>
        <FormularioAccion
          accion={accionCrearCompraSinOrden}
          boton="Registrar compra"
          className="grid grid-cols-1 gap-4"
        >
          <CamposOrden
            modo="sin_orden"
            proveedores={proveedores}
            almacenes={almacenes}
            cabecera={{
              proveedorId: "",
              almacenDestinoId: almacenes[0]?.id ?? "",
              fecha: hoyLima(),
              conCreditoFiscal: true,
              observacion: "",
            }}
            lineasIniciales={[]}
          />
        </FormularioAccion>
      </Tarjeta>
    </div>
  );
}
