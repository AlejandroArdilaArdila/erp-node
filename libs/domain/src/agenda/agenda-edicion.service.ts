import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado, type LegacyEjecutor } from '@erp/database';
import { DirectorioUsuariosService, type UsuarioAutenticado } from '@erp/domain/auth';
import { TercerosService } from '@erp/domain/terceros';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  AgendaEdicionRepositorio,
  type DatosEvento,
  type EventoGuardado,
  type TipoEvento,
} from './agenda-edicion.repositorio.js';
import type { TienePermisoAgenda } from './agenda.service.js';

const DIA = /^\d{4}-\d{2}-\d{2}$/;
const DIA_HORA = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/;

const esquemaEvento = z
  .object({
    tipo: z
      .string({ message: 'Elija el tipo de evento.' })
      .trim()
      .min(1, 'Elija el tipo de evento.'),
    titulo: z
      .string({ message: 'Escriba el título.' })
      .trim()
      .min(1, 'Escriba el título.')
      .max(128, 'El título admite máximo 128 caracteres.'),
    todoElDia: z.boolean().default(false),
    inicio: z.string({ message: 'Indique la fecha de inicio.' }).trim(),
    fin: z.string().trim().nullable().optional(),
    porcentaje: z
      .number()
      .int()
      .min(-1, 'El avance va de -1 (no aplica) a 100.')
      .max(100, 'El avance va de -1 (no aplica) a 100.')
      .default(-1),
    prioridad: z.number().int().min(0).max(100).default(0),
    lugar: z.string().trim().max(128, 'El lugar admite máximo 128 caracteres.').default(''),
    idTercero: z.number().int().positive().nullable().default(null),
    idContacto: z.number().int().positive().nullable().default(null),
    asignados: z
      .array(z.number().int().positive())
      .min(1, 'Asigne el evento al menos a un usuario.')
      .max(50, 'Máximo 50 usuarios por evento.'),
    nota: z.string().max(20000, 'La nota admite máximo 20.000 caracteres.').default(''),
  })
  .strict();

const esquemaMover = z
  .object({
    inicio: z.string().trim(),
    fin: z.string().trim().nullable().optional(),
    todoElDia: z.boolean().optional(),
  })
  .strict();

const esquemaHecho = z.object({ hecho: z.boolean() }).strict();

function validar<T>(esquema: z.ZodType<T>, entrada: unknown): T {
  const r = esquema.safeParse(entrada ?? {});
  if (!r.success) {
    throw new BadRequestException({ error: r.error.issues.map((i) => i.message).join('. ') });
  }
  return r.data;
}

/** 'AAAA-MM-DD HH:MM[:SS]' o 'AAAA-MM-DDTHH:MM' → 'AAAA-MM-DD HH:MM:SS' (valida la fecha). */
function conHora(v: string, campo: string): string {
  if (!DIA_HORA.test(v)) {
    throw new BadRequestException({ error: `${campo}: indique fecha y hora (AAAA-MM-DD HH:MM).` });
  }
  const s = v.replace('T', ' ');
  const completo = s.length === 16 ? `${s}:00` : s;
  validarDia(completo.slice(0, 10), campo);
  const [h = 99, m = 99, seg = 99] = completo.slice(11).split(':').map(Number);
  if (h > 23 || m > 59 || seg > 59)
    throw new BadRequestException({ error: `${campo}: hora inválida.` });
  return completo;
}

function validarDia(d: string, campo: string): void {
  const f = new Date(`${d}T12:00:00Z`);
  if (!DIA.test(d) || Number.isNaN(f.getTime()) || f.toISOString().slice(0, 10) !== d) {
    throw new BadRequestException({ error: `${campo}: fecha inválida.` });
  }
}

/** Fechas a guardar: todo el día va de 00:00:00 a 23:59:59 (dol_mktime en la zona del usuario). */
function fechas(
  todoElDia: boolean,
  inicio: string,
  fin: string | null | undefined,
): { inicio: string; fin: string | null } {
  if (todoElDia) {
    const di = inicio.slice(0, 10);
    validarDia(di, 'Inicio');
    const df = fin ? fin.slice(0, 10) : di;
    validarDia(df, 'Fin');
    const r = { inicio: `${di} 00:00:00`, fin: `${df} 23:59:59` };
    // Corrige el ERP clásico: con el fin antes del inicio, ActionComm::create lo igualaba en silencio.
    if (r.fin < r.inicio)
      throw new BadRequestException({ error: 'El fin no puede ser antes del inicio.' });
    return r;
  }
  const i = conHora(inicio, 'Inicio');
  const f = fin ? conHora(fin, 'Fin') : null;
  if (f !== null && f < i) {
    throw new BadRequestException({ error: 'El fin no puede ser antes del inicio.' });
  }
  return { inicio: i, fin: f };
}

/** Nombres de tipo que usa la auditoría de integros (coreDocsFotoEvento). */
const TIPOS_AUDITORIA: Record<string, string> = {
  AC_TEL: 'Llamada telefónica',
  AC_FAX: 'Fax',
  AC_EMAIL: 'Correo enviado',
  AC_EMAIL_IN: 'Correo recibido',
  AC_RDV: 'Reunión',
  AC_INT: 'Intervención en sitio',
  AC_OTH: 'Otro',
  AC_OTH_AUTO: 'Otro (evento automático)',
};

type Foto = Array<{ campo: string; etiqueta: string; valor: string }>;

export interface OpcionesEvento {
  tipos: Array<{ codigo: string; nombre: string }>;
  usuarios: Array<{ id: number; nombre: string }>;
  puedeCrear: boolean;
}

/**
 * Crear, editar, mover, marcar hecho y eliminar eventos de la agenda (comm/action/card.php e
 * index.php del ERP clásico, con ActionComm::create, update, updatePercent y delete). Cada cambio
 * deja la auditoría de integros del módulo «agenda_eventos», como la ficha del ERP clásico.
 */
@Injectable()
export class AgendaEdicionService {
  constructor(
    private readonly repositorio: AgendaEdicionRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly usuarios: DirectorioUsuariosService,
    private readonly terceros: TercerosService,
    private readonly reloj: Reloj,
  ) {}

  private puede(actor: UsuarioAutenticado, tiene: TienePermisoAgenda, permiso: string): boolean {
    return actor.admin || tiene(permiso);
  }

  private comercial(actor: UsuarioAutenticado, tiene: TienePermisoAgenda): number | null {
    return this.puede(actor, tiene, 'societe.client.voir') ? null : actor.id;
  }

  private exigirCrear(actor: UsuarioAutenticado, tiene: TienePermisoAgenda): void {
    if (
      !this.puede(actor, tiene, 'agenda.allactions.create') &&
      !this.puede(actor, tiene, 'agenda.myactions.create')
    ) {
      throw new ForbiddenException({ error: 'No tiene permiso para crear eventos.' });
    }
  }

  /** card.php: $usercancreate / $usercandelete sobre un evento existente. */
  private exigirSobre(
    actor: UsuarioAutenticado,
    tiene: TienePermisoAgenda,
    e: EventoGuardado,
    accion: 'create' | 'delete',
  ): void {
    const propio = e.idAutor === actor.id || e.idPropietario === actor.id;
    const ok =
      this.puede(actor, tiene, `agenda.allactions.${accion}`) ||
      (propio && this.puede(actor, tiene, `agenda.myactions.${accion}`));
    if (!ok) {
      throw new ForbiddenException({
        error:
          accion === 'delete'
            ? 'No tiene permiso para eliminar este evento.'
            : 'No tiene permiso para modificar este evento.',
      });
    }
  }

  async opciones(actor: UsuarioAutenticado, tiene: TienePermisoAgenda): Promise<OpcionesEvento> {
    const puedeCrear =
      this.puede(actor, tiene, 'agenda.allactions.create') ||
      this.puede(actor, tiene, 'agenda.myactions.create');
    const [tipos, usuarios] = await Promise.all([
      this.repositorio.tiposManuales(),
      this.usuarios.activos(actor.entity),
    ]);
    return {
      tipos: tipos.map((x) => ({ codigo: x.codigo, nombre: nombreTipo(x) })),
      usuarios: usuarios.map((u) => ({
        id: u.id,
        nombre: [u.nombre, u.apellido].filter(Boolean).join(' ').trim() || u.login,
      })),
      puedeCrear,
    };
  }

  buscarTerceros(actor: UsuarioAutenticado, tiene: TienePermisoAgenda, q: unknown) {
    this.exigirCrear(actor, tiene);
    return this.terceros.buscarParaAgenda(
      typeof q === 'string' ? q : '',
      actor.entity,
      this.comercial(actor, tiene),
    );
  }

  async contactos(actor: UsuarioAutenticado, tiene: TienePermisoAgenda, idTercero: number) {
    this.exigirCrear(actor, tiene);
    const tercero = await this.terceros.paraAgenda(
      idTercero,
      actor.entity,
      this.comercial(actor, tiene),
    );
    if (!tercero) throw new NotFoundException({ error: 'El tercero no existe.' });
    return this.terceros.contactosActivos(idTercero);
  }

  /** card.php action=add. */
  async crear(
    actor: UsuarioAutenticado,
    tiene: TienePermisoAgenda,
    entrada: unknown,
  ): Promise<{ id: number }> {
    this.exigirCrear(actor, tiene);
    const e = validar(esquemaEvento, entrada);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const datos = await this.datos(actor, tiene, e, ahora);
    return this.transacciones.ejecutar(async (tx) => {
      const id = await this.repositorio.crear(tx, datos.fila, {
        entity: actor.entity,
        idAutor: actor.id,
        ahora,
      });
      await this.repositorio.asignar(tx, id, datos.usuarios, datos.contactos);
      const despues = await this.foto(tx, id, actor.entity);
      await this.repositorio.auditar(tx, {
        id,
        idUsuario: actor.id,
        ahora,
        cambios: diferencias([], despues),
      });
      return { id };
    });
  }

  /** card.php action=update. */
  async editar(
    actor: UsuarioAutenticado,
    tiene: TienePermisoAgenda,
    id: number,
    entrada: unknown,
  ): Promise<{ id: number }> {
    const e = validar(esquemaEvento, entrada);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const datos = await this.datos(actor, tiene, e, ahora, false);
    return this.transacciones.ejecutar(async (tx) => {
      const actual = await this.editable(tx, actor, tiene, id);
      const antes = await this.foto(tx, id, actor.entity, actual);
      await this.repositorio.actualizar(tx, id, datos.fila, actor.id);
      await this.repositorio.asignar(tx, id, datos.usuarios, datos.contactos);
      const despues = await this.foto(tx, id, actor.entity);
      await this.repositorio.auditar(tx, {
        id,
        idUsuario: actor.id,
        ahora,
        cambios: diferencias(antes, despues),
      });
      return { id };
    });
  }

  /** index.php action=mupdate (arrastrar el evento en el calendario): cambia solo las fechas. */
  async mover(
    actor: UsuarioAutenticado,
    tiene: TienePermisoAgenda,
    id: number,
    entrada: unknown,
  ): Promise<{ id: number }> {
    const e = validar(esquemaMover, entrada);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const actual = await this.editable(tx, actor, tiene, id);
      const todoElDia = e.todoElDia ?? actual.todoElDia;
      if (todoElDia !== actual.todoElDia) {
        throw new BadRequestException({
          error: 'Para pasar un evento a todo el día (o al revés), edítelo.',
        });
      }
      const f = fechas(todoElDia, e.inicio, e.fin);
      const antes = await this.foto(tx, id, actor.entity, actual);
      await this.repositorio.mover(tx, id, f.inicio, f.fin, actor.id);
      const despues = await this.foto(tx, id, actor.entity);
      await this.repositorio.auditar(tx, {
        id,
        idUsuario: actor.id,
        ahora,
        cambios: diferencias(antes, despues),
      });
      return { id };
    });
  }

  /** Marcar hecho (100 %) o devolver a por hacer (0 %). */
  async marcarHecho(
    actor: UsuarioAutenticado,
    tiene: TienePermisoAgenda,
    id: number,
    entrada: unknown,
  ): Promise<{ id: number }> {
    const e = validar(esquemaHecho, entrada);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const actual = await this.editable(tx, actor, tiene, id);
      const valor = e.hecho ? 100 : 0;
      if (actual.porcentaje === valor) return { id };
      const antes = await this.foto(tx, id, actor.entity, actual);
      await this.repositorio.porcentaje(tx, id, valor, actor.id);
      const despues = await this.foto(tx, id, actor.entity);
      await this.repositorio.auditar(tx, {
        id,
        idUsuario: actor.id,
        ahora,
        cambios: diferencias(antes, despues),
      });
      return { id };
    });
  }

  /** card.php action=confirm_delete. */
  async eliminar(
    actor: UsuarioAutenticado,
    tiene: TienePermisoAgenda,
    id: number,
  ): Promise<{ id: number }> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const actual = await this.visible(tx, actor, tiene, id);
      this.exigirSobre(actor, tiene, actual, 'delete');
      const manual = actual.clase !== 'systemauto';
      const antes = manual ? await this.foto(tx, id, actor.entity, actual) : [];
      await this.repositorio.eliminar(tx, id);
      // Como la ficha del ERP clásico: solo los eventos hechos a mano quedan en la auditoría.
      if (manual) {
        await this.repositorio.auditar(tx, {
          id,
          idUsuario: actor.id,
          ahora,
          cambios: diferencias(antes, []),
        });
      }
      return { id };
    });
  }

  // ── Ayudas ──────────────────────────────────────────────────────────────────────────────

  /** El evento, si existe en la entidad y quien pregunta puede ver su tercero. */
  private async visible(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    tiene: TienePermisoAgenda,
    id: number,
  ): Promise<EventoGuardado> {
    const e = await this.repositorio.bloquear(tx, id, actor.entity);
    if (!e) throw new NotFoundException({ error: 'El evento no existe.' });
    const comercial = this.comercial(actor, tiene);
    if (
      comercial !== null &&
      e.idTercero !== null &&
      !(await this.terceros.paraAgenda(e.idTercero, actor.entity, comercial))
    ) {
      throw new NotFoundException({ error: 'El evento no existe.' });
    }
    return e;
  }

  private async editable(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    tiene: TienePermisoAgenda,
    id: number,
  ): Promise<EventoGuardado> {
    const e = await this.visible(tx, actor, tiene, id);
    this.exigirSobre(actor, tiene, e, 'create');
    // Corrige el ERP clásico: dejaba cambiar título, tercero y estado de los eventos automáticos
    // (el rastro de facturas, productos…); aquí no se tocan.
    if (e.clase === 'systemauto') {
      throw new ConflictException({ error: 'Los eventos automáticos no se modifican.' });
    }
    return e;
  }

  /** Valida la entrada y arma la fila (tipo, tercero, contacto y usuarios existentes y activos). */
  private async datos(
    actor: UsuarioAutenticado,
    tiene: TienePermisoAgenda,
    e: z.infer<typeof esquemaEvento>,
    ahora: string,
    nuevo = true,
  ): Promise<{ fila: DatosEvento; usuarios: number[]; contactos: number[] }> {
    const tipos = await this.repositorio.tiposManuales();
    const tipo = tipos.find((x) => x.codigo === e.tipo);
    if (!tipo)
      throw new BadRequestException({ error: 'El tipo de evento no existe o está inactivo.' });
    const f = fechas(e.todoElDia, e.inicio, e.fin);
    if (tipo.codigo === 'AC_RDV' && !e.todoElDia && f.fin === null) {
      throw new BadRequestException({ error: 'Una reunión necesita la hora de fin.' });
    }
    // card.php action=add: un evento creado ya hecho, sin fin, termina ahora.
    if (nuevo && e.porcentaje === 100 && f.fin === null)
      f.fin = ahora < f.inicio ? f.inicio : ahora;

    // Corrige el ERP clásico: aceptaba cualquier id de tercero, contacto o usuario que llegara.
    let idTercero: number | null = null;
    if (e.idTercero !== null) {
      const t = await this.terceros.paraAgenda(
        e.idTercero,
        actor.entity,
        this.comercial(actor, tiene),
      );
      if (!t) throw new BadRequestException({ error: 'El tercero no existe o está inactivo.' });
      idTercero = t.id;
    }
    let idContacto: number | null = null;
    if (e.idContacto !== null) {
      if (idTercero === null) {
        throw new BadRequestException({ error: 'Elija primero el tercero del contacto.' });
      }
      const contactos = await this.terceros.contactosActivos(idTercero);
      if (!contactos.some((c) => c.id === e.idContacto)) {
        throw new BadRequestException({ error: 'El contacto no es del tercero o está inactivo.' });
      }
      idContacto = e.idContacto;
    }
    const asignados = [...new Set(e.asignados)];
    const activos = new Set(await this.usuarios.idsActivosEntre(asignados));
    if (asignados.some((u) => !activos.has(u))) {
      throw new BadRequestException({
        error: 'Hay usuarios asignados que no existen o están inactivos.',
      });
    }
    return {
      fila: {
        idTipo: tipo.id,
        codigo: tipo.codigo,
        titulo: e.titulo,
        inicio: f.inicio,
        fin: f.fin,
        todoElDia: e.todoElDia,
        porcentaje: e.porcentaje,
        prioridad: e.prioridad,
        lugar: e.lugar,
        idTercero,
        idContacto,
        idPropietario: asignados[0] ?? actor.id,
        nota: e.nota.trim(),
      },
      usuarios: asignados,
      contactos: idContacto !== null ? [idContacto] : [],
    };
  }

  /** coreDocsFotoEvento de integros: los campos que audita la ficha del evento. */
  private async foto(
    tx: LegacyEjecutor,
    id: number,
    entity: number,
    guardado?: EventoGuardado,
  ): Promise<Foto> {
    const e = guardado ?? (await this.repositorio.bloquear(tx, id, entity));
    if (!e) return [];
    const idsUsuarios = [...e.usuarios, ...(e.idPropietario ? [e.idPropietario] : [])];
    const [nombresUsuarios, terceros, contactos] = await Promise.all([
      this.usuarios.nombresPorIds(idsUsuarios),
      this.terceros.nombresPorIds(e.idTercero ? [e.idTercero] : []),
      this.terceros.nombresContactosPorIds([
        ...e.contactos,
        ...(e.idContacto ? [e.idContacto] : []),
      ]),
    ]);
    const usuario = (u: number | null) => {
      const x = u ? nombresUsuarios.get(u) : undefined;
      return x ? `${x.nombre ?? ''} ${x.apellido ?? ''} (${x.login})`.trim() : '';
    };
    const contacto = (c: number | null) => (c ? (contactos.get(c) ?? '') : '');
    let estado: string;
    if (e.porcentaje < 0) estado = 'No aplica';
    else if (e.porcentaje === 0) estado = 'Por hacer';
    else if (e.porcentaje >= 100) estado = 'Realizado';
    else estado = `En curso (${e.porcentaje}%)`;
    const asignados = [
      ...e.usuarios.map((u) => usuario(u)),
      ...e.contactos.map((c) => `Contacto: ${contacto(c)}`),
    ]
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' }));
    const f: Foto = [];
    const poner = (campo: string, etiqueta: string, valor: string) =>
      f.push({ campo, etiqueta, valor: valor.trim() });
    poner('label', 'Título', e.titulo);
    poner('fk_action', 'Tipo', TIPOS_AUDITORIA[e.codigoTipo ?? ''] ?? e.nombreTipo);
    poner('fulldayevent', 'Evento de todo el día', e.todoElDia ? 'Sí' : 'No');
    poner('datep', 'Fecha de inicio', fechaAuditoria(e.inicio));
    poner('datep2', 'Fecha de fin', fechaAuditoria(e.fin));
    poner('percent', 'Estado / avance', estado);
    poner('location', 'Lugar', e.lugar);
    poner('fk_user_action', 'Propietario', usuario(e.idPropietario));
    poner('transparency', 'Ocupado', e.transparencia ? 'Sí' : 'No');
    poner('priority', 'Prioridad', String(e.prioridad));
    poner('fk_soc', 'Tercero', e.idTercero ? (terceros.get(e.idTercero) ?? '') : '');
    poner('fk_contact', 'Contacto', contacto(e.idContacto));
    poner(
      'elemento',
      'Vinculado a',
      e.idElemento && e.elemento !== '' ? `${e.elemento} #${e.idElemento}` : '',
    );
    poner('note', 'Descripción', e.nota.replace(/<[^>]*>/g, ''));
    poner('asignados', 'Asignado a', asignados.join(', '));
    return f;
  }
}

function nombreTipo(t: TipoEvento): string {
  const propios: Record<string, string> = {
    AC_RDV: 'Reunión',
    AC_TEL: 'Llamada',
    AC_INT: 'Visita en sitio',
    AC_EMAIL: 'Correo',
    AC_FAX: 'Fax',
    AC_OTH: 'Otro',
    AC_EO_ONLINECONF: 'Conferencia en línea',
    AC_EO_INDOORCONF: 'Conferencia presencial',
    AC_EO_ONLINEBOOTH: 'Stand en línea',
    AC_EO_INDOORBOOTH: 'Stand presencial',
  };
  return propios[t.codigo] ?? t.nombre;
}

/** coreDocsFecha(v, true): 'AAAA-MM-DD HH:MM', o solo el día si es medianoche. */
function fechaAuditoria(v: string | null): string {
  if (!v || v.startsWith('0000-00-00')) return '';
  const s = v.slice(0, 16);
  return s.slice(11) === '00:00' ? s.slice(0, 10) : s;
}

/** integrosAuditoriaDiff: lo que cambió entre dos fotos. */
export function diferencias(
  antes: Foto,
  despues: Foto,
): Array<{ campo: string; etiqueta: string; antes: string; despues: string }> {
  const a = new Map(antes.map((x) => [x.campo, x]));
  const d = new Map(despues.map((x) => [x.campo, x]));
  const campos = [...new Set([...a.keys(), ...d.keys()])];
  const r: Array<{ campo: string; etiqueta: string; antes: string; despues: string }> = [];
  for (const campo of campos) {
    const va = a.get(campo)?.valor ?? '';
    const vd = d.get(campo)?.valor ?? '';
    if (va === vd) continue;
    r.push({
      campo,
      etiqueta: d.get(campo)?.etiqueta ?? a.get(campo)?.etiqueta ?? campo,
      antes: va,
      despues: vd,
    });
  }
  return r;
}
