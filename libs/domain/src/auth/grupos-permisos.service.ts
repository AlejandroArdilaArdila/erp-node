import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import { nombreModulo, nombrePermiso } from '@erp/dolibarr';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { AdministracionUsuariosRepositorio } from './administracion-usuarios.repositorio.js';
import {
  type CriterioPermisos,
  type DestinoPermisos,
  type GrupoFila,
  GruposPermisosRepositorio,
  type MiembroGrupo,
} from './grupos-permisos.repositorio.js';
import type { UsuarioAutenticado } from './usuario-autenticado.js';

export interface PermisoVista {
  id: number;
  nombre: string;
  /** Concedido directamente a este usuario o grupo. */
  concedido: boolean;
  /** Grupos por los que el usuario ya lo tiene (solo en usuarios). */
  heredadoDe: string[];
}

export interface ModuloPermisos {
  clave: string;
  nombre: string;
  permisos: PermisoVista[];
}

export interface VistaPermisos {
  /** El usuario es administrador: tiene todos los permisos sin importar lo marcado. */
  administrador: boolean;
  /** Quien consulta puede cambiarlos. */
  editable: boolean;
  /** Por qué no se puede editar (si `editable` es false). */
  motivo: string | null;
  modulos: ModuloPermisos[];
}

export interface FichaGrupo extends GrupoFila {
  miembrosLista: MiembroGrupo[];
}

const esquemaGrupo = z
  .object({
    nombre: z
      .string()
      .trim()
      .min(1, 'El nombre es obligatorio')
      .max(180, 'Nombre: máximo 180 caracteres'),
    nota: z
      .string()
      .trim()
      .max(5000, 'Nota: máximo 5000 caracteres')
      .nullish()
      .transform((v) => (v ? v : null)),
  })
  .strict();

/**
 * Permisos de usuarios y grupos y grupos de usuarios, como user/perms.php, user/group/card.php y
 * user/group/perms.php de Dolibarr (sin MAIN_USE_ADVANCED_PERMS): ver con user.user.lire,
 * cambiar con user.user.creer, eliminar grupos con user.user.supprimer.
 *
 * Corrige Dolibarr: un usuario que no es administrador no puede cambiar sus propios permisos ni sus
 * grupos, ni los permisos de un grupo al que pertenece (en Dolibarr, quien tiene "crear usuarios"
 * puede darse cualquier permiso a sí mismo). Los permisos de un administrador no se editan: tiene
 * todos.
 */
@Injectable()
export class GruposPermisosService {
  constructor(
    private readonly repositorio: GruposPermisosRepositorio,
    private readonly usuarios: AdministracionUsuariosRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  // ── Permisos ─────────────────────────────────────────────────────────────────────────────

  /**
   * Quién tiene cada permiso del módulo, por clave `perms[.subperms]` (p. ej.
   * `solicitudes.ver_todos_viaticos`): los grupos y cuántos usuarios lo tienen directamente.
   */
  async titularesDeModulo(
    modulo: string,
    entity: number,
  ): Promise<Map<string, { grupos: string[]; usuarios: number }>> {
    const filas = await this.repositorio.titulares(modulo, entity);
    return new Map(
      filas.map((f) => [
        f.subperms ? `${f.perms}.${f.subperms}` : f.perms,
        { grupos: f.grupos, usuarios: f.usuarios },
      ]),
    );
  }

  async permisosDeUsuario(actor: UsuarioAutenticado, id: number): Promise<VistaPermisos> {
    const u = await this.usuarios.ficha(this.usuarios.ejecutorLectura(), id, actor.entity);
    if (!u) throw new NotFoundException({ error: 'El usuario no existe.' });
    const [directos, heredados] = await Promise.all([
      this.repositorio.concedidos(
        this.repositorio.ejecutorLectura(),
        { tipo: 'usuario', id },
        actor.entity,
      ),
      this.repositorio.heredados(id, actor.entity),
    ]);
    const motivo = u.admin
      ? 'Es administrador: tiene todos los permisos.'
      : this.motivoNoEditarUsuario(actor, id);
    return {
      administrador: u.admin,
      editable: motivo === null,
      motivo,
      modulos: await this.agrupar(actor.entity, new Set(directos), heredados),
    };
  }

  async permisosDeGrupo(actor: UsuarioAutenticado, id: number): Promise<VistaPermisos> {
    await this.exigirGrupo(id, actor.entity);
    const directos = await this.repositorio.concedidos(
      this.repositorio.ejecutorLectura(),
      { tipo: 'grupo', id },
      actor.entity,
    );
    const motivo = await this.motivoNoEditarGrupo(actor, id);
    return {
      administrador: false,
      editable: motivo === null,
      motivo,
      modulos: await this.agrupar(actor.entity, new Set(directos), new Map()),
    };
  }

  /**
   * Concede o quita un permiso (con sus dependencias, como Dolibarr) o todo un módulo. Devuelve la
   * vista actualizada y deja el evento de auditoría con los nombres de lo que cambió.
   */
  async cambiarPermisos(
    actor: UsuarioAutenticado,
    destino: DestinoPermisos,
    accion: 'conceder' | 'quitar',
    criterio: CriterioPermisos,
  ): Promise<VistaPermisos> {
    if (destino.tipo === 'usuario') {
      const u = await this.usuarios.ficha(
        this.usuarios.ejecutorLectura(),
        destino.id,
        actor.entity,
      );
      if (!u) throw new NotFoundException({ error: 'El usuario no existe.' });
      if (u.admin) {
        throw new BadRequestException({ error: 'Es administrador: ya tiene todos los permisos.' });
      }
      const motivo = this.motivoNoEditarUsuario(actor, destino.id);
      if (motivo) throw new ForbiddenException({ error: motivo });
    } else {
      await this.exigirGrupo(destino.id, actor.entity);
      const motivo = await this.motivoNoEditarGrupo(actor, destino.id);
      if (motivo) throw new ForbiddenException({ error: motivo });
    }
    const definiciones = new Map(
      (await this.repositorio.definiciones(actor.entity)).map((d) => [d.id, d]),
    );
    if ('idPermiso' in criterio && !definiciones.has(criterio.idPermiso)) {
      throw new NotFoundException({ error: 'El permiso no existe.' });
    }
    if (
      'modulo' in criterio &&
      ![...definiciones.values()].some((d) => d.modulo === criterio.modulo)
    ) {
      throw new NotFoundException({ error: 'El módulo no existe.' });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      const antes = new Set(await this.repositorio.concedidos(tx, destino, actor.entity));
      const ids = await this.repositorio.idsAfectados(tx, accion, criterio, actor.entity);
      await this.repositorio.aplicar(tx, destino, accion, ids, actor.entity);
      // Para el registro, solo lo que de verdad cambió.
      const cambiados = ids.filter((id) =>
        accion === 'conceder' ? !antes.has(id) : antes.has(id),
      );
      if (cambiados.length === 0) return;
      const nombres = cambiados
        .map((id) => definiciones.get(id))
        .filter((d) => d !== undefined)
        .map((d) => `- ${nombreModulo(d.modulo)}: ${nombrePermiso(d.id, d.libelle)}`);
      const verbo = accion === 'conceder' ? 'concedidos' : 'quitados';
      if (destino.tipo === 'usuario') {
        const u = await this.usuarios.ficha(tx, destino.id, actor.entity);
        await this.usuarios.registrarEvento(tx, {
          codigo: 'AC_USER_MODIFY',
          titulo: `Usuario ${u?.login ?? destino.id} modificado (permisos)`,
          nota: `Permisos ${verbo}:\n${nombres.join('\n')}`,
          idUsuario: destino.id,
          idAutor: actor.id,
          ahora,
        });
      } else {
        const g = await this.repositorio.grupo(tx, destino.id, actor.entity);
        await this.repositorio.registrarEventoGrupo(tx, {
          codigo: 'AC_USERGROUP_MODIFY',
          titulo: `Grupo ${g?.nombre ?? destino.id} modificado (permisos)`,
          nota: `Permisos ${verbo}:\n${nombres.join('\n')}`,
          idGrupo: destino.id,
          idAutor: actor.id,
          ahora,
        });
      }
    });
    return destino.tipo === 'usuario'
      ? this.permisosDeUsuario(actor, destino.id)
      : this.permisosDeGrupo(actor, destino.id);
  }

  private motivoNoEditarUsuario(actor: UsuarioAutenticado, id: number): string | null {
    if (!actor.admin && actor.id === id) {
      return 'Solo un administrador puede cambiar sus propios permisos.';
    }
    return null;
  }

  private async motivoNoEditarGrupo(
    actor: UsuarioAutenticado,
    idGrupo: number,
  ): Promise<string | null> {
    if (actor.admin) return null;
    const miembros = await this.repositorio.miembros(this.repositorio.ejecutorLectura(), idGrupo);
    return miembros.some((m) => m.id === actor.id)
      ? 'Pertenece a este grupo: solo un administrador puede cambiar sus permisos.'
      : null;
  }

  /** Permisos por módulo, en el orden de Dolibarr (familia y posición del módulo). */
  private async agrupar(
    entity: number,
    directos: Set<number>,
    heredados: Map<number, string[]>,
  ): Promise<ModuloPermisos[]> {
    const modulos = new Map<string, ModuloPermisos>();
    for (const d of await this.repositorio.definiciones(entity)) {
      const m = modulos.get(d.modulo) ?? {
        clave: d.modulo,
        nombre: nombreModulo(d.modulo),
        permisos: [],
      };
      m.permisos.push({
        id: d.id,
        nombre: nombrePermiso(d.id, d.libelle),
        concedido: directos.has(d.id),
        heredadoDe: heredados.get(d.id) ?? [],
      });
      modulos.set(d.modulo, m);
    }
    return [...modulos.values()];
  }

  // ── Grupos ───────────────────────────────────────────────────────────────────────────────

  listarGrupos(actor: UsuarioAutenticado): Promise<GrupoFila[]> {
    return this.repositorio.listarGrupos(actor.entity);
  }

  async fichaGrupo(actor: UsuarioAutenticado, id: number): Promise<FichaGrupo> {
    const g = await this.exigirGrupo(id, actor.entity);
    return {
      ...g,
      miembrosLista: await this.repositorio.miembros(this.repositorio.ejecutorLectura(), id),
    };
  }

  async crearGrupo(actor: UsuarioAutenticado, entrada: unknown): Promise<FichaGrupo> {
    const datos = validar(esquemaGrupo, entrada);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const id = await this.transacciones.ejecutar(async (tx) => {
      if (await this.repositorio.nombreEnUso(tx, datos.nombre, actor.entity, null)) {
        throw new ConflictException({ error: `Ya existe un grupo "${datos.nombre}".` });
      }
      const nuevo = await this.repositorio.crearGrupo(
        tx,
        datos.nombre,
        datos.nota,
        actor.entity,
        ahora,
      );
      await this.repositorio.registrarEventoGrupo(tx, {
        codigo: 'AC_USERGROUP_CREATE',
        titulo: `Grupo ${datos.nombre} creado`,
        nota: `Grupo ${datos.nombre} creado desde la aplicación web.`,
        idGrupo: nuevo,
        idAutor: actor.id,
        ahora,
      });
      return nuevo;
    });
    return this.fichaGrupo(actor, id);
  }

  async actualizarGrupo(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
  ): Promise<FichaGrupo> {
    const datos = validar(esquemaGrupo, entrada);
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.bloquearGrupo(tx, id);
      const antes = await this.repositorio.grupo(tx, id, actor.entity);
      if (!antes) throw new NotFoundException({ error: 'El grupo no existe.' });
      if (await this.repositorio.nombreEnUso(tx, datos.nombre, actor.entity, id)) {
        throw new ConflictException({ error: `Ya existe un grupo "${datos.nombre}".` });
      }
      if (antes.nombre === datos.nombre && (antes.nota ?? null) === datos.nota) return;
      await this.repositorio.actualizarGrupo(tx, id, datos.nombre, datos.nota);
      const cambios: string[] = [];
      if (antes.nombre !== datos.nombre) cambios.push(`Nombre: ${antes.nombre} -> ${datos.nombre}`);
      if ((antes.nota ?? null) !== datos.nota) cambios.push('Nota modificada');
      await this.repositorio.registrarEventoGrupo(tx, {
        codigo: 'AC_USERGROUP_MODIFY',
        titulo: `Grupo ${datos.nombre} modificado`,
        nota: cambios.join('\n'),
        idGrupo: id,
        idAutor: actor.id,
        ahora,
      });
    });
    return this.fichaGrupo(actor, id);
  }

  /** Elimina el grupo, sus permisos y sus miembros (los usuarios no se tocan). */
  async eliminarGrupo(actor: UsuarioAutenticado, id: number): Promise<void> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.bloquearGrupo(tx, id);
      const g = await this.repositorio.grupo(tx, id, actor.entity);
      if (!g) throw new NotFoundException({ error: 'El grupo no existe.' });
      if (
        !actor.admin &&
        (await this.repositorio.miembros(tx, id)).some((m) => m.id === actor.id)
      ) {
        throw new ForbiddenException({
          error: 'Pertenece a este grupo: solo un administrador puede eliminarlo.',
        });
      }
      await this.repositorio.eliminarGrupo(tx, id);
      await this.repositorio.registrarEventoGrupo(tx, {
        codigo: 'AC_USERGROUP_DELETE',
        titulo: `Grupo ${g.nombre} eliminado`,
        nota: `Grupo ${g.nombre} eliminado (${g.miembros} miembros, ${g.permisos} permisos).`,
        idGrupo: id,
        idAutor: actor.id,
        ahora,
      });
    });
  }

  /** Grupos del usuario. */
  async gruposDeUsuario(actor: UsuarioAutenticado, idUsuario: number) {
    const u = await this.usuarios.ficha(this.usuarios.ejecutorLectura(), idUsuario, actor.entity);
    if (!u) throw new NotFoundException({ error: 'El usuario no existe.' });
    return this.repositorio.gruposDeUsuario(
      this.repositorio.ejecutorLectura(),
      idUsuario,
      actor.entity,
    );
  }

  /** Agrega o quita un usuario de un grupo (desde la ficha del grupo o la del usuario). */
  async cambiarMiembro(
    actor: UsuarioAutenticado,
    idGrupo: number,
    idUsuario: number,
    accion: 'agregar' | 'quitar',
  ): Promise<void> {
    if (!actor.admin && actor.id === idUsuario) {
      throw new ForbiddenException({
        error: 'Solo un administrador puede cambiar sus propios grupos.',
      });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      const g = await this.repositorio.grupo(tx, idGrupo, actor.entity);
      if (!g) throw new NotFoundException({ error: 'El grupo no existe.' });
      const u = await this.usuarios.ficha(tx, idUsuario, actor.entity);
      if (!u) throw new NotFoundException({ error: 'El usuario no existe.' });
      const yaEsta = (await this.repositorio.miembros(tx, idGrupo)).some((m) => m.id === idUsuario);
      if (accion === 'agregar' && yaEsta) return;
      if (accion === 'quitar' && !yaEsta) return;
      if (accion === 'agregar')
        await this.repositorio.agregarMiembro(tx, idGrupo, idUsuario, actor.entity);
      else await this.repositorio.quitarMiembro(tx, idGrupo, idUsuario, actor.entity);
      await this.usuarios.registrarEvento(tx, {
        codigo: 'AC_USER_MODIFY',
        titulo: `Usuario ${u.login} modificado (grupos)`,
        nota: `${accion === 'agregar' ? 'Agregado al' : 'Quitado del'} grupo ${g.nombre}.`,
        idUsuario,
        idAutor: actor.id,
        ahora,
      });
    });
  }

  private async exigirGrupo(id: number, entity: number): Promise<GrupoFila> {
    const g = await this.repositorio.grupo(this.repositorio.ejecutorLectura(), id, entity);
    if (!g) throw new NotFoundException({ error: 'El grupo no existe.' });
    return g;
  }
}

function validar<T extends z.ZodType>(esquema: T, entrada: unknown): z.output<T> {
  const r = esquema.safeParse(entrada ?? {});
  if (r.success) return r.data;
  const p = r.error.issues[0];
  const campo = p?.path.join('.') || 'cuerpo';
  const mensaje =
    !p || p.code === 'invalid_type' || p.code === 'unrecognized_keys'
      ? `Dato inválido (${p?.code === 'unrecognized_keys' ? p.keys.join(', ') : campo})`
      : p.message;
  throw new BadRequestException({ error: `${mensaje}.` });
}
