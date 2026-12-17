// Solo para informes. No cambia el dueño de una operación ni sus permisos.
export function gruposVendedores(disponibles: Set<number | null>) {
  const alias = new Map<number, number>();
  const usados = new Set<number>();
  for (const grupo of (process.env.GRUPOS_VENDEDORES || "").split(",")) {
    const ids = grupo.trim().split(":").map(Number);
    if (ids.length < 2 || new Set(ids).size !== ids.length ||
        ids.some(id => !Number.isSafeInteger(id) || id <= 0 || usados.has(id))) continue;
    const [principal, ...otros] = ids;
    if (!disponibles.has(principal)) continue;
    for (const id of otros) alias.set(id, principal);
    ids.forEach(id => usados.add(id));
  }
  return alias;
}
