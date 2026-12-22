import {
  listarCategorias,
  listarColores,
  listarDeportes,
  listarGruposTalla,
  listarMarcas,
  permisosCatalogo,
  plazosGarantiaMarcas,
  puedeEnAlgunLocal,
} from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import { BotonAccion } from "@/componentes/boton-accion";
import { Campo, Selector, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { SinPermiso } from "@/componentes/sin-permiso";
import { accionPlazoMarca } from "../../garantias/acciones";
import { requerirSesion } from "@/servidor/sesion";
import {
  accionCrearCategoria,
  accionCrearColor,
  accionCrearDeporte,
  accionEditarDeporte,
  accionCrearMarca,
  accionCrearTalla,
  accionEstadoCategoria,
  accionEstadoDeporte,
  accionEstadoValor,
} from "../acciones";

export const metadata: Metadata = { title: "Categorías y tallas" };

function Etiqueta({ activo, children }: { activo: boolean; children: React.ReactNode }) {
  return <span className={activo ? "" : "text-muted-foreground line-through"}>{children}</span>;
}

export default async function PaginaValores() {
  const { actor } = await requerirSesion();
  if (!permisosCatalogo(actor).gestiona) return <SinPermiso />;
  const editaPlazos = puedeEnAlgunLocal(actor, "garantias.plazos");
  const [categorias, marcas, deportes, grupos, colores, plazos] = await Promise.all([
    listarCategorias(actor),
    listarMarcas(actor),
    listarDeportes(actor),
    listarGruposTalla(actor),
    listarColores(actor),
    editaPlazos ? plazosGarantiaMarcas(actor) : [],
  ]);

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Categorías y tallas</h1>

      <Tarjeta titulo="Categorías">
        <ul className="mb-4 space-y-2 text-sm">
          {categorias.map((c) => (
            <li key={c.id}>
              <div className="flex items-center justify-between gap-3">
                <Etiqueta activo={c.activo}>
                  <span className="font-semibold">{c.nombre}</span>
                </Etiqueta>
                <BotonAccion
                  accion={accionEstadoCategoria.bind(null, c.id, !c.activo)}
                  variante="outline"
                >
                  {c.activo ? "Desactivar" : "Reactivar"}
                </BotonAccion>
              </div>
              <ul className="ml-5 mt-1 space-y-1">
                {c.hijas.map((h) => (
                  <li key={h.id} className="flex items-center justify-between gap-3">
                    <Etiqueta activo={h.activo}>{h.nombre}</Etiqueta>
                    <BotonAccion
                      accion={accionEstadoCategoria.bind(null, h.id, !h.activo)}
                      variante="outline"
                    >
                      {h.activo ? "Desactivar" : "Reactivar"}
                    </BotonAccion>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        <FormularioAccion
          accion={accionCrearCategoria}
          boton="Agregar categoría"
          variante="outline"
          limpiar
          className="flex flex-wrap items-end gap-3"
        >
          <Campo id="categoria-nombre" etiqueta="Nombre">
            <Input id="categoria-nombre" name="nombre" className="w-48" />
          </Campo>
          <Campo id="categoria-padre" etiqueta="Dentro de">
            <Selector id="categoria-padre" name="padreId" defaultValue="" className="w-48">
              <option value="">— Categoría principal —</option>
              {categorias
                .filter((c) => c.activo)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>
                ))}
            </Selector>
          </Campo>
        </FormularioAccion>
      </Tarjeta>

      <Tarjeta titulo="Marcas">
        <ul className="mb-4 space-y-1 text-sm">
          {marcas.map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-3">
              <Etiqueta activo={m.activo}>{m.nombre}</Etiqueta>
              <BotonAccion
                accion={accionEstadoValor.bind(null, "marca", m.id, !m.activo)}
                variante="outline"
              >
                {m.activo ? "Desactivar" : "Reactivar"}
              </BotonAccion>
            </li>
          ))}
        </ul>
        <FormularioAccion
          accion={accionCrearMarca}
          boton="Agregar marca"
          variante="outline"
          limpiar
          className="flex flex-wrap items-end gap-3"
        >
          <Campo id="marca-nombre" etiqueta="Nombre">
            <Input id="marca-nombre" name="nombre" className="w-48" />
          </Campo>
        </FormularioAccion>
      </Tarjeta>

      {editaPlazos && (
        <Tarjeta titulo="Plazos de garantía por marca">
          <p className="mb-3 max-w-2xl text-sm text-muted-foreground">
            Meses de garantía de cada marca, desde la venta (1 a 60). Un producto puede tener su
            propio plazo, que manda sobre el de la marca. Sin plazo, el producto no tiene garantía
            comercial.
          </p>
          <ul className="space-y-2 text-sm" data-testid="plazos-marcas">
            {plazos.map((m) => (
              <li key={m.id} className="flex flex-wrap items-end justify-between gap-3">
                <span className="font-medium">{m.nombre}</span>
                <FormularioAccion
                  accion={accionPlazoMarca.bind(null, m.id)}
                  boton="Guardar"
                  variante="outline"
                  tamano="sm"
                  className="flex flex-wrap items-end gap-2"
                >
                  <Input
                    name="meses"
                    inputMode="numeric"
                    defaultValue={m.garantiaMeses ?? ""}
                    placeholder="Sin plazo"
                    aria-label={`Meses de garantía de ${m.nombre}`}
                    className="w-28"
                  />
                </FormularioAccion>
              </li>
            ))}
          </ul>
        </Tarjeta>
      )}

      <Tarjeta titulo="Deportes">
        <p className="mb-3 text-sm text-muted-foreground">
          Para filtrar la tienda web. Un producto puede tener varios. Se desactivan, no se borran;
          el orden es el del menú (el menor primero).
        </p>
        <ul className="mb-4 space-y-2 text-sm" data-testid="lista-deportes">
          {deportes.map((d) => (
            <li key={d.id} className="flex flex-wrap items-end justify-between gap-3">
              <FormularioAccion
                accion={accionEditarDeporte.bind(null, d.id)}
                boton="Guardar"
                variante="outline"
                className="flex flex-wrap items-end gap-3"
              >
                <Campo
                  id={`deporte-nombre-${d.id}`}
                  etiqueta={d.activo ? "Nombre" : "Nombre (inactivo)"}
                >
                  <Input
                    id={`deporte-nombre-${d.id}`}
                    name="nombre"
                    defaultValue={d.nombre}
                    className="w-48"
                  />
                </Campo>
                <Campo id={`deporte-orden-${d.id}`} etiqueta="Orden">
                  <Input
                    id={`deporte-orden-${d.id}`}
                    name="orden"
                    type="number"
                    min={0}
                    defaultValue={d.orden}
                    className="w-20"
                  />
                </Campo>
              </FormularioAccion>
              <BotonAccion
                accion={accionEstadoDeporte.bind(null, d.id, !d.activo)}
                variante="outline"
              >
                {d.activo ? "Desactivar" : "Reactivar"}
              </BotonAccion>
            </li>
          ))}
        </ul>
        <FormularioAccion
          accion={accionCrearDeporte}
          boton="Agregar deporte"
          variante="outline"
          limpiar
          className="flex flex-wrap items-end gap-3"
        >
          <Campo id="deporte-nombre" etiqueta="Nombre">
            <Input id="deporte-nombre" name="nombre" className="w-48" />
          </Campo>
        </FormularioAccion>
      </Tarjeta>

      <Tarjeta titulo="Tallas">
        <div className="space-y-5">
          {grupos.map((g) => (
            <section key={g.id} data-testid={`grupo-${g.codigo}`}>
              <h3 className="mb-2 text-sm font-semibold">{g.nombre}</h3>
              <ul className="mb-2 flex flex-wrap gap-2 text-sm">
                {g.tallas.map((t) => (
                  <li key={t.id} className="flex items-center gap-1 rounded-md border px-2 py-1">
                    <Etiqueta activo={t.activo}>{t.nombre}</Etiqueta>
                    <BotonAccion
                      accion={accionEstadoValor.bind(null, "talla", t.id, !t.activo)}
                      variante="outline"
                    >
                      {t.activo ? "×" : "↺"}
                    </BotonAccion>
                  </li>
                ))}
              </ul>
              <FormularioAccion
                accion={accionCrearTalla.bind(null, g.id)}
                boton="Agregar talla"
                variante="outline"
                limpiar
                className="flex flex-wrap items-end gap-3"
              >
                <Campo
                  id={`talla-codigo-${g.codigo}`}
                  etiqueta="Código"
                  ayuda="Va en el código del SKU."
                >
                  <Input
                    id={`talla-codigo-${g.codigo}`}
                    name="codigo"
                    maxLength={6}
                    className="w-24"
                  />
                </Campo>
                <Campo id={`talla-nombre-${g.codigo}`} etiqueta="Cómo se muestra">
                  <Input id={`talla-nombre-${g.codigo}`} name="nombre" className="w-32" />
                </Campo>
              </FormularioAccion>
            </section>
          ))}
        </div>
      </Tarjeta>

      <Tarjeta titulo="Colores">
        <ul className="mb-4 flex flex-wrap gap-2 text-sm">
          {colores.map((c) => (
            <li key={c.id} className="flex items-center gap-1.5 rounded-md border px-2 py-1">
              {c.hex && (
                <span
                  aria-hidden
                  className="inline-block size-3 rounded-full border"
                  style={{ backgroundColor: c.hex }}
                />
              )}
              <Etiqueta activo={c.activo}>
                {c.nombre} <span className="text-muted-foreground">({c.abreviatura})</span>
              </Etiqueta>
              <BotonAccion
                accion={accionEstadoValor.bind(null, "color", c.id, !c.activo)}
                variante="outline"
              >
                {c.activo ? "×" : "↺"}
              </BotonAccion>
            </li>
          ))}
        </ul>
        <FormularioAccion
          accion={accionCrearColor}
          boton="Agregar color"
          variante="outline"
          limpiar
          className="flex flex-wrap items-end gap-3"
        >
          <Campo id="color-nombre" etiqueta="Nombre">
            <Input id="color-nombre" name="nombre" className="w-40" />
          </Campo>
          <Campo id="color-abreviatura" etiqueta="Abreviatura" ayuda="3 letras.">
            <Input id="color-abreviatura" name="abreviatura" maxLength={3} className="w-24" />
          </Campo>
          <Campo id="color-hex" etiqueta="Color en pantalla (opcional)">
            <Input id="color-hex" name="hex" type="color" className="w-20 p-1" />
          </Campo>
        </FormularioAccion>
      </Tarjeta>
    </div>
  );
}
