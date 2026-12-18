import { VINCULOS_TRABAJADOR, type FichaTrabajador } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import { Campo, Selector } from "@/componentes/campos";
import { NOMBRE_VINCULO } from "./fechas";

// Campos de la ficha (trabajador.md, sección 4): solo lo mínimo de la Ley 29733. Sin dirección,
// nacimiento, cuenta ni sueldo (AS-P2, AS-P3).
export function CamposFicha({
  ficha,
  locales,
  usuarios,
}: {
  ficha?: FichaTrabajador;
  locales: readonly { id: string; codigo: string; nombre: string }[];
  usuarios: readonly { id: string; nombre: string; usuario: string }[];
}) {
  const p = ficha?.datosPersonales;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Campo id="nombres" etiqueta="Nombres y apellidos">
        <Input id="nombres" name="nombres" maxLength={120} defaultValue={ficha?.nombres} />
      </Campo>
      {!ficha && (
        <div className="grid grid-cols-[8rem_1fr] gap-2">
          <Campo id="tipoDocumento" etiqueta="Documento">
            <Selector id="tipoDocumento" name="tipoDocumento" defaultValue="1">
              <option value="1">DNI</option>
              <option value="4">Carné ext.</option>
            </Selector>
          </Campo>
          <Campo id="numeroDocumento" etiqueta="Número">
            <Input id="numeroDocumento" name="numeroDocumento" maxLength={12} />
          </Campo>
        </div>
      )}
      <Campo id="cargo" etiqueta="Cargo" ayuda="Por ejemplo «Vendedora» o «Almacén».">
        <Input id="cargo" name="cargo" maxLength={60} defaultValue={ficha?.cargo} />
      </Campo>
      <Campo id="localId" etiqueta="Tienda base">
        <Selector id="localId" name="localId" defaultValue={ficha?.localId ?? ""}>
          <option value="" disabled>
            Elige…
          </option>
          {locales.map((l) => (
            <option key={l.id} value={l.id}>
              {l.codigo} · {l.nombre}
            </option>
          ))}
        </Selector>
      </Campo>
      <Campo id="vinculo" etiqueta="Vínculo" ayuda="Honorarios no marca asistencia.">
        <Selector id="vinculo" name="vinculo" defaultValue={ficha?.vinculo ?? "planilla"}>
          {VINCULOS_TRABAJADOR.map((v) => (
            <option key={v} value={v}>
              {NOMBRE_VINCULO[v]}
            </option>
          ))}
        </Selector>
      </Campo>
      <Campo id="jornadaSemanalHoras" etiqueta="Jornada semanal (horas)">
        <Input
          id="jornadaSemanalHoras"
          name="jornadaSemanalHoras"
          type="number"
          min={1}
          max={48}
          defaultValue={ficha?.jornadaSemanalHoras ?? 48}
        />
      </Campo>
      <Campo id="fechaIngreso" etiqueta="Fecha de ingreso">
        <Input
          id="fechaIngreso"
          name="fechaIngreso"
          type="date"
          defaultValue={ficha?.fechaIngreso}
        />
      </Campo>
      <Campo
        id="usuarioId"
        etiqueta="Usuario del ERP"
        ayuda="Sin usuario, marca con su documento y un PIN de asistencia."
      >
        <Selector id="usuarioId" name="usuarioId" defaultValue={ficha?.usuarioId ?? ""}>
          <option value="">Sin usuario</option>
          {usuarios.map((u) => (
            <option key={u.id} value={u.id}>
              {u.nombre} ({u.usuario})
            </option>
          ))}
        </Selector>
      </Campo>
      <Campo id="telefono" etiqueta="Teléfono (opcional)">
        <Input id="telefono" name="telefono" inputMode="tel" defaultValue={p?.telefono ?? ""} />
      </Campo>
      <Campo id="emergenciaNombre" etiqueta="Contacto de emergencia (opcional)">
        <Input
          id="emergenciaNombre"
          name="emergenciaNombre"
          maxLength={120}
          defaultValue={p?.emergenciaNombre ?? ""}
        />
      </Campo>
      <Campo id="emergenciaTelefono" etiqueta="Teléfono de emergencia (opcional)">
        <Input
          id="emergenciaTelefono"
          name="emergenciaTelefono"
          inputMode="tel"
          defaultValue={p?.emergenciaTelefono ?? ""}
        />
      </Campo>
    </div>
  );
}
