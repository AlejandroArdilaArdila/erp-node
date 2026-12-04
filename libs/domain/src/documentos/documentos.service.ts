import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createReadStream, type ReadStream } from 'node:fs';
import {
  chmod,
  chown,
  mkdir,
  readdir,
  rename,
  rm,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import { TransaccionesLegado } from '@erp/database';
import { ConstantesService } from '@erp/domain/configuracion';
import { AppConfig, formatearFechaHora, Reloj } from '@erp/shared';
import { DocumentosRepositorio } from './documentos.repositorio.js';

export interface Documento {
  nombre: string;
  tamano: number;
  fecha: string;
  autor: string | null;
}

/**
 * Carpeta de documentos de un objeto de Dolibarr: `documents/<modulo>/<id>` (users/5,
 * societe/10…) y su tipo en llx_ecm_files (`user`, `societe`…).
 */
export interface CarpetaDocumentos {
  modulo: string;
  id: number;
  /** Carpeta dentro del módulo si no es el id (productos: la ref, `produit/<ref>`). */
  subcarpeta?: string;
  tipoObjeto: string;
}

/**
 * Extensiones que no se aceptan: ejecutables o que el navegador interpreta (la carpeta documents
 * de Dolibarr está dentro del sitio). Dolibarr las renombra a .noexe; aquí se rechazan.
 */
const EXTENSIONES_PROHIBIDAS =
  /\.(php\d?|phtml|phar|pht|cgi|pl|py|rb|sh|bash|exe|com|bat|cmd|msi|dll|jsp|asp|aspx|js|mjs|htm|html|xhtml|shtml|svg|htaccess|noexe)$/i;
/** Tope duro de subida aunque MAIN_UPLOAD_DOC diga más (la API lo recibe en memoria). */
export const MAX_BYTES_SUBIDA = 50 * 1024 * 1024;

/**
 * Como dol_sanitizeFileName de Dolibarr: sin rutas ni caracteres problemáticos, sin puntos al
 * inicio, espacios a los lados fuera. null si no queda un nombre válido.
 */
export function nombreArchivoSeguro(original: string): string | null {
  const solo = original.split(/[\\/]/).pop() ?? '';
  const limpio = solo
    .normalize('NFC')
    .replace(/[<>:"|?*;`$]/g, '_')
    .split('')
    .map((c) => (c.charCodeAt(0) < 32 ? '_' : c))
    .join('')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 200);
  if (!limpio || limpio === '.' || limpio === '..') return null;
  return limpio;
}

/**
 * Documentos adjuntos de un objeto (pestaña Documentos de usuarios, terceros…): listar, subir,
 * descargar y eliminar en la carpeta de Dolibarr, con su índice en llx_ecm_files. Los permisos los
 * revisa quien llama.
 */
@Injectable()
export class DocumentosService {
  constructor(
    private readonly repositorio: DocumentosRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly config: AppConfig,
    private readonly reloj: Reloj,
  ) {}

  async listar(c: CarpetaDocumentos, entity: number) {
    const { absoluta, relativa } = this.carpeta(c);
    const indice = new Map(
      (await this.repositorio.indexados(relativa, entity)).map((a) => [a.nombre, a]),
    );
    // Sin carpeta todavía: sin documentos.
    const nombres: string[] = await readdir(absoluta).catch(() => []);
    const documentos: Documento[] = [];
    for (const nombre of nombres) {
      if (nombre.startsWith('.')) continue;
      const info = await stat(join(absoluta, nombre)).catch(() => null);
      if (!info?.isFile()) continue;
      documentos.push({
        nombre,
        tamano: info.size,
        fecha: formatearFechaHora(info.mtime),
        autor: indice.get(nombre)?.autor ?? null,
      });
    }
    documentos.sort((a, b) => b.fecha.localeCompare(a.fecha));
    return { documentos, maximoBytes: await this.maximoBytes() };
  }

  /** MAIN_UPLOAD_DOC (KB) de Dolibarr, con el tope duro de la API. */
  async maximoBytes(): Promise<number> {
    const kb = Number((await this.constantes.valores(['MAIN_UPLOAD_DOC'])).get('MAIN_UPLOAD_DOC'));
    const bytes = Number.isFinite(kb) && kb > 0 ? kb * 1024 : 2048 * 1024;
    return Math.min(bytes, MAX_BYTES_SUBIDA);
  }

  async subir(
    c: CarpetaDocumentos,
    archivo: { originalname: string; buffer: Buffer; size: number } | undefined,
    idAutor: number,
    entity: number,
  ): Promise<void> {
    if (!archivo || archivo.size === 0) {
      throw new BadRequestException({ error: 'Falta el archivo.' });
    }
    const maximo = await this.maximoBytes();
    if (archivo.size > maximo) {
      throw new PayloadTooLargeException({
        error: `El archivo supera el máximo permitido (${Math.round(maximo / 1024)} KB).`,
      });
    }
    // multer entrega el nombre en latin1: se recupera el UTF-8 original (tildes, ñ).
    const original = Buffer.from(archivo.originalname, 'latin1').toString('utf8');
    const nombre = nombreArchivoSeguro(original);
    if (!nombre) throw new BadRequestException({ error: 'Nombre de archivo inválido.' });
    if (EXTENSIONES_PROHIBIDAS.test(nombre)) {
      throw new BadRequestException({ error: 'Ese tipo de archivo no está permitido.' });
    }
    const { absoluta, relativa } = this.carpeta(c);
    const ruta = this.ruta(c, nombre);
    await this.crearCarpeta(absoluta);
    try {
      // 'wx': falla si ya existe (no se reemplaza un documento sin querer).
      await writeFile(ruta, archivo.buffer, { flag: 'wx', mode: 0o664 });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new ConflictException({
          error: `Ya existe un documento "${nombre}". Elimínelo o cambie el nombre.`,
        });
      }
      throw e;
    }
    await this.igualarDueno(ruta, absoluta);
    const ahora = formatearFechaHora(this.reloj.ahora());
    try {
      await this.transacciones.ejecutar((tx) =>
        this.repositorio.indexar(tx, {
          carpeta: relativa,
          nombre,
          nombreOriginal: original,
          tipoObjeto: c.tipoObjeto,
          idObjeto: c.id,
          idAutor,
          entity,
          ahora,
        }),
      );
    } catch (e) {
      // Sin índice el archivo quedaría huérfano para Dolibarr: se deshace la subida.
      await unlink(ruta).catch(() => undefined);
      throw e;
    }
  }

  async abrir(
    c: CarpetaDocumentos,
    nombre: string,
  ): Promise<{ flujo: ReadStream; nombre: string; tamano: number }> {
    const ruta = this.ruta(c, nombre);
    const info = await stat(ruta).catch(() => null);
    if (!info?.isFile()) throw new NotFoundException({ error: 'El documento no existe.' });
    return { flujo: createReadStream(ruta), nombre, tamano: info.size };
  }

  async eliminar(c: CarpetaDocumentos, nombre: string, entity: number): Promise<void> {
    const ruta = this.ruta(c, nombre);
    try {
      await unlink(ruta);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new NotFoundException({ error: 'El documento no existe.' });
      }
      throw e;
    }
    await this.repositorio.quitar(this.carpeta(c).relativa, nombre, entity);
  }

  /**
   * El objeto cambió de ref (al validar un borrador): la carpeta y los archivos que empiezan por la
   * ref vieja pasan a la nueva, como CommandeFournisseur::valid. El PDF del borrador
   * (`<ref vieja>.pdf`) se borra en vez de renombrarse: lleva la ref provisional impresa y
   * Dolibarr lo regenera. Se llama después del commit; si la carpeta destino ya existe no se toca.
   */
  async renombrarCarpeta(c: CarpetaDocumentos, refNueva: string, entity: number): Promise<void> {
    const origen = this.carpeta(c);
    const destino = this.carpeta({ ...c, subcarpeta: refNueva });
    const refVieja = c.subcarpeta ?? String(c.id);
    const nombres: string[] = await readdir(origen.absoluta).catch(() => []);
    if (nombres.length > 0) {
      if (await stat(destino.absoluta).catch(() => null)) return;
      const pdf = `${refVieja}.pdf`;
      if (nombres.includes(pdf)) {
        await unlink(join(origen.absoluta, pdf)).catch(() => undefined);
        await this.repositorio.quitar(origen.relativa, pdf, entity);
      }
      await rename(origen.absoluta, destino.absoluta);
      for (const nombre of nombres) {
        if (nombre === pdf || !nombre.startsWith(refVieja)) continue;
        await rename(
          join(destino.absoluta, nombre),
          join(destino.absoluta, refNueva + nombre.slice(refVieja.length)),
        ).catch(() => undefined);
      }
    }
    await this.repositorio.moverCarpeta({
      origen: origen.relativa,
      destino: destino.relativa,
      refVieja,
      refNueva,
      entity,
    });
  }

  /** Borra la carpeta del objeto y su índice (el objeto se eliminó). Se llama después del commit. */
  async eliminarCarpeta(c: CarpetaDocumentos, entity: number): Promise<void> {
    const { absoluta, relativa } = this.carpeta(c);
    await rm(absoluta, { recursive: true, force: true });
    await this.repositorio.quitarCarpeta(relativa, entity);
  }

  /** documents/<modulo>/<id o subcarpeta> (como $conf->...->dir_output de Dolibarr). */
  private carpeta(c: CarpetaDocumentos): { absoluta: string; relativa: string } {
    const raiz = this.config.dolibarrDocumentsRoot;
    if (!raiz) {
      throw new ServiceUnavailableException({
        error: 'No está configurada la carpeta de documentos.',
      });
    }
    const sub = c.subcarpeta ?? String(c.id);
    // Nunca fuera de la carpeta del módulo (una ref no puede traer "/" ni "..").
    if (!sub || sub === '.' || sub === '..' || /[\\/\0]/.test(sub)) {
      throw new BadRequestException({ error: 'Carpeta de documentos inválida.' });
    }
    return {
      absoluta: resolve(raiz, c.modulo, sub),
      relativa: `${c.modulo}/${sub}`,
    };
  }

  /** Ruta del archivo dentro de la carpeta del objeto; nunca fuera de ella. */
  private ruta(c: CarpetaDocumentos, nombre: string): string {
    const { absoluta } = this.carpeta(c);
    const limpio = basename(nombre);
    const ruta = resolve(absoluta, limpio);
    if (limpio !== nombre || !ruta.startsWith(absoluta + sep)) {
      throw new BadRequestException({ error: 'Nombre de archivo inválido.' });
    }
    return ruta;
  }

  /** Crea la carpeta con el mismo dueño que la del módulo (el de Apache). */
  private async crearCarpeta(absoluta: string): Promise<void> {
    await mkdir(absoluta, { recursive: true, mode: 0o775 });
    await chmod(absoluta, 0o775).catch(() => undefined);
    await this.igualarDueno(absoluta, absoluta);
  }

  /**
   * erp-node corre como otro usuario del sistema que Apache: el archivo nuevo queda con el dueño
   * de la carpeta padre para que Dolibarr lo pueda leer y borrar.
   */
  private async igualarDueno(ruta: string, carpeta: string): Promise<void> {
    const padre = await stat(resolve(carpeta, '..')).catch(() => null);
    if (padre) await chown(ruta, padre.uid, padre.gid).catch(() => undefined);
  }
}
