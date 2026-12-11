import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { Injectable } from '@nestjs/common';
import { AppConfig } from '@erp/shared';
import type { AdjuntoGuardado } from './envios-correo.repositorio.js';
import type { AdjuntoCorreo } from './proveedores/mensaje.js';
import { ErrorCorreo } from './proveedores/proveedores.js';

/** Nombre de archivo sin rutas ni caracteres raros (se conserva la extensión). */
export function nombreSeguro(nombre: string): string {
  const base = nombre.split(/[\\/]/).pop() ?? '';
  const limpio = base
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^\.+/, '')
    .slice(-120);
  return limpio === '' ? 'adjunto' : limpio;
}

/**
 * Copia de los adjuntos de cada correo encolado, en la carpeta de documentos
 * (DOL_DATA_ROOT/erp_correo/AAAA/MM/<uuid>/): el reintento y el reenvío mandan exactamente lo
 * mismo aunque el documento cambie después.
 */
@Injectable()
export class AdjuntosCorreoArchivos {
  constructor(private readonly config: AppConfig) {}

  private raiz(): string {
    const raiz = this.config.dolibarrDocumentsRoot.replace(/[\\/]+$/, '');
    if (raiz === '') {
      throw new ErrorCorreo(
        'Falta la carpeta de documentos en la configuración del servidor: no se pueden guardar adjuntos.',
        false,
      );
    }
    return resolve(raiz);
  }

  /** Guarda los adjuntos; devuelve lo que va en la base. */
  async guardar(adjuntos: AdjuntoCorreo[], ahora: string): Promise<AdjuntoGuardado[]> {
    if (adjuntos.length === 0) return [];
    const raiz = this.raiz();
    const relativa = `erp_correo/${ahora.slice(0, 4)}/${ahora.slice(5, 7)}/${randomUUID()}`;
    const carpeta = resolve(raiz, relativa);
    await mkdir(carpeta, { recursive: true, mode: 0o750 });
    const usados = new Set<string>();
    const out: AdjuntoGuardado[] = [];
    try {
      for (const a of adjuntos) {
        let archivo = nombreSeguro(a.nombre);
        for (let i = 2; usados.has(archivo); i++) archivo = `${i}_${nombreSeguro(a.nombre)}`;
        usados.add(archivo);
        await writeFile(resolve(carpeta, archivo), a.contenido, { mode: 0o640 });
        out.push({
          nombre: a.nombre,
          ruta: `${relativa}/${archivo}`,
          bytes: a.contenido.length,
          tipo: a.tipo ?? 'application/octet-stream',
        });
      }
    } catch (e) {
      await rm(carpeta, { recursive: true, force: true }).catch(() => null);
      throw e;
    }
    return out;
  }

  /** Quita la carpeta de esos adjuntos (cuando no se pudo encolar). */
  async quitar(adjuntos: AdjuntoGuardado[]): Promise<void> {
    const a = adjuntos[0];
    if (!a) return;
    const carpeta = this.ruta(a.ruta.split('/').slice(0, -1).join('/'));
    await rm(carpeta, { recursive: true, force: true }).catch(() => null);
  }

  /** Ruta absoluta, siempre dentro de erp_correo. */
  private ruta(relativa: string): string {
    const base = resolve(this.raiz(), 'erp_correo');
    const r = resolve(this.raiz(), relativa);
    if (!r.startsWith(base + sep)) {
      throw new ErrorCorreo('La ruta del adjunto no es válida.', false);
    }
    return r;
  }

  /** Lee un adjunto guardado; si ya no está, ErrorCorreo permanente. */
  async leer(a: AdjuntoGuardado): Promise<AdjuntoCorreo> {
    try {
      return { nombre: a.nombre, contenido: await readFile(this.ruta(a.ruta)), tipo: a.tipo };
    } catch (e) {
      if (e instanceof ErrorCorreo) throw e;
      throw new ErrorCorreo(`El adjunto «${a.nombre}» ya no está en el servidor.`, false);
    }
  }
}
