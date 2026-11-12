import { MAX_FILAS_IMPORTACION, permisosCatalogo } from "@aspire/core";
import { variantesBoton } from "@aspire/ui/button";
import type { Metadata } from "next";
import Link from "next/link";
import { Tarjeta } from "@/componentes/campos";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { Importador } from "./importador";

export const metadata: Metadata = { title: "Importar productos desde Excel" };

export default async function PaginaImportar() {
  const { actor } = await requerirSesion();
  const { gestiona, cambiaPrecios } = permisosCatalogo(actor);
  if (!gestiona) return <SinPermiso />;

  return (
    <div className="space-y-6">
      <Link href="/catalogo/productos" className="text-sm text-aspire-indigo hover:underline">
        ← Productos
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">
        Importar productos desde Excel
      </h1>

      <Tarjeta titulo="1. Descargar la plantilla">
        <div className="max-w-2xl space-y-3 text-sm">
          <p>
            Una fila por SKU (modelo + talla + color), hasta{" "}
            {MAX_FILAS_IMPORTACION.toLocaleString("es-PE")} filas. La hoja «Ayuda» trae un ejemplo y
            las categorías, marcas, tallas y colores que existen hoy.
          </p>
          <p className="text-muted-foreground">
            Solo agrega: lo que ya existe se omite y no cambia su precio ni sus códigos.
          </p>
          <a
            href="/catalogo/productos/importar/plantilla"
            download
            className={variantesBoton({ variant: "outline" })}
          >
            Descargar plantilla
          </a>
        </div>
      </Tarjeta>

      <Importador cambiaPrecios={cambiaPrecios} />
    </div>
  );
}
