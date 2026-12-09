/** La plantilla con ese IVA, solo si hay exactamente una (si hay varias, elige el usuario). */
export function plantillaPorIva(
  plantillas: ReadonlyArray<{ id: number; iva: string }>,
  iva: string | null,
): number | null {
  if (iva === null || iva === '') return null;
  const con = plantillas.filter((p) => Number(p.iva) === Number(iva));
  return con.length === 1 ? (con[0]?.id ?? null) : null;
}
