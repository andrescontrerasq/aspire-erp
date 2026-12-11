import {
  listarCategorias,
  listarColores,
  listarDeportes,
  listarGruposTalla,
  listarMarcas,
  permisosCatalogo,
} from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { Campo, Selector, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionCrearProducto } from "../../acciones";
import { opcionesCategoria } from "../../opciones";
import { CamposWeb } from "../campos-web";
import { SelectorCategoria } from "../selector-categoria";
import { Variantes } from "../variantes";

export const metadata: Metadata = { title: "Nuevo producto" };

export default async function PaginaNuevoProducto() {
  const { actor } = await requerirSesion();
  const { gestiona, cambiaPrecios } = permisosCatalogo(actor);
  if (!gestiona) return <SinPermiso />;

  const [categorias, marcas, deportes, grupos, colores] = await Promise.all([
    listarCategorias(actor),
    listarMarcas(actor),
    listarDeportes(actor),
    listarGruposTalla(actor),
    listarColores(actor),
  ]);

  return (
    <div className="space-y-6">
      <Link href="/catalogo/productos" className="text-sm text-aspire-indigo hover:underline">
        ← Productos
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Nuevo producto</h1>
      <Tarjeta>
        <FormularioAccion
          accion={accionCrearProducto}
          boton="Crear producto"
          className="grid max-w-3xl gap-5"
        >
          <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
            <Campo id="codigo" etiqueta="Código" ayuda="Corto, por ejemplo CAM014.">
              <Input id="codigo" name="codigo" maxLength={12} autoCapitalize="characters" />
            </Campo>
            <Campo id="nombre" etiqueta="Nombre">
              <Input id="nombre" name="nombre" />
            </Campo>
          </div>
          <Campo id="descripcion" etiqueta="Descripción (opcional)">
            <Input id="descripcion" name="descripcion" />
          </Campo>
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo id="categoriaId" etiqueta="Categoría">
              <SelectorCategoria opciones={opcionesCategoria(categorias)} />
            </Campo>
            <Campo id="marcaId" etiqueta="Marca (opcional)">
              <Selector id="marcaId" name="marcaId" defaultValue="">
                <option value="">Sin marca</option>
                {marcas
                  .filter((m) => m.activo)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.nombre}
                    </option>
                  ))}
              </Selector>
            </Campo>
          </div>

          <CamposWeb deportes={deportes} />

          <Variantes grupos={grupos} colores={colores.filter((c) => c.activo)} />

          {cambiaPrecios ? (
            <>
              <Campo
                id="precioBase"
                etiqueta="Precio base con IGV (opcional)"
                ayuda="Para todos los SKUs, desde 1 unidad. Las escalas se ponen después en Precios."
              >
                <Input
                  id="precioBase"
                  name="precioBase"
                  inputMode="decimal"
                  placeholder="59.90"
                  className="w-40"
                />
              </Campo>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  id="publicarWeb"
                  name="publicarWeb"
                  className="mt-0.5 size-4 accent-aspire-azul"
                />
                <span>
                  <span className="font-semibold">Publicar en la web</span>
                  <span className="block text-muted-foreground">
                    La tienda virtual lo muestra con su precio y su stock. Necesita precio base.
                  </span>
                </span>
              </label>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              El precio lo pone el admin en Precios. Sin precio base, el SKU no se puede vender ni
              publicar en la web: se publica desde la ficha del producto cuando ya tenga precio.
            </p>
          )}
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              id="enLiquidacion"
              name="enLiquidacion"
              className="mt-0.5 size-4 accent-aspire-azul"
            />
            <span>
              <span className="font-semibold">En liquidación</span>
              <span className="block text-muted-foreground">
                Ningún cupón le aplica, en la caja, el chat ni la web.
              </span>
            </span>
          </label>
        </FormularioAccion>
      </Tarjeta>
    </div>
  );
}
