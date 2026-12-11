"use client";

import type { AlcanceCupon, TipoCupon } from "@aspire/core";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { startTransition, useActionState, useState } from "react";
import { Campo, Selector } from "@/componentes/campos";
import { Mensaje } from "@/componentes/mensaje";
import { usePaginaLista } from "@/componentes/use-pagina-lista";
import type { ResultadoAccion } from "@/servidor/acciones";

export interface ValoresCupon {
  codigo: string;
  descripcion: string;
  tipo: TipoCupon;
  valor: string;
  alcance: AlcanceCupon;
  categoriaId: string;
  marcaId: string;
  canalWeb: boolean;
  canalTienda: boolean;
  canalChat: boolean;
  vigenteDesde: string;
  vigenteHasta: string;
  usosMaximos: string;
  usosPorDocumento: string;
  compraMinima: string;
  topeDescuento: string;
}

export const CUPON_VACIO: ValoresCupon = {
  codigo: "",
  descripcion: "",
  tipo: "porcentaje",
  valor: "",
  alcance: "pedido",
  categoriaId: "",
  marcaId: "",
  canalWeb: true,
  canalTienda: true,
  canalChat: true,
  vigenteDesde: "",
  vigenteHasta: "",
  usosMaximos: "",
  usosPorDocumento: "",
  compraMinima: "",
  topeDescuento: "",
};

interface Opcion {
  id: string;
  nombre: string;
}

type Accion = (previo: ResultadoAccion, formulario: FormData) => Promise<ResultadoAccion>;

/** Los valores que devolvió la acción tras un error, sobre los iniciales. */
function conDevueltos(inicial: ValoresCupon, devueltos: ResultadoAccion["valores"]): ValoresCupon {
  if (!devueltos) return inicial;
  const t = (c: keyof ValoresCupon) => {
    const v = devueltos[c];
    return typeof v === "string" ? v : "";
  };
  return {
    codigo: t("codigo"),
    descripcion: t("descripcion"),
    tipo: (t("tipo") || inicial.tipo) as TipoCupon,
    valor: t("valor"),
    alcance: (t("alcance") || inicial.alcance) as AlcanceCupon,
    categoriaId: t("categoriaId"),
    marcaId: t("marcaId"),
    canalWeb: devueltos.canalWeb === "on",
    canalTienda: devueltos.canalTienda === "on",
    canalChat: devueltos.canalChat === "on",
    vigenteDesde: t("vigenteDesde"),
    vigenteHasta: t("vigenteHasta"),
    usosMaximos: t("usosMaximos"),
    usosPorDocumento: t("usosPorDocumento"),
    compraMinima: t("compraMinima"),
    topeDescuento: t("topeDescuento"),
  };
}

/**
 * Alta y edición de un cupón (docs/modulos/cupones.md, sección 6). Lo que no aplica al tipo o al
 * alcance se oculta; las reglas (porcentaje bajo 100, envío gratis fuera de la tienda, tope solo
 * en porcentaje…) las valida `core` y su mensaje se muestra tal cual.
 */
export function FormularioCupon({
  accion,
  inicial,
  categorias,
  marcas,
  boton,
}: {
  accion: Accion;
  inicial: ValoresCupon;
  categorias: Opcion[];
  marcas: Opcion[];
  boton: string;
}) {
  const lista = usePaginaLista();
  const [estado, enviar, enviando] = useActionState(accion, {});
  const v = conDevueltos(inicial, estado.valores);
  // La clave rehace los campos con lo devuelto si hubo error.
  const clave = JSON.stringify(estado.valores ?? null);
  const [tipo, setTipo] = useState<TipoCupon>(v.tipo);
  const [alcance, setAlcance] = useState<AlcanceCupon>(v.alcance);

  return (
    <form
      key={clave}
      noValidate
      className="grid gap-6"
      data-testid="formulario-cupon"
      onSubmit={(e) => {
        e.preventDefault();
        const datos = new FormData(e.currentTarget);
        startTransition(() => enviar(datos));
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Campo
          id="codigo"
          etiqueta="Código"
          ayuda="De 3 a 30 letras, números o guiones. Se guarda en mayúsculas."
        >
          <Input
            id="codigo"
            name="codigo"
            defaultValue={v.codigo}
            autoCapitalize="characters"
            autoComplete="off"
            className="uppercase"
            required
          />
        </Campo>
        <Campo id="descripcion" etiqueta="Descripción" ayuda="Uso interno; la clienta no la ve.">
          <Input id="descripcion" name="descripcion" defaultValue={v.descripcion} />
        </Campo>
      </div>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 font-display font-bold text-aspire-azul">Descuento</legend>
        <Campo id="tipo" etiqueta="Tipo">
          <Selector
            id="tipo"
            name="tipo"
            value={tipo}
            onChange={(e) => setTipo(e.target.value as TipoCupon)}
          >
            <option value="porcentaje">Porcentaje</option>
            <option value="monto_fijo">Monto fijo (S/)</option>
            <option value="envio_gratis">Envío gratis</option>
          </Selector>
        </Campo>
        {tipo !== "envio_gratis" && (
          <Campo
            id="valor"
            etiqueta={tipo === "porcentaje" ? "Porcentaje (%)" : "Monto (S/, con IGV)"}
            ayuda={tipo === "porcentaje" ? "Mayor que 0 y menor que 100." : undefined}
          >
            <Input id="valor" name="valor" inputMode="decimal" defaultValue={v.valor} />
          </Campo>
        )}
        {tipo === "envio_gratis" && (
          <p className="self-end text-sm text-muted-foreground sm:pb-2">
            Descuenta todo el costo del envío. No vale en la tienda (una venta de caja no tiene
            envío).
          </p>
        )}
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 font-display font-bold text-aspire-azul">Alcance</legend>
        <Campo id="alcance" etiqueta="Vale para">
          <Selector
            id="alcance"
            name="alcance"
            value={alcance}
            onChange={(e) => setAlcance(e.target.value as AlcanceCupon)}
          >
            <option value="pedido">Todo el pedido</option>
            <option value="categoria">Una categoría</option>
            <option value="marca">Una marca</option>
          </Selector>
        </Campo>
        {alcance === "categoria" && (
          <Campo id="categoriaId" etiqueta="Categoría" ayuda="Incluye sus subcategorías.">
            <Selector id="categoriaId" name="categoriaId" defaultValue={v.categoriaId}>
              <option value="">Elige una categoría</option>
              {categorias.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombre}
                </option>
              ))}
            </Selector>
          </Campo>
        )}
        {alcance === "marca" && (
          <Campo id="marcaId" etiqueta="Marca">
            <Selector id="marcaId" name="marcaId" defaultValue={v.marcaId}>
              <option value="">Elige una marca</option>
              {marcas.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.nombre}
                </option>
              ))}
            </Selector>
          </Campo>
        )}
        <p className="text-sm text-muted-foreground sm:col-span-2">
          Los productos en liquidación nunca llevan el descuento del cupón.
        </p>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="mb-2 font-display font-bold text-aspire-azul">Canales</legend>
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          {(
            [
              ["canalWeb", "Tienda web", v.canalWeb],
              ["canalTienda", "Tienda física (caja)", v.canalTienda],
              ["canalChat", "Pedidos por chat", v.canalChat],
            ] as const
          ).map(([nombre, etiqueta, marcado]) => (
            <label key={nombre} className="flex min-h-10 items-center gap-2">
              <input
                type="checkbox"
                name={nombre}
                defaultChecked={marcado}
                className="size-4 accent-aspire-indigo"
              />
              {etiqueta}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 font-display font-bold text-aspire-azul">Vigencia</legend>
        <Campo id="vigenteDesde" etiqueta="Desde" ayuda="Vacío: desde ya.">
          <Input id="vigenteDesde" name="vigenteDesde" type="date" defaultValue={v.vigenteDesde} />
        </Campo>
        <Campo id="vigenteHasta" etiqueta="Hasta (inclusive)" ayuda="Vacío: sin fecha de fin.">
          <Input id="vigenteHasta" name="vigenteHasta" type="date" defaultValue={v.vigenteHasta} />
        </Campo>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 font-display font-bold text-aspire-azul">
          Límites (opcionales)
        </legend>
        <Campo id="usosMaximos" etiqueta="Usos totales" ayuda="Sumando todos los canales.">
          <Input
            id="usosMaximos"
            name="usosMaximos"
            inputMode="numeric"
            defaultValue={v.usosMaximos}
          />
        </Campo>
        <Campo
          id="usosPorDocumento"
          etiqueta="Usos por documento"
          ayuda="Por DNI, RUC o CE. Con este límite, la venta necesita el documento."
        >
          <Input
            id="usosPorDocumento"
            name="usosPorDocumento"
            inputMode="numeric"
            defaultValue={v.usosPorDocumento}
          />
        </Campo>
        <Campo
          id="compraMinima"
          etiqueta="Compra mínima (S/)"
          ayuda="Sobre lo que entra en el alcance, antes del descuento."
        >
          <Input
            id="compraMinima"
            name="compraMinima"
            inputMode="decimal"
            defaultValue={v.compraMinima}
          />
        </Campo>
        {tipo === "porcentaje" && (
          <Campo id="topeDescuento" etiqueta="Tope del descuento (S/)">
            <Input
              id="topeDescuento"
              name="topeDescuento"
              inputMode="decimal"
              defaultValue={v.topeDescuento}
            />
          </Campo>
        )}
      </fieldset>

      <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
        Si el descuento deja algún producto bajo costo, lo verás al guardar. Si lo guarda un
        gerente, el cupón queda <strong>por aprobar</strong> y no se puede usar hasta que un admin
        lo apruebe.
      </p>

      <Mensaje estado={estado} />
      <div>
        <Button type="submit" disabled={!lista || enviando}>
          {enviando ? "Guardando…" : boton}
        </Button>
      </div>
    </form>
  );
}
