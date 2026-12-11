import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado, validarConsulta } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { type Decimal, formatearFecha, formatearFechaHora, Reloj } from '@erp/shared';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { masDias, normalizarFecha } from '../comun/fechas.js';
import { reglaDiaLaborable } from '../comun/jornada-laboral.js';
import { ParametrosNominaService } from '../comun/parametros-nomina.service.js';
import { refVacacion } from '../novedades/novedades.js';
import { SoportesNovedadService } from '../novedades/soportes-novedad.js';
import {
  aPesos,
  baseVacaciones,
  CERO,
  dec,
  minimo,
  type NovedadNoComputable,
  saldoVacaciones,
  valorVacaciones,
} from '../prestaciones/index.js';
import {
  type SolicitudAprobada,
  SolicitudesVacacionesRepositorio,
} from '../libro-vacaciones/solicitudes-vacaciones.repositorio.js';
import { TurnosService } from '../turnos/turnos.service.js';
import {
  avisoBorrador,
  decimalDe,
  diasDescansoVacacion,
  type DisfruteProgramado,
  type EstadoPago,
  liquidarAnticipo,
  type LiquidacionAnticipo,
  nominasEnBorrador,
  pesosTexto,
  programarDisfrute,
  TEXTO_ESTADO_PAGO,
} from './vacaciones.js';
import { VacacionesRepositorio } from './vacaciones.repositorio.js';
import {
  type CuentasContables,
  type EmpleadoAnticipoFila,
  type EmpleadoVacaciones,
  type RegistroVacacion,
  type VacacionGuardada,
} from './vacaciones.tipos.js';
import { CAMPOS_EMPLEADOS } from './vacaciones.sql.js';
import { VacacionesAnticipoRepositorio } from './vacaciones-anticipo.repositorio.js';
import { VacacionesRegistrosRepositorio } from './vacaciones-registros.repositorio.js';

/** Respuesta de guardar o borrar (la del PHP en el caso de éxito). */
export interface ResultadoVacaciones {
  status: 200;
  message: string;
}

/** Fila de la grilla de empleados de vacaciones (listVacaciones). */
export interface EmpleadoVacacionesGrilla {
  u_rowid: number;
  fullname: string;
  u_gender: string | null;
  photo_name: string;
  u_salary: string | null;
  ue_fechaingreso: string;
  sinceDate: string;
  ue_cedula: string | null;
  semana_habil: number;
  dia_descanso: number | null;
  es_rotativo: boolean;
  /** Rotativos: fecha → turno laborable, desde hoy y por un año (para calcular en pantalla). */
  turnos_es_laborable?: Record<string, boolean>;
  /** Días 360 que cuentan para vacaciones (sin las novedades no computables). */
  dias_trabajados: number;
  /** Días causados enteros (floor) y con decimales. */
  diasCausados: number;
  diasCausadosExactos: string;
  /** Días ya tomados (incluye días anteriores). */
  diasTomados: string;
  /** Días pendientes enteros (floor). */
  diasDisponibles: number;
  /** Libro de vacaciones: solicitud aprobada sin liquidar (precarga inicio y días). */
  solicitud: SolicitudAprobada | null;
}

/** Registro de vacaciones de las grillas con la foto del empleado. */
export type RegistroVacacionGrilla = RegistroVacacion & {
  photo_name: string;
  turnos_es_laborable?: Record<string, boolean>;
};

/** Vacación pendiente de pago (vacacionesPendientesEgreso). */
export interface PendientePago {
  vac_rowid: number;
  vac_ref: string;
  fk_user: number;
  fullname: string;
  inicia_vacaciones: string | null;
  vuelve_vacaciones: string | null;
  dias_vacaciones: number;
  valor_vacaciones: string;
  fk_egreso: number;
  photo_name: string;
  gender: string | null;
  semana_habil: number;
  nomina_borrador: string;
}

/** Liquidación del anticipo (liquidarAnticipoVacaciones), en pesos como texto. */
export interface AnticipoVacaciones {
  status: 1;
  msg: '';
  valor: string;
  dias_descanso: number;
  valor_descanso: string;
  total: string;
  salud: string;
  pension: string;
  fondo_solidaridad: string;
  retencion: string;
  neto: string;
  aporte_pension_empresa: string;
  aporte_caja: string;
  provision_usada: string;
  gasto: string;
  saldo_provision: string;
}

/** Cálculo completo del anticipo: valores, vacación, empleado y cuentas de su rol. */
export interface CalculoAnticipoVacaciones {
  anticipo: AnticipoVacaciones;
  vacacion: VacacionGuardada;
  empleado: EmpleadoAnticipoFila & { nombre: string };
  liquidacion: LiquidacionAnticipo;
  provisionUsada: Decimal;
  gasto: Decimal;
  cuentas: {
    /** Provisión que consume (crédito de "Vacaciones" o débito de "Vacaciones consolidadas"). */
    provision: string;
    /** Gasto del faltante (débito de "Vacaciones"); null: todo a la provisión. */
    gasto: string | null;
    sueldo: string | null;
    retencion: string | null;
    porPagar: string;
    eps: CuentasContables | null;
    afp: CuentasContables | null;
    caja: CuentasContables | null;
  };
}

type Objeto = Record<string, unknown>;
const objeto = (v: unknown): Objeto =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Objeto) : {};
const enteroPositivo = (v: unknown): number => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : 0;
};
const verdadero = (v: unknown) => v === true || v === 1 || v === '1' || v === 'true';

/** Tope de días de un disfrute (evita recorrer años de calendario por un dato mal digitado). */
const MAX_DIAS = 365;
/** Ventana del mapa de turnos de los rotativos en las grillas (hoy y un año). */
const VENTANA_TURNOS = 365;

const textoEstado = (e: string) =>
  TEXTO_ESTADO_PAGO[e as EstadoPago] ?? TEXTO_ESTADO_PAGO.pendiente;

/** Mensaje del bloqueo del anticipo por una nómina validada que ya pagó los días. */
const msgNominaValidada = (ref: string) =>
  `La nómina ${ref} ya está validada y pagó como trabajados días de esta vacación. ` +
  'No se puede pagar por anticipado: se pagarían dos veces. Revierte la contabilización de esa nómina, ' +
  'paga el anticipo y vuelve a guardarla para que descuente los días.';

/**
 * Vacaciones de nómina (reemplaza VacacionesApi de custom/nomina/class/api_vacaciones.class.php y la
 * parte de lectura de nomina_vacaciones_pagos.class.php). Las fórmulas (saldo, días causados, valor,
 * fin del disfrute, descuentos del anticipo) son las de `prestaciones/`.
 */
@Injectable()
export class VacacionesService {
  constructor(
    private readonly repo: VacacionesRepositorio,
    private readonly registros: VacacionesRegistrosRepositorio,
    private readonly anticipos: VacacionesAnticipoRepositorio,
    private readonly base: BaseNominaRepositorio,
    private readonly parametros: ParametrosNominaService,
    private readonly turnos: TurnosService,
    private readonly soportes: SoportesNovedadService,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
    private readonly solicitudes: SolicitudesVacacionesRepositorio,
  ) {}

  /**
   * Último día y regreso de `dias` hábiles desde `inicio` con la jornada del empleado (o su turno si
   * es rotativo), festivos y licencias (calcularFinVacacion). Lo usan Crear vacaciones y el Libro de
   * vacaciones: lo que se aprueba es exactamente lo que se liquida. null si la jornada no está
   * configurada.
   */
  async programar(
    ej: LegacyEjecutor,
    emp: EmpleadoVacaciones,
    inicio: string,
    dias: number,
  ): Promise<DisfruteProgramado | null> {
    if (!emp.esRotativo && emp.semanaHabil === null && emp.diaDescanso === null) return null;
    const buffer = masDias(inicio, Math.max(dias * 4 + 60, 120));
    const [festivos, licencias, turnos] = await Promise.all([
      this.parametros.festivosEntre(inicio, buffer, ej),
      this.repo.diasLicencia(ej, emp.id, inicio, buffer),
      emp.esRotativo
        ? this.base.laborablesTurnos([emp.id], inicio, buffer, true, ej)
        : Promise.resolve(new Map<number, Map<string, boolean>>()),
    ]);
    const laborable = reglaDiaLaborable(
      {
        semanaHabil: emp.semanaHabil ?? 1,
        diaDescanso: emp.diaDescanso,
        esRotativo: emp.esRotativo,
      },
      festivos,
      turnos.get(emp.id) ?? new Map(),
    );
    return programarDisfrute({ inicio, dias, laborable, licencias });
  }

  /** Empleado de la empresa para programar vacaciones (null si no existe). */
  empleadoParaProgramar(
    ej: LegacyEjecutor,
    idUsuario: number,
    entidad: number,
  ): Promise<EmpleadoVacaciones | null> {
    return this.repo.empleado(ej, idUsuario, entidad);
  }

  /**
   * Saldo de vacaciones a hoy con el criterio de la grilla Crear vacaciones (`saldoVacaciones`: días
   * 360 desde el ingreso menos novedades no computables, × 15 / 360, menos lo tomado). Días causados
   * enteros (como `diasCausados` de la grilla).
   */
  async saldoA(
    ej: LegacyEjecutor,
    idUsuario: number,
    fechaIngreso: string,
  ): Promise<{ causados: number; tomados: number }> {
    const hoy = this.hoy();
    const [tomados, novedades] = await Promise.all([
      this.repo.tomados([idUsuario], ej),
      this.novedadesDe(ej, idUsuario, fechaIngreso, hoy),
    ]);
    const s = saldoVacaciones({
      fechaBase: fechaIngreso,
      corte: hoy,
      tomados: decimalDe(tomados.get(idUsuario)),
      novedades,
    });
    return {
      causados: Math.floor(Number(s.causados.toString())),
      tomados: Number(s.tomados.toString()),
    };
  }

  private hoy(): string {
    return formatearFecha(this.reloj.ahora());
  }

  /** Fotos de varios empleados (una lectura de carpeta por empleado). */
  private async fotos(ids: readonly number[]): Promise<Map<number, string>> {
    const unicos = [...new Set(ids)];
    const fotos = await Promise.all(unicos.map((id) => this.soportes.foto(id)));
    return new Map(unicos.map((id, i) => [id, fotos[i] ?? '']));
  }

  /** Mapa de turnos laborables de los rotativos, desde hoy y por un año. */
  private async turnosRotativos(
    ids: readonly number[],
  ): Promise<Map<number, Record<string, boolean>>> {
    const unicos = [...new Set(ids)];
    if (unicos.length === 0) return new Map();
    const hoy = this.hoy();
    const m = await this.base.laborablesTurnos(unicos, hoy, masDias(hoy, VENTANA_TURNOS), true);
    return new Map(unicos.map((id) => [id, Object.fromEntries(m.get(id) ?? new Map())]));
  }

  // ── Pestaña 1: empleados ──────────────────────────────────────────────────────────────────────

  /**
   * listVacaciones: empleados de nómina con su saldo de vacaciones a hoy (`saldoVacaciones`: días
   * 360 desde el ingreso, menos novedades no computables, × 15 / 360, menos lo tomado).
   */
  async empleados(
    actor: UsuarioAutenticado,
    consulta: unknown,
  ): Promise<{ rowData: EmpleadoVacacionesGrilla[]; count: number }> {
    const c = validarConsulta(CAMPOS_EMPLEADOS, consulta);
    const idGrupo = await this.parametros.idGrupoNomina(actor.entity);
    if (!idGrupo) return { rowData: [], count: 0 };
    const { filas, total } = await this.repo.empleados(c, actor.entity, idGrupo);
    const ids = filas.map((f) => f.id);
    const hoy = this.hoy();
    const ingresoMinimo = filas.reduce((m, f) => (f.fechaIngreso < m ? f.fechaIngreso : m), hoy);
    const [tomados, novedades, fotos, turnos, aprobadas] = await Promise.all([
      this.repo.tomados(ids),
      this.repo.noComputables(ids, ingresoMinimo, hoy),
      this.fotos(ids),
      this.turnosRotativos(filas.filter((f) => f.esRotativo).map((f) => f.id)),
      // Libro de vacaciones: la solicitud aprobada sin liquidar precarga la fila (listVacaciones).
      this.solicitudes.aprobadasPorLiquidar(ids),
    ]);
    const rowData = filas.map((f): EmpleadoVacacionesGrilla => {
      const s = saldoVacaciones({
        fechaBase: f.fechaIngreso,
        corte: hoy,
        tomados: decimalDe(tomados.get(f.id)),
        novedades: novedades.get(f.id) ?? [],
      });
      return {
        u_rowid: f.id,
        fullname: f.nombre,
        u_gender: f.genero,
        photo_name: fotos.get(f.id) ?? '',
        u_salary: f.salario,
        ue_fechaingreso: f.fechaIngreso,
        sinceDate: f.fechaIngreso,
        ue_cedula: f.cedula,
        semana_habil: f.semanaHabil,
        dia_descanso: f.diaDescanso,
        es_rotativo: f.esRotativo,
        ...(f.esRotativo ? { turnos_es_laborable: turnos.get(f.id) ?? {} } : {}),
        dias_trabajados: s.diasTrabajados,
        diasCausados: Math.floor(Number(s.causados.toString())),
        diasCausadosExactos: s.causados.toString(),
        diasTomados: s.tomados.toString(),
        diasDisponibles: s.pendientesEnteros,
        solicitud: aprobadas.get(f.id) ?? null,
      };
    });
    return { rowData, count: total };
  }

  // ── Guardar y eliminar ────────────────────────────────────────────────────────────────────────

  /** Novedades no computables del empleado desde su ingreso hasta hoy. */
  private async novedadesDe(
    ej: LegacyEjecutor,
    idUsuario: number,
    desde: string,
    hasta: string,
  ): Promise<NovedadNoComputable[]> {
    return (await this.repo.noComputables([idUsuario], desde, hasta, ej)).get(idUsuario) ?? [];
  }

  /**
   * guardar: registra un lote de vacaciones (todo o nada). Por cada fila: el fin del disfrute con la
   * jornada del empleado (o su turno si es rotativo) saltando licencias, sin cruzarse con otras
   * vacaciones, y el valor calculado en el servidor (`valorVacaciones` sobre `baseVacaciones`).
   * Pinta los días en Turnos (V) en la misma transacción.
   */
  async guardar(actor: UsuarioAutenticado, cuerpo: unknown): Promise<ResultadoVacaciones> {
    const filas = objeto(cuerpo).rows;
    if (!Array.isArray(filas) || filas.length === 0) {
      throw new BadRequestException({ error: 'Datos inválidos o lote de vacaciones vacío' });
    }
    const hoy = this.hoy();
    const ahora = formatearFechaHora(this.reloj.ahora());
    const avisos = await this.transacciones.ejecutar(async (tx) => {
      const avisosLicencia: string[] = [];
      for (const bruta of filas) {
        const fila = objeto(bruta);
        const idUsuario = enteroPositivo(fila.fk_user);
        const dias = enteroPositivo(fila.dias);
        const inicio = normalizarFecha(fila.inicioVacaciones);
        const emp = idUsuario ? await this.repo.empleado(tx, idUsuario, actor.entity, true) : null;
        if (idUsuario && !emp) throw new NotFoundException({ error: 'Usuario no encontrado' });
        const nombre = emp?.nombre ?? 'El empleado';
        if (!emp || !dias || !inicio) {
          throw new BadRequestException({
            error: `Faltan la fecha de inicio o los días a tomar de ${nombre}.`,
          });
        }
        if (dias > MAX_DIAS) {
          throw new BadRequestException({ error: `Demasiados días de vacaciones para ${nombre}.` });
        }
        const disfrute = await this.programar(tx, emp, inicio, dias);
        if (!disfrute) {
          throw new BadRequestException({
            error: `${nombre} no tiene configurado el tipo de semana laboral. Configúralo en su perfil antes de crear vacaciones.`,
          });
        }
        if (await this.repo.haySolapada(tx, emp.id, inicio, disfrute.ultimoDia)) {
          throw new ConflictException({
            error: `${nombre} ya tiene vacaciones registradas entre ${inicio} y ${disfrute.ultimoDia}.`,
          });
        }
        const ingreso = emp.fechaIngreso ?? inicio;
        const [tomados, novedades] = await Promise.all([
          this.repo.tomados([emp.id], tx),
          this.novedadesDe(tx, emp.id, ingreso, hoy),
        ]);
        const saldo = saldoVacaciones({
          fechaBase: ingreso,
          corte: hoy,
          tomados: decimalDe(tomados.get(emp.id)),
          novedades,
        });
        const base = baseVacaciones({
          salarioActual: decimalDe(emp.salario),
          promedioDevengado: null,
          salarioVariable: false,
        });
        const id = await this.repo.insertar(tx, {
          idUsuario: emp.id,
          idAutor: actor.id,
          ahora,
          diasTrabajados: saldo.diasTrabajados,
          trabajadas: verdadero(fila.vacations_worked),
          inicio,
          fin: disfrute.ultimoDia,
          dias,
          diasAnteriores: Math.max(0, Math.trunc(Number(fila.diasAnteriores ?? 0)) || 0),
          valor: valorVacaciones(base.base, dias).toString(),
        });
        // Libro de vacaciones: la solicitud aprobada que precargó la fila queda liquidada con este
        // registro, en la misma transacción (setUserVacations → marcarLiquidada).
        const idSolicitud = enteroPositivo(fila.fk_solicitud);
        if (idSolicitud) {
          await this.solicitudes.marcarLiquidada(tx, {
            idSolicitud,
            idVacacion: id,
            idUsuario: emp.id,
            idActor: actor.id,
            ahora,
            inicio,
            dias,
          });
        }
        // Corrige Dolibarr: el PHP no pintaba la V en Turnos al crear (solo al reabrir el período).
        await this.turnos.sincronizarNovedad(tx, 'fk_vacacion', id, actor.id);
        if (disfrute.diasCorridosLicencia > 0) {
          const [a, m, d] = disfrute.ultimoDia.split('-');
          avisosLicencia.push(
            `${nombre} tiene una licencia dentro de estas vacaciones: ${disfrute.diasCorridosLicencia} día(s) hábil(es) se corren y terminan el ${d}/${m}/${a}.`,
          );
        }
      }
      return avisosLicencia;
    });
    return {
      status: 200,
      message: `Vacaciones registradas correctamente${avisos.length ? `. ${avisos.join(' ')}` : ''}`,
    };
  }

  /**
   * eliminar: borra una vacación que no esté pagada por anticipado ni por una nómina validada, y
   * libera sus días en Turnos.
   */
  async eliminar(actor: UsuarioAutenticado, id: number): Promise<ResultadoVacaciones> {
    const enBorrador = await this.transacciones.ejecutar(async (tx) => {
      const v = await this.repo.vacacion(tx, id, true);
      if (!v || !(await this.repo.empleado(tx, v.idUsuario, actor.entity))) {
        throw new NotFoundException({ error: 'El registro de vacaciones no existe' });
      }
      if (v.fkEgreso > 0 && v.egresoEstado === 10) {
        throw new ConflictException({
          error:
            'No se puede eliminar: la vacación ya se pagó por anticipado. Anula primero el egreso.',
        });
      }
      const pagos = await this.repo.pagosNomina(tx, id);
      const validada = pagos.find((p) => p.status === 2);
      if (validada) {
        throw new ConflictException({
          error: `No se puede eliminar: la vacación ya se pagó en la nómina validada ${validada.ref ?? ''}.`,
        });
      }
      await this.repo.borrar(tx, id);
      await this.turnos.liberarNovedad(tx, 'fk_vacacion', id, actor.id);
      // Libro de vacaciones: su solicitud vuelve a quedar aprobada por liquidar (liberarLiquidacion).
      await this.solicitudes.liberarLiquidacion(
        tx,
        id,
        actor.id,
        formatearFechaHora(this.reloj.ahora()),
      );
      return nominasEnBorrador(pagos);
    });
    return {
      status: 200,
      message: `Registro de vacaciones eliminado correctamente.${avisoBorrador(enBorrador, 'la incluía: vuelve a guardarla.')}`,
    };
  }

  // ── Registros ─────────────────────────────────────────────────────────────────────────────────

  private async conFotos(
    filas: RegistroVacacion[],
    conTurnos: boolean,
  ): Promise<RegistroVacacionGrilla[]> {
    const [fotos, turnos] = await Promise.all([
      this.fotos(filas.map((f) => f.u_rowid)),
      conTurnos
        ? this.turnosRotativos(filas.filter((f) => f.es_rotativo).map((f) => f.u_rowid))
        : Promise.resolve(new Map<number, Record<string, boolean>>()),
    ]);
    return filas.map((f) => ({
      ...f,
      photo_name: fotos.get(f.u_rowid) ?? '',
      ...(conTurnos && f.es_rotativo ? { turnos_es_laborable: turnos.get(f.u_rowid) ?? {} } : {}),
    }));
  }

  /** vacacionesUsuario: vacaciones de un empleado (modal de detalle). */
  async deEmpleado(
    actor: UsuarioAutenticado,
    idUsuario: number,
  ): Promise<{ rowData: RegistroVacacionGrilla[]; count: number }> {
    if (!(await this.repo.empleado(this.repo.ejecutorLectura(), idUsuario, actor.entity))) {
      throw new NotFoundException({ error: 'Usuario no encontrado' });
    }
    const filas = await this.conFotos(
      await this.registros.deEmpleado(idUsuario, actor.entity, textoEstado),
      false,
    );
    return { rowData: filas, count: filas.length };
  }

  /** Historial: todas las vacaciones registradas (pestaña 2). */
  async historial(
    actor: UsuarioAutenticado,
    consulta: unknown,
  ): Promise<{ rowData: RegistroVacacionGrilla[]; count: number }> {
    const campos = await this.registros.camposRegistros();
    const c = validarConsulta(campos, consulta);
    const { filas, total } = await this.registros.historial(campos, c, actor.entity, textoEstado);
    return { rowData: await this.conFotos(filas, true), count: total };
  }

  /** vacacionesPendientesEgreso: vacaciones sin anticipo ni nómina validada que las pagara. */
  async pendientesPago(
    actor: UsuarioAutenticado,
    consulta: unknown,
  ): Promise<{ rowData: PendientePago[]; count: number }> {
    const campos = await this.registros.camposRegistros();
    const c = validarConsulta(campos, consulta);
    const { filas, total } = await this.registros.pendientesPago(campos, c, actor.entity);
    const [fotos, borradores] = await Promise.all([
      this.fotos(filas.map((f) => f.idUsuario)),
      this.repo.borradoresDe(filas.map((f) => f.id)),
    ]);
    return {
      count: total,
      rowData: filas.map((f) => ({
        vac_rowid: f.id,
        vac_ref: refVacacion(f.id),
        fk_user: f.idUsuario,
        fullname: f.nombre,
        inicia_vacaciones: f.inicio,
        vuelve_vacaciones: f.fin,
        dias_vacaciones: f.dias,
        valor_vacaciones: f.valor,
        fk_egreso: f.fkEgreso,
        photo_name: fotos.get(f.idUsuario) ?? '',
        gender: f.genero,
        semana_habil: f.semanaHabil,
        nomina_borrador: (borradores.get(f.id) ?? []).join(', '),
      })),
    };
  }

  // ── Anticipo ──────────────────────────────────────────────────────────────────────────────────

  /**
   * liquidarAnticipoVacaciones: lo que pagaría el anticipo de una vacación (valor, domingos y
   * festivos, descuentos, neto, aportes del empleador y cuánto sale de la provisión). Solo calcula:
   * registrar y anular el egreso son de la etapa contable.
   */
  async liquidarAnticipo(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
  ): Promise<AnticipoVacaciones> {
    return (await this.calcularAnticipo(this.repo.ejecutorLectura(), actor, id, cuerpo)).anticipo;
  }

  /**
   * El cálculo de `liquidarAnticipo` con todo lo que necesita la contabilidad (vacación, empleado
   * y cuentas del rol), con el ejecutor dado: el orquestador de pagos lo llama dentro de su
   * transacción, con la vacación ya bloqueada, para no confiar en el monto del navegador.
   */
  async calcularAnticipo(
    ej: LegacyEjecutor,
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
  ): Promise<CalculoAnticipoVacaciones> {
    const { pagos } = await this.repo.tablasPago(ej);
    if (!pagos || !(await this.repo.columnasAnticipo(ej))) {
      throw new ConflictException({ error: 'Falta reinicializar el módulo Nómina.' });
    }
    const v = await this.repo.vacacion(ej, id);
    const emp = v ? await this.repo.empleado(ej, v.idUsuario, actor.entity) : null;
    if (!v || !emp) throw new NotFoundException({ error: 'La vacación no existe.' });
    const ref = await this.anticipos.nominaValidadaSolapada(ej, v.idUsuario, v.inicio, v.fin);
    if (ref) throw new ConflictException({ error: msgNominaValidada(ref) });
    const datos = await this.anticipos.empleadoAnticipo(ej, v.idUsuario);
    if (!datos) throw new NotFoundException({ error: 'No se encontró el empleado.' });

    const retencionBruta = objeto(cuerpo).retencion;
    let retencion = CERO;
    if (retencionBruta !== undefined && retencionBruta !== null && retencionBruta !== '') {
      if (typeof retencionBruta !== 'number' && typeof retencionBruta !== 'string') {
        throw new BadRequestException({ error: 'Retención inválida.' });
      }
      try {
        retencion = dec(String(retencionBruta).trim());
      } catch {
        throw new BadRequestException({ error: 'Retención inválida.' });
      }
    }
    const k = await this.constantes.valores(['SALUD', 'PENSION', 'SALARIO_MINIMO']);
    const liq = liquidarAnticipo({
      valor: decimalDe(v.valor),
      diasDescanso: diasDescansoVacacion(v.inicio, v.fin, v.dias),
      retencion,
      empleado: {
        salario: decimalDe(datos.salario),
        tipoContrato: datos.tipoContrato,
        tipoContratoTexto: datos.tipoContratoTexto,
        pensionado: datos.pensionado,
        pensionadoDescuentaSalud: datos.pensionadoDescuentaSalud,
      },
      smmlv: decimalDe(k.get('SALARIO_MINIMO')),
      tasas: { salud: k.get('SALUD'), pension: k.get('PENSION') },
    });
    if ('error' in liq) throw new BadRequestException({ error: liq.error });

    // ── Cuentas de la contabilidad del rol (las mismas validaciones del PHP) ──
    const rol = datos.rol ?? 0;
    const concepto = (codigo: string) => this.anticipos.cuentasConcepto(ej, rol, codigo);
    const entidad = (idEnt: number | null) => this.anticipos.cuentasEntidad(ej, rol, idEnt);
    const errores: string[] = [];
    const cVac = await concepto('vacaciones');
    let cuentaProv = cVac?.credito ?? null;
    let cuentaGasto = cVac?.debito ?? null;
    if (!cuentaProv || !cuentaGasto) {
      cuentaProv = (await concepto('vacaciones_consolidadas'))?.debito ?? null;
      cuentaGasto = null;
    }
    if (!cuentaProv) errores.push('el concepto "Vacaciones" (o "Vacaciones Consolidadas")');
    const [ssEps, ssAfp, ssCaja] = await Promise.all([
      entidad(datos.eps.id),
      entidad(datos.afp.id),
      entidad(datos.caja.id),
    ]);
    const falta = (c: CuentasContables | null, lado: 'debito' | 'credito') => !c?.[lado];
    if (liq.salud.mayorQue(CERO) && falta(ssEps, 'credito')) {
      errores.push(`la EPS ${datos.eps.nombre ?? ''} (cuenta crédito)`);
    }
    if (liq.pension.sumar(liq.fondoSolidaridad).mayorQue(CERO) && falta(ssAfp, 'credito')) {
      errores.push(`la AFP ${datos.afp.nombre ?? ''} (cuenta crédito)`);
    }
    if (
      liq.aportePensionEmpresa.mayorQue(CERO) &&
      (falta(ssAfp, 'debito') || falta(ssAfp, 'credito'))
    ) {
      errores.push(`la AFP ${datos.afp.nombre ?? ''} (cuentas del aporte de la empresa)`);
    }
    if (liq.aporteCaja.mayorQue(CERO) && (falta(ssCaja, 'debito') || falta(ssCaja, 'credito'))) {
      errores.push(`la caja ${datos.caja.nombre ?? ''} (débito y crédito)`);
    }
    if (liq.retencion.mayorQue(CERO) && falta(await concepto('retencion'), 'credito')) {
      errores.push('el concepto "Retención en la Fuente" (cuenta crédito)');
    }
    if (liq.valorDescanso.mayorQue(CERO) && falta(await concepto('sueldo'), 'debito')) {
      errores.push('el concepto "Sueldo" (cuenta débito)');
    }
    if (falta(await concepto('salarios_por_pagar'), 'credito')) {
      errores.push('el concepto "Salarios por pagar" (cuenta crédito)');
    }
    if (errores.length > 0 && !datos.rol) {
      throw new ConflictException({
        error: `El empleado ${emp.nombre} no tiene Rol de nómina asignado; asígnalo en su ficha de usuario.`,
        sin_rol: true,
        fk_user: v.idUsuario,
      });
    }
    if (errores.length > 0) {
      throw new ConflictException({
        error: `Falta configurar en la contabilidad de nómina del rol del empleado: ${errores.join(', ')}.`,
      });
    }

    // Provisión hasta su saldo y el faltante al gasto (sin cuenta de gasto, todo a la provisión)
    const saldo =
      cuentaProv && cuentaGasto
        ? aPesos(decimalDe(await this.anticipos.saldoProvision(ej, cuentaProv, v.idUsuario)))
        : liq.valor;
    const saldoPositivo = saldo.mayorQue(CERO) ? saldo : CERO;
    const provisionUsada = minimo(liq.valor, saldoPositivo);
    const anticipo: AnticipoVacaciones = {
      status: 1,
      msg: '',
      valor: liq.valor.toString(),
      dias_descanso: liq.diasDescanso,
      valor_descanso: liq.valorDescanso.toString(),
      total: liq.total.toString(),
      salud: liq.salud.toString(),
      pension: liq.pension.toString(),
      fondo_solidaridad: liq.fondoSolidaridad.toString(),
      retencion: liq.retencion.toString(),
      neto: liq.neto.toString(),
      aporte_pension_empresa: liq.aportePensionEmpresa.toString(),
      aporte_caja: liq.aporteCaja.toString(),
      provision_usada: provisionUsada.toString(),
      gasto: liq.valor.restar(provisionUsada).toString(),
      saldo_provision: saldoPositivo.toString(),
    };
    return {
      anticipo,
      vacacion: v,
      empleado: { ...datos, nombre: emp.nombre },
      liquidacion: liq,
      provisionUsada,
      gasto: liq.valor.restar(provisionUsada),
      cuentas: {
        provision: cuentaProv as string,
        gasto: cuentaGasto,
        sueldo: liq.valorDescanso.mayorQue(CERO)
          ? ((await concepto('sueldo'))?.debito ?? null)
          : null,
        retencion: liq.retencion.mayorQue(CERO)
          ? ((await concepto('retencion'))?.credito ?? null)
          : null,
        porPagar: (await concepto('salarios_por_pagar'))?.credito as string,
        eps: ssEps,
        afp: ssAfp,
        caja: ssCaja,
      },
    };
  }

  // ── Festivos y tarjetas ───────────────────────────────────────────────────────────────────────

  /** getHolidays: festivos de cada año guardado (año → { fecha: nombre }). */
  async festivos(): Promise<Record<string, Record<string, string>>> {
    const anios = await this.registros.aniosFestivos();
    const f = await this.base.festivos(anios);
    return Object.fromEntries(anios.map((a) => [String(a), f.delAnio(a)]));
  }

  /** stats: cifras de las tarjetas de la pantalla. */
  async estadisticas(actor: UsuarioAutenticado): Promise<{
    empleados: number;
    total_registros: number;
    pendientes_pago: number;
    valor_pendiente: string;
  }> {
    const idGrupo = await this.parametros.idGrupoNomina(actor.entity);
    const [empleados, t] = await Promise.all([
      idGrupo ? this.repo.totalEmpleados(actor.entity, idGrupo) : Promise.resolve(0),
      this.registros.totalesRegistros(actor.entity),
    ]);
    return {
      empleados,
      total_registros: t.registros,
      pendientes_pago: t.pendientes,
      valor_pendiente: pesosTexto(decimalDe(t.valorPendiente)),
    };
  }
}
