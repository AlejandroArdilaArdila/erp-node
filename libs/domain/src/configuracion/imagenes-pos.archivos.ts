import { stat } from 'node:fs/promises';
import { Injectable } from '@nestjs/common';
import { AppConfig } from '@erp/shared';

/** Lo que hay en una ruta relativa a la carpeta "documents" de Dolibarr. */
export type TipoEntrada = 'archivo' | 'carpeta' | 'nada';

/**
 * Ruta relativa normalizada como `WhitespacePathNormalizer` de Flysystem (lo que
 * usa `Storage::exists()` en apipos): `\` pasa a `/`, se quitan los segmentos
 * vacíos y `.`, y `..` sube un nivel. Devuelve null donde Flysystem lanza una
 * excepción: caracteres de control (`\p{C}`) o un `..` que sale de la raíz.
 */
export function normalizarRutaFlysystem(ruta: string): string | null {
  const unix = ruta.replaceAll('\\', '/');
  if (/\p{C}/u.test(unix)) return null;
  const partes: string[] = [];
  for (const parte of unix.split('/')) {
    if (parte === '' || parte === '.') continue;
    if (parte === '..') {
      if (partes.length === 0) return null;
      partes.pop();
      continue;
    }
    partes.push(parte);
  }
  return partes.join('/');
}

/**
 * Acceso de solo lectura al disco `dolibarr_documents` de apipos
 * (DOL_DOCUMENTS_ROOT). Los archivos los sube el panel de Dolibarr.
 */
@Injectable()
export class DocumentosDolibarr {
  constructor(private readonly config: AppConfig) {}

  /**
   * Ruta absoluta de una ruta ya normalizada, o null si DOL_DOCUMENTS_ROOT no
   * está configurado. (Con la raíz vacía, apipos resolvería contra su carpeta
   * de trabajo; erp-node no busca en ningún lado.)
   */
  rutaAbsoluta(relativa: string): string | null {
    const raiz = this.config.dolibarrDocumentsRoot.replace(/[\\/]+$/, '');
    return raiz === '' ? null : `${raiz}/${relativa}`;
  }

  /** `is_file()` / `is_dir()` de la ruta absoluta. */
  async tipo(absoluta: string): Promise<TipoEntrada> {
    try {
      const info = await stat(absoluta);
      if (info.isFile()) return 'archivo';
      return info.isDirectory() ? 'carpeta' : 'nada';
    } catch {
      return 'nada';
    }
  }
}
