import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { ReadStream } from 'node:fs';
import { TransaccionesLegado } from '@erp/database';
import { type CarpetaDocumentos, DocumentosService } from '@erp/domain/documentos';
import { formatearFechaHora, Reloj } from '@erp/shared';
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
    private readonly archivos: DocumentosService,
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
  private carpeta(id: number): CarpetaDocumentos {
    return { modulo: 'users', id, tipoObjeto: 'user' };
  }

  async documentos(actor: UsuarioAutenticado, id: number, tiene: TienePermiso) {
    await this.exigirUsuario(actor, id);
    const r = await this.archivos.listar(this.carpeta(id), actor.entity);
    return { ...r, editable: this.puedeEditar(actor, id, tiene) };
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
    await this.archivos.subir(this.carpeta(id), archivo, actor.id, actor.entity);
    return this.documentos(actor, id, tiene);
  }

  async abrirDocumento(
    actor: UsuarioAutenticado,
    id: number,
    nombre: string,
  ): Promise<{ flujo: ReadStream; nombre: string; tamano: number }> {
    await this.exigirUsuario(actor, id);
    return this.archivos.abrir(this.carpeta(id), nombre);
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
    await this.archivos.eliminar(this.carpeta(id), nombre, actor.entity);
    return this.documentos(actor, id, tiene);
  }
}
