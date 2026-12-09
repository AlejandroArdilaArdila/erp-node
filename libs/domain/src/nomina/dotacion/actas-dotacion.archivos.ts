import { chown, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { Injectable } from '@nestjs/common';
import { AppConfig } from '@erp/shared';

const NOMBRE = /^[A-Za-z0-9._-]+$/;

/**
 * Archivos de las actas de dotación en la carpeta del empleado de Dolibarr (documents/users/<id>/),
 * donde los deja y los lee custom/nomina (conf->user->dir_output).
 */
@Injectable()
export class ActasDotacionArchivos {
  constructor(private readonly config: AppConfig) {}

  private carpeta(idUsuario: number): string {
    return `${this.config.dolibarrDocumentsRoot.replace(/[\\/]+$/, '')}/users/${idUsuario}`;
  }

  /** Guarda el archivo (nombre ya saneado) y lo deja con el dueño de la carpeta users/. */
  async guardar(idUsuario: number, nombre: string, contenido: Buffer): Promise<void> {
    if (!NOMBRE.test(nombre)) throw new Error('Nombre de archivo inválido');
    const dir = this.carpeta(idUsuario);
    await mkdir(dir, { recursive: true, mode: 0o755 });
    const destino = `${dir}/${nombre}`;
    await writeFile(destino, contenido, { mode: 0o644 });
    const padre = await stat(dir.slice(0, dir.lastIndexOf('/'))).catch(() => null);
    if (padre) {
      await chown(dir, padre.uid, padre.gid).catch(() => undefined);
      await chown(destino, padre.uid, padre.gid).catch(() => undefined);
    }
  }

  /** Contenido del archivo (solo el nombre, sin rutas), o null si ya no está. */
  async leer(idUsuario: number, nombre: string): Promise<Buffer | null> {
    const base = nombre.split(/[\\/]/).pop() ?? '';
    if (base === '' || base.startsWith('.')) return null;
    return readFile(`${this.carpeta(idUsuario)}/${base}`).catch(() => null);
  }
}
