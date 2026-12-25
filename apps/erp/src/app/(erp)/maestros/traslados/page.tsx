import {
  administraTraslados,
  listarConductores,
  listarVehiculos,
  type ConductorTraslado,
  type VehiculoTraslado,
} from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import { BotonAccion } from "@/componentes/boton-accion";
import { Campo, Selector, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import {
  accionDesactivarConductor,
  accionGuardarConductor,
  accionGuardarVehiculo,
} from "./acciones";

export const metadata: Metadata = { title: "Vehículos y conductores" };

const NOMBRE_DOCUMENTO: Record<ConductorTraslado["tipoDocumento"], string> = {
  "1": "DNI",
  "4": "Carné de extranjería",
  "7": "Pasaporte",
};

/** Listas para no reescribirlos en cada guía de remisión (facturacion.md, 13.11 a 13.13). */
export default async function PaginaTraslados() {
  const { actor } = await requerirSesion();
  if (!administraTraslados(actor)) return <SinPermiso />;
  const [vehiculos, conductores] = await Promise.all([
    listarVehiculos(actor),
    listarConductores(actor),
  ]);

  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">
          Vehículos y conductores
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Los de la empresa que llevan mercadería entre locales. Al emitir una guía de remisión se
          eligen de aquí.
        </p>
      </div>

      <Tarjeta titulo="Vehículos">
        <ul className="mb-6 divide-y">
          {vehiculos.map((v) => (
            <li key={v.id} className="py-3" data-testid={`vehiculo-${v.placa}`}>
              <details>
                <summary className="cursor-pointer text-sm">
                  <span className="font-semibold">{v.placa}</span>
                  <span className="text-muted-foreground">
                    {v.vehiculoM1L && " · Auto o moto"}
                    {!v.activo && " · Desactivado"}
                  </span>
                </summary>
                <FormularioAccion
                  accion={accionGuardarVehiculo.bind(null, v.id)}
                  boton="Guardar"
                  variante="outline"
                  className="mt-4 grid max-w-xl gap-4"
                >
                  <CamposVehiculo vehiculo={v} />
                </FormularioAccion>
              </details>
            </li>
          ))}
          {vehiculos.length === 0 && (
            <li className="text-sm text-muted-foreground">Todavía no hay vehículos.</li>
          )}
        </ul>
        <details>
          <summary className="cursor-pointer text-sm font-semibold">Agregar vehículo</summary>
          <FormularioAccion
            accion={accionGuardarVehiculo.bind(null, null)}
            boton="Agregar vehículo"
            limpiar
            className="mt-4 grid max-w-xl gap-4"
          >
            <CamposVehiculo vehiculo={null} />
          </FormularioAccion>
        </details>
      </Tarjeta>

      <Tarjeta titulo="Conductores">
        <p className="mb-4 max-w-2xl text-sm text-muted-foreground">
          Solo lo que pide SUNAT. Al desactivar a alguien se borran de esta lista su documento y su
          licencia; las guías ya emitidas los conservan.
        </p>
        <ul className="mb-6 divide-y">
          {conductores.map((c) => (
            <li key={c.id} className="py-3" data-testid="conductor">
              <details>
                <summary className="cursor-pointer text-sm">
                  <span className="font-semibold">
                    {c.nombres} {c.apellidos}
                  </span>
                  <span className="text-muted-foreground">
                    {c.activo
                      ? ` · ${NOMBRE_DOCUMENTO[c.tipoDocumento]} ${c.numeroDocumento ?? ""}`
                      : " · Desactivado"}
                  </span>
                </summary>
                <FormularioAccion
                  accion={accionGuardarConductor.bind(null, c.id)}
                  boton={c.activo ? "Guardar" : "Reactivar con estos datos"}
                  variante="outline"
                  className="mt-4 grid max-w-xl gap-4"
                >
                  <CamposConductor conductor={c} />
                </FormularioAccion>
                {c.activo && (
                  <div className="mt-3">
                    <BotonAccion
                      accion={accionDesactivarConductor.bind(null, c.id)}
                      variante="outline"
                      confirmar="¿Desactivar? Se borran su documento y su licencia de la lista."
                    >
                      Desactivar
                    </BotonAccion>
                  </div>
                )}
              </details>
            </li>
          ))}
          {conductores.length === 0 && (
            <li className="text-sm text-muted-foreground">Todavía no hay conductores.</li>
          )}
        </ul>
        <details>
          <summary className="cursor-pointer text-sm font-semibold">Agregar conductor</summary>
          <FormularioAccion
            accion={accionGuardarConductor.bind(null, null)}
            boton="Agregar conductor"
            limpiar
            className="mt-4 grid max-w-xl gap-4"
          >
            <CamposConductor conductor={null} />
          </FormularioAccion>
        </details>
      </Tarjeta>
    </div>
  );
}

function CamposVehiculo({ vehiculo }: { vehiculo: VehiculoTraslado | null }) {
  const id = vehiculo?.id ?? "nuevo";
  return (
    <>
      <Campo id={`placa-${id}`} etiqueta="Placa" ayuda="De 6 a 8 letras o números.">
        <Input
          id={`placa-${id}`}
          name="placa"
          maxLength={10}
          autoComplete="off"
          defaultValue={vehiculo?.placa}
        />
      </Campo>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          name="vehiculoM1L"
          value="1"
          defaultChecked={vehiculo?.vehiculoM1L}
          className="size-4 accent-aspire-azul"
        />
        Es un auto (hasta 8 pasajeros) o una moto
      </label>
      {vehiculo && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="activo"
            value="1"
            defaultChecked={vehiculo.activo}
            className="size-4 accent-aspire-azul"
          />
          Activo: se puede elegir al emitir
        </label>
      )}
    </>
  );
}

function CamposConductor({ conductor }: { conductor: ConductorTraslado | null }) {
  const id = conductor?.id ?? "nuevo";
  const campo = (nombre: string) => ({ id: `${nombre}-${id}`, name: nombre, autoComplete: "off" });
  return (
    <>
      <Campo id={`tipoDocumento-${id}`} etiqueta="Documento">
        <Selector
          id={`tipoDocumento-${id}`}
          name="tipoDocumento"
          defaultValue={conductor?.tipoDocumento ?? "1"}
        >
          {Object.entries(NOMBRE_DOCUMENTO).map(([valor, nombre]) => (
            <option key={valor} value={valor}>
              {nombre}
            </option>
          ))}
        </Selector>
      </Campo>
      <Campo id={`numeroDocumento-${id}`} etiqueta="Número de documento">
        <Input
          {...campo("numeroDocumento")}
          maxLength={15}
          defaultValue={conductor?.numeroDocumento ?? ""}
        />
      </Campo>
      <Campo id={`nombres-${id}`} etiqueta="Nombres">
        <Input {...campo("nombres")} maxLength={250} defaultValue={conductor?.nombres} />
      </Campo>
      <Campo id={`apellidos-${id}`} etiqueta="Apellidos">
        <Input {...campo("apellidos")} maxLength={250} defaultValue={conductor?.apellidos} />
      </Campo>
      <Campo id={`licencia-${id}`} etiqueta="Licencia de conducir" ayuda="9 o 10 letras o números.">
        <Input {...campo("licencia")} maxLength={12} defaultValue={conductor?.licencia ?? ""} />
      </Campo>
    </>
  );
}
