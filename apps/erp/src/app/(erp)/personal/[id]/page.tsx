import {
  agendaDeTrabajador,
  asistenciaDeTrabajador,
  codigosDeLocales,
  esErrorDeNegocio,
  localesParaPersonal,
  localesPermitidos,
  TIPOS_CAMBIO_DE_DIA,
  usuariosSinFicha,
  verTrabajador,
  type Accion,
  type Actor,
} from "@aspire/core";
import { Input } from "@aspire/ui/input";
import { cn } from "@aspire/ui/utils";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { BotonAccion } from "@/componentes/boton-accion";
import { Campo, Selector, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { formatoFecha, formatoFechaHora, hoyLima } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import {
  accionAnularCambioDeDia,
  accionAnularHorario,
  accionAnularMarca,
  accionCesarTrabajador,
  accionCorregirAsistencia,
  accionDecidirHorasExtra,
  accionDefinirPin,
  accionEditarTrabajador,
  accionGuardarCambioDeDia,
  accionGuardarHorario,
  accionReingresarTrabajador,
} from "../acciones";
import { ResumenDelMes, SelectorMes, TablaDias } from "../componentes";
import {
  mesDe,
  NOMBRE_CAMBIO_DE_DIA,
  NOMBRE_DIA_SEMANA,
  NOMBRE_VINCULO,
  rangoDelMes,
} from "../fechas";
import { CamposFicha } from "../formulario-ficha";
import { accionMarcarComisiona } from "../comisiones/acciones";

export const metadata: Metadata = { title: "Ficha de trabajador" };

function puedeEn(actor: Actor, accion: Accion, localId: string): boolean {
  const a = localesPermitidos(actor, accion);
  return a === "todos" || a.includes(localId);
}

// Ficha de un trabajador (trabajador.md, secciones 4, 5 y 8): datos, horario, cambios de un día y
// asistencia del mes con sus correcciones. `core` autoriza cada lectura y cada acción.
export default async function PaginaFichaTrabajador({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const mes = mesDe((await searchParams).mes);
  const rango = rangoDelMes(mes);

  let ficha;
  try {
    ficha = await verTrabajador(actor, id.data);
  } catch (error) {
    if (esErrorDeNegocio(error) && error.codigo === "NO_AUTORIZADO") return <SinPermiso />;
    throw error;
  }
  if (!ficha) notFound();
  const f = ficha;

  const gestiona = puedeEn(actor, "personal.fichas", f.localId);
  const armaHorario = puedeEn(actor, "personal.horarios", f.localId);
  const marcaComision = puedeEn(actor, "comisiones.esquema", f.localId);
  const corrige = puedeEn(actor, "personal.corregir", f.localId) && f.usuarioId !== actor.id;
  const hoy = hoyLima();

  const [agenda, asistencia, codigos, localesFicha, localesHorario, usuarios] = await Promise.all([
    agendaDeTrabajador(actor, f.id, rango),
    asistenciaDeTrabajador(actor, f.id, rango),
    codigosDeLocales(),
    gestiona ? localesParaPersonal(actor, "personal.fichas") : [],
    armaHorario ? localesParaPersonal(actor, "personal.horarios") : [],
    gestiona ? usuariosSinFicha(actor) : [],
  ]);
  const usuariosParaVincular =
    f.usuarioId && !usuarios.some((u) => u.id === f.usuarioId)
      ? [{ id: f.usuarioId, nombre: "Usuario actual", usuario: "vinculado" }, ...usuarios]
      : usuarios;
  const ruta = (m: string) => `/personal/${f.id}?mes=${m}`;
  const p = f.datosPersonales;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/personal" className="text-sm text-muted-foreground hover:underline">
          ← Trabajadores
        </Link>
        <h1 className="mt-1 font-display text-2xl font-bold text-aspire-azul">{f.nombres}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {f.cargo} · {f.local} · {NOMBRE_VINCULO[f.vinculo]} · {f.jornadaSemanalHoras} h por semana
          · ingresó el {formatoFecha(f.fechaIngreso)}
          {f.fechaCese && (
            <>
              {" "}
              · <strong>cesó el {formatoFecha(f.fechaCese)}</strong> ({f.motivoCese})
            </>
          )}
        </p>
      </div>

      {p && (
        <Tarjeta titulo="Datos personales">
          <dl className="grid gap-3 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-muted-foreground">
                {p.tipoDocumento === "1" ? "DNI" : "Carné de extranjería"}
              </dt>
              <dd className="font-medium">{p.numeroDocumento}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Teléfono</dt>
              <dd className="font-medium">{p.telefono ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Contacto de emergencia</dt>
              <dd className="font-medium">
                {p.emergenciaNombre ?? "—"} {p.emergenciaTelefono && `(${p.emergenciaTelefono})`}
              </dd>
            </div>
          </dl>
        </Tarjeta>
      )}

      {/* ─────────────── Asistencia del mes */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold text-aspire-azul">Asistencia</h2>
          <SelectorMes mes={mes} ruta={ruta} />
        </div>
        <ResumenDelMes r={asistencia.resumen} />
        <TablaDias
          asistencia={asistencia}
          codigos={codigos}
          acciones={
            corrige
              ? (d) =>
                  d.extraMinutos > 0 && (
                    <div className="flex gap-1">
                      {d.extraAutorizada !== true && (
                        <BotonAccion
                          accion={accionDecidirHorasExtra.bind(null, f.id, d.dia, true)}
                          variante="outline"
                          tamano="sm"
                        >
                          Autorizar extra
                        </BotonAccion>
                      )}
                      {d.extraAutorizada !== false && (
                        <BotonAccion
                          accion={accionDecidirHorasExtra.bind(null, f.id, d.dia, false)}
                          variante="outline"
                          tamano="sm"
                        >
                          No autorizada
                        </BotonAccion>
                      )}
                    </div>
                  )
              : undefined
          }
        />
      </section>

      <Tarjeta titulo="Marcas y correcciones del mes">
        <ul className="divide-y text-sm">
          {agenda.marcas.map((m) => (
            <li
              key={m.id}
              className="flex flex-wrap items-start justify-between gap-3 py-2"
              data-testid="marca"
            >
              <div className={cn(m.anulada && "text-muted-foreground line-through")}>
                <span className="font-medium">
                  {m.tipo === "entrada" ? "Entrada" : "Salida"} {formatoFechaHora(m.hora)}
                </span>{" "}
                en {m.local}
                {m.origen === "correccion" && (
                  <span className="ml-2 text-xs">
                    Corrección de {m.corregidaPor ?? "?"}: {m.motivo}
                  </span>
                )}
              </div>
              {m.anulada ? (
                <span className="text-xs text-muted-foreground">Anulada: {m.motivoAnulacion}</span>
              ) : (
                corrige && (
                  <FormularioAccion
                    accion={accionAnularMarca.bind(null, m.id, f.id)}
                    boton="Anular"
                    variante="outline"
                    tamano="sm"
                    className="flex items-end gap-2"
                  >
                    <Input
                      name="motivo"
                      placeholder="Motivo"
                      aria-label="Motivo"
                      className="h-8 w-48"
                      maxLength={200}
                    />
                  </FormularioAccion>
                )
              )}
            </li>
          ))}
          {agenda.marcas.length === 0 && (
            <li className="py-3 text-muted-foreground">Sin marcas en este mes.</li>
          )}
        </ul>
        {corrige && (
          <div className="mt-4 border-t pt-4">
            <h3 className="mb-3 text-sm font-semibold">Agregar una marca que faltó</h3>
            <FormularioAccion
              accion={accionCorregirAsistencia.bind(null, f.id)}
              boton="Agregar corrección"
              limpiar
              className="grid gap-3 sm:grid-cols-[10rem_8rem_7rem_1fr_auto] sm:items-end"
            >
              <Campo id="correccion-dia" etiqueta="Día">
                <Input id="correccion-dia" name="dia" type="date" max={hoy} />
              </Campo>
              <Campo id="correccion-tipo" etiqueta="Tipo">
                <Selector id="correccion-tipo" name="tipo">
                  <option value="entrada">Entrada</option>
                  <option value="salida">Salida</option>
                </Selector>
              </Campo>
              <Campo id="correccion-hora" etiqueta="Hora">
                <Input id="correccion-hora" name="hora" type="time" />
              </Campo>
              <Campo id="correccion-motivo" etiqueta="Motivo">
                <Input id="correccion-motivo" name="motivo" maxLength={200} />
              </Campo>
            </FormularioAccion>
            <p className="mt-2 text-xs text-muted-foreground">
              Hasta el día 5 del mes siguiente; después solo el admin corrige. Nadie corrige su
              propia asistencia.
            </p>
          </div>
        )}
      </Tarjeta>

      {/* ─────────────── Horario */}
      <Tarjeta titulo="Horario semanal">
        <div className="space-y-4">
          {agenda.horarios.map((h, i) => (
            <div
              key={h.id}
              className={cn("rounded-lg border p-3", h.anulado && "opacity-60")}
              data-testid="horario"
            >
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className={cn("font-medium", h.anulado && "line-through")}>
                  Desde el {formatoFecha(h.vigenteDesde)}
                  {!h.anulado && h.vigenteDesde > hoy && " (aún no empieza)"}
                  {!h.anulado &&
                    h.vigenteDesde <= hoy &&
                    i === agenda.horarios.findIndex((x) => !x.anulado && x.vigenteDesde <= hoy) &&
                    " (vigente)"}
                  {h.anulado && " (anulado)"}
                </span>
                {armaHorario && !h.anulado && h.vigenteDesde > hoy && (
                  <BotonAccion
                    accion={accionAnularHorario.bind(null, h.id, f.id)}
                    variante="outline"
                    tamano="sm"
                  >
                    Anular
                  </BotonAccion>
                )}
              </div>
              <ul className="grid gap-1 text-sm sm:grid-cols-2 lg:grid-cols-4">
                {[1, 2, 3, 4, 5, 6, 7].map((n) => {
                  const d = h.dias.find((x) => x.diaSemana === n);
                  return (
                    <li key={n}>
                      <span className="text-muted-foreground">{NOMBRE_DIA_SEMANA[n]}:</span>{" "}
                      {d
                        ? `${d.entrada}–${d.salida} en ${d.local}${d.refrigerioMinutos ? ` (${d.refrigerioMinutos} min refrigerio)` : ""}`
                        : "Descanso"}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          {agenda.horarios.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Sin horario: los días que marque cuentan como días extra.
            </p>
          )}
        </div>
        {armaHorario && (
          <div className="mt-4 border-t pt-4">
            <h3 className="mb-3 text-sm font-semibold">Nuevo horario</h3>
            <FormularioAccion
              accion={accionGuardarHorario.bind(null, f.id)}
              boton="Guardar horario"
              className="grid gap-3"
            >
              <Campo
                id="vigenteDesde"
                etiqueta="Vale desde"
                ayuda="Hoy o después (el primero, desde el ingreso). Los meses pasados conservan su horario."
              >
                <Input
                  id="vigenteDesde"
                  name="vigenteDesde"
                  type="date"
                  className="w-48"
                  defaultValue={agenda.horarios.length === 0 ? f.fechaIngreso : hoy}
                />
              </Campo>
              <div className="overflow-x-auto">
                <table className="text-sm">
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="py-1 pr-3">Día</th>
                      <th className="py-1 pr-3">Tienda</th>
                      <th className="py-1 pr-3">Entrada</th>
                      <th className="py-1 pr-3">Salida</th>
                      <th className="py-1 pr-3">Refrigerio (min)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                      <tr key={n}>
                        <td className="py-1 pr-3">{NOMBRE_DIA_SEMANA[n]}</td>
                        <td className="py-1 pr-3">
                          <Selector
                            name={`local-${n}`}
                            aria-label={`Tienda del ${NOMBRE_DIA_SEMANA[n]}`}
                            defaultValue={n === 7 ? "" : f.localId}
                            className="w-40"
                          >
                            <option value="">Descanso</option>
                            {localesHorario.map((l) => (
                              <option key={l.id} value={l.id}>
                                {l.codigo}
                              </option>
                            ))}
                          </Selector>
                        </td>
                        <td className="py-1 pr-3">
                          <Input
                            name={`entrada-${n}`}
                            type="time"
                            aria-label={`Entrada del ${NOMBRE_DIA_SEMANA[n]}`}
                            defaultValue="10:00"
                          />
                        </td>
                        <td className="py-1 pr-3">
                          <Input
                            name={`salida-${n}`}
                            type="time"
                            aria-label={`Salida del ${NOMBRE_DIA_SEMANA[n]}`}
                            defaultValue="19:00"
                          />
                        </td>
                        <td className="py-1 pr-3">
                          <Input
                            name={`refrigerio-${n}`}
                            type="number"
                            min={0}
                            max={240}
                            placeholder="Auto"
                            aria-label={`Refrigerio del ${NOMBRE_DIA_SEMANA[n]}`}
                            className="w-24"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-muted-foreground">
                Refrigerio vacío: 45 minutos si el turno pasa de 6 horas; si no, ninguno.
              </p>
            </FormularioAccion>
          </div>
        )}
      </Tarjeta>

      <Tarjeta titulo="Cambios de un día">
        <ul className="divide-y text-sm">
          {agenda.cambios.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
              <span>
                <span className="font-medium">{formatoFecha(c.dia)}</span>:{" "}
                {NOMBRE_CAMBIO_DE_DIA[c.tipo] ?? c.tipo}
                {c.tipo === "turno" && ` ${c.entrada}–${c.salida} en ${c.local}`}
                {c.nota && <span className="text-muted-foreground"> · {c.nota}</span>}
              </span>
              {armaHorario && (
                <BotonAccion
                  accion={accionAnularCambioDeDia.bind(null, c.id, f.id)}
                  variante="outline"
                  tamano="sm"
                >
                  Anular
                </BotonAccion>
              )}
            </li>
          ))}
          {agenda.cambios.length === 0 && (
            <li className="py-3 text-muted-foreground">Sin cambios desde este mes.</li>
          )}
        </ul>
        {armaHorario && (
          <div className="mt-4 border-t pt-4">
            <FormularioAccion
              accion={accionGuardarCambioDeDia.bind(null, f.id)}
              boton="Guardar cambio"
              limpiar
              className="grid gap-3 sm:grid-cols-3"
            >
              <Campo id="cambio-dia" etiqueta="Día">
                <Input id="cambio-dia" name="dia" type="date" />
              </Campo>
              <Campo id="cambio-tipo" etiqueta="Cambio">
                <Selector id="cambio-tipo" name="tipo" defaultValue="descanso">
                  {TIPOS_CAMBIO_DE_DIA.map((t) => (
                    <option key={t} value={t}>
                      {NOMBRE_CAMBIO_DE_DIA[t]}
                    </option>
                  ))}
                </Selector>
              </Campo>
              <Campo
                id="cambio-nota"
                etiqueta="Nota (opcional)"
                ayuda="Para salud, sin diagnóstico."
              >
                <Input id="cambio-nota" name="nota" maxLength={200} />
              </Campo>
              <Campo id="cambio-local" etiqueta="Tienda (solo otro turno)">
                <Selector id="cambio-local" name="localId" defaultValue={f.localId}>
                  {localesHorario.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.codigo}
                    </option>
                  ))}
                </Selector>
              </Campo>
              <Campo id="cambio-entrada" etiqueta="Entrada (solo otro turno)">
                <Input id="cambio-entrada" name="entrada" type="time" />
              </Campo>
              <Campo id="cambio-salida" etiqueta="Salida (solo otro turno)">
                <Input id="cambio-salida" name="salida" type="time" />
              </Campo>
            </FormularioAccion>
          </div>
        )}
      </Tarjeta>

      {gestiona && (
        <>
          <Tarjeta titulo="Editar ficha">
            <FormularioAccion
              accion={accionEditarTrabajador.bind(null, f.id)}
              boton="Guardar ficha"
              className="grid gap-4"
            >
              <CamposFicha ficha={f} locales={localesFicha} usuarios={usuariosParaVincular} />
            </FormularioAccion>
          </Tarjeta>

          {marcaComision && (
            <Tarjeta titulo="Comisión">
              {f.comisiona ? (
                <p className="mb-3 text-sm" data-testid="ficha-comisiona">
                  <strong>Comisiona.</strong> Aparece en Comisiones y ve «Mi comisión».
                </p>
              ) : (
                <p className="mb-3 text-sm text-muted-foreground" data-testid="ficha-comisiona">
                  No comisiona. Solo comisionan planilla y temporal con usuario del ERP (sus ventas
                  quedan a su nombre).
                </p>
              )}
              {(f.comisiona ||
                ((f.vinculo === "planilla" || f.vinculo === "temporal") && f.usuarioId)) && (
                <BotonAccion
                  accion={accionMarcarComisiona.bind(null, f.id, !f.comisiona)}
                  variante="outline"
                >
                  {f.comisiona ? "Quitar comisión" : "Marcar que comisiona"}
                </BotonAccion>
              )}
            </Tarjeta>
          )}

          {!f.usuarioId && f.vinculo !== "honorarios" && (
            <Tarjeta titulo="PIN de asistencia">
              <p className="mb-3 text-sm text-muted-foreground">
                Sin usuario del ERP marca con su documento y este PIN de 6 dígitos. Lo cambia en su
                primera marca. Definirlo de nuevo también lo desbloquea.
              </p>
              <FormularioAccion
                accion={accionDefinirPin.bind(null, f.id)}
                boton="Definir PIN"
                limpiar
                className="flex items-end gap-3"
              >
                <Campo id="pin" etiqueta="PIN">
                  <Input
                    id="pin"
                    name="pin"
                    type="password"
                    inputMode="numeric"
                    maxLength={6}
                    autoComplete="off"
                    className="w-32"
                  />
                </Campo>
              </FormularioAccion>
            </Tarjeta>
          )}

          {f.fechaCese ? (
            <Tarjeta titulo="Reingreso">
              <FormularioAccion
                accion={accionReingresarTrabajador.bind(null, f.id)}
                boton="Registrar reingreso"
                className="flex items-end gap-3"
              >
                <Campo id="reingreso" etiqueta="Nueva fecha de ingreso">
                  <Input id="reingreso" name="fechaIngreso" type="date" className="w-48" />
                </Campo>
              </FormularioAccion>
            </Tarjeta>
          ) : (
            <Tarjeta titulo="Cese">
              <p className="mb-3 text-sm text-muted-foreground">
                Desde el día siguiente ya no marca y su usuario vence ese día. La ficha y su
                asistencia se conservan.
              </p>
              <FormularioAccion
                accion={accionCesarTrabajador.bind(null, f.id)}
                boton="Registrar cese"
                variante="destructive"
                className="grid gap-3 sm:grid-cols-[12rem_1fr_auto] sm:items-end"
              >
                <Campo id="fechaCese" etiqueta="Fecha de cese">
                  <Input id="fechaCese" name="fechaCese" type="date" />
                </Campo>
                <Campo id="motivoCese" etiqueta="Motivo">
                  <Input id="motivoCese" name="motivo" maxLength={200} />
                </Campo>
              </FormularioAccion>
            </Tarjeta>
          )}
        </>
      )}
    </div>
  );
}
