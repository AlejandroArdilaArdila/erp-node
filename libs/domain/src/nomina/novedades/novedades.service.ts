import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado, validarConsulta } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { formatearFechaHora, Reloj } from '@erp/shared';
import type { Festivos } from '../comun/calendario.js';
import { ParametrosNominaService } from '../comun/parametros-nomina.service.js';
import { esFecha, masDias, normalizarFecha } from '../comun/fechas.js';
import { reglaDiaLaborable } from '../comun/jornada-laboral.js';
import { TurnosService } from '../turnos/turnos.service.js';
import {
  type AjusteLiquidacion,
  ajustesLiquidaciones,
  type AusenciasEmpleado,
  ausenciasEnPeriodo,
  CONFIG_NOVEDAD,
  correrVacaciones,
  fechaCorta,
  fechaRegreso,
  type LicenciasEmpleado,
  licenciasEnPeriodo,
  refVacacion,
  seSolapa,
  TIPOS_NOVEDAD,
  type TipoNovedad,
} from './novedades.js';
import {
  CAMPOS_LISTADO,
  CAMPOS_USUARIOS,
  type DatosNovedad,
  type NovedadListadoFila,
  NovedadesRepositorio,
} from './novedades.repositorio.js';
import {
  type Movimiento,
  nombresSoporte,
  type SoporteNovedad,
  SoportesNovedadService,
} from './soportes-novedad.js';

/** Respuesta de guardar, editar o borrar (la misma del PHP). */
export interface ResultadoNovedad {
  status: 200;
  message: string;
  id?: number;
}

/** Fila de la grilla de empleados de novedades (usuarios). */
export interface EmpleadoNovedades {
  rowid: number;
  firstname: string;
  lastname: string;
  fullname: string;
  login: string;
  email: string | null;
  statut: number;
  gender: string | null;
  photo_name: string;
  cedula: string | null;
  incapacidades: Array<Record<string, unknown>>;
  licencias: Array<Record<string, unknown>>;
  inasistencias: Array<Record<string, unknown>>;
}

const MAX_DIAS = 999;

/** Lectura de los campos del formulario de novedades (inasistencias.js). */
function leerFormulario(c: Record<string, unknown>, tipo: TipoNovedad) {
  const inicio = normalizarFecha(c.fecha_inicio);
  if (!inicio) throw new BadRequestException({ error: 'Fecha de inicio inválida.' });
  const dias = Number(c.cantidad_dias);
  if (!Number.isInteger(dias) || dias < 1 || dias > MAX_DIAS) {
    throw new BadRequestException({ error: 'La cantidad de días debe ser un entero de 1 a 999.' });
  }
  const si = (v: unknown) => v === true || v === 1 || v === '1' || v === 'true';
  let regreso: string | null = null;
  if (tipo === 'incapacitar') {
    regreso = normalizarFecha(c.fecha_regreso);
    if (!regreso || regreso <= inicio) {
      throw new BadRequestException({
        error: 'La fecha de regreso debe ser posterior a la de inicio.',
      });
    }
  }
  const origen =
    c.origen_id === undefined || c.origen_id === null || c.origen_id === ''
      ? 1
      : Number(c.origen_id);
  if (!Number.isInteger(origen) || origen < 1 || origen > 2) {
    throw new BadRequestException({ error: 'Origen de incapacidad inválido.' });
  }
  const tipoLicencia =
    c.tipo_licencia_id === undefined || c.tipo_licencia_id === null || c.tipo_licencia_id === ''
      ? 1
      : Number(c.tipo_licencia_id);
  if (!Number.isInteger(tipoLicencia) || tipoLicencia < 1) {
    throw new BadRequestException({ error: 'Tipo de licencia inválido.' });
  }
  const concepto = c.concepto === undefined || c.concepto === null ? '' : c.concepto;
  if (typeof concepto !== 'string' || concepto.length > 500) {
    throw new BadRequestException({ error: 'El concepto es de máximo 500 caracteres.' });
  }
  return {
    inicio,
    dias,
    regreso,
    remunerada: si(c.es_remunerado),
    suspendida: si(c.es_suspendido),
    origen,
    // Solo una incapacidad común la puede pagar la empresa al 100 % (la de ARL ya es al 100 %)
    pagoCompleto: origen === 1 && si(c.pago_completo),
    tipoLicencia,
    concepto: concepto.trim(),
    soportes: nombresSoporte(c.soporte),
    traeSoporte: Object.hasOwn(c, 'soporte'),
  };
}

const objeto = (c: unknown): Record<string, unknown> => {
  if (!c || typeof c !== 'object' || Array.isArray(c)) {
    throw new BadRequestException({ error: 'Datos inválidos' });
  }
  return c as Record<string, unknown>;
};

export function tipoNovedad(v: unknown): TipoNovedad {
  if (!TIPOS_NOVEDAD.includes(v as TipoNovedad)) {
    throw new BadRequestException({ error: 'Tipo inválido' });
  }
  return v as TipoNovedad;
}

/**
 * Novedades de nómina: incapacidades, licencias e inasistencias (reemplaza InasistenciasApi de
 * custom/nomina/class/api_inasistencias.class.php y, de api_nomina.class.php, inability-delete,
 * license-delete, absense-delete, licenses-list, licences-without-salary, inability-list,
 * absenses-list y absenses-dates). Los permisos los exige el controlador (nomina.empleados.read
 * para consultar, nomina.empleados.write para registrar, editar y borrar: los del menú).
 *
 * Al guardar, editar o borrar, en una sola transacción: la novedad, los días y el auxilio de
 * transporte que descuenta a las liquidaciones de nómina en borrador, los días de Turnos que pinta
 * y, con una licencia, las vacaciones que suspende.
 *
 * Corrige Dolibarr:
 *  - No pedía permisos y aceptaba empleados de otra empresa.
 *  - Las validaciones (nómina liquidada, cruces) se hacían fuera de la transacción: dos
 *    registros a la vez podían cruzarse. Aquí se bloquea el empleado mientras se guarda.
 *  - Una novedad nueva no pintaba sus días en Turnos hasta reabrir el período (solo al editarla).
 *  - El ajuste de días y auxilio tocaba también liquidaciones eliminadas (status 3); solo toca
 *    las de borrador (las validadas ya bloquean la novedad).
 *  - El auxilio se calculaba con float; aquí con decimales exactos (redondeo a 2 al final).
 *  - El auxilio y el tope de 2 SMMLV del ajuste eran los de la última fila de
 *    c_salario_minimo_legal_vigente (2025 si estaba vacía); ahora los del año de la liquidación.
 *  - Los borrados viejos (inability/license/absense-delete) no revisaban si la nómina ya estaba
 *    liquidada y cada uno devolvía los días distinto (absense-delete solo si estaba suspendida):
 *    ahora todos usan el mismo borrado de delete-novedad.
 *  - Nombres de soporte con '/' o '..' movían o borraban archivos fuera de la carpeta.
 *  - Editar sin mandar soporte dejaba ["Sin archivo"]; ahora conserva los soportes.
 *  - Una incapacidad con regreso antes del inicio, o con 0 días, se guardaba.
 *  - absenses-list concatenaba un "where" del cliente al SQL (inyección): se quitó.
 *  - El enlace de los soportes del listado apuntaba a users/<id>/<archivo> (sin inability/).
 */
@Injectable()
export class NovedadesService {
  constructor(
    private readonly repo: NovedadesRepositorio,
    private readonly turnos: TurnosService,
    private readonly soportes: SoportesNovedadService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
    private readonly parametros: ParametrosNominaService,
  ) {}

  /** Regla de día laborable del empleado desde una fecha (con su turno si es rotativo). */
  private async regla(ej: LegacyEjecutor, idUsuario: number, desde: string, festivos: Festivos) {
    if (idUsuario <= 0) return reglaDiaLaborable(null, festivos);
    const jornada = await this.repo.jornada(ej, idUsuario);
    const turnos =
      jornada?.esRotativo === true
        ? await this.repo.turnosLaborables(ej, idUsuario, desde, masDias(desde, 400))
        : new Map<string, boolean>();
    return reglaDiaLaborable(jornada, festivos, turnos);
  }

  /** Regreso de una licencia o inasistencia con la jornada del empleado (calculateReturnDate). */
  private async regreso(
    ej: LegacyEjecutor,
    tipo: TipoNovedad,
    idUsuario: number,
    f: { inicio: string; dias: number; remunerada: boolean; regreso: string | null },
    festivos: Festivos,
  ): Promise<string> {
    if (tipo === 'incapacitar') return f.regreso ?? f.inicio;
    const excluir = tipo === 'licencia' || f.remunerada;
    return fechaRegreso(
      f.inicio,
      f.dias,
      excluir,
      await this.regla(ej, idUsuario, f.inicio, festivos),
    );
  }

  /** fecha-regreso: la fecha de regreso que mostrará el formulario, con la regla con que se guarda. */
  async fechaRegreso(
    actor: UsuarioAutenticado,
    q: { usuario_id?: unknown; fecha_inicio?: unknown; dias?: unknown; excluir?: unknown },
  ): Promise<{ status: 1; fecha_regreso: string }> {
    if (!esFecha(q.fecha_inicio)) throw new BadRequestException({ error: 'Fecha inválida' });
    const dias = Math.trunc(Number(q.dias ?? 0)) || 0;
    if (dias > MAX_DIAS) throw new BadRequestException({ error: 'Demasiados días.' });
    const idUsuario = Math.trunc(Number(q.usuario_id ?? 0)) || 0;
    const ej = this.repo.ejecutorLectura();
    if (idUsuario > 0 && !(await this.repo.usuario(ej, idUsuario, actor.entity))) {
      throw new NotFoundException({ error: 'Usuario no encontrado' });
    }
    const excluir =
      q.excluir === true || q.excluir === '1' || q.excluir === 'true' || q.excluir === 1;
    const festivos = await this.repo.festivos(ej);
    const regla = await this.regla(ej, idUsuario, q.fecha_inicio, festivos);
    return { status: 1, fecha_regreso: fechaRegreso(q.fecha_inicio, dias, excluir, regla) };
  }

  /** Descuenta (−1) o devuelve (+1) lo que la novedad quita a las liquidaciones en borrador. */
  private async ajustarNomina(
    tx: LegacyEjecutor,
    tipo: TipoNovedad,
    n: { idUsuario: number; inicio: string; regreso: string; dias: number; remunerada: boolean },
    signo: 1 | -1,
    festivos: Festivos,
  ): Promise<void> {
    const liquidaciones = await this.repo.liquidacionesAjustables(
      tx,
      n.idUsuario,
      n.inicio,
      n.regreso,
    );
    if (liquidaciones.length === 0) return;
    // Corrige Dolibarr: el auxilio y el tope de 2 SMMLV eran los de la última fila de
    // c_salario_minimo_legal_vigente (o los de 2025 si estaba vacía), no los del año de cada
    // liquidación. Ahora, la regla común de la nómina: el año del período y, si no está cargado,
    // las constantes; la tabla vieja solo si tampoco hay constantes.
    const porAnio = new Map<number, typeof liquidaciones>();
    for (const l of liquidaciones) {
      const anio = Number(l.periodo.inicio.slice(0, 4));
      porAnio.set(anio, [...(porAnio.get(anio) ?? []), l]);
    }
    const ajustes: AjusteLiquidacion[] = [];
    for (const [anio, delAnio] of porAnio) {
      const v = await this.parametros.valoresAnio(anio, tx);
      const valores = v
        ? { smmlv: v.smmlv.toString(), auxilioTransporte: v.auxilio.toString() }
        : await this.repo.valoresVigentes(tx);
      ajustes.push(
        ...ajustesLiquidaciones(
          delAnio,
          { tipo, inicio: n.inicio, regreso: n.regreso, dias: n.dias, remunerada: n.remunerada },
          signo,
          valores,
          festivos,
        ),
      );
    }
    for (const a of ajustes) await this.repo.ajustarLiquidacion(tx, a);
  }

  /**
   * Una licencia dentro de unas vacaciones las suspende: los días laborables que cubre se corren
   * al final (_correrVacacionesPorLicencia). Devuelve los avisos para el usuario.
   */
  private async correrVacaciones(
    tx: LegacyEjecutor,
    idUsuario: number,
    inicio: string,
    regreso: string,
    actor: number,
    festivos: Festivos,
  ): Promise<string[]> {
    const vacaciones = await this.repo.vacacionesCruzadas(
      tx,
      idUsuario,
      inicio,
      masDias(regreso, -1),
    );
    const avisos: string[] = [];
    for (const v of vacaciones) {
      const regla = await this.regla(
        tx,
        idUsuario,
        v.inicio < inicio ? v.inicio : inicio,
        festivos,
      );
      const r = correrVacaciones(v, inicio, regreso, regla);
      if (!r) continue;
      await this.repo.moverFinVacacion(tx, v.id, r.fin);
      await this.turnos.sincronizarNovedad(tx, 'fk_vacacion', v.id, actor);
      avisos.push(
        `Las vacaciones ${refVacacion(v.id)} quedan suspendidas durante la licencia: ${r.dias} día(s) hábil(es) se corren y ahora terminan el ${fechaCorta(r.fin)}.`,
      );
    }
    return avisos;
  }

  /** Ejecuta la escritura y mueve los soportes al final; si algo falla los devuelve a temp/. */
  private async conSoportes<T>(
    mover: Movimiento[],
    fn: (tx: LegacyEjecutor) => Promise<T>,
  ): Promise<T> {
    let movidos = false;
    try {
      return await this.transacciones.ejecutar(async (tx) => {
        const r = await fn(tx);
        await this.soportes.mover(mover);
        movidos = true;
        return r;
      });
    } catch (e) {
      if (movidos) await this.soportes.deshacer(mover);
      throw e;
    }
  }

  private datos(
    idUsuario: number,
    f: ReturnType<typeof leerFormulario>,
    regreso: string,
    soporte: string | undefined,
  ): DatosNovedad {
    return {
      idUsuario,
      inicio: f.inicio,
      regreso,
      dias: f.dias,
      soporte,
      origen: f.origen,
      pagoCompleto: f.pagoCompleto,
      tipoLicencia: f.tipoLicencia,
      concepto: f.concepto,
      remunerada: f.remunerada,
      suspendida: f.suspendida,
    };
  }

  /** save-novedad: registra una incapacidad, licencia o inasistencia. */
  async guardar(actor: UsuarioAutenticado, cuerpo: unknown): Promise<ResultadoNovedad> {
    const c = objeto(cuerpo);
    const tipo = tipoNovedad(c.tipo);
    const idUsuario = Number(c.usuario_id);
    if (!Number.isInteger(idUsuario) || idUsuario <= 0) {
      throw new BadRequestException({ error: 'Empleado inválido.' });
    }
    const f = leerFormulario(c, tipo);
    const { guardados, mover } = await this.soportes.preparar(idUsuario, f.soportes);
    const ahora = formatearFechaHora(this.reloj.ahora());

    return this.conSoportes(mover, async (tx) => {
      const usuario = await this.repo.usuario(tx, idUsuario, actor.entity, true);
      if (!usuario) throw new NotFoundException({ error: 'Usuario no encontrado' });
      if (tipo === 'licencia' && !(await this.repo.existeTipoLicencia(tx, f.tipoLicencia))) {
        throw new BadRequestException({ error: 'Tipo de licencia inválido.' });
      }
      const festivos = await this.repo.festivos(tx);
      const regreso = await this.regreso(tx, tipo, idUsuario, f, festivos);
      if (seSolapa(await this.repo.periodosLiquidados(tx, idUsuario), f.inicio, regreso)) {
        throw new ConflictException({
          error: 'No se puede registrar: este período ya tiene una nómina liquidada.',
        });
      }
      const cruce = await this.repo.cruce(tx, idUsuario, f.inicio, regreso, null);
      if (cruce) {
        throw new ConflictException({
          error: `El usuario ya tiene una ${cruce} registrada en este rango de fechas.`,
        });
      }
      if (usuario.fechaIngreso && f.inicio < usuario.fechaIngreso) {
        throw new BadRequestException({
          error: 'No se puede registrar la novedad antes de la fecha de ingreso del usuario.',
        });
      }
      const soporte = JSON.stringify(guardados.length > 0 ? guardados : ['Sin archivo']);
      const id = await this.repo.insertar(
        tx,
        tipo,
        this.datos(idUsuario, f, regreso, soporte),
        actor.id,
        ahora,
      );
      const avisos =
        tipo === 'licencia'
          ? await this.correrVacaciones(tx, idUsuario, f.inicio, regreso, actor.id, festivos)
          : [];
      await this.turnos.sincronizarNovedad(tx, CONFIG_NOVEDAD[tipo].columnaTurno, id, actor.id);
      await this.ajustarNomina(
        tx,
        tipo,
        { idUsuario, inicio: f.inicio, regreso, dias: f.dias, remunerada: f.remunerada },
        -1,
        festivos,
      );
      return {
        status: 200 as const,
        message: `Novedad guardada y nómina actualizada.${avisos.length ? ` ${avisos.join(' ')}` : ''}`,
        id,
      };
    });
  }

  /** update-novedad: cambia una novedad que no esté en una nómina liquidada. */
  async actualizar(
    actor: UsuarioAutenticado,
    tipoBruto: unknown,
    id: number,
    cuerpo: unknown,
  ): Promise<ResultadoNovedad> {
    const tipo = tipoNovedad(tipoBruto);
    const c = objeto(cuerpo);
    const f = leerFormulario(c, tipo);
    const previa = await this.repo.novedad(this.repo.ejecutorLectura(), tipo, id);
    if (!previa) throw new NotFoundException({ error: 'Registro no encontrado' });
    const { guardados, mover } = f.traeSoporte
      ? await this.soportes.preparar(previa.idUsuario, f.soportes)
      : { guardados: [], mover: [] };

    return this.conSoportes(mover, async (tx) => {
      const actual = await this.repo.novedad(tx, tipo, id, true);
      if (!actual) throw new NotFoundException({ error: 'Registro no encontrado' });
      const idUsuario = actual.idUsuario;
      const usuario = await this.repo.usuario(tx, idUsuario, actor.entity, true);
      if (!usuario || idUsuario !== previa.idUsuario) {
        throw new NotFoundException({ error: 'Registro no encontrado' });
      }
      if (tipo === 'licencia' && !(await this.repo.existeTipoLicencia(tx, f.tipoLicencia))) {
        throw new BadRequestException({ error: 'Tipo de licencia inválido.' });
      }
      const liquidados = await this.repo.periodosLiquidados(tx, idUsuario);
      if (seSolapa(liquidados, actual.inicio, actual.regreso)) {
        throw new ConflictException({
          error: 'No se puede editar: este período ya tiene una nómina liquidada.',
        });
      }
      const festivos = await this.repo.festivos(tx);
      const regreso = await this.regreso(tx, tipo, idUsuario, f, festivos);
      if (seSolapa(liquidados, f.inicio, regreso)) {
        throw new ConflictException({
          error: 'No se puede mover la novedad a un período que ya tiene una nómina liquidada.',
        });
      }
      if (usuario.fechaIngreso && f.inicio < usuario.fechaIngreso) {
        throw new BadRequestException({
          error: 'No se puede mover la novedad antes de la fecha de ingreso del usuario.',
        });
      }
      const cruce = await this.repo.cruce(tx, idUsuario, f.inicio, regreso, { tipo, id });
      if (cruce) {
        throw new ConflictException({
          error: `El usuario ya tiene una ${cruce} registrada en este rango de fechas.`,
        });
      }
      // Se devuelve lo que descontaba con sus valores anteriores y se descuenta con los nuevos
      await this.ajustarNomina(tx, tipo, actual, 1, festivos);
      const soporte = f.traeSoporte
        ? JSON.stringify(guardados.length > 0 ? guardados : ['Sin archivo'])
        : undefined;
      await this.repo.actualizar(tx, tipo, id, this.datos(idUsuario, f, regreso, soporte));
      await this.turnos.sincronizarNovedad(tx, CONFIG_NOVEDAD[tipo].columnaTurno, id, actor.id);
      await this.ajustarNomina(
        tx,
        tipo,
        { idUsuario, inicio: f.inicio, regreso, dias: f.dias, remunerada: f.remunerada },
        -1,
        festivos,
      );
      return { status: 200 as const, message: 'Novedad actualizada y nómina ajustada.' };
    });
  }

  /**
   * delete-novedad (y los viejos inability-delete, license-delete, absense-delete): borra una
   * novedad que no esté en una nómina liquidada, devuelve sus días a las liquidaciones en borrador
   * y libera sus días de Turnos. Los soportes se borran después de confirmar.
   */
  async eliminar(
    actor: UsuarioAutenticado,
    tipoBruto: unknown,
    id: number,
  ): Promise<ResultadoNovedad> {
    const tipo = tipoNovedad(tipoBruto);
    const borrada = await this.transacciones.ejecutar(async (tx) => {
      const n = await this.repo.novedad(tx, tipo, id, true);
      if (!n || !(await this.repo.usuario(tx, n.idUsuario, actor.entity, true))) {
        throw new NotFoundException({ error: 'Registro no encontrado' });
      }
      if (seSolapa(await this.repo.periodosLiquidados(tx, n.idUsuario), n.inicio, n.regreso)) {
        throw new ConflictException({
          error: 'No se puede eliminar: este período ya tiene una nómina liquidada.',
        });
      }
      const festivos = await this.repo.festivos(tx);
      await this.repo.eliminar(tx, tipo, id);
      await this.turnos.liberarNovedad(tx, CONFIG_NOVEDAD[tipo].columnaTurno, id, actor.id);
      await this.ajustarNomina(tx, tipo, n, 1, festivos);
      return n;
    });
    await this.soportes.borrar(
      borrada.idUsuario,
      borrada.soportes,
      CONFIG_NOVEDAD[tipo].carpetaVieja,
    );
    return { status: 200, message: 'Novedad eliminada correctamente' };
  }

  // ── Consultas ─────────────────────────────────────────────────────────────────────────────

  private conSoporte<T extends { soporte: string[] }>(idUsuario: number, filas: T[]) {
    return filas.map((f) => ({ ...f, soporte: this.soportes.soportes(idUsuario, f.soporte) }));
  }

  /** usuarios: grilla de empleados con sus novedades (bloqueada: cae en una nómina liquidada). */
  async usuarios(
    actor: UsuarioAutenticado,
    consulta: unknown,
  ): Promise<{ rowData: EmpleadoNovedades[]; count: number }> {
    const c = validarConsulta(CAMPOS_USUARIOS, consulta);
    const { filas, total } = await this.repo.usuarios(c, actor.entity);
    const novedades = await this.repo.novedadesDe(filas.map((f) => f.rowid));
    const rowData: EmpleadoNovedades[] = [];
    for (const u of filas) {
      const n = novedades.get(u.rowid);
      const liq = n?.liquidados ?? [];
      const bloq = (i: string | null, f: string | null) => (i && f && seSolapa(liq, i, f) ? 1 : 0);
      rowData.push({
        ...u,
        fullname: `${u.firstname} ${u.lastname}`,
        photo_name: await this.soportes.foto(u.rowid),
        incapacidades: this.conSoporte(u.rowid, n?.incapacidades ?? []).map((x) => ({
          ...x,
          bloqueada: bloq(x.fechaInicio, x.fechaFin),
        })),
        licencias: this.conSoporte(u.rowid, n?.licencias ?? []).map((x) => ({
          ...x,
          bloqueada: bloq(x.fecha_ida, x.fecha_vuelta),
        })),
        inasistencias: this.conSoporte(u.rowid, n?.inasistencias ?? []).map((x) => ({
          ...x,
          bloqueada: bloq(x.fecha_inicio, x.fecha_fin),
        })),
      });
    }
    return { rowData, count: total };
  }

  /** listado: todas las novedades de la empresa (inasistencias_list). */
  async listado(
    actor: UsuarioAutenticado,
    consulta: unknown,
  ): Promise<{
    rowData: Array<Omit<NovedadListadoFila, 'soportes'> & { soportes: SoporteNovedad[] }>;
    count: number;
  }> {
    const c = validarConsulta(CAMPOS_LISTADO, consulta);
    const { filas, total } = await this.repo.listado(c, actor.entity);
    return {
      rowData: filas.map((f) => ({
        ...f,
        soportes: this.soportes.soportes(f.fk_user, f.soportes),
      })),
      count: total,
    };
  }

  private async exigirEmpleado(actor: UsuarioAutenticado, idUsuario: number): Promise<void> {
    if (!(await this.repo.usuario(this.repo.ejecutorLectura(), idUsuario, actor.entity))) {
      throw new NotFoundException({ error: 'Usuario no encontrado' });
    }
  }

  /** Tipos de licencia y las licencias del empleado (licencias, licenses-list con todas). */
  async licencias(actor: UsuarioAutenticado, idUsuario: number, todas: boolean) {
    await this.exigirEmpleado(actor, idUsuario);
    const tipos = await this.repo.tiposLicencia(todas);
    return {
      licencias: todas ? tipos : tipos.map(({ rowid, label, code }) => ({ rowid, label, code })),
      existencias: await this.repo.licenciasDe(idUsuario, actor.entity),
    };
  }

  /** inability-list */
  async incapacidades(actor: UsuarioAutenticado, idUsuario: number) {
    await this.exigirEmpleado(actor, idUsuario);
    return { incapacidades: await this.repo.incapacidadesDe(idUsuario, actor.entity) };
  }

  /** absenses-list */
  async inasistencias(actor: UsuarioAutenticado, idUsuario: number) {
    await this.exigirEmpleado(actor, idUsuario);
    return { existencias: await this.repo.inasistenciasDe(idUsuario, actor.entity) };
  }

  private periodo(inicio: unknown, fin: unknown): { inicio: string; fin: string } {
    const i = normalizarFecha(inicio);
    const f = normalizarFecha(fin);
    if (!i || !f || f < i) throw new BadRequestException({ error: 'Período inválido.' });
    return { inicio: i, fin: f };
  }

  /** absenses-dates: días de inasistencia e incapacidad por empleado en el período. */
  async ausenciasPeriodo(
    actor: UsuarioAutenticado,
    inicio: unknown,
    fin: unknown,
  ): Promise<Record<number, AusenciasEmpleado>> {
    // Sin fechas elegidas todavía la pantalla manda "0" (el PHP no devolvía nada)
    if (inicio === '0' || fin === '0') return {};
    const p = this.periodo(inicio, fin);
    const [ina, inc, festivos] = await Promise.all([
      this.repo.inasistenciasEnRango(p.inicio, p.fin, actor.entity),
      this.repo.incapacidadesEnRango(p.inicio, p.fin, actor.entity),
      this.repo.festivos(this.repo.ejecutorLectura()),
    ]);
    return ausenciasEnPeriodo(p, ina, inc, festivos);
  }

  /** licences-without-salary: días de licencia por empleado en el período. */
  async licenciasPeriodo(
    actor: UsuarioAutenticado,
    inicio: unknown,
    fin: unknown,
    idUsuario: unknown,
  ): Promise<Record<number, LicenciasEmpleado>> {
    const p = this.periodo(inicio, fin);
    const id = Math.trunc(Number(idUsuario ?? 0)) || 0;
    return licenciasEnPeriodo(
      p,
      await this.repo.licenciasEnRango(p.inicio, p.fin, id || null, actor.entity),
    );
  }
}
