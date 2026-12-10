import type { FotoDeColor } from "@aspire/core";
import { BotonAccion } from "@/componentes/boton-accion";
import { Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { accionQuitarFoto, accionSubirFoto } from "./acciones-fotos";

/**
 * Fotos del producto (docs/modulos/catalogo.md, 13.8): una tarjeta por color con su foto, o un
 * espacio vacío con «Subir foto». Un producto sin color tiene una sola.
 *
 * Se usa `<img>` y no `next/image`: la foto sale de una ruta que pide sesión, y el optimizador de
 * Next la pediría sin la cookie. La ruta ya sirve el tamaño justo (foto o miniatura).
 */
export function FotosProducto({
  productoId,
  colores,
  gestiona,
  publicado,
}: {
  productoId: string;
  colores: FotoDeColor[];
  gestiona: boolean;
  publicado: boolean;
}) {
  return (
    <Tarjeta titulo="Fotos">
      <p className="mb-4 text-sm text-muted-foreground">
        Una foto principal por color: JPG, PNG o WebP de hasta 5 MB y al menos 800 px por lado. Se
        guarda en JPG de hasta 2000 px, sin recortar y sin los datos del celular (ubicación,
        modelo).
        {publicado && " La web recibe el cambio al instante."}
      </p>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {colores.map((c) => {
          const nombre = c.colorNombre ?? "Producto (sin color)";
          const clave = c.colorId ?? "sin-color";
          return (
            <li
              key={clave}
              className="flex flex-col gap-3 rounded-lg border p-3"
              data-testid={`foto-${clave}`}
            >
              <div className="flex items-center gap-2 text-sm font-semibold">
                {c.colorHex && (
                  <span
                    aria-hidden
                    className="inline-block size-4 rounded-full border"
                    style={{ backgroundColor: c.colorHex }}
                  />
                )}
                {nombre}
              </div>
              {c.foto ? (
                <a href={`/catalogo/fotos/${c.foto.id}`} target="_blank" rel="noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element -- ver el comentario de arriba */}
                  <img
                    src={`/catalogo/fotos/${c.foto.id}`}
                    alt={`Foto de ${nombre}`}
                    width={c.foto.ancho}
                    height={c.foto.alto}
                    loading="lazy"
                    className="aspect-square w-full rounded-md bg-secondary object-contain"
                  />
                </a>
              ) : (
                <div className="flex aspect-square w-full items-center justify-center rounded-md border border-dashed bg-secondary/40 text-sm text-muted-foreground">
                  Sin foto
                </div>
              )}
              {c.foto && (
                <p className="text-xs text-muted-foreground">
                  {c.foto.ancho} × {c.foto.alto} px · subida el{" "}
                  {c.foto.subidaEn.toLocaleString("es-PE", {
                    timeZone: "America/Lima",
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                  {c.foto.subidaPor && ` por ${c.foto.subidaPor}`}
                </p>
              )}
              {gestiona && (
                <div className="flex flex-col gap-2">
                  <FormularioAccion
                    accion={accionSubirFoto.bind(null, productoId, c.colorId ?? "")}
                    boton={c.foto ? "Reemplazar foto" : "Subir foto"}
                    variante={c.foto ? "outline" : "default"}
                    tamano="sm"
                    limpiar
                    confirmar={
                      c.foto
                        ? `¿Reemplazar la foto de ${nombre}? La anterior deja de usarse.`
                        : undefined
                    }
                    className="grid gap-2"
                  >
                    <input
                      type="file"
                      name="foto"
                      accept="image/jpeg,image/png,image/webp"
                      aria-label={`Foto de ${nombre}`}
                      className="text-sm file:mr-3 file:rounded-md file:border file:bg-background file:px-3 file:py-1 file:text-sm"
                    />
                  </FormularioAccion>
                  {c.foto && (
                    <div>
                      <BotonAccion
                        accion={accionQuitarFoto.bind(null, productoId, c.colorId ?? "")}
                        variante="outline"
                        tamano="sm"
                        confirmar={
                          publicado
                            ? `En la web ${c.colorId ? "este color" : "el producto"} quedará sin foto. ¿Quitar la foto de ${nombre}?`
                            : `¿Quitar la foto de ${nombre}?`
                        }
                      >
                        Quitar foto
                      </BotonAccion>
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Tarjeta>
  );
}
