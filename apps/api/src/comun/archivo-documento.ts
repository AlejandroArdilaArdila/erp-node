import { StreamableFile } from '@nestjs/common';
import type { ReadStream } from 'node:fs';
import { extname } from 'node:path';

/**
 * Tipos que se pueden mostrar en el navegador sin riesgo (vista previa de documentos): imágenes
 * de mapa de bits, PDF y texto plano. SVG y HTML nunca en línea: son de usuarios y podrían ejecutar
 * código en el sitio; esos (y todo lo demás) siempre se descargan.
 */
const EN_LINEA: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/plain; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
};

/** El tipo para la vista previa, o null si el archivo solo se descarga. */
export function tipoEnLinea(nombre: string): string | null {
  return EN_LINEA[extname(nombre).toLowerCase()] ?? null;
}

/**
 * Respuesta de un documento de una ficha: descarga (por defecto) o, con `ver`, en línea si su tipo
 * es seguro (si no, se descarga igual). `nosniff` evita que el navegador adivine otro tipo.
 */
export function archivoDocumento(
  d: { flujo: ReadStream; nombre: string; tamano: number },
  ver: string | undefined,
): StreamableFile {
  const tipo = ver === '1' ? tipoEnLinea(d.nombre) : null;
  const nombre = encodeURIComponent(d.nombre);
  return new StreamableFile(d.flujo, {
    type: tipo ?? 'application/octet-stream',
    length: d.tamano,
    disposition: `${tipo ? 'inline' : 'attachment'}; filename*=UTF-8''${nombre}`,
  });
}
