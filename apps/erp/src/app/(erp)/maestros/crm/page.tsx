import { leerParametrosCrm, puedeEnAlgunLocal } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import { Campo, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { formatoFechaHora } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionGuardarParametrosCrm } from "./acciones";
import { NavegacionCrm } from "./navegacion";

export const metadata: Metadata = { title: "Parámetros del CRM" };

const NUMEROS = [
  ["nuevoDias", "Nuevo: primera compra hace menos de (días)"],
  ["riesgoDesdeDias", "En riesgo: desde (días sin comprar)"],
  ["riesgoMinCompras", "En riesgo: compras mínimas en la ventana"],
  ["dormidoDias", "Dormido: más de (días sin comprar)"],
  ["dormidoMinCompras", "Dormido: compras mínimas"],
  ["frecuenteMinCompras", "Frecuente: compras mínimas en la ventana"],
  ["ventanaDias", "Ventana (días; 365 = un año)"],
  ["contactoPausaDias", "Pausa entre contactos (días)"],
] as const;

const PLANTILLAS = [
  ["plantillaEnRiesgo", "en_riesgo", "Mensaje para «En riesgo»"],
  ["plantillaDormido", "dormido", "Mensaje para «Dormido»"],
  ["plantillaNuevo", "nuevo", "Mensaje para «Nuevo»"],
  ["plantillaGeneral", "general", "Mensaje para «Frecuente» y «Ocasional»"],
] as const;

export default async function PaginaParametrosCrm() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "crm.parametros")) return <SinPermiso />;
  const { vigente, historial, puntosRegaloMax } = await leerParametrosCrm(actor);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Parámetros del CRM</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Cuándo un cliente es nuevo, frecuente, está en riesgo o dormido, cada cuánto se le puede
          volver a escribir y qué mensaje se arma para WhatsApp. Guardar crea una versión nueva; la
          anterior queda en el historial.
        </p>
      </div>
      <NavegacionCrm activa="parametros" />
      <Tarjeta>
        <FormularioAccion
          accion={accionGuardarParametrosCrm}
          boton="Guardar parámetros"
          className="grid max-w-3xl gap-4 sm:grid-cols-2"
        >
          {NUMEROS.map(([campo, etiqueta]) => (
            <Campo key={campo} id={campo} etiqueta={etiqueta}>
              <Input
                id={campo}
                name={campo}
                inputMode="numeric"
                defaultValue={String(vigente[campo])}
                className="w-32"
              />
            </Campo>
          ))}
          <Campo id="puntosRegaloMax" etiqueta="Puntos de regalo por campaña: máximo por cliente">
            <Input
              id="puntosRegaloMax"
              name="puntosRegaloMax"
              inputMode="numeric"
              defaultValue={String(puntosRegaloMax)}
              className="w-32"
            />
          </Campo>
          {PLANTILLAS.map(([campo, clave, etiqueta]) => (
            <div key={campo} className="sm:col-span-2">
              <Campo
                id={campo}
                etiqueta={etiqueta}
                ayuda="{nombre} se cambia por el primer nombre del cliente y {tienda} por su tienda principal."
              >
                <textarea
                  id={campo}
                  name={campo}
                  rows={3}
                  maxLength={1000}
                  defaultValue={vigente.plantillas[clave]}
                  className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                />
              </Campo>
            </div>
          ))}
        </FormularioAccion>
      </Tarjeta>
      {historial.length > 0 && (
        <Tarjeta titulo="Historial">
          <ul className="space-y-1 text-sm">
            {historial.map((h) => (
              <li key={h.vigenteDesde.toISOString()}>
                Desde {formatoFechaHora(h.vigenteDesde)}
                {h.vigenteHasta
                  ? ` hasta ${formatoFechaHora(h.vigenteHasta)}`
                  : " (vigente)"} · {h.creadoPor}
              </li>
            ))}
          </ul>
        </Tarjeta>
      )}
    </div>
  );
}
