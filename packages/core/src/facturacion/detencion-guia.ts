// Cuándo una guía de remisión está detenida y por qué hay que revisarla, en SQL (13.8 y 13.13 de
// docs/modulos/facturacion.md). Lo usan el bloque de la transferencia, la lista y el aviso del
// encabezado, para que los tres digan lo mismo.
import { envioSunat, guiaRemision, transferencia } from "@aspire/db/schema";
import { sql, type SQL } from "drizzle-orm";
import { inicioPorRevisar } from "./avisos";

export type MotivoGuiaPorRevisar = "duplicada" | "detenida" | "rechazada" | "vencida";

/** El último intento de la guía, para un `leftJoinLateral(..., sql\`true\`)`. */
export const ultimoIntentoGuia = sql`(
  select e.siguiente, e.operacion
  from ${envioSunat} e
  where e.guia_remision_id = ${guiaRemision.id}
  order by e.created_at desc, e.id desc
  limit 1
) u`;

/**
 * Por qué el worker ya no mueve la guía; nulo si sigue sola o terminó. Una sustituida solo cuenta
 * si se detuvo al consultarla: la que nunca llegó a Nubefact ya terminó. Pide `ultimoIntentoGuia`.
 */
export const motivoDetencionGuia = sql<string | null>`case
  when ${guiaRemision.proximoIntentoEn} is null
    and u.siguiente <> 'nada'
    and (${guiaRemision.estadoSunat} in ('pendiente', 'enviado')
      or (${guiaRemision.estadoSunat} = 'sustituida'
        and ${guiaRemision.aceptadaEn} is null
        and u.operacion = 'consultar'))
  then u.siguiente end`;

/**
 * Qué hay que revisar de la guía; nulo si nada. Pide `transferencia` y `ultimoIntentoGuia`.
 * Una sustituida no cambia más de estado, así que avisa solo 30 días, como los comprobantes; lo
 * demás avisa hasta que se resuelve.
 */
export function motivoPorRevisar(ahora: Date, hoy: string): SQL<MotivoGuiaPorRevisar | null> {
  const desde = inicioPorRevisar(ahora).toISOString();
  return sql<MotivoGuiaPorRevisar | null>`case
    when ${guiaRemision.estadoSunat} = 'sustituida'
      and ${guiaRemision.sustituidaEn} < ${desde}::timestamptz then null
    when ${guiaRemision.estadoSunat} = 'sustituida'
      and ${guiaRemision.aceptadaEn} is not null then 'duplicada'
    when ${motivoDetencionGuia} is not null then 'detenida'
    when ${transferencia.estado} <> 'borrador' then null
    when ${guiaRemision.estadoSunat} = 'rechazado' and not exists (
      select 1 from ${guiaRemision} otra
      where otra.transferencia_id = ${guiaRemision.transferenciaId}
        and (otra.created_at, otra.id) > (${guiaRemision.createdAt}, ${guiaRemision.id})
        and otra.estado_sunat <> 'descartada') then 'rechazada'
    when ${guiaRemision.estadoSunat} in ('aceptado', 'observado')
      and ${guiaRemision.fechaTraslado} < ${hoy}::date then 'vencida'
    end`;
}
