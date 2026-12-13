"use client";

import type { CambioStockMinimo, MinimosDeProducto } from "@aspire/core";
import { Button, variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { useState } from "react";
import { Selector } from "@/componentes/campos";
import { Mensaje } from "@/componentes/mensaje";
import { usePaginaLista } from "@/componentes/use-pagina-lista";
import type { ResultadoAccion } from "@/servidor/acciones";
import {
  accionBuscarProductosParaMinimo,
  accionGuardarStockMinimos,
  accionLeerStockMinimoExcel,
  accionMinimosDeProducto,
  type EstadoStockMinimoExcel,
  type ProductoBuscado,
} from "./acciones";

/** Lo que el usuario cambió en una celda. Texto vacío = sin valor. */
interface Edicion {
  skuId: string;
  almacenId: string;
  minimo: string;
  maximo: string;
}

const clave = (almacenId: string, skuId: string) => `${almacenId}:${skuId}`;

function textoDe(n: number | null | undefined): string {
  return n === null || n === undefined ? "" : String(n);
}

function plural(n: number, uno: string, varios: string): string {
  return `${String(n)} ${n === 1 ? uno : varios}`;
}

/** `""` → `null`; un número escrito → número (core rechaza los no enteros); otro texto → `NaN`. */
function aNumero(valor: string): number | null {
  const t = valor.trim().replace(",", ".");
  if (t === "") return null;
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : Number.NaN;
}

const CAMPO = "h-9 w-16 px-2 text-right text-sm tabular-nums [appearance:textfield] md:w-20";

export function EditorStockMinimo({
  almacenes,
}: {
  almacenes: { id: string; etiqueta: string }[];
}) {
  const lista = usePaginaLista();
  const [texto, setTexto] = useState("");
  const [encontrados, setEncontrados] = useState<ProductoBuscado[] | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [producto, setProducto] = useState<MinimosDeProducto | null>(null);
  const [errorProducto, setErrorProducto] = useState<string | null>(null);
  const [ediciones, setEdiciones] = useState<Record<string, Edicion>>({});
  const [errorLocal, setErrorLocal] = useState<string | null>(null);
  const [masivo, setMasivo] = useState<Record<string, { minimo: string; maximo: string }>>({});
  const [almacenPlantilla, setAlmacenPlantilla] = useState(almacenes[0]?.id ?? "");
  const [archivo, setArchivo] = useState<File | null>(null);
  const [estadoGuardar, setEstadoGuardar] = useState<ResultadoAccion>({});
  const [guardando, setGuardando] = useState(false);
  const [estadoExcel, setEstadoExcel] = useState<EstadoStockMinimoExcel>({});
  const [subiendo, setSubiendo] = useState(false);

  async function abrirProducto(id: string) {
    setErrorProducto(null);
    const r = await accionMinimosDeProducto(id);
    if ("error" in r) {
      setErrorProducto(r.error);
      return;
    }
    setProducto(r);
    setMasivo({});
  }

  async function buscar() {
    setBuscando(true);
    try {
      setEncontrados(await accionBuscarProductosParaMinimo(texto));
    } finally {
      setBuscando(false);
    }
  }

  /** Lo leído del Excel se copia a la pantalla (sin guardar). */
  async function leerExcel() {
    if (!archivo) return;
    const datos = new FormData();
    datos.set("archivo", archivo);
    setSubiendo(true);
    try {
      const r = await accionLeerStockMinimoExcel({}, datos);
      setEstadoExcel(r);
      if (!r.cambios || (r.errores ?? []).length > 0) return;
      const leidos: CambioStockMinimo[] = r.cambios;
      setEdiciones((previas) => {
        const nuevas = { ...previas };
        for (const c of leidos) {
          nuevas[clave(c.almacenId, c.skuId)] = {
            skuId: c.skuId,
            almacenId: c.almacenId,
            minimo: textoDe(c.minimo),
            maximo: textoDe(c.maximo),
          };
        }
        return nuevas;
      });
    } finally {
      setSubiendo(false);
    }
  }

  const guardados = new Map(
    (producto?.minimos ?? []).map((m) => [clave(m.almacenId, m.skuId), m] as const),
  );

  function valorDe(almacenId: string, skuId: string): { minimo: string; maximo: string } {
    const e = ediciones[clave(almacenId, skuId)];
    if (e) return { minimo: e.minimo, maximo: e.maximo };
    const g = guardados.get(clave(almacenId, skuId));
    return { minimo: textoDe(g?.minimo), maximo: textoDe(g?.maximo) };
  }

  function poner(
    almacenId: string,
    skuId: string,
    cambio: Partial<{ minimo: string; maximo: string }>,
  ) {
    setErrorLocal(null);
    setEdiciones((previas) => {
      const actual = valorDe(almacenId, skuId);
      const siguiente = { ...actual, ...cambio };
      const nuevas = { ...previas };
      const g = guardados.get(clave(almacenId, skuId));
      // Si vuelve a lo guardado, ya no es un cambio.
      if (siguiente.minimo === textoDe(g?.minimo) && siguiente.maximo === textoDe(g?.maximo)) {
        delete nuevas[clave(almacenId, skuId)];
      } else {
        nuevas[clave(almacenId, skuId)] = { skuId, almacenId, ...siguiente };
      }
      return nuevas;
    });
  }

  function aplicarATodas(almacenId: string) {
    if (!producto) return;
    const valor = masivo[almacenId] ?? { minimo: "", maximo: "" };
    for (const s of producto.skus.filter((x) => x.activo)) {
      poner(almacenId, s.skuId, valor);
    }
  }

  function enviarGuardado() {
    const cambios: {
      skuId: string;
      almacenId: string;
      minimo: number | null;
      maximo: number | null;
    }[] = [];
    for (const e of Object.values(ediciones)) {
      const minimo = aNumero(e.minimo);
      const maximo = aNumero(e.maximo);
      if (Number.isNaN(minimo) || Number.isNaN(maximo)) {
        setErrorLocal("Escribe solo números en el mínimo y el máximo.");
        return;
      }
      if (minimo === null && maximo !== null) {
        setErrorLocal("Para poner un máximo escribe también el mínimo.");
        return;
      }
      cambios.push({ skuId: e.skuId, almacenId: e.almacenId, minimo, maximo });
    }
    if (cambios.length === 0) {
      setErrorLocal("No hay cambios por guardar.");
      return;
    }
    setErrorLocal(null);
    const datos = new FormData();
    datos.set("cambios", JSON.stringify(cambios));
    setGuardando(true);
    void accionGuardarStockMinimos({}, datos)
      .then(async (r) => {
        setEstadoGuardar(r);
        // Tras guardar bien, se vuelve a leer lo guardado y se vacía lo pendiente.
        if (!r.ok) return;
        setEdiciones({});
        if (producto) await abrirProducto(producto.producto.id);
      })
      .finally(() => {
        setGuardando(false);
      });
  }

  const pendientes = Object.keys(ediciones).length;
  const erroresExcel = estadoExcel.errores ?? [];
  const leidos = estadoExcel.cambios?.length ?? 0;

  return (
    <div className="space-y-6">
      {/* Excel */}
      <section className="space-y-3 rounded-xl border bg-card p-4" aria-label="Excel de mínimos">
        <h2 className="font-display text-lg font-bold text-aspire-azul">Cargar por Excel</h2>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Almacén de la plantilla</span>
            <Selector
              value={almacenPlantilla}
              onChange={(e) => {
                setAlmacenPlantilla(e.currentTarget.value);
              }}
              className="w-56"
            >
              {almacenes.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.etiqueta}
                </option>
              ))}
            </Selector>
          </label>
          <a
            href={`/inventario/stock-minimo/plantilla?almacenId=${almacenPlantilla}`}
            download
            className={variantesBoton({ variant: "outline", size: "sm" })}
          >
            Descargar plantilla
          </a>
        </div>
        <p className="text-sm text-muted-foreground">
          Trae una fila por SKU activo y los mínimos de hoy. Mínimo vacío = sin cambio; 0 = quitar.
          Al subirla, los valores se copian a la pantalla: revísalos y pulsa «Guardar mínimos».
        </p>
        <form
          aria-label="Subir Excel de stock mínimo"
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void leerExcel();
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
          <Button type="submit" size="sm" disabled={!lista || !archivo || subiendo}>
            {subiendo ? "Leyendo…" : "Subir Excel"}
          </Button>
        </form>
        {estadoExcel.error && <Mensaje estado={{ error: estadoExcel.error }} />}
        {estadoExcel.cambios && erroresExcel.length === 0 && (
          <p
            className="text-sm font-semibold text-aspire-indigo"
            data-testid="minimos-excel-leidos"
          >
            Se copiaron {plural(leidos, "mínimo", "mínimos")} a la pantalla. Aún no se guardan:
            revisa y pulsa «Guardar mínimos».
          </p>
        )}
        {erroresExcel.length > 0 && (
          <div className="rounded-md bg-secondary p-3" data-testid="minimos-excel-errores">
            <p className="text-sm font-semibold text-destructive">
              No se copió nada: el archivo tiene {plural(erroresExcel.length, "error", "errores")}.
              Corrígelos y vuelve a subirlo.
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
              {erroresExcel.map((m, i) => (
                <li key={i}>
                  {m.fila === null ? m.mensaje : `Fila ${String(m.fila)}: ${m.mensaje}`}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Búsqueda y grilla */}
      <section className="space-y-4" aria-label="Mínimos por producto">
        <form
          className="flex flex-wrap items-end gap-3"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            void buscar();
          }}
        >
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Buscar producto</span>
            <Input
              value={texto}
              onChange={(e) => {
                setTexto(e.currentTarget.value);
              }}
              placeholder="Nombre, código o código de barras"
              className="w-72"
            />
          </label>
          <Button
            type="submit"
            variant="outline"
            disabled={!lista || buscando || texto.trim().length < 2}
          >
            {buscando ? "Buscando…" : "Buscar"}
          </Button>
        </form>
        {encontrados && encontrados.length === 0 && (
          <p className="text-sm text-muted-foreground">No se encontró ningún producto activo.</p>
        )}
        {encontrados && encontrados.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label="Productos encontrados">
            {encontrados.map((p) => (
              <li key={p.id}>
                <Button
                  type="button"
                  size="sm"
                  variant={producto?.producto.id === p.id ? "default" : "outline"}
                  onClick={() => {
                    void abrirProducto(p.id);
                  }}
                >
                  {p.codigo} · {p.nombre}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {errorProducto && <Mensaje estado={{ error: errorProducto }} />}

        {producto && (
          <div className="space-y-3">
            <h2 className="font-display text-lg font-bold text-aspire-azul">
              {producto.producto.codigo} · {producto.producto.nombre}
            </h2>
            <div className="overflow-x-auto rounded-xl border bg-card">
              <table className="w-full text-sm" data-testid="grilla-minimos">
                <thead className="border-b text-left text-muted-foreground">
                  <tr>
                    <th rowSpan={2} className="sticky left-0 bg-card px-3 py-2 font-semibold">
                      Talla / color
                    </th>
                    {producto.almacenes.map((a) => (
                      <th
                        key={a.id}
                        colSpan={2}
                        scope="colgroup"
                        title={a.nombre}
                        className="px-3 py-2 text-center font-semibold"
                      >
                        {a.local}
                        {a.esCentral && " (central)"}
                      </th>
                    ))}
                  </tr>
                  <tr>
                    {producto.almacenes.flatMap((a) => [
                      <th
                        key={`${a.id}-min`}
                        scope="col"
                        className="px-2 pb-2 text-right font-semibold"
                      >
                        Mínimo
                      </th>,
                      <th
                        key={`${a.id}-max`}
                        scope="col"
                        className="px-2 pb-2 text-right font-semibold"
                      >
                        Máximo
                      </th>,
                    ])}
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b bg-secondary/50">
                    <th
                      scope="row"
                      className="sticky left-0 bg-secondary px-3 py-2 text-left font-semibold"
                    >
                      Todas las tallas
                    </th>
                    {producto.almacenes.map((a) => (
                      <td key={a.id} colSpan={2} className="px-2 py-2">
                        <div className="flex items-center justify-end gap-1">
                          <Input
                            inputMode="numeric"
                            aria-label={`Mínimo para todas las tallas en ${a.local}`}
                            className={CAMPO}
                            value={masivo[a.id]?.minimo ?? ""}
                            onChange={(e) => {
                              const v = e.currentTarget.value;
                              setMasivo((m) => ({
                                ...m,
                                [a.id]: { minimo: v, maximo: m[a.id]?.maximo ?? "" },
                              }));
                            }}
                          />
                          <Input
                            inputMode="numeric"
                            aria-label={`Máximo para todas las tallas en ${a.local}`}
                            className={CAMPO}
                            value={masivo[a.id]?.maximo ?? ""}
                            onChange={(e) => {
                              const v = e.currentTarget.value;
                              setMasivo((m) => ({
                                ...m,
                                [a.id]: { minimo: m[a.id]?.minimo ?? "", maximo: v },
                              }));
                            }}
                          />
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            aria-label={`Aplicar a todas las tallas en ${a.local}`}
                            onClick={() => {
                              aplicarATodas(a.id);
                            }}
                          >
                            Aplicar
                          </Button>
                        </div>
                      </td>
                    ))}
                  </tr>
                  {producto.skus.map((s) => (
                    <tr
                      key={s.skuId}
                      className="border-b last:border-0"
                      data-testid={`minimos-${s.codigoSku}`}
                    >
                      <th
                        scope="row"
                        className="sticky left-0 bg-card px-3 py-2 text-left font-medium"
                      >
                        <span className="block whitespace-nowrap">
                          {[s.talla, s.color].filter((t) => t !== null).join(" · ") || s.codigoSku}
                        </span>
                        <span className="block text-xs font-normal text-muted-foreground">
                          {s.codigoSku}
                          {!s.activo && " (inactivo)"}
                        </span>
                      </th>
                      {producto.almacenes.flatMap((a) => {
                        const v = valorDe(a.id, s.skuId);
                        const cambiado = clave(a.id, s.skuId) in ediciones;
                        const estilo = cambiado
                          ? `${CAMPO} border-aspire-indigo bg-secondary`
                          : CAMPO;
                        return [
                          <td key={`${a.id}-min`} className="px-2 py-1.5 text-right">
                            <Input
                              inputMode="numeric"
                              aria-label={`Mínimo de ${s.codigoSku} en ${a.local}`}
                              className={estilo}
                              value={v.minimo}
                              onChange={(e) => {
                                poner(a.id, s.skuId, { minimo: e.currentTarget.value });
                              }}
                            />
                          </td>,
                          <td key={`${a.id}-max`} className="px-2 py-1.5 text-right">
                            <Input
                              inputMode="numeric"
                              aria-label={`Máximo de ${s.codigoSku} en ${a.local}`}
                              className={estilo}
                              value={v.maximo}
                              onChange={(e) => {
                                poner(a.id, s.skuId, { maximo: e.currentTarget.value });
                              }}
                            />
                          </td>,
                        ];
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Guardar */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4">
        <Button
          type="button"
          disabled={!lista || guardando || pendientes === 0}
          onClick={enviarGuardado}
        >
          {guardando ? "Guardando…" : "Guardar mínimos"}
        </Button>
        <span className="text-sm text-muted-foreground" data-testid="minimos-pendientes">
          {pendientes === 0
            ? "Sin cambios por guardar."
            : `${plural(pendientes, "cambio", "cambios")} por guardar.`}
        </span>
        {errorLocal && <Mensaje estado={{ error: errorLocal }} />}
        <Mensaje estado={estadoGuardar} />
      </div>
    </div>
  );
}
