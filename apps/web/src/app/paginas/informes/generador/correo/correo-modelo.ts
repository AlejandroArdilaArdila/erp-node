/**
 * «Envío de correo» del generador de informes: lo que se guarda en la consulta (`correo`, como el
 * módulo original) y cómo se detectan los correos en el resultado.
 */
export interface CorreoConsulta {
  asunto: string;
  /** Texto (los saltos de línea se respetan; el servidor no acepta HTML). */
  cuerpo: string;
  enviarPdf: boolean;
  /** Destinatarios principales. */
  principal: string[];
  /** Copia: "a@x.co, b@y.co". */
  cc: string;
}

/** Hasta cuántos destinatarios acepta el servidor en un envío. */
export const MAX_DESTINATARIOS = 50;

const CORREO = /^[^\s@<>()[\],;:"\\]+@[^\s@<>()[\],;:"\\]+\.[^\s@<>()[\],;:"\\]+$/;

export function esCorreo(s: string): boolean {
  return CORREO.test(s.trim());
}

/** Quita etiquetas HTML (el cuerpo guardado por el editor del sistema anterior) y deja texto. */
function aTexto(html: string): string {
  if (!/<[a-z][\s\S]*>/i.test(html)) return html;
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function normalizarCorreo(v: unknown): CorreoConsulta {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  const texto = (x: unknown) => (typeof x === 'string' ? x : '');
  const principal = Array.isArray(o['principal'])
    ? [...new Set(o['principal'].filter((x): x is string => typeof x === 'string' && esCorreo(x)))]
    : [];
  return {
    asunto: texto(o['asunto']),
    cuerpo: aTexto(texto(o['cuerpo'])),
    enviarPdf: o['enviarPdf'] !== false,
    principal,
    cc: texto(o['cc']),
  };
}

/** Separa lo que escribe el usuario ("a@x.co; b@y.co, c") en correos válidos e inválidos. */
export function separarCorreos(s: string): { validos: string[]; invalidos: string[] } {
  const partes = s
    .split(/[\s,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  return { validos: partes.filter(esCorreo), invalidos: partes.filter((x) => !esCorreo(x)) };
}

/**
 * Columnas del resultado con correos: las que se llaman email/correo/mail o cuyos valores (de las
 * primeras filas con dato) son correos en su mayoría.
 */
export function columnasCorreo(
  columnas: string[],
  filas: Array<Record<string, unknown>>,
): Array<{ nombre: string; cantidad: number }> {
  const r: Array<{ nombre: string; cantidad: number }> = [];
  for (const c of columnas) {
    const muestra = filas
      .slice(0, 200)
      .map((f) => String(f[c] ?? '').trim())
      .filter(Boolean);
    const porNombre = /e-?mail|correo|mail/i.test(c);
    const correos = muestra.filter(esCorreo).length;
    if (!correos || (!porNombre && correos < muestra.length / 2)) continue;
    r.push({ nombre: c, cantidad: correosDeColumna(filas, c).length });
  }
  return r;
}

/** Correos distintos de una columna (una celda puede traer varios separados por coma o ;). */
export function correosDeColumna(filas: Array<Record<string, unknown>>, columna: string): string[] {
  const vistos = new Map<string, string>();
  for (const f of filas) {
    for (const x of separarCorreos(String(f[columna] ?? '')).validos) {
      const k = x.toLowerCase();
      if (!vistos.has(k)) vistos.set(k, x);
    }
  }
  return [...vistos.values()];
}
