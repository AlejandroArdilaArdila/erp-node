import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado, validarConsulta } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal, formatearFecha, formatearFechaHora, Reloj } from '@erp/shared';
import { ParametrosNominaService } from '../comun/parametros-nomina.service.js';
import { SoportesNovedadService } from '../novedades/soportes-novedad.js';
import { aPesos } from '../prestaciones/index.js';
import { type CalculoCesantias, calcularCesantias, refCesantia } from './cesantias.js';
import {
  CAMPOS_EMPLEADOS,
  CAMPOS_HISTORIAL,
  CAMPOS_PENDIENTES,
  type CesantiaRegistrada,
  CesantiasRepositorio,
  type EmpleadoGrilla,
} from './cesantias.repositorio.js';

type Objeto = Record<string, unknown>;

/** Fila de la grilla "Crear" (mismas llaves que listCesantiasUsuarios; dinero como texto). */
export interface FilaCesantias {
  u_rowid: number;
  fullname: string;
  u_gender: string | null;
  photo_name: string;
  /** Base de cesantías (la grilla la llama u_salary y la deja editar). */
  u_salary: string;
  base: string;
  ue_fechaingreso: string;
  /** Fecha de corte AAAA-MM-DD (el PHP la llamaba actualYear). */
  actualYear: string;
  notlivefar: number;
  ncss_descripcion: string | null;
  fk_fondo_cesantias: number;
  diasTrabajados: number;
  totalCesantias: string;
  totalCesantiasInteres: string;
  // Nuevos: de dónde salió el cálculo (auditoría y pantalla).
  fechaInicio: string;
  dias360: number;
  diasNoComputables: number;
  diasLiquidados: number;
  auxilio: string;
  origenBase: CalculoCesantias['origenBase'];
  proyectado: boolean;
}

/** Fila del historial (Historial). */
export interface FilaHistorialCesantias {
  ces_rowid: number;
  ces_ref: string;
  u_rowid: number;
  fullname: string;
  u_salary: string;
  ue_fechaingreso: string | null;
  c_fecha: string | null;
  notlivefar: number | null;
  ncss_descripcion: string | null;
  fk_fondo_cesantias: number;
  photo_name: string;
  u_gender: string | null;
  diasTrabajados: number;
  c_interes_cesantias: string;
  c_valor_cesantias: string;
  fk_egreso: number;
  egreso_estado: number | null;
  ref_egreso: string | null;
}

/** Fila de pendientes de egreso (cesantiasPendientesEgreso). */
export interface FilaPendienteEgreso {
  ces_rowid: number;
  ces_ref: string;
  fk_user: number;
  fullname: string;
  fecha_corte: string | null;
  anio: number;
  dias_trabajados: number;
  base_cesantias: string;
  valor_cesantias: string;
  interes_cesantias: string;
  fk_egreso: number;
  photo_name: string;
  gender: string | null;
  ncss_descripcion: string | null;
  fk_fondo_cesantias: number;
}

const BASE = /^\d{1,12}(\.\d{1,2})?$/;

/** Año de la consulta (year): obligatorio, entre 2000 y 2100. */
function anioDe(v: unknown): number {
  const n = typeof v === 'string' && /^\d{4}$/.test(v.trim()) ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 2000 || n > 2100)
    throw new BadRequestException({ error: 'Indique el año (year) entre 2000 y 2100.' });
  return n;
}

/** Entero positivo opcional (idUser de la grilla). */
function idOpcional(v: unknown, campo: string): number | null {
  if (v === undefined || v === null || v === '' || v === 0) return null;
  const n = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isInteger(n) || n <= 0)
    throw new BadRequestException({ error: `${campo} inválido.` });
  return n;
}

/** Base de cesantías corregida a mano: pesos con hasta 2 decimales, mayor que 0. */
function baseManual(v: unknown, quien: string): Decimal | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  const s =
    typeof v === 'number' && Number.isFinite(v) ? String(v) : typeof v === 'string' ? v.trim() : '';
  if (!BASE.test(s) || !Decimal.desdeTexto(s).mayorQue(Decimal.CERO))
    throw new BadRequestException({ error: `Base de cesantías inválida para ${quien}.` });
  return Decimal.desdeTexto(s);
}

/** Separa los datos propios del cuerpo de la consulta de la grilla. */
function partir(cuerpo: unknown, propios: readonly string[]): [Objeto, Objeto] {
  const o =
    cuerpo && typeof cuerpo === 'object' && !Array.isArray(cuerpo) ? (cuerpo as Objeto) : {};
  const mios: Objeto = {};
  const grilla: Objeto = {};
  for (const [k, v] of Object.entries(o)) (propios.includes(k) ? mios : grilla)[k] = v;
  return [mios, grilla];
}

/**
 * Cesantías e intereses de cesantías (reemplaza api_cesantias.class.php): grilla de empleados por
 * liquidar del año, registrar el lote, historial, pendientes de egreso y eliminar. Las fórmulas
 * vienen de `nomina/prestaciones` (calcularCesantias); aquí solo se leen los datos y se guardan.
 *
 * Corrige Dolibarr:
 *  - Las rutas no pedían permiso y todo el SQL se armaba con datos del cliente (filtros y orden de
 *    la grilla, idUser, year).
 *  - El año por omisión salía de la fecha de HOY (enero a marzo, el anterior) y el corte del año en
 *    curso era hoy: ahora el año es obligatorio y el corte es el 31 de diciembre.
 *  - guardar confiaba en los valores calculados en el navegador (días, cesantías e intereses) y en
 *    `userCreate` del cuerpo: ahora el servidor recalcula con la librería (solo la base se puede
 *    corregir a mano, la única columna editable) y el autor es el usuario de la sesión.
 *  - Se podían registrar cesantías de un año que no ha terminado (proyección): ahora 409.
 *  - Los días salían de la suma de días liquidados en nómina, o del calendario restando solo las
 *    inasistencias que empezaban DESPUÉS del inicio y sin recortar: ahora días 360 menos todas las
 *    novedades no computables recortadas al año (misma regla de primas).
 *  - La base promediaba el devengado CON el auxilio de transporte, la prima y las vacaciones pagadas
 *    en nómina: ahora el promedio va sin ellos y el auxilio del año se suma aparte.
 *  - El duplicado (empleado y año) se revisaba fuera de bloqueo: ahora el empleado queda bloqueado.
 *  - eliminar no revisaba permisos, borraba sin bloquear y respondía `status: 0` en los errores.
 *  - El historial contaba filas de otros grupos (el conteo no filtraba el grupo de nómina).
 */
@Injectable()
export class CesantiasService {
  constructor(
    private readonly repo: CesantiasRepositorio,
    private readonly parametros: ParametrosNominaService,
    private readonly soportes: SoportesNovedadService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private hoy(): string {
    return formatearFecha(this.reloj.ahora());
  }

  private async valores(anio: number) {
    const v = await this.parametros.valoresAnio(anio);
    if (!v)
      throw new ConflictException({
        error: `No hay salario mínimo ni auxilio de transporte configurados para ${anio} (Valores anuales de nómina).`,
      });
    return v;
  }

  private fila(e: EmpleadoGrilla, c: CalculoCesantias, foto: string): FilaCesantias {
    const base = c.base.toString();
    return {
      u_rowid: e.idUsuario,
      fullname: e.nombre,
      u_gender: e.genero,
      photo_name: foto,
      u_salary: base,
      base,
      ue_fechaingreso: e.ingreso,
      actualYear: c.corte,
      notlivefar: e.viveCerca ? 1 : 0,
      ncss_descripcion: e.fondo,
      fk_fondo_cesantias: e.idFondo,
      diasTrabajados: c.dias,
      totalCesantias: c.cesantias.toString(),
      totalCesantiasInteres: c.intereses.toString(),
      fechaInicio: c.inicio,
      dias360: c.dias360,
      diasNoComputables: c.noComputables.total,
      diasLiquidados: e.diasLiquidados,
      auxilio: c.auxilio.toString(),
      origenBase: c.origenBase,
      proyectado: c.proyectado,
    };
  }

  /**
   * listCesantiasUsuarios: empleados con cesantías por registrar en el año, ya calculadas. Como el
   * PHP, quien tiene 0 días computables no sale (el conteo sí lo cuenta).
   */
  async porLiquidar(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ rowData: FilaCesantias[]; count: number }> {
    const [p, g] = partir(cuerpo, ['year', 'idUser']);
    const anio = anioDe(p.year);
    const idUsuario = idOpcional(p.idUser, 'idUser');
    const c = validarConsulta(CAMPOS_EMPLEADOS, g);
    const idGrupo = await this.parametros.idGrupoNomina(actor.entity);
    if (idGrupo === null) return { rowData: [], count: 0 };
    const [valores, { filas, total }] = await Promise.all([
      this.valores(anio),
      this.repo.empleadosPorLiquidar(c, anio, idGrupo, actor.entity, idUsuario),
    ]);
    const hoy = this.hoy();
    const rowData: FilaCesantias[] = [];
    for (const e of filas) {
      const calc = calcularCesantias(e, anio, valores, hoy);
      if (calc.dias <= 0) continue;
      rowData.push(this.fila(e, calc, await this.soportes.foto(e.idUsuario)));
    }
    return { rowData, count: total };
  }

  /**
   * Recalcula una fila con la base corregida a mano en la grilla (antes lo hacía el navegador con
   * su propia fórmula, `recalcCesantias` de cesantias.js).
   */
  async calcular(actor: UsuarioAutenticado, cuerpo: unknown): Promise<FilaCesantias> {
    const [p] = partir(cuerpo, ['year', 'idUser', 'base']);
    const anio = anioDe(p.year);
    const idUsuario = idOpcional(p.idUser, 'idUser');
    if (!idUsuario) throw new BadRequestException({ error: 'Indique el empleado (idUser).' });
    const base = baseManual(p.base, `el empleado ${idUsuario}`);
    const idGrupo = await this.parametros.idGrupoNomina(actor.entity);
    if (idGrupo === null) throw new NotFoundException({ error: 'No hay grupo de nómina.' });
    const consulta = validarConsulta(CAMPOS_EMPLEADOS, { cantidad: 1 });
    const [valores, { filas }] = await Promise.all([
      this.valores(anio),
      this.repo.empleadosPorLiquidar(consulta, anio, idGrupo, actor.entity, idUsuario),
    ]);
    const e = filas[0];
    if (!e)
      throw new NotFoundException({
        error: `El empleado ${idUsuario} no tiene cesantías por registrar en ${anio}.`,
      });
    return this.fila(
      e,
      calcularCesantias(e, anio, valores, this.hoy(), base),
      await this.soportes.foto(e.idUsuario),
    );
  }

  /**
   * guardar: registra las cesantías del año de los empleados del lote, en una transacción (si uno
   * falla no se registra ninguno, como el PHP). Cesantías en 0 se omiten (como el PHP).
   */
  async guardar(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ status: 200; message: string; rows: number; omitidos: number[] }> {
    const [p] = partir(cuerpo, ['year', 'aData']);
    const anio = anioDe(p.year);
    const lote = p.aData;
    if (!Array.isArray(lote) || lote.length === 0 || lote.length > 500)
      throw new BadRequestException({ error: 'Envíe entre 1 y 500 empleados en aData.' });
    const items = lote.map((r, i) => {
      const o = r && typeof r === 'object' ? (r as Objeto) : {};
      const id = idOpcional(o.idUser, `idUser de la fila ${i + 1}`);
      if (!id) throw new BadRequestException({ error: `Falta idUser en la fila ${i + 1}.` });
      return { id, base: baseManual(o.base, `el empleado ${id}`) };
    });
    if (new Set(items.map((x) => x.id)).size !== items.length)
      throw new BadRequestException({ error: 'Hay empleados repetidos en el lote.' });
    const hoy = this.hoy();
    const corte = `${anio}-12-31`;
    if (corte > hoy)
      throw new ConflictException({
        error: `El año ${anio} todavía no termina: las cesantías se registran con corte al 31 de diciembre.`,
      });
    const [valores, idGrupo] = await Promise.all([
      this.valores(anio),
      this.parametros.idGrupoNomina(actor.entity),
    ]);
    if (idGrupo === null) throw new NotFoundException({ error: 'No hay grupo de nómina.' });
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      let rows = 0;
      const omitidos: number[] = [];
      for (const it of items) {
        const e = await this.repo.empleadoParaRegistrar(tx, it.id, anio, idGrupo, actor.entity);
        if (!e)
          throw new NotFoundException({
            error: `El empleado ${it.id} no está activo en nómina o no tiene cesantías.`,
          });
        if (await this.repo.yaRegistrada(tx, it.id, anio))
          throw new ConflictException({
            error: `El empleado ID ${it.id} ya tiene cesantías registradas para el año ${anio}.`,
          });
        const c = calcularCesantias(e, anio, valores, hoy, it.base);
        if (!c.cesantias.mayorQue(Decimal.CERO)) {
          omitidos.push(it.id);
          continue;
        }
        await this.repo.registrar(tx, {
          idUsuario: it.id,
          idAutor: actor.id,
          ahora,
          fecha: corte,
          dias: c.dias,
          // base_cesantias es INT en la base: se guarda en pesos
          base: aPesos(c.base).toString(),
          valor: c.cesantias.toString(),
          intereses: c.intereses.toString(),
        });
        rows++;
      }
      return {
        status: 200 as const,
        message: 'Cesantías registradas correctamente',
        rows,
        omitidos,
      };
    });
  }

  private async conFoto<T>(
    filas: CesantiaRegistrada[],
    map: (f: CesantiaRegistrada, foto: string) => T,
  ) {
    const out: T[] = [];
    for (const f of filas) out.push(map(f, await this.soportes.foto(f.idUsuario)));
    return out;
  }

  /** Historial: cesantías registradas del año. */
  async historial(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ rowData: FilaHistorialCesantias[]; count: number }> {
    const [p, g] = partir(cuerpo, ['year', 'idUser']);
    const anio = anioDe(p.year);
    const idUsuario = idOpcional(p.idUser, 'idUser');
    const c = validarConsulta(CAMPOS_HISTORIAL, g);
    const idGrupo = await this.parametros.idGrupoNomina(actor.entity);
    if (idGrupo === null) return { rowData: [], count: 0 };
    const conEgreso = await this.repo.conEgreso();
    const { filas, total } = await this.repo.historial(
      c,
      anio,
      idGrupo,
      actor.entity,
      idUsuario,
      conEgreso,
    );
    const rowData = await this.conFoto(filas, (f, foto) => ({
      ces_rowid: f.id,
      ces_ref: refCesantia(f.id),
      u_rowid: f.idUsuario,
      fullname: f.nombre,
      u_salary: f.base,
      ue_fechaingreso: f.ingreso,
      c_fecha: f.fecha,
      notlivefar: f.viveCerca,
      ncss_descripcion: f.fondo,
      fk_fondo_cesantias: f.idFondo,
      photo_name: foto,
      u_gender: f.genero,
      diasTrabajados: f.dias,
      c_interes_cesantias: f.intereses,
      c_valor_cesantias: f.valor,
      fk_egreso: f.idEgreso,
      egreso_estado: f.estadoEgreso,
      ref_egreso: f.refEgreso,
    }));
    return { rowData, count: total };
  }

  /**
   * Cesantías registradas sin egreso validado (pestaña de pago). Corrige Dolibarr: `count` era el
   * número de filas de la página, no el total.
   */
  async pendientesEgreso(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ rowData: FilaPendienteEgreso[]; count: number }> {
    const c = validarConsulta(CAMPOS_PENDIENTES, cuerpo ?? {});
    const conEgreso = await this.repo.conEgreso();
    const { filas, total } = await this.repo.pendientesEgreso(c, actor.entity, conEgreso);
    const rowData = await this.conFoto(filas, (f, foto) => ({
      ces_rowid: f.id,
      ces_ref: refCesantia(f.id),
      fk_user: f.idUsuario,
      fullname: f.nombre,
      fecha_corte: f.fecha,
      anio: f.anio,
      dias_trabajados: f.dias,
      base_cesantias: f.base,
      valor_cesantias: f.valor,
      interes_cesantias: f.intereses,
      fk_egreso: f.idEgreso,
      photo_name: foto,
      gender: f.genero,
      ncss_descripcion: f.fondo,
      fk_fondo_cesantias: f.idFondo,
    }));
    return { rowData, count: total };
  }

  /** eliminar: las cesantías del empleado en el año, si ninguna tiene egreso validado. */
  async eliminar(
    actor: UsuarioAutenticado,
    idUsuario: number,
    anio: number,
  ): Promise<{ status: 1; msg: string }> {
    anioDe(anio);
    const conEgreso = await this.repo.conEgreso();
    return this.transacciones.ejecutar(async (tx) => {
      const r = await this.repo.paraEliminar(tx, idUsuario, anio, conEgreso);
      if (r.ids.length === 0)
        throw new NotFoundException({
          error: `El empleado ${idUsuario} no tiene cesantías registradas en ${anio}.`,
        });
      if (r.conEgresoValidado)
        throw new ConflictException({
          error:
            'No se puede eliminar: el registro tiene un egreso contable validado. Anule el egreso primero.',
        });
      await this.repo.eliminar(tx, r.ids);
      return { status: 1 as const, msg: 'Registro eliminado correctamente' };
    });
  }

  /**
   * Intereses de cesantías registrados del año por empleado (getInteresesCesantias): la nómina de
   * enero los paga. Pesos como texto.
   */
  async interesesRegistrados(anio: number): Promise<Record<number, string>> {
    anioDe(anio);
    const out: Record<number, string> = {};
    for (const [id, v] of await this.repo.interesesRegistrados(anio)) out[id] = v.toString();
    return out;
  }
}
