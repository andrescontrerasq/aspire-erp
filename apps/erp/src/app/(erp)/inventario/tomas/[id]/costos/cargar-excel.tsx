"use client";
import type { CostosExcel, MensajeCostosExcel } from "@aspire/core";
import { Button, variantesBoton } from "@aspire/ui/button";
import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { Mensaje } from "@/componentes/mensaje";
import { usePaginaLista } from "@/componentes/use-pagina-lista";
import { accionLeerCostosExcel, type EstadoCostosExcel } from "../../acciones";
import { paraCampo } from "./formato";

function textoMensaje(m: MensajeCostosExcel): string {
  return m.fila === null ? m.mensaje : `Fila ${String(m.fila)}: ${m.mensaje}`;
}

function plural(n: number, uno: string, varios: string): string {
  return `${String(n)} ${n === 1 ? uno : varios}`;
}

/** "Se copiaron 3 costos de producto y 1 de SKU", sin mencionar lo que viene en cero. */
function resumenCopiados(costos: CostosExcel): string {
  const productos = costos.porProducto.length;
  const skus = costos.porSku.length;
  const partes = [
    productos > 0 ? plural(productos, "costo de producto", "costos de producto") : null,
    skus > 0
      ? plural(
          skus,
          productos > 0 ? "de SKU" : "costo de SKU",
          productos > 0 ? "de SKU" : "costos de SKU",
        )
      : null,
  ].filter((p) => p !== null);
  const verbo = productos + skus === 1 ? "Se copió" : "Se copiaron";
  return `${verbo} ${partes.join(" y ")} a la tabla. Aún no se guarda${productos + skus === 1 ? "" : "n"}: revisa y pulsa «Guardar costos».`;
}

/** Copia a los campos del formulario de costos lo leído del Excel. No guarda nada. */
function copiarACampos(costos: CostosExcel): void {
  const poner = (tipo: "producto" | "sku", id: string, costo: string, estimado: boolean) => {
    const campo = document.querySelector<HTMLInputElement>(`input[name="costo-${tipo}-${id}"]`);
    const marca = document.querySelector<HTMLInputElement>(`input[name="estimado-${tipo}-${id}"]`);
    if (campo) campo.value = paraCampo(costo);
    if (marca) marca.checked = estimado;
  };
  for (const p of costos.porProducto) poner("producto", p.productoId, p.costo, p.estimado);
  for (const s of costos.porSku) poner("sku", s.skuId, s.costo, s.estimado);
}

/** «Descargar plantilla» y «Subir Excel» de la pantalla de costos del inventario inicial. */
export function CargarCostosExcel({ ajusteId, tomaId }: { ajusteId: string; tomaId: string }) {
  const lista = usePaginaLista();
  const [estado, enviar, enviando] = useActionState<EstadoCostosExcel, FormData>(
    accionLeerCostosExcel.bind(null, ajusteId),
    {},
  );
  const [archivo, setArchivo] = useState<File | null>(null);
  const aplicada = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!estado.costos || estado.lectura === aplicada.current) return;
    aplicada.current = estado.lectura;
    if (estado.costos.errores.length === 0) copiarACampos(estado.costos);
  }, [estado]);

  const costos = estado.costos;
  const errores = costos?.errores ?? [];

  return (
    <div className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center gap-3">
        <a
          href={`/inventario/tomas/${tomaId}/costos/plantilla`}
          download
          className={variantesBoton({ variant: "outline", size: "sm" })}
        >
          Descargar plantilla
        </a>
        <span className="text-sm text-muted-foreground">
          Trae lo contado y los costos que ya pusiste. Llénala en Excel y súbela aquí.
        </span>
      </div>
      <form
        aria-label="Subir Excel de costos"
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!archivo) return;
          const datos = new FormData();
          datos.set("archivo", archivo);
          startTransition(() => {
            enviar(datos);
          });
        }}
      >
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Archivo .xlsx</span>
          <input
            type="file"
            name="archivo"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="text-sm file:mr-3 file:rounded-md file:border file:bg-secondary file:px-3 file:py-1.5 file:text-sm file:font-semibold"
            onChange={(e) => {
              setArchivo(e.currentTarget.files?.[0] ?? null);
            }}
          />
        </label>
        <Button type="submit" size="sm" disabled={!lista || !archivo || enviando}>
          {enviando ? "Leyendo…" : "Subir Excel"}
        </Button>
      </form>

      {estado.error && <Mensaje estado={{ error: estado.error }} />}
      {costos && errores.length === 0 && (
        <p className="text-sm font-semibold text-aspire-indigo" data-testid="costos-excel-leidos">
          {resumenCopiados(costos)}
        </p>
      )}
      {errores.length > 0 && (
        <div className="rounded-md bg-secondary p-3" data-testid="costos-excel-errores">
          <p className="text-sm font-semibold text-destructive">
            No se copió nada: el archivo tiene {plural(errores.length, "error", "errores")}.
            Corrígelos y vuelve a subirlo.
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
            {errores.map((m, i) => (
              <li key={i}>{textoMensaje(m)}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
