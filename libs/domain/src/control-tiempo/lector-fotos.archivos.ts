import { chmod, chown, mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Injectable } from '@nestjs/common';
import sharp from 'sharp';
import { AppConfig } from '@erp/shared';

/** El lector cierra la conexión con fotos de más de ~300 KB (integrostimeResizeImageForDevice). */
const MAXIMO_BYTES = 200_000;
const MAXIMO_LADO = 640;

/**
 * Reduce una foto para el lector: a lo sumo 640 px por lado y JPEG de hasta 200 KB, bajando la
 * calidad de 85 en pasos de 10 (como el ERP actual con GD). Devuelve null si no es una imagen.
 * Corrige el ERP actual: un archivo que no es imagen se guardaba y encolaba tal cual.
 */
export async function reducirFotoLector(original: Buffer): Promise<Buffer | null> {
  let imagen: sharp.Sharp;
  try {
    imagen = sharp(original, { failOn: 'error' }).rotate();
    await imagen.metadata();
  } catch {
    return null;
  }
  const base = imagen.resize(MAXIMO_LADO, MAXIMO_LADO, { fit: 'inside', withoutEnlargement: true });
  let calidad = 85;
  let datos: Buffer;
  try {
    do {
      datos = await base.clone().jpeg({ quality: calidad }).toBuffer();
      calidad -= 10;
    } while (datos.length > MAXIMO_BYTES && calidad > 20);
  } catch {
    return null;
  }
  return datos;
}

/**
 * Fotos de rostro de los empleados en la carpeta de documentos de Dolibarr
 * (DOL_DATA_ROOT/integrostime/rostros/<id>.jpg, IntegrosTimeDispositivo::fotoPath). Las usa
 * también el ERP actual: quedan con el dueño de la carpeta del módulo (el de Apache).
 */
@Injectable()
export class FotosLector {
  constructor(private readonly config: AppConfig) {}

  private raiz(): string | null {
    const raiz = this.config.dolibarrDocumentsRoot.replace(/[\\/]+$/, '');
    return raiz === '' ? null : raiz;
  }

  private carpeta(): string | null {
    const raiz = this.raiz();
    return raiz === null ? null : resolve(raiz, 'integrostime', 'rostros');
  }

  private ruta(idUsuario: number): string | null {
    const carpeta = this.carpeta();
    return carpeta === null ? null : resolve(carpeta, `${Math.trunc(idUsuario)}.jpg`);
  }

  async existe(idUsuario: number): Promise<boolean> {
    const ruta = this.ruta(idUsuario);
    if (ruta === null) return false;
    return stat(ruta).then(
      (s) => s.isFile(),
      () => false,
    );
  }

  /** Ids que tienen foto guardada. */
  async conFoto(ids: readonly number[]): Promise<Set<number>> {
    const resultado = new Set<number>();
    await Promise.all(
      ids.map(async (id) => {
        if (await this.existe(id)) resultado.add(id);
      }),
    );
    return resultado;
  }

  async leer(idUsuario: number): Promise<Buffer | null> {
    const ruta = this.ruta(idUsuario);
    if (ruta === null) return null;
    return readFile(ruta).catch(() => null);
  }

  /** Guarda la foto (ya reducida) del empleado. */
  async guardar(idUsuario: number, datos: Buffer): Promise<void> {
    const carpeta = this.carpeta();
    const ruta = this.ruta(idUsuario);
    if (carpeta === null || ruta === null) {
      throw new Error('DOL_DOCUMENTS_ROOT no está configurado: no hay dónde guardar la foto.');
    }
    const modulo = resolve(carpeta, '..');
    await mkdir(carpeta, { recursive: true, mode: 0o775 });
    const dueno = await stat(modulo).catch(() => null);
    if (dueno) await chown(carpeta, dueno.uid, dueno.gid).catch(() => undefined);
    await chmod(carpeta, 0o775).catch(() => undefined);
    await writeFile(ruta, datos, { mode: 0o664 });
    if (dueno) await chown(ruta, dueno.uid, dueno.gid).catch(() => undefined);
  }

  async borrar(idUsuario: number): Promise<void> {
    const ruta = this.ruta(idUsuario);
    if (ruta !== null) await unlink(ruta).catch(() => undefined);
  }
}
