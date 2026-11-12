/** Lo que ve quien entra por URL a una pantalla que su rol no permite. */
export function SinPermiso() {
  return (
    <section className="rounded-xl border bg-card p-8" data-testid="sin-permiso">
      <h1 className="font-display text-xl font-bold text-aspire-azul">No tienes acceso</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Tu rol no permite ver esta pantalla. Si la necesitas, pídelo a la central.
      </p>
    </section>
  );
}
