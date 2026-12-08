import { chown, mkdir, readdir, rename, stat, unlink } from 'node:fs/promises';
import { BadRequestException, Injectable } from '@nestjs/common';
import { AppConfig } from '@erp/shared';

/** Soporte de una novedad para la pantalla: nombre y enlace de descarga de Dolibarr. */
export interface SoporteNovedad {
  name: string;
  url: string;
}

/** Archivo que se movió de la carpeta temporal a la del empleado (para deshacerlo). */
export interface Movimiento {
  origen: string;
  destino: string;
}

const NOMBRE = /^[^\\/\0]+$/;

/**
 * Nombres de soporte que manda la pantalla: 'Sin archivo', un nombre o una lista. Corrige
 * Dolibarr: un nombre con '/' o '..' movía o borraba archivos fuera de la carpeta del empleado.
 * null = sin soporte.
 */
export function nombresSoporte(v: unknown): string[] | null {
  if (v === undefined || v === null || v === '' || v === 'Sin archivo') return null;
  const lista = Array.isArray(v) ? v : [v];
  const nombres: string[] = [];
  for (const n of lista) {
    if (n === 'Sin archivo') continue;
    if (typeof n !== 'string' || !NOMBRE.test(n) || n.startsWith('.') || n.length > 200) {
      throw new BadRequestException({ error: 'Nombre de soporte inválido.' });
    }
    if (!nombres.includes(n)) nombres.push(n);
  }
  return nombres.length > 0 ? nombres : null;
}

/**
 * Archivos de soporte de las novedades, en la carpeta de documentos de Dolibarr: la pantalla sube
 * el archivo a temp/ y al guardar la novedad pasa a users/<id>/inability/ (como save-novedad).
 */
@Injectable()
export class SoportesNovedadService {
  constructor(private readonly config: AppConfig) {}

  private raiz(): string {
    return this.config.dolibarrDocumentsRoot.replace(/[\\/]+$/, '');
  }

  private carpeta(idUsuario: number, sub = 'inability'): string {
    return `${this.raiz()}/users/${idUsuario}/${sub}`;
  }

  /** Enlace de descarga (relativo a la raíz web de Dolibarr), como formatSoporteUrl. */
  url(idUsuario: number, nombre: string): string {
    const ruta = `/${idUsuario}/inability/${nombre}`.split('/').map(encodeURIComponent).join('/');
    return `/document.php?modulepart=user&file=${ruta}`;
  }

  soportes(idUsuario: number, nombres: string[]): SoporteNovedad[] {
    return nombres.map((n) => ({ name: n, url: this.url(idUsuario, n) }));
  }

  /**
   * Qué soportes quedan en la novedad y qué hay que mover: los que están en temp/ se mueven, los
   * que ya están en la carpeta del empleado se conservan, los que no están en ninguna se ignoran
   * (como el PHP).
   */
  async preparar(
    idUsuario: number,
    nombres: string[] | null,
  ): Promise<{ guardados: string[]; mover: Movimiento[] }> {
    const guardados: string[] = [];
    const mover: Movimiento[] = [];
    if (!nombres || !this.raiz()) return { guardados, mover };
    const esArchivo = async (p: string) => (await stat(p).catch(() => null))?.isFile() ?? false;
    for (const n of nombres) {
      const origen = `${this.raiz()}/temp/${n}`;
      const destino = `${this.carpeta(idUsuario)}/${n}`;
      if (await esArchivo(origen)) {
        mover.push({ origen, destino });
        guardados.push(n);
      } else if (await esArchivo(destino)) {
        guardados.push(n);
      }
    }
    return { guardados, mover };
  }

  /** Mueve los archivos; si uno falla deshace los anteriores y lanza el error. */
  async mover(movimientos: Movimiento[]): Promise<void> {
    const hechos: Movimiento[] = [];
    try {
      for (const m of movimientos) {
        const carpeta = m.destino.slice(0, m.destino.lastIndexOf('/'));
        await mkdir(carpeta, { recursive: true, mode: 0o755 });
        const padre = await stat(`${this.raiz()}/users`).catch(() => null);
        if (padre) {
          await chown(carpeta, padre.uid, padre.gid).catch(() => undefined);
          await chown(m.origen, padre.uid, padre.gid).catch(() => undefined);
        }
        await rename(m.origen, m.destino);
        hechos.push(m);
      }
    } catch (e) {
      await this.deshacer(hechos);
      throw e;
    }
  }

  /** Devuelve a temp/ los archivos movidos (cuando la transacción no se confirmó). */
  async deshacer(movimientos: Movimiento[]): Promise<void> {
    for (const m of movimientos) await rename(m.destino, m.origen).catch(() => undefined);
  }

  /** Borra los soportes de una novedad eliminada (también de la carpeta de los borrados viejos). */
  async borrar(idUsuario: number, nombres: string[], carpetaVieja: string): Promise<void> {
    if (!this.raiz()) return;
    const carpetas = [...new Set(['inability', carpetaVieja])];
    for (const n of nombres) {
      if (!NOMBRE.test(n) || n.startsWith('.')) continue;
      for (const c of carpetas)
        await unlink(`${this.carpeta(idUsuario, c)}/${n}`).catch(() => undefined);
    }
  }

  /** Miniatura de la foto del empleado (photos/thumbs/*_mini*), '' si no tiene. */
  async foto(idUsuario: number): Promise<string> {
    if (!this.raiz()) return '';
    const archivos = await readdir(`${this.carpeta(idUsuario, 'photos/thumbs')}`).catch(() => []);
    return archivos.sort().find((a) => a.includes('_mini')) ?? '';
  }
}
