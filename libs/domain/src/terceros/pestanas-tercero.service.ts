import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { ReadStream } from 'node:fs';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { type CarpetaDocumentos, DocumentosService } from '@erp/domain/documentos';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { type EventoTercero, FichaTerceroRepositorio } from './ficha-tercero.repositorio.js';

/** Quien consulta: permiso de Dolibarr `modulo.permiso[.subpermiso]` (o el administrador). */
export type TienePermisoTercero = (permiso: string) => boolean;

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

/** Texto corto para el detalle de auditoría (las notas pueden ser largas). */
const corto = (t: string | null) => {
  const s = (t ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > 200 ? `${s.slice(0, 199)}…` : s;
};

/**
 * Pestañas Notas, Documentos y Eventos del tercero (societe/note.php, societe/document.php y
 * societe/agenda.php). Ver con societe.lire; cambiar notas y documentos con societe.creer; los
 * eventos exigen agenda.myactions.read y, sin agenda.allactions.read, solo muestran los del usuario
 * (como la agenda de Dolibarr).
 *
 * Corrige Dolibarr: cambiar las notas deja el detalle en la auditoría de integros (pestaña notas).
 */
@Injectable()
export class PestanasTerceroService {
  constructor(
    private readonly terceros: FichaTerceroRepositorio,
    private readonly documentos: DocumentosService,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
  ) {}

  private async exigirTercero(actor: UsuarioAutenticado, id: number) {
    const t = await this.terceros.ficha(this.terceros.ejecutorLectura(), id, actor.entity);
    if (!t) throw new NotFoundException({ error: 'El tercero no existe.' });
    return t;
  }

  private puedeEditar(actor: UsuarioAutenticado, tiene: TienePermisoTercero): boolean {
    return actor.admin || tiene('societe.creer');
  }

  private exigirEdicion(actor: UsuarioAutenticado, tiene: TienePermisoTercero): void {
    if (!this.puedeEditar(actor, tiene)) {
      throw new ForbiddenException({ error: 'No tiene permiso para esta acción.' });
    }
  }

  // ── Notas ────────────────────────────────────────────────────────────────────────────────

  async notas(actor: UsuarioAutenticado, id: number, tiene: TienePermisoTercero) {
    await this.exigirTercero(actor, id);
    const notas = await this.terceros.notas(this.terceros.ejecutorLectura(), id);
    return { ...notas, editable: this.puedeEditar(actor, tiene) };
  }

  async guardarNotas(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoTercero,
  ) {
    this.exigirEdicion(actor, tiene);
    const r = esquemaNotas.safeParse(entrada ?? {});
    if (!r.success) {
      throw new BadRequestException({ error: 'Notas inválidas (máximo 65.000 caracteres).' });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    const agenda = await this.constantes.valores([
      'MAIN_MODULE_AGENDA',
      'MAIN_AGENDA_ACTIONAUTO_COMPANY_MODIFY',
    ]);
    await this.transacciones.ejecutar(async (tx) => {
      await this.terceros.bloquear(tx, id);
      const t = await this.terceros.ficha(tx, id, actor.entity);
      if (!t) throw new NotFoundException({ error: 'El tercero no existe.' });
      const antes = await this.terceros.notas(tx, id);
      const cambios = [
        {
          campo: 'note_public',
          etiqueta: 'Nota pública',
          antes: antes.publica,
          despues: r.data.publica,
        },
        {
          campo: 'note_private',
          etiqueta: 'Nota privada',
          antes: antes.privada,
          despues: r.data.privada,
        },
      ]
        .filter((c) => (c.antes ?? '') !== (c.despues ?? ''))
        .map((c) => ({ ...c, antes: corto(c.antes), despues: corto(c.despues) }));
      if (cambios.length === 0) return;
      await this.terceros.guardarNotas(tx, id, r.data, actor.id);
      const idEvento =
        agenda.get('MAIN_MODULE_AGENDA') && agenda.get('MAIN_AGENDA_ACTIONAUTO_COMPANY_MODIFY')
          ? await this.terceros.registrarEvento(tx, {
              codigo: 'AC_COMPANY_MODIFY',
              titulo: `Tercero ${t.nombre} modificado (Notas)`,
              nota: [`Tercero ${t.nombre}`, 'Pestaña: Notas (aplicación web)']
                .concat(cambios.map((c) => `${c.etiqueta} modificada`))
                .join('\n'),
              idTercero: id,
              idAutor: actor.id,
              ahora,
              entity: actor.entity,
            })
          : null;
      await this.terceros.registrarCambios(tx, {
        idTercero: id,
        idEvento,
        idAutor: actor.id,
        ahora,
        cambios,
        card: '/societe/note.php',
      });
    });
    return this.notas(actor, id, tiene);
  }

  // ── Documentos ───────────────────────────────────────────────────────────────────────────

  /** documents/societe/<id> (como $conf->societe->multidir_output de Dolibarr). */
  private carpeta(id: number): CarpetaDocumentos {
    return { modulo: 'societe', id, tipoObjeto: 'societe' };
  }

  async listarDocumentos(actor: UsuarioAutenticado, id: number, tiene: TienePermisoTercero) {
    await this.exigirTercero(actor, id);
    const r = await this.documentos.listar(this.carpeta(id), actor.entity);
    return { ...r, editable: this.puedeEditar(actor, tiene) };
  }

  async subirDocumento(
    actor: UsuarioAutenticado,
    id: number,
    archivo: { originalname: string; buffer: Buffer; size: number } | undefined,
    tiene: TienePermisoTercero,
  ) {
    this.exigirEdicion(actor, tiene);
    await this.exigirTercero(actor, id);
    await this.documentos.subir(this.carpeta(id), archivo, actor.id, actor.entity);
    return this.listarDocumentos(actor, id, tiene);
  }

  async abrirDocumento(
    actor: UsuarioAutenticado,
    id: number,
    nombre: string,
  ): Promise<{ flujo: ReadStream; nombre: string; tamano: number }> {
    await this.exigirTercero(actor, id);
    return this.documentos.abrir(this.carpeta(id), nombre);
  }

  async eliminarDocumento(
    actor: UsuarioAutenticado,
    id: number,
    nombre: string,
    tiene: TienePermisoTercero,
  ) {
    this.exigirEdicion(actor, tiene);
    await this.exigirTercero(actor, id);
    await this.documentos.eliminar(this.carpeta(id), nombre, actor.entity);
    return this.listarDocumentos(actor, id, tiene);
  }

  // ── Eventos ──────────────────────────────────────────────────────────────────────────────

  async eventos(
    actor: UsuarioAutenticado,
    id: number,
    consulta: { desde?: string; cantidad?: string },
    tiene: TienePermisoTercero,
  ): Promise<{ eventos: EventoTercero[]; total: number }> {
    const todos = actor.admin || tiene('agenda.allactions.read');
    if (!todos && !tiene('agenda.myactions.read')) {
      throw new ForbiddenException({ error: 'No tiene permiso para ver la agenda.' });
    }
    await this.exigirTercero(actor, id);
    const desde = Math.max(0, Number.parseInt(consulta.desde ?? '0', 10) || 0);
    const cantidad = Math.min(
      100,
      Math.max(1, Number.parseInt(consulta.cantidad ?? '25', 10) || 25),
    );
    return this.terceros.eventos(id, todos ? null : actor.id, desde, cantidad);
  }
}
