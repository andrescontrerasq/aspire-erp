// Solo desarrollo: el tarifario de envío de demo (envios.md, sección 6). Idempotente: una zona
// que ya existe (por nombre) no se toca. Lo llama `pnpm db:seed:stock`, que ya tiene los usuarios.
import { obtenerDb } from "@aspire/db";
import { zonaEnvio } from "@aspire/db/schema";
import type { Actor } from "../acceso/permisos";
import { agregarDestinosEnvio, crearZonaEnvio } from "../envios/servicio";
import type { TipoZonaEnvio } from "../envios/reglas";

const ZONAS_DEMO: {
  nombre: string;
  tipo: TipoZonaEnvio;
  tarifa: string;
  envioGratisDesde: string | null;
  diasMin: number;
  diasMax: number;
  destinos: string[];
}[] = [
  {
    nombre: "Lima centro",
    tipo: "lima_callao",
    tarifa: "10.00",
    envioGratisDesde: "199.00",
    diasMin: 1,
    diasMax: 2,
    destinos: [
      "150101",
      "150104",
      "150113",
      "150115",
      "150116",
      "150120",
      "150121",
      "150122",
      "150130",
      "150131",
      "150136",
      "150140",
      "150141",
      "070101",
      "070102",
      "070104",
      "070105",
    ],
  },
  {
    nombre: "Lima lejana",
    tipo: "lima_callao",
    tarifa: "15.00",
    envioGratisDesde: "199.00",
    diasMin: 2,
    diasMax: 3,
    destinos: [
      "150103",
      "150106",
      "150110",
      "150117",
      "150119",
      "150123",
      "150125",
      "150132",
      "150135",
      "150142",
      "150143",
      "070106",
      "070107",
    ],
  },
  {
    nombre: "Provincias",
    tipo: "provincias",
    tarifa: "25.00",
    envioGratisDesde: null,
    diasMin: 3,
    diasMax: 5,
    destinos: ["04", "08", "11", "12", "13", "14", "20", "LIMA_PROV"],
  },
];

export async function sembrarEnviosDemo(admin: Actor): Promise<number> {
  const existentes = new Set(
    (await obtenerDb().select({ nombre: zonaEnvio.nombre }).from(zonaEnvio)).map((z) => z.nombre),
  );
  let creadas = 0;
  for (const z of ZONAS_DEMO) {
    if (existentes.has(z.nombre)) continue;
    const { id } = await crearZonaEnvio(admin, z);
    await agregarDestinosEnvio(admin, id, z.destinos);
    creadas += 1;
  }
  return creadas;
}
