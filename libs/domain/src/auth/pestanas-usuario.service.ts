import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createReadStream, type ReadStream } from 'node:fs';
import { chmod, chown, mkdir, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import { TransaccionesLegado } from '@erp/database';
import { ConstantesService } from '@erp/domain/configuracion';
import { AppConfig, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { AdministracionUsuariosRepositorio } from './administracion-usuarios.repositorio.js';
import {
  type EventoUsuario,
  type FiltroEventos,
  type NotasUsuario,
  PestanasUsuarioRepositorio,
} from './pestanas-usuario.repositorio.js';
import type { UsuarioAutenticado } from './usuario-autenticado.js';

/** Quien consulta: permiso de Dolibarr `modulo.permiso[.subpermiso]` (o el administrador). */
export type TienePermiso = (permiso: string) => boolean;

export interface Documento {
  nombre: string;
  tamano: number;
  fecha: string;
  autor: string | null;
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
    // Caracteres de control (código < 32) y los que Dolibarr no acepta en nombres de archivo.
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

const esquemaNotas = z
  .object({
    publica: z
      .string()
      .max(65000)
      .nullish()
      .transform((v) => (v?.trim() ? v : null)),
    privada: z
      .string()
      .max(65000)
      .nullish()
      .transform((v) => (v?.trim() ? v : null)),
  })
  .strict();

/**
 * Pestañas Notas, Documentos, Eventos y Tokens API de la ficha de usuario, con los permisos de
 * user/note.php, user/document.php, user/agenda.php y user/api_token/list.php de Dolibarr.
 */
@Injectable()
export class PestanasUsuarioService {
  constructor(
    private readonly repositorio: PestanasUsuarioRepositorio,
    private readonly usuarios: AdministracionUsuariosRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly config: AppConfig,
    private readonly reloj: Reloj,
  ) {}

  private async exigirUsuario(actor: UsuarioAutenticado, id: number) {
    const u = await this.usuarios.ficha(this.usuarios.ejecutorLectura(), id, actor.entity);
    if (!u) throw new NotFoundException({ error: 'El usuario no existe.' });
    return u;
  }

  /** Editar notas y documentos: user.user.creer, o el propio usuario con user.self.creer. */
  private puedeEditar(actor: UsuarioAutenticado, id: number, tiene: TienePermiso): boolean {
    return actor.admin || tiene('user.user.creer') || (actor.id === id && tiene('user.self.creer'));
  }

  // ── Notas ────────────────────────────────────────────────────────────────────────────────

  async notas(actor: UsuarioAutenticado, id: number, tiene: TienePermiso) {
    await this.exigirUsuario(actor, id);
    const notas = (await this.repositorio.notas(id)) ?? { publica: null, privada: null };
    return { ...notas, editable: this.puedeEditar(actor, id, tiene) };
  }

  async guardarNotas(actor: UsuarioAutenticado, id: number, entrada: unknown, tiene: TienePermiso) {
    if (!this.puedeEditar(actor, id, tiene)) {
      throw new ForbiddenException({ error: 'No tiene permiso para esta acción.' });
    }
    const r = esquemaNotas.safeParse(entrada ?? {});
    if (!r.success)
      throw new BadRequestException({ error: 'Notas inválidas (máximo 65.000 caracteres).' });
    const notas: NotasUsuario = r.data;
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      await this.usuarios.bloquear(tx, id);
      const u = await this.usuarios.ficha(tx, id, actor.entity);
      if (!u) throw new NotFoundException({ error: 'El usuario no existe.' });
      await this.repositorio.guardarNotas(tx, id, notas, actor.id);
      await this.usuarios.registrarEvento(tx, {
        codigo: 'AC_USER_MODIFY',
        titulo: `Usuario ${u.login} modificado (notas)`,
        nota: 'Notas del usuario modificadas.',
        idUsuario: id,
        idAutor: actor.id,
        ahora,
      });
    });
    return this.notas(actor, id, tiene);
  }

  // ── Eventos ──────────────────────────────────────────────────────────────────────────────

  async eventos(
    actor: UsuarioAutenticado,
    id: number,
    consulta: { filtro?: string; desde?: string; cantidad?: string },
    tiene: TienePermiso,
  ): Promise<{ eventos: EventoUsuario[]; total: number }> {
    // Como Dolibarr: los eventos de otro exigen ver todos los eventos de la agenda.
    const puede =
      actor.admin ||
      tiene('agenda.allactions.read') ||
      (actor.id === id && tiene('agenda.myactions.read'));
    if (!puede) throw new ForbiddenException({ error: 'No tiene permiso para ver estos eventos.' });
    await this.exigirUsuario(actor, id);
    const filtro: FiltroEventos = consulta.filtro === 'sobre' ? 'sobre' : 'asignados';
    const desde = Math.max(0, Number.parseInt(consulta.desde ?? '0', 10) || 0);
    const cantidad = Math.min(
      100,
      Math.max(1, Number.parseInt(consulta.cantidad ?? '25', 10) || 25),
    );
    return this.repositorio.eventos(id, filtro, desde, cantidad);
  }

  // ── Tokens API ───────────────────────────────────────────────────────────────────────────

  async tokens(actor: UsuarioAutenticado, id: number, tiene: TienePermiso) {
    if (!actor.admin && actor.id !== id) {
      throw new ForbiddenException({
        error: 'Solo el propio usuario o un administrador ven sus tokens.',
      });
    }
    await this.exigirUsuario(actor, id);
    const [tokens, tieneClaveApi] = await Promise.all([
      this.repositorio.tokens(id, actor.entity),
      this.repositorio.tieneClaveApi(id),
    ]);
    const editable = actor.admin || (actor.id === id && tiene('user.self.creer'));
    return { tokens, tieneClaveApi, editable };
  }

  async revocarToken(actor: UsuarioAutenticado, id: number, idToken: number, tiene: TienePermiso) {
    if (!(actor.admin || (actor.id === id && tiene('user.self.creer')))) {
      throw new ForbiddenException({ error: 'No tiene permiso para esta acción.' });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      const u = await this.usuarios.ficha(tx, id, actor.entity);
      if (!u) throw new NotFoundException({ error: 'El usuario no existe.' });
      if ((await this.repositorio.revocarToken(tx, idToken, id)) === 0) {
        throw new NotFoundException({ error: 'El token no existe.' });
      }
      await this.usuarios.registrarEvento(tx, {
        codigo: 'AC_USER_MODIFY',
        titulo: `Usuario ${u.login} modificado (token API)`,
        nota: `Token API ${idToken} revocado.`,
        idUsuario: id,
        idAutor: actor.id,
        ahora,
      });
    });
    return this.tokens(actor, id, tiene);
  }

  // ── Documentos ───────────────────────────────────────────────────────────────────────────

  /** documents/users/<id> (como $conf->user->dir_output de Dolibarr). */
  private carpeta(id: number): { absoluta: string; relativa: string } {
    const raiz = this.config.dolibarrDocumentsRoot;
    if (!raiz) {
      throw new ServiceUnavailableException({
        error: 'No está configurada la carpeta de documentos.',
      });
    }
    return { absoluta: resolve(raiz, 'users', String(id)), relativa: `users/${id}` };
  }

  /** Ruta del archivo dentro de la carpeta del usuario; nunca fuera de ella. */
  private ruta(id: number, nombre: string): string {
    const { absoluta } = this.carpeta(id);
    const limpio = basename(nombre);
    const ruta = resolve(absoluta, limpio);
    if (limpio !== nombre || !ruta.startsWith(absoluta + sep)) {
      throw new BadRequestException({ error: 'Nombre de archivo inválido.' });
    }
    return ruta;
  }

  async documentos(actor: UsuarioAutenticado, id: number, tiene: TienePermiso) {
    await this.exigirUsuario(actor, id);
    const { absoluta, relativa } = this.carpeta(id);
    const indice = new Map(
      (await this.repositorio.archivosIndexados(relativa, actor.entity)).map((a) => [a.nombre, a]),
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
    return {
      documentos,
      editable: this.puedeEditar(actor, id, tiene),
      maximoBytes: await this.maximoBytes(),
    };
  }

  /** MAIN_UPLOAD_DOC (KB) de Dolibarr, con el tope duro de la API. */
  private async maximoBytes(): Promise<number> {
    const kb = Number((await this.constantes.valores(['MAIN_UPLOAD_DOC'])).get('MAIN_UPLOAD_DOC'));
    const bytes = Number.isFinite(kb) && kb > 0 ? kb * 1024 : 2048 * 1024;
    return Math.min(bytes, MAX_BYTES_SUBIDA);
  }

  async subirDocumento(
    actor: UsuarioAutenticado,
    id: number,
    archivo: { originalname: string; buffer: Buffer; size: number } | undefined,
    tiene: TienePermiso,
  ) {
    if (!this.puedeEditar(actor, id, tiene)) {
      throw new ForbiddenException({ error: 'No tiene permiso para esta acción.' });
    }
    await this.exigirUsuario(actor, id);
    if (!archivo || archivo.size === 0)
      throw new BadRequestException({ error: 'Falta el archivo.' });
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
    const { absoluta, relativa } = this.carpeta(id);
    const ruta = this.ruta(id, nombre);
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
        this.repositorio.indexarArchivo(tx, {
          carpeta: relativa,
          nombre,
          nombreOriginal: original,
          idUsuario: id,
          idAutor: actor.id,
          entity: actor.entity,
          ahora,
          etiqueta: nombre.slice(0, 128),
        }),
      );
    } catch (e) {
      // Sin índice el archivo quedaría huérfano para Dolibarr: se deshace la subida.
      await unlink(ruta).catch(() => undefined);
      throw e;
    }
    return this.documentos(actor, id, tiene);
  }

  async abrirDocumento(
    actor: UsuarioAutenticado,
    id: number,
    nombre: string,
  ): Promise<{ flujo: ReadStream; nombre: string; tamano: number }> {
    await this.exigirUsuario(actor, id);
    const ruta = this.ruta(id, nombre);
    const info = await stat(ruta).catch(() => null);
    if (!info?.isFile()) throw new NotFoundException({ error: 'El documento no existe.' });
    return { flujo: createReadStream(ruta), nombre, tamano: info.size };
  }

  async eliminarDocumento(
    actor: UsuarioAutenticado,
    id: number,
    nombre: string,
    tiene: TienePermiso,
  ) {
    if (!this.puedeEditar(actor, id, tiene)) {
      throw new ForbiddenException({ error: 'No tiene permiso para esta acción.' });
    }
    await this.exigirUsuario(actor, id);
    const ruta = this.ruta(id, nombre);
    try {
      await unlink(ruta);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new NotFoundException({ error: 'El documento no existe.' });
      }
      throw e;
    }
    await this.repositorio.quitarIndice(this.carpeta(id).relativa, nombre, actor.entity);
    return this.documentos(actor, id, tiene);
  }

  /** Crea documents/users/<id> con el mismo dueño que documents/users (el de Apache). */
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
