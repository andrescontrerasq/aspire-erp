"use client";

// Datos del traslado (docs/modulos/facturacion.md, 13.6): primero quién lleva la mercadería y,
// según eso, los campos que pide SUNAT. Los comparten «Emitir guía» y «Registrar guía hecha en
// SUNAT».
import type { FormularioGuia } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import { useState } from "react";
import { Campo, Selector, Tarjeta } from "@/componentes/campos";
import { formatoKilos } from "@/componentes/formatos";

type Forma = NonNullable<FormularioGuia["anterior"]>["forma"];

const FORMAS: { valor: Forma; nombre: string; ayuda: string }[] = [
  {
    valor: "vehiculo_propio",
    nombre: "Vehículo de la empresa",
    ayuda: "Lo maneja alguien de la empresa.",
  },
  {
    valor: "empresa_transporte",
    nombre: "Empresa de transporte",
    ayuda: "Una agencia o un courier con RUC.",
  },
  { valor: "taxi_moto", nombre: "Taxi o moto", ayuda: "De un tercero, contratado para el viaje." },
];

export function CamposTraslado({
  datos,
}: {
  datos: Pick<FormularioGuia, "anterior" | "vehiculos" | "conductores" | "hoy">;
}) {
  const { anterior, vehiculos, conductores, hoy } = datos;
  const [forma, setForma] = useState<Forma | null>(anterior?.forma ?? null);
  const [placa, setPlaca] = useState(anterior?.placa ?? "");
  const [vehiculoM1L, setVehiculoM1L] = useState(anterior?.vehiculoM1L ?? false);
  const [conductorId, setConductorId] = useState("");
  const conductor = anterior?.conductor;
  const propio = forma === "vehiculo_propio";

  return (
    <>
      <Tarjeta>
        <fieldset>
          <legend className="mb-4 font-display text-lg font-bold text-aspire-azul">
            ¿Quién lleva la mercadería?
          </legend>
          <div className="grid gap-3 md:grid-cols-3">
            {FORMAS.map((f) => (
              <label
                key={f.valor}
                className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 has-checked:border-aspire-azul has-checked:bg-aspire-lavanda"
              >
                <input
                  type="radio"
                  name="forma"
                  value={f.valor}
                  checked={forma === f.valor}
                  onChange={() => {
                    setForma(f.valor);
                  }}
                  className="mt-0.5 size-4 accent-aspire-azul"
                />
                <span className="text-sm">
                  <span className="block font-semibold">{f.nombre}</span>
                  <span className="text-muted-foreground">{f.ayuda}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </Tarjeta>

      {forma && (
        <Tarjeta titulo={propio ? "Vehículo y conductor" : "Transporte"}>
          <div className="grid gap-4 sm:grid-cols-2">
            {propio && vehiculos.length > 0 && (
              <Campo id="vehiculoId" etiqueta="Vehículo de la lista">
                <Selector
                  id="vehiculoId"
                  value={vehiculos.find((v) => v.placa === placa)?.id ?? ""}
                  onChange={(e) => {
                    const elegido = vehiculos.find((v) => v.id === e.target.value);
                    setPlaca(elegido?.placa ?? "");
                    setVehiculoM1L(elegido?.vehiculoM1L ?? false);
                  }}
                >
                  <option value="">Otro: escribir la placa</option>
                  {vehiculos.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.placa}
                    </option>
                  ))}
                </Selector>
              </Campo>
            )}
            <Campo
              id="placa"
              etiqueta={forma === "empresa_transporte" ? "Placa (opcional)" : "Placa"}
              ayuda="De 6 a 8 letras o números."
            >
              <Input
                id="placa"
                name="placa"
                maxLength={10}
                autoCapitalize="characters"
                autoComplete="off"
                value={placa}
                onChange={(e) => {
                  setPlaca(e.target.value);
                }}
              />
            </Campo>
            {propio && (
              <label className="flex items-center gap-2 text-sm sm:col-span-2">
                <input
                  type="checkbox"
                  name="vehiculoM1L"
                  value="1"
                  checked={vehiculoM1L}
                  onChange={(e) => {
                    setVehiculoM1L(e.target.checked);
                  }}
                  className="size-4 accent-aspire-azul"
                />
                Es un auto (hasta 8 pasajeros) o una moto
              </label>
            )}

            {propio && conductores.length > 0 && (
              <div className="sm:col-span-2">
                <Campo id="conductorId" etiqueta="Conductor">
                  <Selector
                    id="conductorId"
                    name="conductorId"
                    value={conductorId}
                    onChange={(e) => {
                      setConductorId(e.target.value);
                    }}
                  >
                    <option value="">Otro: escribir sus datos</option>
                    {conductores.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nombres} {c.apellidos} · {c.numeroDocumento}
                      </option>
                    ))}
                  </Selector>
                </Campo>
              </div>
            )}
            {propio && conductorId === "" && (
              <>
                <Campo id="conductorTipoDocumento" etiqueta="Documento del conductor">
                  <Selector
                    id="conductorTipoDocumento"
                    name="conductorTipoDocumento"
                    defaultValue={conductor?.tipoDocumento ?? "1"}
                  >
                    <option value="1">DNI</option>
                    <option value="4">Carné de extranjería</option>
                    <option value="7">Pasaporte</option>
                  </Selector>
                </Campo>
                <Campo id="conductorNumeroDocumento" etiqueta="Número de documento">
                  <Input
                    id="conductorNumeroDocumento"
                    name="conductorNumeroDocumento"
                    maxLength={15}
                    autoComplete="off"
                    defaultValue={conductor?.numeroDocumento}
                  />
                </Campo>
                <Campo id="conductorNombres" etiqueta="Nombres">
                  <Input
                    id="conductorNombres"
                    name="conductorNombres"
                    maxLength={250}
                    autoComplete="off"
                    defaultValue={conductor?.nombres}
                  />
                </Campo>
                <Campo id="conductorApellidos" etiqueta="Apellidos">
                  <Input
                    id="conductorApellidos"
                    name="conductorApellidos"
                    maxLength={250}
                    autoComplete="off"
                    defaultValue={conductor?.apellidos}
                  />
                </Campo>
                <Campo
                  id="conductorLicencia"
                  etiqueta="Licencia de conducir"
                  ayuda="9 o 10 letras o números."
                >
                  <Input
                    id="conductorLicencia"
                    name="conductorLicencia"
                    maxLength={12}
                    autoCapitalize="characters"
                    autoComplete="off"
                    defaultValue={conductor?.licencia}
                  />
                </Campo>
              </>
            )}

            {!propio && (
              <>
                <Campo
                  id="transportistaRuc"
                  etiqueta={
                    forma === "taxi_moto"
                      ? "RUC del transportista (opcional)"
                      : "RUC del transportista"
                  }
                >
                  <Input
                    id="transportistaRuc"
                    name="transportistaRuc"
                    inputMode="numeric"
                    maxLength={11}
                    defaultValue={anterior?.transportista?.ruc}
                  />
                </Campo>
                <Campo
                  id="transportistaRazonSocial"
                  etiqueta={forma === "taxi_moto" ? "Razón social (opcional)" : "Razón social"}
                >
                  <Input
                    id="transportistaRazonSocial"
                    name="transportistaRazonSocial"
                    maxLength={100}
                    defaultValue={anterior?.transportista?.razonSocial}
                  />
                </Campo>
              </>
            )}
          </div>
        </Tarjeta>
      )}

      {forma && (
        <Tarjeta titulo="La carga">
          <div className="grid gap-4 sm:grid-cols-3">
            <Campo id="pesoBrutoKg" etiqueta="Peso total (kg)" ayuda="Con el empaque.">
              <Input
                id="pesoBrutoKg"
                name="pesoBrutoKg"
                inputMode="decimal"
                maxLength={13}
                defaultValue={anterior ? formatoKilos(anterior.pesoBrutoKg) : ""}
              />
            </Campo>
            <Campo id="bultos" etiqueta="Bultos" ayuda="Cajas o bolsas, no unidades.">
              <Input
                id="bultos"
                name="bultos"
                inputMode="numeric"
                maxLength={6}
                defaultValue={anterior?.bultos}
              />
            </Campo>
            <Campo
              id="fechaTraslado"
              etiqueta={propio ? "Fecha del traslado" : "Entrega al transportista"}
              ayuda="Solo se puede enviar ese día."
            >
              <Input
                id="fechaTraslado"
                name="fechaTraslado"
                type="date"
                defaultValue={
                  anterior && anterior.fechaTraslado > hoy ? anterior.fechaTraslado : hoy
                }
              />
            </Campo>
          </div>
        </Tarjeta>
      )}
    </>
  );
}
