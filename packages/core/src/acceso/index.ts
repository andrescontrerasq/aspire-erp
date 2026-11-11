export {
  ACCIONES,
  ROLES,
  ROLES_CON_LOCAL,
  ErrorNoAutorizado,
  autorizar,
  localesPermitidos,
  type Accion,
  type Actor,
  type ContextoAutorizacion,
  type MotivoRechazo,
  type Rol,
} from "./permisos";
export {
  validarCambioUsuario,
  type CambioUsuario,
  type ResultadoCambioUsuario,
  type UsuarioResumen,
} from "./usuarios";
export { estaVigente } from "./vigencia";
