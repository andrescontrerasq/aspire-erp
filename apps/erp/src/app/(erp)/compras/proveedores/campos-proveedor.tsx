import type { ProveedorResumen } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import { Campo } from "@/componentes/campos";

/** Campos del proveedor, para nuevo y editar. La validación la hace `core` en el servidor. */
export function CamposProveedor({ proveedor }: { proveedor?: ProveedorResumen }) {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
        <Campo id="ruc" etiqueta="RUC" ayuda="11 dígitos.">
          <Input
            id="ruc"
            name="ruc"
            inputMode="numeric"
            maxLength={11}
            defaultValue={proveedor?.ruc}
          />
        </Campo>
        <Campo id="razonSocial" etiqueta="Razón social">
          <Input id="razonSocial" name="razonSocial" defaultValue={proveedor?.razonSocial} />
        </Campo>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Campo id="contacto" etiqueta="Contacto (opcional)" ayuda="Nombre de quien atiende.">
          <Input id="contacto" name="contacto" defaultValue={proveedor?.contacto ?? ""} />
        </Campo>
        <Campo id="telefono" etiqueta="Teléfono (opcional)">
          <Input
            id="telefono"
            name="telefono"
            type="tel"
            inputMode="tel"
            defaultValue={proveedor?.telefono ?? ""}
          />
        </Campo>
      </div>
      <Campo id="email" etiqueta="Correo (opcional)">
        <Input
          id="email"
          name="email"
          type="email"
          inputMode="email"
          defaultValue={proveedor?.email ?? ""}
        />
      </Campo>
      <Campo id="direccion" etiqueta="Dirección (opcional)">
        <Input id="direccion" name="direccion" defaultValue={proveedor?.direccion ?? ""} />
      </Campo>
    </>
  );
}
