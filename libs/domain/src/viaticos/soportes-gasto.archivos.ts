import { createReadStream, type ReadStream } from 'node:fs';
import { chown, mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, posix, resolve, sep } from 'node:path';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { AppConfig } from '@erp/shared';

/** Carpeta de los soportes, relativa a la raíz del sitio de Dolibarr (DOL_DOCUMENT_ROOT del PHP). */
const CARPETA_RELATIVA = 'htdocs/custom/gastosviaticos/documentos_anexos';

/** Prefijo único como uniqid() de PHP: segundos y microsegundos en hexadecimal (13 caracteres). */
export function uniqidPhp(ahora: Date, micro: number): string {
  const segundos = Math.floor(ahora.getTime() / 1000);
  return segundos.toString(16).padStart(8, '0') + (micro % 1_000_000).toString(16).padStart(5, '0');
}

/**
 * Archivos de soporte de los gastos de viático, en la misma carpeta donde los deja el ERP actual
 * (saveGasto/updateGasto de gastosviaticos.lib.php), para que las dos aplicaciones los vean.
 */
@Injectable()
export class SoportesGastoArchivos {
  constructor(private readonly config: AppConfig) {}

  /** `dirname(DOL_DOCUMENTS_ROOT)/htdocs/custom/gastosviaticos/documentos_anexos`. */
  carpeta(): string {
    const documentos = this.config.dolibarrDocumentsRoot.replace(/\/+$/, '');
    if (!documentos) {
      throw new ServiceUnavailableException({
        error: 'No está configurada la carpeta de documentos.',
      });
    }
    return `${posix.dirname(documentos)}/${CARPETA_RELATIVA}`;
  }

  /** Ruta del archivo dentro de la carpeta; null si el nombre trae rutas. */
  ruta(nombre: string): string | null {
    const carpeta = this.carpeta();
    const ruta = resolve(carpeta, nombre);
    if (basename(nombre) !== nombre || !ruta.startsWith(carpeta + sep)) return null;
    return ruta;
  }

  async info(nombre: string): Promise<{ tamano: number; modificado: Date } | null> {
    const ruta = this.ruta(nombre);
    const s = ruta ? await stat(ruta).catch(() => null) : null;
    return s?.isFile() ? { tamano: s.size, modificado: s.mtime } : null;
  }

  async abrir(nombre: string): Promise<{ flujo: ReadStream; tamano: number } | null> {
    const i = await this.info(nombre);
    const ruta = this.ruta(nombre);
    return i && ruta ? { flujo: createReadStream(ruta), tamano: i.tamano } : null;
  }

  /** Escribe el archivo nuevo (falla si ya existe) con el dueño de la carpeta (el de Apache). */
  async escribir(nombre: string, contenido: Buffer): Promise<void> {
    const ruta = this.ruta(nombre);
    if (!ruta) throw new Error('Nombre de soporte inválido');
    // Como saveGasto: si la carpeta no existe, se crea.
    await mkdir(this.carpeta(), { recursive: true, mode: 0o775 });
    await writeFile(ruta, contenido, { flag: 'wx', mode: 0o664 });
    const carpeta = await stat(this.carpeta()).catch(() => null);
    if (carpeta) await chown(ruta, carpeta.uid, carpeta.gid).catch(() => undefined);
  }

  /** Borra el archivo; si ya no estaba, no pasa nada. */
  async borrar(nombre: string): Promise<void> {
    const ruta = this.ruta(nombre);
    if (ruta) await unlink(ruta).catch(() => undefined);
  }
}
