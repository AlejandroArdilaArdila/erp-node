import { chown, mkdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { Injectable } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { AppConfig, formatearFechaHora, Reloj } from '@erp/shared';
import { ConfiguracionPosWebRepositorio } from './configuracion-pos-web.repositorio.js';

/** Las tres imágenes del POS (imagenesPos.php): prefijo del archivo, constante y nombres. */
export const IMAGENES_POS = {
  logo: {
    constante: 'MAIN_INFO_POS_IMAGE_LOGO',
    prefijo: 'logo_',
    titulo: 'Logo',
    etiquetaArchivo: 'Imágenes POS: archivo del logo',
    etiquetaImagen: 'Imágenes POS: Imagen logo',
  },
  home: {
    constante: 'MAIN_INFO_POS_IMAGE_HOME',
    prefijo: 'home_',
    titulo: 'Fondo del inicio de sesión',
    etiquetaArchivo: 'Imágenes POS: archivo home',
    etiquetaImagen: 'Imágenes POS: Imagen home',
  },
  otro: {
    constante: 'MAIN_INFO_POS_IMAGE_OTHER',
    prefijo: 'otro_',
    titulo: 'Encabezado de la tirilla',
    etiquetaArchivo: 'Imágenes POS: archivo ticket',
    etiquetaImagen: 'Imágenes POS: Imagen ticket',
  },
} as const;
export type TipoImagenPos = keyof typeof IMAGENES_POS;

export interface ImagenPosWeb {
  tipo: TipoImagenPos;
  titulo: string;
  archivo: string | null;
  tamano: number | null;
  modificada: string | null;
}

/** Tipos de imagen aceptados: firma del archivo → extensión. */
const FIRMAS: Array<{ ext: string[]; prueba: (b: Buffer) => boolean; mime: string }> = [
  {
    ext: ['png'],
    mime: 'image/png',
    prueba: (b) =>
      b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  {
    ext: ['jpg', 'jpeg'],
    mime: 'image/jpeg',
    prueba: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  {
    ext: ['gif'],
    mime: 'image/gif',
    prueba: (b) => b.subarray(0, 4).toString('latin1') === 'GIF8',
  },
  {
    ext: ['webp'],
    mime: 'image/webp',
    prueba: (b) =>
      b.subarray(0, 4).toString('latin1') === 'RIFF' &&
      b.subarray(8, 12).toString('latin1') === 'WEBP',
  },
];
export const MAX_BYTES_IMAGEN_POS = 10 * 1024 * 1024;

/** Tipo MIME de una imagen PNG, JPG, GIF o WebP por su contenido (firma); null si no es ninguna. */
export function mimeImagen(contenido: Buffer): string | null {
  return FIRMAS.find((f) => f.prueba(contenido))?.mime ?? null;
}
const CARPETA = 'integrospos/images';

/** dol_print_size($s, 1, 1) en es_CO: menos de 10 KB en bytes ("7701 b."), si no en Kb. */
function tamanoDolibarr(bytes: number): string {
  return bytes < 10240 ? `${bytes} b.` : `${Math.round(bytes / 1024)} Kb`;
}
/** dol_print_date(…, 'dayhour') en es_CO: "27/11/2026 07:27 PM" (hora local). */
function fechaDolibarr(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const h = d.getHours() % 12 === 0 ? 12 : d.getHours() % 12;
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(h)}:${p(d.getMinutes())} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
}

/**
 * Imágenes POS (custom/integrospos/admin/imagenesPos.php): logo, fondo del inicio de sesión y
 * encabezado de la tirilla, en documents/integrospos/images con el prefijo de cada una; la constante
 * MAIN_INFO_POS_IMAGE_* guarda el nombre. Solo administradores. Auditoría config_pos (pestaña
 * imagenes) como integros: el nombre del archivo y "archivo (tamaño, fecha)".
 *
 * Corrige integrospos:
 *  - Aceptaba cualquier archivo (también .php o .html) y de cualquier tamaño: ahora solo PNG, JPG,
 *    GIF o WebP verificados por su contenido, hasta 10 MB.
 *  - El nombre del archivo subido no se limpiaba (espacios, rutas, caracteres especiales).
 * Sin miniatura en base64 en la auditoría (integros la genera con GD): queda el nombre, tamaño y fecha.
 */
@Injectable()
export class ImagenesPosWebService {
  constructor(
    private readonly constantes: ConstantesService,
    private readonly repositorio: ConfiguracionPosWebRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly config: AppConfig,
    private readonly reloj: Reloj,
  ) {}

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin) {
      throw new ForbiddenException({ error: 'Solo un administrador cambia las imágenes del POS.' });
    }
  }

  private carpeta(): string {
    const raiz = this.config.dolibarrDocumentsRoot.replace(/[\\/]+$/, '');
    if (!raiz)
      throw new NotFoundException({ error: 'No está configurada la carpeta de documentos.' });
    return `${raiz}/${CARPETA}`;
  }

  /** Ruta de un archivo de la carpeta (sin salir de ella). */
  private ruta(archivo: string): string {
    const nombre = archivo.split(/[\\/]/).pop() ?? '';
    if (!nombre || nombre.startsWith('.'))
      throw new NotFoundException({ error: 'Imagen no encontrada.' });
    return `${this.carpeta()}/${nombre}`;
  }

  private async info(archivo: string | null) {
    if (!archivo) return null;
    const s = await stat(this.ruta(archivo)).catch(() => null);
    return s?.isFile() ? s : null;
  }

  async listar(actor: UsuarioAutenticado): Promise<ImagenPosWeb[]> {
    this.exigirAdmin(actor);
    const v = await this.constantes.valores(Object.values(IMAGENES_POS).map((x) => x.constante));
    const salida: ImagenPosWeb[] = [];
    for (const [tipo, x] of Object.entries(IMAGENES_POS) as Array<
      [TipoImagenPos, (typeof IMAGENES_POS)[TipoImagenPos]]
    >) {
      const archivo = v.get(x.constante) || null;
      const s = await this.info(archivo);
      salida.push({
        tipo,
        titulo: x.titulo,
        archivo,
        tamano: s ? s.size : null,
        modificada: s ? formatearFechaHora(s.mtime) : null,
      });
    }
    return salida;
  }

  /** La imagen actual de un tipo, para mostrarla. */
  async abrir(actor: UsuarioAutenticado, tipo: string): Promise<{ ruta: string; mime: string }> {
    this.exigirAdmin(actor);
    const x = IMAGENES_POS[tipo as TipoImagenPos];
    if (!x) throw new NotFoundException({ error: 'Imagen no encontrada.' });
    const archivo = (await this.constantes.valores([x.constante])).get(x.constante) || null;
    if (!archivo || !(await this.info(archivo))) {
      throw new NotFoundException({ error: 'Imagen no encontrada.' });
    }
    const ext = archivo.split('.').pop()?.toLowerCase() ?? '';
    const mime = FIRMAS.find((f) => f.ext.includes(ext))?.mime ?? 'application/octet-stream';
    return { ruta: this.ruta(archivo), mime };
  }

  async subir(
    actor: UsuarioAutenticado,
    tipo: string,
    archivo: { originalname: string; buffer: Buffer; size: number } | undefined,
  ): Promise<ImagenPosWeb[]> {
    this.exigirAdmin(actor);
    const x = IMAGENES_POS[tipo as TipoImagenPos];
    if (!x) throw new NotFoundException({ error: 'Tipo de imagen desconocido.' });
    if (!archivo || archivo.size === 0)
      throw new BadRequestException({ error: 'Falta la imagen.' });
    if (archivo.size > MAX_BYTES_IMAGEN_POS) {
      throw new PayloadTooLargeException({ error: 'La imagen supera 10 MB.' });
    }
    const original = Buffer.from(archivo.originalname, 'latin1').toString('utf8');
    const base = (original.split(/[\\/]/).pop() ?? '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^A-Za-z0-9._-]+/g, '_')
      .replace(/^[._]+/, '')
      .slice(0, 120);
    const ext = base.split('.').pop()?.toLowerCase() ?? '';
    const firma = FIRMAS.find((f) => f.prueba(archivo.buffer));
    if (!firma || !firma.ext.includes(ext)) {
      throw new BadRequestException({ error: 'La imagen debe ser PNG, JPG, GIF o WebP.' });
    }
    const nombre = `${x.prefijo}${base}`;
    const carpeta = this.carpeta();
    await mkdir(carpeta, { recursive: true, mode: 0o775 });
    const anterior = (await this.constantes.valores([x.constante])).get(x.constante) || null;
    const infoAntes = await this.info(anterior);
    const antesImagen = anterior
      ? infoAntes
        ? `${anterior} (${tamanoDolibarr(infoAntes.size)}, ${fechaDolibarr(infoAntes.mtime)})`
        : anterior
      : '';
    // Se escribe a un temporal y se renombra: el POS nunca lee una imagen a medias.
    const destino = `${carpeta}/${nombre}`;
    const temporal = `${destino}.subiendo-${process.pid}`;
    await writeFile(temporal, archivo.buffer, { mode: 0o664 });
    const padre = await stat(resolve(carpeta)).catch(() => null);
    if (padre) await chown(temporal, padre.uid, padre.gid).catch(() => undefined);
    try {
      await rename(temporal, destino);
    } catch (e) {
      await unlink(temporal).catch(() => undefined);
      throw e;
    }
    const s = await stat(destino);
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      await this.constantes.guardar(tx, x.constante, nombre, 1);
      const cambios = [];
      if ((anterior ?? '') !== nombre) {
        cambios.push({
          campo: `const_${x.constante}`,
          etiqueta: `${x.etiquetaArchivo} (${x.constante})`,
          antes: anterior ?? '',
          despues: nombre,
        });
      }
      const despuesImagen = `${nombre} (${tamanoDolibarr(s.size)}, ${fechaDolibarr(s.mtime)})`;
      if (antesImagen !== despuesImagen) {
        cambios.push({
          campo: `img_${x.constante}`,
          etiqueta: x.etiquetaImagen,
          antes: antesImagen,
          despues: despuesImagen,
        });
      }
      if (cambios.length > 0) {
        await this.repositorio.registrarAuditoria(tx, {
          entidad: 1,
          idUsuario: actor.id,
          ahora,
          cambios,
          card: '/custom/integrospos/admin/imagenesPos.php',
        });
      }
    });
    return this.listar(actor);
  }
}
