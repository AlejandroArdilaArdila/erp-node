export interface Cambio {
  campo: string;
  antes: string;
  despues: string;
}

/** "Campo: antes → después; Otro: a → b" (formato del historial de integros). */
export function partirCambios(texto: string | null): Cambio[] {
  return String(texto ?? '')
    .split(/;\s+/)
    .filter(Boolean)
    .map((p) => {
      const i = p.indexOf(': ');
      if (i < 0) return { campo: p.trim(), antes: '', despues: '' };
      const [antes = '', despues = ''] = p.slice(i + 2).split(' → ');
      return { campo: p.slice(0, i).trim(), antes: antes.trim(), despues: despues.trim() };
    });
}
