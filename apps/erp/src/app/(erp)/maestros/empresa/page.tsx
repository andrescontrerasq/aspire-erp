import { obtenerEmpresa, obtenerTamanoEtiqueta, puedeEnAlgunLocal } from "@aspire/core";
import { variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { Campo, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionGuardarEmpresa, accionGuardarTamanoEtiqueta } from "../acciones";

export const metadata: Metadata = { title: "Empresa" };

export default async function PaginaEmpresa() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "maestros.gestionar")) return <SinPermiso />;
  const [empresa, tamano] = await Promise.all([
    obtenerEmpresa(actor),
    obtenerTamanoEtiqueta(actor),
  ]);

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Empresa</h1>
      <Tarjeta>
        <p className="mb-5 max-w-xl text-sm text-muted-foreground">
          Estos datos salen en las boletas, facturas y guías. Revísalos con el contador antes de
          emitir.
        </p>
        <FormularioAccion accion={accionGuardarEmpresa} boton="Guardar">
          <Campo id="ruc" etiqueta="RUC">
            <Input
              id="ruc"
              name="ruc"
              inputMode="numeric"
              maxLength={11}
              defaultValue={empresa?.ruc}
            />
          </Campo>
          <Campo id="razonSocial" etiqueta="Razón social">
            <Input id="razonSocial" name="razonSocial" defaultValue={empresa?.razonSocial} />
          </Campo>
          <Campo id="nombreComercial" etiqueta="Nombre comercial (opcional)">
            <Input
              id="nombreComercial"
              name="nombreComercial"
              defaultValue={empresa?.nombreComercial ?? ""}
            />
          </Campo>
          <Campo id="direccionFiscal" etiqueta="Dirección fiscal">
            <Input
              id="direccionFiscal"
              name="direccionFiscal"
              defaultValue={empresa?.direccionFiscal}
            />
          </Campo>
          <Campo id="ubigeo" etiqueta="Ubigeo" ayuda="6 dígitos (INEI). Lima Cercado: 150101.">
            <Input
              id="ubigeo"
              name="ubigeo"
              inputMode="numeric"
              maxLength={6}
              defaultValue={empresa?.ubigeo}
            />
          </Campo>
        </FormularioAccion>
      </Tarjeta>

      <Tarjeta titulo="Etiquetas de precio">
        <div className="max-w-xl space-y-5">
          <p className="text-sm text-muted-foreground">
            Tamaño de cada etiqueta del rollo de la Xprinter, en milímetros. Imprime una de prueba
            después de cambiarlo: el marco debe calzar justo con la etiqueta.
          </p>
          {empresa ? (
            <FormularioAccion
              accion={accionGuardarTamanoEtiqueta}
              boton="Guardar tamaño"
              className="grid gap-4"
            >
              <div className="grid max-w-xs grid-cols-2 gap-4">
                <Campo id="anchoMm" etiqueta="Ancho (mm)" ayuda="De 20 a 110.">
                  <Input
                    id="anchoMm"
                    name="anchoMm"
                    inputMode="numeric"
                    maxLength={3}
                    defaultValue={tamano.anchoMm}
                  />
                </Campo>
                <Campo id="altoMm" etiqueta="Alto (mm)" ayuda="De 10 a 150.">
                  <Input
                    id="altoMm"
                    name="altoMm"
                    inputMode="numeric"
                    maxLength={3}
                    defaultValue={tamano.altoMm}
                  />
                </Campo>
              </div>
            </FormularioAccion>
          ) : (
            <p className="text-sm">Guarda primero los datos de la empresa.</p>
          )}
          <Link
            href="/etiquetas/prueba"
            target="_blank"
            className={variantesBoton({ variant: "outline" })}
          >
            Imprimir etiqueta de prueba ({tamano.anchoMm} × {tamano.altoMm} mm)
          </Link>
        </div>
      </Tarjeta>
    </div>
  );
}
