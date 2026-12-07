import {
  anchoFila,
  obtenerCuentasDePago,
  obtenerEmpresa,
  obtenerFormatoEtiqueta,
  puedeEnAlgunLocal,
} from "@aspire/core";
import { variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { Campo, Selector, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import {
  accionGuardarCuentasDePago,
  accionGuardarEmpresa,
  accionGuardarFormatoEtiqueta,
} from "../acciones";

export const metadata: Metadata = { title: "Empresa" };

export default async function PaginaEmpresa() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "maestros.gestionar")) return <SinPermiso />;
  const [empresa, formato, cuentas] = await Promise.all([
    obtenerEmpresa(actor),
    obtenerFormatoEtiqueta(actor),
    obtenerCuentasDePago(actor),
  ]);

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Empresa</h1>
      <Tarjeta>
        <p className="mb-5 max-w-xl text-sm text-muted-foreground">
          Estos datos salen en las boletas, facturas y guías. Revísalos con el contador antes de
          emitir.
        </p>
        <FormularioAccion accion={accionGuardarEmpresa} boton="Guardar">
          <Campo id="ruc" etiqueta="RUC">
            <Input
              id="ruc"
              name="ruc"
              inputMode="numeric"
              maxLength={11}
              defaultValue={empresa?.ruc}
            />
          </Campo>
          <Campo id="razonSocial" etiqueta="Razón social">
            <Input id="razonSocial" name="razonSocial" defaultValue={empresa?.razonSocial} />
          </Campo>
          <Campo id="nombreComercial" etiqueta="Nombre comercial (opcional)">
            <Input
              id="nombreComercial"
              name="nombreComercial"
              defaultValue={empresa?.nombreComercial ?? ""}
            />
          </Campo>
          <Campo id="direccionFiscal" etiqueta="Dirección fiscal">
            <Input
              id="direccionFiscal"
              name="direccionFiscal"
              defaultValue={empresa?.direccionFiscal}
            />
          </Campo>
          <Campo id="ubigeo" etiqueta="Ubigeo" ayuda="6 dígitos (INEI). Lima Cercado: 150101.">
            <Input
              id="ubigeo"
              name="ubigeo"
              inputMode="numeric"
              maxLength={6}
              defaultValue={empresa?.ubigeo}
            />
          </Campo>
        </FormularioAccion>
      </Tarjeta>

      <Tarjeta titulo="Cuentas de pago por chat">
        <div className="max-w-xl space-y-5">
          <p className="text-sm text-muted-foreground">
            Los números de Yape y Plin de la empresa. Salen en el mensaje de pago que la vendedora
            online copia al chat. Sin al menos uno, un pedido no se puede enviar a pago.
          </p>
          {empresa ? (
            <FormularioAccion accion={accionGuardarCuentasDePago} boton="Guardar cuentas">
              <Campo
                id="yape"
                etiqueta="Yape"
                ayuda="9 dígitos que empiezan en 9. Vacío = sin Yape."
              >
                <Input
                  id="yape"
                  name="yape"
                  inputMode="numeric"
                  maxLength={9}
                  defaultValue={cuentas?.yape ?? ""}
                />
              </Campo>
              <Campo
                id="plin"
                etiqueta="Plin"
                ayuda="9 dígitos que empiezan en 9. Vacío = sin Plin."
              >
                <Input
                  id="plin"
                  name="plin"
                  inputMode="numeric"
                  maxLength={9}
                  defaultValue={cuentas?.plin ?? ""}
                />
              </Campo>
            </FormularioAccion>
          ) : (
            <p className="text-sm">Guarda primero los datos de la empresa.</p>
          )}
        </div>
      </Tarjeta>

      <Tarjeta titulo="Etiquetas de precio">
        <div className="max-w-xl space-y-5">
          <p className="text-sm text-muted-foreground">
            Formato del rollo de la Xprinter, en milímetros. Si el rollo trae etiquetas una al lado
            de la otra, indica cuántas columnas son, el margen izquierdo (del borde del papel a la
            primera etiqueta) y la separación entre ellas. Imprime una fila de prueba después de
            cambiarlo: cada marco debe calzar justo con su etiqueta.
          </p>
          {empresa ? (
            <FormularioAccion
              accion={accionGuardarFormatoEtiqueta}
              boton="Guardar formato"
              className="grid gap-4"
            >
              <div className="grid max-w-md grid-cols-2 gap-4 sm:grid-cols-3">
                <Campo id="anchoMm" etiqueta="Ancho (mm)" ayuda="De cada etiqueta.">
                  <Input
                    id="anchoMm"
                    name="anchoMm"
                    inputMode="numeric"
                    maxLength={3}
                    defaultValue={formato.anchoMm}
                  />
                </Campo>
                <Campo id="altoMm" etiqueta="Alto (mm)" ayuda="De cada etiqueta.">
                  <Input
                    id="altoMm"
                    name="altoMm"
                    inputMode="numeric"
                    maxLength={3}
                    defaultValue={formato.altoMm}
                  />
                </Campo>
                <Campo id="columnas" etiqueta="Columnas">
                  <Selector id="columnas" name="columnas" defaultValue={formato.columnas}>
                    {[1, 2, 3, 4].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </Selector>
                </Campo>
                <Campo id="margenMm" etiqueta="Margen (mm)" ayuda="Del borde a la 1.ª etiqueta.">
                  <Input
                    id="margenMm"
                    name="margenMm"
                    inputMode="decimal"
                    maxLength={4}
                    defaultValue={formato.margenMm}
                  />
                </Campo>
                <Campo id="separacionMm" etiqueta="Separación (mm)" ayuda="Entre columnas.">
                  <Input
                    id="separacionMm"
                    name="separacionMm"
                    inputMode="decimal"
                    maxLength={4}
                    defaultValue={formato.separacionMm}
                  />
                </Campo>
              </div>
              <p className="text-sm" data-testid="ancho-fila">
                Ancho de la fila: <strong>{anchoFila(formato)} mm</strong> (debe ser igual al ancho
                del papel de soporte del rollo).
              </p>
            </FormularioAccion>
          ) : (
            <p className="text-sm">Guarda primero los datos de la empresa.</p>
          )}
          <Link
            href="/etiquetas/prueba"
            target="_blank"
            className={variantesBoton({ variant: "outline" })}
          >
            Imprimir fila de prueba ({anchoFila(formato)} × {formato.altoMm} mm)
          </Link>
        </div>
      </Tarjeta>
    </div>
  );
}
