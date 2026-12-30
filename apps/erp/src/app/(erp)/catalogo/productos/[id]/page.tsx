import {
  esErrorDeNegocio,
  fotosDeProducto,
  listarCategorias,
  listarColores,
  listarDeportes,
  listarGruposTalla,
  listarMarcas,
  estadoSerieDeProducto,
  obtenerProducto,
  permisosCatalogo,
  plazosGarantiaProducto,
  puedeEnAlgunLocal,
} from "@aspire/core";
import { variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { BotonAccion } from "@/componentes/boton-accion";
import { Campo, Selector, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { Mensaje } from "@/componentes/mensaje";
import { SinPermiso } from "@/componentes/sin-permiso";
import { accionPlazosProducto } from "../../../garantias/acciones";
import { requerirSesion } from "@/servidor/sesion";
import {
  accionActivarSerie,
  accionAgregarCodigo,
  accionDesactivarSerie,
  accionAgregarSkus,
  accionCodigoPrincipal,
  accionEditarProducto,
  accionEstadoProducto,
  accionEstadoSku,
  accionEnLiquidacion,
  accionPagaIcbper,
  accionPublicarEnWeb,
  accionQuitarCodigo,
} from "../../acciones";
import { opcionesCategoria } from "../../opciones";
import { CamposWeb } from "../campos-web";
import { SelectorCategoria } from "../selector-categoria";
import { Variantes } from "../variantes";
import { FotosProducto } from "./fotos";
import { ActivarSerie, DesactivarSerie } from "./serie-producto";

export const metadata: Metadata = { title: "Producto" };

const TIPO_CODIGO = { ean13: "EAN-13", interno: "Interno", otro: "Otro" } as const;

export default async function PaginaProducto({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "catalogo.ver")) return <SinPermiso />;
  const { gestiona, imprimeEtiquetas } = permisosCatalogo(actor);

  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const producto = await obtenerProducto(actor, id.data).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "PRODUCTO_NO_EXISTE") notFound();
    throw error;
  });
  const [categorias, marcas, deportes, grupos, colores, fotos, plazos, serie] = await Promise.all([
    listarCategorias(actor),
    listarMarcas(actor),
    listarDeportes(actor),
    listarGruposTalla(actor),
    listarColores(actor),
    fotosDeProducto(actor, producto.id),
    plazosGarantiaProducto(actor, producto.id),
    estadoSerieDeProducto(actor, producto.id),
  ]);
  const activaSerie = puedeEnAlgunLocal(actor, "series.activar");
  const editaPlazos = puedeEnAlgunLocal(actor, "garantias.plazos");
  const creado = (await searchParams).creado === "1";
  const sinPrecio = producto.skus.filter((s) => s.activo && s.precioBase === null).length;

  return (
    <div className="space-y-6">
      <Link href="/catalogo/productos" className="text-sm text-aspire-indigo hover:underline">
        ← Productos
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold text-aspire-azul">
          {producto.nombre}{" "}
          <span className="text-base font-semibold text-muted-foreground">{producto.codigo}</span>
          {!producto.activo && (
            <span className="ml-3 align-middle text-sm font-semibold text-destructive">
              Inactivo
            </span>
          )}
        </h1>
        {imprimeEtiquetas && producto.activo && (
          <Link
            href={`/catalogo/etiquetas?producto=${producto.id}`}
            className={variantesBoton({ variant: "outline" })}
          >
            Imprimir etiquetas
          </Link>
        )}
      </div>
      {creado && <Mensaje estado={{ ok: "Producto creado con sus SKUs." }} />}
      {sinPrecio > 0 && (
        <p className="rounded-md bg-secondary px-3 py-2 text-sm" data-testid="aviso-sin-precio">
          {sinPrecio === 1 ? "1 SKU no tiene" : `${String(sinPrecio)} SKUs no tienen`} precio base:
          no se pueden vender hasta que el admin lo ponga.
        </p>
      )}

      <Tarjeta titulo="SKUs">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="py-2 pr-4 font-semibold">SKU</th>
                <th className="py-2 pr-4 font-semibold">Talla</th>
                <th className="py-2 pr-4 font-semibold">Color</th>
                <th className="whitespace-nowrap py-2 pr-4 text-right font-semibold">
                  Precio base
                </th>
                <th className="py-2 pr-4 font-semibold">Códigos de barras</th>
                <th className="py-2 font-semibold">Estado</th>
              </tr>
            </thead>
            <tbody>
              {producto.skus.map((s) => (
                <tr
                  key={s.id}
                  className="border-b align-top last:border-0"
                  data-testid={`sku-${s.codigoSku}`}
                >
                  <td className="whitespace-nowrap py-3 pr-4 font-medium">{s.codigoSku}</td>
                  <td className="py-3 pr-4">{s.talla ?? "—"}</td>
                  <td className="py-3 pr-4">{s.color ?? "—"}</td>
                  <td className="whitespace-nowrap py-3 pr-4 text-right tabular-nums">
                    {s.precioBase ? `S/ ${s.precioBase}` : "Sin precio"}
                  </td>
                  <td className="py-3 pr-4">
                    <ul className="space-y-1">
                      {s.codigos.map((c) => (
                        <li key={c.id} className="flex flex-wrap items-center gap-2">
                          <span className="font-mono">{c.codigo}</span>
                          <span className="text-xs text-muted-foreground">
                            {TIPO_CODIGO[c.tipo]}
                            {c.principal && " · principal"}
                          </span>
                          {gestiona && !c.principal && (
                            <BotonAccion
                              accion={accionCodigoPrincipal.bind(null, producto.id, c.id)}
                              variante="outline"
                              tamano="sm"
                            >
                              Hacer principal
                            </BotonAccion>
                          )}
                          {gestiona && (
                            <BotonAccion
                              accion={accionQuitarCodigo.bind(null, producto.id, c.id)}
                              variante="outline"
                              tamano="sm"
                            >
                              Quitar
                            </BotonAccion>
                          )}
                        </li>
                      ))}
                      {s.codigos.length === 0 && (
                        <li className="text-muted-foreground">Sin código</li>
                      )}
                    </ul>
                    {gestiona && s.activo && (
                      <FormularioAccion
                        accion={accionAgregarCodigo.bind(null, producto.id, s.id)}
                        boton="Agregar"
                        variante="outline"
                        tamano="sm"
                        limpiar
                        className="mt-2 flex flex-wrap items-start gap-2"
                      >
                        <Input
                          name="codigo"
                          aria-label={`Nuevo código para ${s.codigoSku}`}
                          placeholder="EAN, o vacío para generar"
                          className="h-8 w-52"
                        />
                      </FormularioAccion>
                    )}
                  </td>
                  <td className="py-3">
                    <div className="space-y-2">
                      <span>{s.activo ? "Activo" : "Inactivo"}</span>
                      {gestiona && (
                        <BotonAccion
                          accion={accionEstadoSku.bind(null, producto.id, s.id, !s.activo)}
                          variante="outline"
                          tamano="sm"
                        >
                          {s.activo ? "Desactivar" : "Reactivar"}
                        </BotonAccion>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Tarjeta>

      <FotosProducto
        productoId={producto.id}
        colores={fotos}
        gestiona={gestiona}
        publicado={producto.publicadoWeb}
      />

      <Tarjeta titulo="Tienda web">
        <p className="mb-4 text-sm text-muted-foreground" data-testid="estado-web">
          {producto.publicadoWeb
            ? "Publicado en la web: la tienda recibe sus datos, su precio y su disponibilidad."
            : "No publicado en la web."}
          {producto.publicadoDesde && (
            <>
              {" "}
              Se publicó por primera vez el{" "}
              {producto.publicadoDesde.toLocaleDateString("es-PE", {
                timeZone: "America/Lima",
                dateStyle: "long",
              })}
              .
            </>
          )}
        </p>
        {gestiona && (
          <BotonAccion
            accion={accionPublicarEnWeb.bind(null, producto.id, !producto.publicadoWeb)}
            variante={producto.publicadoWeb ? "outline" : "default"}
          >
            {producto.publicadoWeb ? "Retirar de la web" : "Publicar en la web"}
          </BotonAccion>
        )}
      </Tarjeta>

      <Tarjeta titulo="Garantía">
        <p className="mb-3 max-w-2xl text-sm text-muted-foreground" data-testid="garantia-vigente">
          {plazos.garantiaMeses !== null
            ? `Este producto tiene ${String(plazos.garantiaMeses)} meses de garantía (el suyo manda sobre el de la marca).`
            : plazos.marcaMeses !== null
              ? `Hereda ${String(plazos.marcaMeses)} meses de la marca ${plazos.marcaNombre ?? ""}.`
              : "Sin garantía comercial: ni el producto ni su marca tienen plazo."}
        </p>
        {editaPlazos ? (
          <FormularioAccion
            accion={accionPlazosProducto.bind(null, producto.id)}
            boton="Guardar plazos"
            variante="outline"
            className="grid max-w-xl gap-4 sm:grid-cols-2"
          >
            <Campo
              id="gar-meses"
              etiqueta="Garantía del producto (meses)"
              ayuda="Vacío: usa el de la marca."
            >
              <Input
                id="gar-meses"
                name="meses"
                inputMode="numeric"
                defaultValue={plazos.garantiaMeses ?? ""}
              />
            </Campo>
            <Campo
              id="gar-prov"
              etiqueta="Garantía del proveedor (meses)"
              ayuda="Solo informa: avisa si el caso llega fuera de lo que cubre el proveedor."
            >
              <Input
                id="gar-prov"
                name="mesesProveedor"
                inputMode="numeric"
                defaultValue={plazos.garantiaProveedorMeses ?? ""}
              />
            </Campo>
          </FormularioAccion>
        ) : plazos.garantiaProveedorMeses !== null ? (
          <p className="text-sm">
            El proveedor cubre {String(plazos.garantiaProveedorMeses)} meses.
          </p>
        ) : null}
      </Tarjeta>

      <Tarjeta titulo="Liquidación">
        <p className="mb-4 text-sm text-muted-foreground" data-testid="estado-liquidacion">
          {producto.enLiquidacion
            ? "En liquidación: ningún cupón le aplica, en la caja, el chat ni la web."
            : "No está en liquidación: los cupones le aplican según su alcance."}
        </p>
        {gestiona && (
          <BotonAccion
            accion={accionEnLiquidacion.bind(null, producto.id, !producto.enLiquidacion)}
            variante={producto.enLiquidacion ? "outline" : "default"}
          >
            {producto.enLiquidacion ? "Quitar de liquidación" : "Marcar en liquidación"}
          </BotonAccion>
        )}
      </Tarjeta>

      <Tarjeta titulo="Número de serie">
        <p className="mb-4 max-w-2xl text-sm text-muted-foreground" data-testid="estado-serie">
          {serie.controlaSerie
            ? "Controla número de serie: cada unidad lleva la suya al recibir, vender, transferir y devolver."
            : "No controla número de serie (ropa, calzado e implementos no lo usan). Actívalo para productos tecnológicos con serie o IMEI."}
        </p>
        {serie.controlaSerie && serie.descuadres > 0 && (
          <p className="mb-4 text-sm font-semibold text-destructive" data-testid="descuadre-series">
            Las series no cuadran con el stock en {String(serie.descuadres)}{" "}
            {serie.descuadres === 1 ? "almacén" : "almacenes"}: revísalo con una toma.
          </p>
        )}
        {activaSerie &&
          !serie.pagaIcbper &&
          (serie.controlaSerie ? (
            <DesactivarSerie accion={accionDesactivarSerie.bind(null, producto.id)} />
          ) : (
            <ActivarSerie
              existencias={serie.existencias}
              accion={accionActivarSerie.bind(null, producto.id)}
            />
          ))}
      </Tarjeta>

      <Tarjeta titulo="Bolsa plástica">
        <p className="mb-4 max-w-2xl text-sm text-muted-foreground" data-testid="estado-icbper">
          {producto.pagaIcbper
            ? "Paga ICBPER: la caja suma el impuesto de cada bolsa, sin descuentos, cupones ni puntos. No se devuelve ni se vende por chat o web."
            : "No es una bolsa plástica: su venta no paga ICBPER. Marca solo las bolsas de plástico; las de papel no pagan."}
        </p>
        {gestiona && (
          <BotonAccion
            accion={accionPagaIcbper.bind(null, producto.id, !producto.pagaIcbper)}
            variante="outline"
          >
            {producto.pagaIcbper ? "Quitar «paga ICBPER»" : "Marcar «paga ICBPER»"}
          </BotonAccion>
        )}
      </Tarjeta>

      {gestiona && (
        <>
          <Tarjeta titulo="Agregar tallas o colores">
            <p className="mb-4 text-sm text-muted-foreground">
              Se crean solo las combinaciones que faltan.
            </p>
            <FormularioAccion
              accion={accionAgregarSkus.bind(null, producto.id)}
              boton="Agregar SKUs"
              variante="outline"
              className="grid max-w-3xl gap-4"
            >
              <Variantes
                grupos={grupos}
                colores={colores.filter((c) => c.activo)}
                grupoFijo={producto.grupoTallaId}
              />
            </FormularioAccion>
          </Tarjeta>

          <Tarjeta titulo="Datos">
            <FormularioAccion
              accion={accionEditarProducto.bind(null, producto.id)}
              boton="Guardar cambios"
            >
              <Campo id="nombre" etiqueta="Nombre">
                <Input id="nombre" name="nombre" defaultValue={producto.nombre} />
              </Campo>
              <Campo id="descripcion" etiqueta="Descripción (opcional)">
                <Input
                  id="descripcion"
                  name="descripcion"
                  defaultValue={producto.descripcion ?? ""}
                />
              </Campo>
              <Campo id="categoriaId" etiqueta="Categoría">
                <SelectorCategoria
                  opciones={opcionesCategoria(categorias)}
                  valor={producto.categoriaId}
                />
              </Campo>
              <Campo id="marcaId" etiqueta="Marca">
                <Selector id="marcaId" name="marcaId" defaultValue={producto.marcaId ?? ""}>
                  <option value="">Sin marca</option>
                  {marcas.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.nombre}
                    </option>
                  ))}
                </Selector>
              </Campo>
              <CamposWeb
                deportes={deportes}
                seleccionados={producto.deporteIds}
                publico={producto.publico}
              />
              {producto.publicadoDesde && (
                <p className="text-xs text-muted-foreground" data-testid="publicado-desde">
                  Publicado en la web por primera vez el{" "}
                  {producto.publicadoDesde.toLocaleDateString("es-PE", {
                    timeZone: "America/Lima",
                    dateStyle: "long",
                  })}
                  .
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                El código del producto y su grupo de tallas no cambian: los SKUs dependen de ellos.
              </p>
            </FormularioAccion>
          </Tarjeta>

          <Tarjeta titulo="Estado">
            <p className="mb-4 text-sm text-muted-foreground">
              {producto.activo
                ? "Desactivar el producto desactiva todos sus SKUs. No se borra nada."
                : "Reactivar el producto no reactiva sus SKUs: hazlo uno por uno."}
            </p>
            <BotonAccion
              accion={accionEstadoProducto.bind(null, producto.id, !producto.activo)}
              variante={producto.activo ? "destructive" : "default"}
            >
              {producto.activo ? "Desactivar producto" : "Reactivar producto"}
            </BotonAccion>
          </Tarjeta>
        </>
      )}
    </div>
  );
}
