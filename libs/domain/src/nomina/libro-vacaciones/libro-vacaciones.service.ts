import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { formatearFecha, formatearFechaHora, Reloj } from '@erp/shared';
import { type SQL, sql } from 'drizzle-orm';
import { ParametrosNominaService } from '../comun/parametros-nomina.service.js';
import { VacacionesService } from '../vacaciones/vacaciones.service.js';
import {
  type AccionSolicitud,
  avisosSolicitud,
  type CruceCentro,
  cruceSolicitud,
  errorEstado,
  errorFechas,
  ESTADOS_ABIERTOS,
  type EstadoSolicitud,
  etiquetaEstado,
  fechaCorta,
  fechasVigentes,
  fechaValida,
  refSolicitud,
  type SaldoLibro,
  saldoLibro,
} from './libro-vacaciones.js';
import {
  type EmpleadoLibro,
  type FilaSolicitud,
  SolicitudesVacacionesRepositorio,
} from './solicitudes-vacaciones.repositorio.js';

type Cuerpo = Record<string, unknown>;
const cuerpoDe = (v: unknown): Cuerpo =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Cuerpo) : {};
/** `(int)` de PHP: entero o 0. */
const entero = (v: unknown): number => {
  const n = Math.trunc(Number(v ?? 0));
  return Number.isFinite(n) ? n : 0;
};
const textoDe = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Permiso del ERP clásico: ver todas, registrar por otro, aprobar, sugerir y rechazar. */
export const PERMISO_APROBAR_VACACIONES = 'nomina.vacaciones.aprobar';

const CAMBIO_EDITANDO = 'La solicitud cambió mientras la editabas. Vuelve a cargarla.';
const CAMBIO_REVISANDO = 'La solicitud cambió mientras la revisabas. Vuelve a cargarla.';

/** Solicitud como la ve la pantalla (mismos campos que el PHP: mapear()). */
export interface SolicitudVista {
  id: number;
  ref: string;
  fk_user: number;
  empleado: string;
  cedula: string;
  centro_costo: string;
  fecha_inicio: string;
  dias: number;
  fecha_fin: string;
  fecha_regreso: string | null;
  comentario: string;
  estado: string;
  estado_label: string;
  sugerida_inicio: string | null;
  sugerida_dias: number | null;
  sugerida_fin: string | null;
  sugerida_regreso: string | null;
  aprobador: string;
  date_decision: string | null;
  comentario_aprobador: string;
  creador: string;
  por_otro: boolean;
  date_creation: string | null;
  fk_vacacion: number | null;
  cruces?: CruceCentro[];
}

const vista = (s: FilaSolicitud): SolicitudVista => ({
  id: s.id,
  ref: refSolicitud(s.id),
  fk_user: s.idUsuario,
  empleado: s.empleado,
  cedula: s.cedula,
  centro_costo: s.centroCosto,
  fecha_inicio: s.fechaInicio,
  dias: s.dias,
  fecha_fin: s.fechaFin,
  fecha_regreso: s.fechaRegreso,
  comentario: s.comentario,
  estado: s.estado,
  estado_label: etiquetaEstado(s.estado),
  sugerida_inicio: s.sugeridaInicio,
  sugerida_dias: s.sugeridaDias,
  sugerida_fin: s.sugeridaFin,
  sugerida_regreso: s.sugeridaRegreso,
  aprobador: s.aprobador,
  date_decision: s.fechaDecision,
  comentario_aprobador: s.comentarioAprobador,
  creador: s.creador,
  por_otro: s.idCreador !== s.idUsuario,
  date_creation: s.fechaCreacion,
  fk_vacacion: s.idVacacion,
});

/**
 * Libro de vacaciones (reemplaza LibrovacacionesApi y NominaVacacionesSolicitud de custom/nomina):
 * cada empleado pide sus fechas; con `nomina.vacaciones.aprobar` se ven todas, se registran por
 * otro empleado y se aprueban, sugieren o rechazan. Las fechas salen del mismo cálculo de Crear
 * vacaciones (`VacacionesService.programar`: jornada, festivos, turnos y licencias), así lo que se
 * aprueba es lo que se liquida. Aprobar NO crea la vacación (como en el ERP clásico): queda
 * precargada en Crear vacaciones y al registrarla la solicitud pasa a liquidada con su fk_vacacion.
 *
 * Concurrencia: cada cambio bloquea al empleado y luego la solicitud (FOR UPDATE), en ese orden, el
 * mismo de Crear vacaciones (empleado → solicitud). Dos aprobaciones de la misma solicitud a la vez:
 * la segunda espera y ve el estado nuevo ("No se puede aprobar una solicitud en estado Aprobada").
 */
@Injectable()
export class LibroVacacionesService {
  constructor(
    private readonly repo: SolicitudesVacacionesRepositorio,
    private readonly vacaciones: VacacionesService,
    private readonly parametros: ParametrosNominaService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private hoy(): string {
    return formatearFecha(this.reloj.ahora());
  }

  private ahora(): string {
    return formatearFechaHora(this.reloj.ahora());
  }

  private async asegurarLibro(): Promise<void> {
    if (!(await this.repo.disponible())) {
      throw new ServiceUnavailableException({
        error:
          'Falta actualizar el módulo Nómina en el ERP clásico: no están las tablas del Libro de vacaciones.',
      });
    }
  }

  private exigirAprobar(puede: boolean): void {
    if (!puede) {
      throw new ForbiddenException({ error: 'No tienes permiso para aprobar vacaciones.' });
    }
  }

  /** Empleado sobre el que se actúa: el propio, u otro solo con permiso de aprobar (_fkUser). */
  private idPedido(actor: UsuarioAutenticado, puede: boolean, pedido: unknown): number {
    const id = entero(pedido);
    if (!id || id === actor.id) return actor.id;
    this.exigirAprobar(puede);
    return id;
  }

  /** Solicitud propia, o de cualquiera con permiso de aprobar (_solicitud). */
  private async solicitudAccesible(
    actor: UsuarioAutenticado,
    puede: boolean,
    id: unknown,
  ): Promise<FilaSolicitud> {
    const s = await this.repo.solicitud(this.repo.ejecutorLectura(), entero(id), actor.entity);
    if (!s) throw new NotFoundException({ error: 'La solicitud no existe.' });
    if (s.idUsuario !== actor.id) this.exigirAprobar(puede);
    return s;
  }

  private async empleado(
    ej: LegacyEjecutor,
    actor: UsuarioAutenticado,
    idUsuario: number,
  ): Promise<EmpleadoLibro | null> {
    const grupo = await this.parametros.idGrupoNomina(actor.entity, ej);
    return grupo ? this.repo.empleado(ej, idUsuario, actor.entity, grupo) : null;
  }

  // ── Fechas, saldo, cruces y avisos ──────────────────────────────────────────────────────────

  /** Último día y regreso (calcularFechas), con la misma programación de Crear vacaciones. */
  private async calcularFechas(
    ej: LegacyEjecutor,
    actor: UsuarioAutenticado,
    idUsuario: number,
    inicio: unknown,
    dias: number,
  ): Promise<{ fin: string; regreso: string }> {
    const err = errorFechas(inicio, dias);
    if (err) throw new BadRequestException({ error: err });
    const emp = await this.vacaciones.empleadoParaProgramar(ej, idUsuario, actor.entity);
    const p = emp ? await this.vacaciones.programar(ej, emp, inicio as string, dias) : null;
    if (!p) {
      throw new BadRequestException({
        error:
          'La jornada laboral de este empleado no está configurada. Recursos humanos debe configurarla en su perfil antes de pedir vacaciones.',
      });
    }
    return { fin: p.ultimoDia, regreso: p.regreso };
  }

  /** Choque con vacaciones registradas u otras solicitudes abiertas del mismo empleado. */
  private async validarSinCruce(
    ej: LegacyEjecutor,
    idUsuario: number,
    inicio: string,
    fin: string,
    excluir = 0,
  ): Promise<void> {
    const v = await this.repo.vacacionCruzada(ej, idUsuario, inicio, fin);
    if (v) {
      throw new BadRequestException({
        error: `Ya hay vacaciones registradas del ${fechaCorta(v.inicio)} al ${fechaCorta(v.fin)} que se cruzan con estas fechas.`,
      });
    }
    const err = cruceSolicitud(await this.repo.abiertasDe(ej, idUsuario, excluir), inicio, fin);
    if (err) throw new BadRequestException({ error: err });
  }

  /**
   * Corrige Dolibarr: el PHP contaba días calendario desde el ingreso y decía usar "el mismo
   * criterio que la grilla"; aquí se usa de verdad el saldo de Crear vacaciones (base 360 menos no
   * computables), así lo que ve el empleado es lo que ve quien liquida.
   */
  private async saldo(ej: LegacyEjecutor, emp: EmpleadoLibro, excluir = 0): Promise<SaldoLibro> {
    const [s, comprometidos] = await Promise.all([
      this.vacaciones.saldoA(ej, emp.id, emp.fechaIngreso),
      this.repo.comprometidos(ej, emp.id, excluir),
    ]);
    return saldoLibro(s.causados, s.tomados, comprometidos);
  }

  /** Avisos que no bloquean: saldo insuficiente y compañeros del mismo centro de costo. */
  private async avisos(
    actor: UsuarioAutenticado,
    idUsuario: number,
    inicio: string,
    fin: string,
    dias: number,
    excluir = 0,
  ): Promise<string[]> {
    const ej = this.repo.ejecutorLectura();
    const emp = await this.empleado(ej, actor, idUsuario);
    if (!emp) return avisosSolicitud(dias, null, []);
    const [saldo, cruces] = await Promise.all([
      this.saldo(ej, emp, excluir),
      emp.idCentroCosto
        ? this.repo.crucesCentro(ej, emp.idCentroCosto, idUsuario, inicio, fin, excluir)
        : Promise.resolve([]),
    ]);
    return avisosSolicitud(dias, saldo, cruces);
  }

  // ── Consultas ───────────────────────────────────────────────────────────────────────────────

  /** Datos del empleado, su saldo y sus solicitudes (contexto). */
  async contexto(actor: UsuarioAutenticado, puede: boolean, pedido: unknown) {
    await this.asegurarLibro();
    const idUsuario = this.idPedido(actor, puede, cuerpoDe(pedido).fk_user);
    const ej = this.repo.ejecutorLectura();
    const emp = await this.empleado(ej, actor, idUsuario);
    if (!emp) return { empleado: null, saldo: null, solicitudes: [] };
    const [saldo, solicitudes] = await Promise.all([
      this.saldo(ej, emp),
      this.repo.delEmpleado(idUsuario, actor.entity),
    ]);
    return {
      empleado: {
        id: emp.id,
        nombre: emp.nombre,
        cedula: emp.cedula,
        fecha_ingreso: emp.fechaIngreso,
        centro_costo: emp.centroCosto,
        semana_habil: emp.semanaHabil,
        dia_descanso: emp.diaDescanso,
      },
      saldo,
      solicitudes: solicitudes.map(vista),
    };
  }

  /** Último día, regreso y avisos para unas fechas, sin guardar (calcular). */
  async calcular(actor: UsuarioAutenticado, puede: boolean, pedido: unknown) {
    await this.asegurarLibro();
    const c = cuerpoDe(pedido);
    const excluir = entero(c.excluir);
    const idUsuario = excluir
      ? (await this.solicitudAccesible(actor, puede, excluir)).idUsuario
      : this.idPedido(actor, puede, c.fk_user);
    const dias = entero(c.dias);
    const f = await this.calcularFechas(
      this.repo.ejecutorLectura(),
      actor,
      idUsuario,
      c.inicio,
      dias,
    );
    return {
      ...f,
      avisos: await this.avisos(actor, idUsuario, c.inicio as string, f.fin, dias, excluir),
    };
  }

  /** Pasos de una solicitud (historial). */
  async historial(actor: UsuarioAutenticado, puede: boolean, pedido: unknown) {
    await this.asegurarLibro();
    const s = await this.solicitudAccesible(actor, puede, cuerpoDe(pedido).id);
    return this.repo.historial(s.id);
  }

  /** Bandeja de aprobación: abiertas (con cruces del centro de costo) o, con historial, el resto. */
  async bandeja(actor: UsuarioAutenticado, puede: boolean, pedido: unknown) {
    this.exigirAprobar(puede);
    await this.asegurarLibro();
    const abiertas = !cuerpoDe(pedido).historial;
    const [filas, conteo] = await Promise.all([
      this.repo.listar(abiertas, actor.entity),
      this.repo.contarPorEstado(actor.entity),
    ]);
    const ej = this.repo.ejecutorLectura();
    const out: SolicitudVista[] = [];
    for (const s of filas) {
      const v = vista(s);
      if (abiertas && (ESTADOS_ABIERTOS as readonly string[]).includes(s.estado)) {
        const f = fechasVigentes(s);
        v.cruces = s.idCentroCosto
          ? await this.repo.crucesCentro(ej, s.idCentroCosto, s.idUsuario, f.inicio, f.fin, s.id)
          : [];
      }
      out.push(v);
    }
    return { filas: out, conteo };
  }

  /** Calendario del equipo: solicitudes abiertas y vacaciones registradas del rango. */
  async calendario(actor: UsuarioAutenticado, puede: boolean, pedido: unknown) {
    this.exigirAprobar(puede);
    await this.asegurarLibro();
    const c = cuerpoDe(pedido);
    if (!fechaValida(c.desde) || !fechaValida(c.hasta)) return { empleados: [], eventos: [] };
    const centro = entero(c.fk_centro_costo);
    const grupo = await this.parametros.idGrupoNomina(actor.entity);
    if (!grupo) return { empleados: [], eventos: [] };
    let empleados = (await this.repo.empleados(actor.entity, grupo, centro)).map(empleadoVista);
    if (empleados.length === 0) return { empleados: [], eventos: [] };
    const eventos = await this.repo.eventosCalendario(
      empleados.map((e) => e.id),
      c.desde,
      c.hasta,
    );
    // Sin centro de costo solo van los que salen en el rango (si no, las vacaciones se pierden entre
    // decenas de filas vacías); con centro de costo va todo el equipo.
    if (!centro) {
      const con = new Set(eventos.map((e) => e.fk_user));
      empleados = empleados.filter((e) => con.has(e.id));
    }
    return { empleados, eventos };
  }

  /** Empleados de nómina (para registrar a nombre de otro y armar el filtro de centros). */
  async empleados(actor: UsuarioAutenticado, puede: boolean) {
    this.exigirAprobar(puede);
    await this.asegurarLibro();
    const grupo = await this.parametros.idGrupoNomina(actor.entity);
    return grupo ? (await this.repo.empleados(actor.entity, grupo)).map(empleadoVista) : [];
  }

  // ── Acciones ────────────────────────────────────────────────────────────────────────────────

  /** Nueva solicitud (propia, o a nombre de otro con permiso de aprobar). */
  async crear(actor: UsuarioAutenticado, puede: boolean, pedido: unknown) {
    await this.asegurarLibro();
    const c = cuerpoDe(pedido);
    const idUsuario = this.idPedido(actor, puede, c.fk_user);
    const inicio = c.inicio;
    const dias = entero(c.dias);
    const comentario = textoDe(c.comentario);
    const r = await this.transacciones.ejecutar(async (tx) => {
      await this.repo.bloquearEmpleado(tx, idUsuario);
      if (!(await this.empleado(tx, actor, idUsuario))) {
        throw new BadRequestException({
          error: 'El empleado no está activo en nómina o no tiene fecha de ingreso.',
        });
      }
      this.exigirNoPasado(puede, inicio);
      const f = await this.calcularFechas(tx, actor, idUsuario, inicio, dias);
      await this.validarSinCruce(tx, idUsuario, inicio as string, f.fin);
      const ahora = this.ahora();
      const id = await this.repo.insertar(tx, {
        entidad: actor.entity,
        ahora,
        idCreador: actor.id,
        idUsuario,
        inicio: inicio as string,
        dias,
        fin: f.fin,
        regreso: f.regreso,
        comentario,
      });
      await this.repo.registrarPaso(tx, {
        idSolicitud: id,
        ahora,
        idUsuario: actor.id,
        accion: actor.id === idUsuario ? 'creada' : 'creada_por_rrhh',
        inicio: inicio as string,
        dias,
        comentario,
      });
      return { id, fin: f.fin };
    });
    return {
      id: r.id,
      avisos: await this.avisos(actor, idUsuario, inicio as string, r.fin, dias, r.id),
    };
  }

  /** El empleado no pide con inicio anterior a hoy; con permiso de aprobar sí. */
  private exigirNoPasado(puede: boolean, inicio: unknown): void {
    if (!puede && fechaValida(inicio) && inicio < this.hoy()) {
      throw new BadRequestException({ error: 'La fecha de inicio no puede ser anterior a hoy.' });
    }
  }

  /**
   * Cambio de una solicitud: bloquea al empleado y la solicitud (en ese orden) y revisa el estado
   * con la fila ya bloqueada.
   */
  private async cambiar<T>(
    actor: UsuarioAutenticado,
    previa: FilaSolicitud,
    estados: readonly EstadoSolicitud[],
    accion: string,
    fn: (tx: LegacyEjecutor, s: FilaSolicitud, ahora: string) => Promise<T>,
  ): Promise<T> {
    return this.transacciones.ejecutar(async (tx) => {
      await this.repo.bloquearEmpleado(tx, previa.idUsuario);
      const s = await this.repo.solicitud(tx, previa.id, actor.entity, true);
      if (!s) throw new NotFoundException({ error: 'La solicitud no existe.' });
      const err = errorEstado(s.estado, estados, accion);
      if (err) throw new BadRequestException({ error: err });
      return fn(tx, s, this.ahora());
    });
  }

  private async exigirCambio(
    tx: LegacyEjecutor,
    id: number,
    set: SQL,
    desde: readonly string[],
    mensaje: string,
  ): Promise<void> {
    if ((await this.repo.actualizar(tx, id, set, desde)) < 1) {
      throw new ConflictException({ error: mensaje });
    }
  }

  private async paso(
    tx: LegacyEjecutor,
    s: FilaSolicitud,
    actor: UsuarioAutenticado,
    ahora: string,
    accion: AccionSolicitud,
    inicio: string | null = null,
    dias: number | null = null,
    comentario = '',
  ): Promise<void> {
    await this.repo.registrarPaso(tx, {
      idSolicitud: s.id,
      ahora,
      idUsuario: actor.id,
      accion,
      inicio,
      dias,
      comentario,
    });
  }

  /** Cambiar fechas de una pendiente o responder una sugerencia con otra fecha (proponer). */
  async proponer(actor: UsuarioAutenticado, puede: boolean, pedido: unknown) {
    await this.asegurarLibro();
    const c = cuerpoDe(pedido);
    const previa = await this.solicitudAccesible(actor, puede, c.id);
    const dias = entero(c.dias);
    const comentario = textoDe(c.comentario);
    const r = await this.cambiar(
      actor,
      previa,
      ['pendiente', 'sugerida'],
      'cambiar',
      async (tx, s, ahora) => {
        this.exigirNoPasado(puede, c.inicio);
        const f = await this.calcularFechas(tx, actor, s.idUsuario, c.inicio, dias);
        const inicio = c.inicio as string;
        await this.validarSinCruce(tx, s.idUsuario, inicio, f.fin, s.id);
        await this.exigirCambio(
          tx,
          s.id,
          sql`estado = 'pendiente', fecha_inicio = ${inicio}, dias = ${dias},
              fecha_fin = ${f.fin}, fecha_regreso = ${f.regreso}
              ${comentario !== '' ? sql`, comentario = ${comentario}` : sql``}`,
          ['pendiente', 'sugerida'],
          CAMBIO_EDITANDO,
        );
        await this.paso(
          tx,
          s,
          actor,
          ahora,
          s.estado === 'sugerida' ? 'contrapropuesta' : 'modificada',
          inicio,
          dias,
          comentario,
        );
        return { idUsuario: s.idUsuario, inicio, fin: f.fin, id: s.id };
      },
    );
    return {
      status: 'ok' as const,
      avisos: await this.avisos(actor, r.idUsuario, r.inicio, r.fin, dias, r.id),
    };
  }

  /**
   * Aceptar la fecha sugerida: queda aprobada con esas fechas (aceptarSugerencia). La acepta el
   * empleado o, cuando el empleado dijo que sí por fuera, quien aprueba ("sugerencia_aprobada").
   */
  async aceptar(actor: UsuarioAutenticado, puede: boolean, pedido: unknown) {
    await this.asegurarLibro();
    const previa = await this.solicitudAccesible(actor, puede, cuerpoDe(pedido).id);
    await this.cambiar(actor, previa, ['sugerida'], 'aceptar', async (tx, s, ahora) => {
      // Se recalcula: entre la sugerencia y la aceptación pudo cambiar la jornada o aparecer otra
      // vacación.
      const inicio = s.sugeridaInicio ?? '';
      const dias = s.sugeridaDias ?? 0;
      const f = await this.calcularFechas(tx, actor, s.idUsuario, inicio, dias);
      await this.validarSinCruce(tx, s.idUsuario, inicio, f.fin, s.id);
      await this.exigirCambio(
        tx,
        s.id,
        sql`estado = 'aprobada', fecha_inicio = sugerida_inicio, dias = sugerida_dias,
            fecha_fin = ${f.fin}, fecha_regreso = ${f.regreso}`,
        ['sugerida'],
        CAMBIO_REVISANDO,
      );
      await this.paso(
        tx,
        s,
        actor,
        ahora,
        actor.id === s.idUsuario ? 'sugerencia_aceptada' : 'sugerencia_aprobada',
        inicio,
        dias,
      );
    });
    return { status: 'ok' as const };
  }

  /** Cancelar una solicitud que aún no se liquida. */
  async cancelar(actor: UsuarioAutenticado, puede: boolean, pedido: unknown) {
    await this.asegurarLibro();
    const c = cuerpoDe(pedido);
    const previa = await this.solicitudAccesible(actor, puede, c.id);
    const comentario = textoDe(c.comentario);
    await this.cambiar(actor, previa, ESTADOS_ABIERTOS, 'cancelar', async (tx, s, ahora) => {
      await this.exigirCambio(
        tx,
        s.id,
        sql`estado = 'cancelada'`,
        ESTADOS_ABIERTOS,
        CAMBIO_REVISANDO,
      );
      await this.paso(tx, s, actor, ahora, 'cancelada', null, null, comentario);
    });
    return { status: 'ok' as const };
  }

  /** Solicitud para una decisión del aprobador (aprobar, sugerir, rechazar). */
  private async paraDecidir(actor: UsuarioAutenticado, puede: boolean, id: unknown) {
    this.exigirAprobar(puede);
    await this.asegurarLibro();
    const s = await this.repo.solicitud(this.repo.ejecutorLectura(), entero(id), actor.entity);
    if (!s) throw new NotFoundException({ error: 'La solicitud no existe.' });
    return s;
  }

  /** Decisión del aprobador: estado, quién, cuándo y su comentario (decidir). */
  private decision(
    estado: EstadoSolicitud,
    actor: UsuarioAutenticado,
    ahora: string,
    comentario: string,
  ) {
    return sql`estado = ${estado}, fk_user_aprobador = ${actor.id}, date_decision = ${ahora},
               comentario_aprobador = ${comentario === '' ? null : comentario}`;
  }

  /**
   * Aprobar las fechas que pidió el empleado (desde "pendiente", o desde "sugerida" descartando la
   * sugerencia; para aprobar las sugeridas está `aceptar`).
   */
  async aprobar(actor: UsuarioAutenticado, puede: boolean, pedido: unknown) {
    const c = cuerpoDe(pedido);
    const previa = await this.paraDecidir(actor, puede, c.id);
    const comentario = textoDe(c.comentario);
    const desde: EstadoSolicitud[] = ['pendiente', 'sugerida'];
    await this.cambiar(actor, previa, desde, 'aprobar', async (tx, s, ahora) => {
      const f = await this.calcularFechas(tx, actor, s.idUsuario, s.fechaInicio, s.dias);
      await this.validarSinCruce(tx, s.idUsuario, s.fechaInicio, f.fin, s.id);
      await this.exigirCambio(
        tx,
        s.id,
        sql`${this.decision('aprobada', actor, ahora, comentario)},
            fecha_fin = ${f.fin}, fecha_regreso = ${f.regreso},
            sugerida_inicio = NULL, sugerida_dias = NULL, sugerida_fin = NULL, sugerida_regreso = NULL`,
        desde,
        CAMBIO_REVISANDO,
      );
      await this.paso(tx, s, actor, ahora, 'aprobada', s.fechaInicio, s.dias, comentario);
    });
    return { status: 'ok' as const };
  }

  /** Sugerir otra fecha (desde pendiente, aprobada o sugerida). */
  async sugerir(actor: UsuarioAutenticado, puede: boolean, pedido: unknown) {
    const c = cuerpoDe(pedido);
    const previa = await this.paraDecidir(actor, puede, c.id);
    const dias = entero(c.dias);
    const comentario = textoDe(c.comentario);
    const desde: EstadoSolicitud[] = ['pendiente', 'aprobada', 'sugerida'];
    const r = await this.cambiar(
      actor,
      previa,
      desde,
      'sugerir otra fecha para',
      async (tx, s, ahora) => {
        if (fechaValida(c.inicio) && c.inicio < this.hoy()) {
          throw new BadRequestException({
            error: 'La fecha sugerida no puede ser anterior a hoy.',
          });
        }
        const f = await this.calcularFechas(tx, actor, s.idUsuario, c.inicio, dias);
        const inicio = c.inicio as string;
        await this.validarSinCruce(tx, s.idUsuario, inicio, f.fin, s.id);
        await this.exigirCambio(
          tx,
          s.id,
          sql`${this.decision('sugerida', actor, ahora, comentario)},
              sugerida_inicio = ${inicio}, sugerida_dias = ${dias},
              sugerida_fin = ${f.fin}, sugerida_regreso = ${f.regreso}`,
          desde,
          CAMBIO_REVISANDO,
        );
        await this.paso(tx, s, actor, ahora, 'sugerida', inicio, dias, comentario);
        return { idUsuario: s.idUsuario, inicio, fin: f.fin, id: s.id };
      },
    );
    return {
      status: 'ok' as const,
      avisos: await this.avisos(actor, r.idUsuario, r.inicio, r.fin, dias, r.id),
    };
  }

  /** Rechazar (exige motivo). */
  async rechazar(actor: UsuarioAutenticado, puede: boolean, pedido: unknown) {
    const c = cuerpoDe(pedido);
    const previa = await this.paraDecidir(actor, puede, c.id);
    const comentario = textoDe(c.comentario);
    await this.cambiar(actor, previa, ESTADOS_ABIERTOS, 'rechazar', async (tx, s, ahora) => {
      if (comentario === '') {
        throw new BadRequestException({ error: 'Escribe el motivo del rechazo.' });
      }
      await this.exigirCambio(
        tx,
        s.id,
        this.decision('rechazada', actor, ahora, comentario),
        ESTADOS_ABIERTOS,
        CAMBIO_REVISANDO,
      );
      await this.paso(tx, s, actor, ahora, 'rechazada', null, null, comentario);
    });
    return { status: 'ok' as const };
  }
}

/** Empleado para el selector y el calendario. */
function empleadoVista(e: EmpleadoLibro) {
  return {
    id: e.id,
    nombre: e.nombre,
    fk_centro_costo: e.idCentroCosto,
    centro_costo: e.centroCosto,
  };
}
