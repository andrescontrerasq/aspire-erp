/** Los pedidos y cuentas que el admin marcó (clientes.md, C17 y C29). `core` valida los ids. */
export function marcasDeCancelacion(formulario: FormData): {
  pedidosMarcados: string[];
  cuentasMarcadas: string[];
} {
  const textos = (campo: string) =>
    formulario.getAll(campo).filter((v): v is string => typeof v === "string");
  return {
    pedidosMarcados: textos("pedidosMarcados"),
    cuentasMarcadas: textos("cuentasMarcadas"),
  };
}
