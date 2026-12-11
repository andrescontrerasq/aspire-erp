"use client";

import type { MensajeImportacion, VistaImportacion } from "@aspire/core";
import { Button } from "@aspire/ui/button";
import Link from "next/link";
import { startTransition, useActionState, useRef, useState } from "react";
import { Tarjeta } from "@/componentes/campos";
import { Mensaje } from "@/componentes/mensaje";
import { accionImportar, type EstadoImportacion } from "./acciones";
import { usePaginaLista } from "@/componentes/use-pagina-lista";

function textoMensaje(m: MensajeImportacion): string {
  return m.fila === null ? m.mensaje : `Fila ${String(m.fila)}: ${m.mensaje}`;
}

function plural(n: number, uno: string, varios: string): string {
  return `${String(n)} ${n === 1 ? uno : varios}`;
}

/** Sube el archivo, muestra la vista previa y confirma con el mismo archivo. */
export function Importador({ cambiaPrecios }: { cambiaPrecios: boolean }) {
  const lista = usePaginaLista();
  const [estado, enviar, enviando] = useActionState<EstadoImportacion, FormData>(
    accionImportar,
    {},
  );
  const [archivo, setArchivo] = useState<File | null>(null);
  // Versión del archivo elegido: lo que responde el servidor solo vale para esa versión.
  const [version, setVersion] = useState(0);
  const [versionEnviada, setVersionEnviada] = useState(-1);
  const entrada = useRef<HTMLInputElement>(null);

  function mandar(paso: "previsualizar" | "confirmar") {
    if (!archivo) return;
    const datos = new FormData();
    datos.set("archivo", archivo);
    datos.set("paso", paso);
    setVersionEnviada(version);
    startTransition(() => {
      enviar(datos);
    });
  }

  function otroArchivo() {
    setArchivo(null);
    setVersion((v) => v + 1);
    if (entrada.current) entrada.current.value = "";
  }

  const vigente = versionEnviada === version ? estado : {};
  const vista = vigente.vista;

  return (
    <div className="space-y-6">
      <Tarjeta titulo="2. Subir el archivo">
        <form
          className="grid max-w-xl gap-4"
          aria-label="Subir Excel"
          onSubmit={(e) => {
            e.preventDefault();
            mandar("previsualizar");
          }}
        >
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Archivo .xlsx</span>
            <input
              ref={entrada}
              type="file"
              name="archivo"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="text-sm file:mr-3 file:rounded-md file:border file:bg-secondary file:px-3 file:py-1.5 file:text-sm file:font-semibold"
              onChange={(e) => {
                setArchivo(e.currentTarget.files?.[0] ?? null);
                setVersion((v) => v + 1);
              }}
            />
          </label>
          {!cambiaPrecios && (
            <p className="text-sm text-muted-foreground">
              Deja vacías las columnas de precio: los precios los pone el admin desde Precios.
            </p>
          )}
          {!vigente.vista && !vigente.resultado && <Mensaje estado={{ error: vigente.error }} />}
          <div>
            <Button type="submit" variant="outline" disabled={!lista || !archivo || enviando}>
              {enviando ? "Revisando…" : "Ver vista previa"}
            </Button>
          </div>
        </form>
      </Tarjeta>

      {vigente.resultado && (
        <Tarjeta titulo="Importación terminada">
          <div className="space-y-4">
            <Mensaje
              estado={{
                ok: `Listo: ${plural(vigente.resultado.productosCreados, "producto nuevo", "productos nuevos")} y ${plural(vigente.resultado.skusCreados, "SKU creado", "SKUs creados")}${vigente.resultado.omitidos ? `; ${plural(vigente.resultado.omitidos, "fila omitida", "filas omitidas")} porque ya existían` : ""}.`,
              }}
            />
            <div className="flex gap-3">
              <Link
                href="/catalogo/productos"
                className="text-sm font-semibold text-aspire-indigo hover:underline"
              >
                Ver productos
              </Link>
              <button
                type="button"
                onClick={otroArchivo}
                className="text-sm font-semibold text-aspire-indigo hover:underline"
              >
                Importar otro archivo
              </button>
            </div>
          </div>
        </Tarjeta>
      )}

      {vista && <VistaPrevia vista={vista} error={vigente.error} />}

      {vista && vista.errores.length === 0 && vista.productos.length > 0 && !vigente.resultado && (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" disabled={enviando} onClick={() => mandar("confirmar")}>
            {enviando
              ? "Importando…"
              : `Confirmar e importar ${plural(
                  vista.productos.reduce((n, p) => n + p.skus.length, 0),
                  "SKU",
                  "SKUs",
                )}`}
          </Button>
          <span className="text-sm text-muted-foreground">
            Se carga todo o nada. Puedes revisar los productos después en su ficha.
          </span>
        </div>
      )}
    </div>
  );
}

function VistaPrevia({ vista, error }: { vista: VistaImportacion; error?: string }) {
  const skus = vista.productos.flatMap((p) => p.skus.map((s) => ({ producto: p, sku: s })));
  const nuevos = vista.productos.filter((p) => p.existenteId === null).length;
  const aPublicar = vista.productos.filter((p) => p.publicar).length;
  const enLiquidacion = vista.productos.filter((p) => p.enLiquidacion).length;
  const resumen = [
    plural(nuevos, "producto nuevo", "productos nuevos"),
    ...(aPublicar > 0 ? [`${plural(aPublicar, "se publica", "se publican")} en la web`] : []),
    ...(enLiquidacion > 0 ? [plural(enLiquidacion, "en liquidación", "en liquidación")] : []),
    plural(skus.length, "SKU por crear", "SKUs por crear"),
    plural(vista.omitidos.length, "omitido", "omitidos"),
    plural(vista.errores.length, "error", "errores"),
  ].join(" · ");

  return (
    <Tarjeta titulo="3. Vista previa">
      <div className="space-y-4">
        <p className="text-sm font-semibold" data-testid="resumen-importacion">
          {resumen}
        </p>
        {error && <Mensaje estado={{ error }} />}

        {vista.errores.length > 0 && (
          <div className="rounded-md bg-secondary p-3">
            <p className="mb-2 text-sm font-semibold text-destructive">
              Corrige estos errores en el Excel y vuelve a subirlo. No se cargó nada.
            </p>
            <ul data-testid="errores-importacion" className="space-y-1 text-sm text-destructive">
              {vista.errores.map((e, i) => (
                <li key={i}>{textoMensaje(e)}</li>
              ))}
            </ul>
          </div>
        )}

        {vista.avisos.length > 0 && (
          <ul data-testid="avisos-importacion" className="space-y-1 text-sm text-muted-foreground">
            {vista.avisos.map((a, i) => (
              <li key={i}>Aviso · {textoMensaje(a)}</li>
            ))}
          </ul>
        )}

        {skus.length > 0 && (
          <div className="max-h-[28rem] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 border-b bg-card text-left text-muted-foreground">
                <tr>
                  <th className="py-2 pr-4 font-semibold">Fila</th>
                  <th className="py-2 pr-4 font-semibold">SKU</th>
                  <th className="py-2 pr-4 font-semibold">Producto</th>
                  <th className="py-2 pr-4 font-semibold">Código de barras</th>
                  <th className="py-2 text-right font-semibold">Precio</th>
                </tr>
              </thead>
              <tbody>
                {skus.map(({ producto, sku }) => (
                  <tr
                    key={sku.fila}
                    className="border-b last:border-0"
                    data-testid={`importar-${sku.codigoSku}`}
                  >
                    <td className="py-2 pr-4 tabular-nums text-muted-foreground">{sku.fila}</td>
                    <td className="whitespace-nowrap py-2 pr-4 font-medium">{sku.codigoSku}</td>
                    <td className="py-2 pr-4">
                      {producto.nombre}
                      {producto.existenteId !== null && (
                        <span className="ml-2 rounded bg-secondary px-1.5 py-0.5 text-xs">
                          ya existe: se agrega
                        </span>
                      )}
                      {producto.publicar && (
                        <span className="ml-2 rounded bg-aspire-lavanda px-1.5 py-0.5 text-xs font-semibold text-aspire-azul">
                          se publica en la web
                        </span>
                      )}
                      {producto.enLiquidacion && (
                        <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-xs font-semibold text-amber-900">
                          en liquidación
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-2 pr-4 tabular-nums">
                      {sku.codigoBarras ?? <span className="text-muted-foreground">se genera</span>}
                    </td>
                    <td className="whitespace-nowrap py-2 text-right tabular-nums">
                      {sku.escalas.length === 0 ? (
                        <span className="text-muted-foreground">sin precio</span>
                      ) : (
                        sku.escalas
                          .map((e) =>
                            e.cantidadMinima === 1
                              ? `S/ ${e.precio}`
                              : `${String(e.cantidadMinima)}+: S/ ${e.precio}`,
                          )
                          .join(" · ")
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {vista.omitidos.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer font-semibold">
              {plural(vista.omitidos.length, "fila omitida", "filas omitidas")} (ya existen)
            </summary>
            <ul className="mt-2 space-y-1 text-muted-foreground" data-testid="omitidos-importacion">
              {vista.omitidos.map((o) => (
                <li key={o.fila}>
                  Fila {o.fila}: {o.codigoSku}. {o.mensaje}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </Tarjeta>
  );
}
