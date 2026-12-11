import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import type { NovedadNoComputable } from '../prestaciones/dias.js';
import { Festivos } from './calendario.js';
import { masDias } from './fechas.js';
import type { JornadaEmpleado } from './jornada-laboral.js';
import type { NovedadesPeriodo } from './novedades-dia.js';
import { diaSql, listaIds, listaTextos } from './sql.js';
import { entero, enteroONulo, texto } from './valores.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;

/** Códigos de Turnos que pinta una novedad (NominaTurnos::CODIGOS_NOVEDAD). */
export const CODIGOS_NOVEDAD = ['V', 'I', 'L', 'X'] as const;

/** Código de la licencia no remunerada en llx_c_licencias (el rowid varía por instalación). */
export const CODIGO_LICENCIA_NO_REMUNERADA = 1;

/**
 * Consultas que comparten todos los bloques de nómina: festivos, tablas opcionales, jornada de los
 * empleados, turnos laborables, novedades del período y el grupo de nómina. Antes cada bloque
 * (jornada, turnos, novedades, liquidación) tenía su propia copia.
 */
@Injectable()
export class BaseNominaRepositorio {
  /**
   * Tablas opcionales que ya se vieron instaladas. Solo se recuerda lo que existe: una tabla no
   * desaparece, pero un módulo (integrostime, integrosac, gastos y viáticos) sí se puede instalar
   * con el proceso andando.
   */
  private readonly instaladas = new Set<string>();

  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  /** Cuáles de las tablas (sin prefijo) existen en la base: varias son de módulos opcionales. */
  async tablasExistentes(
    nombres: readonly string[],
    ej: LegacyEjecutor = this.db,
  ): Promise<Set<string>> {
    const faltan = nombres.filter((n) => !this.instaladas.has(n));
    if (faltan.length > 0) {
      const r = await this.filas(
        ej,
        sql`SELECT table_name AS nombre FROM information_schema.tables
            WHERE table_schema = DATABASE()
              AND table_name IN (${listaTextos(faltan.map((n) => PREFIJO_LEGADO + n))})`,
      );
      for (const f of r) this.instaladas.add((texto(f.nombre) ?? '').slice(PREFIJO_LEGADO.length));
    }
    return new Set(nombres.filter((n) => this.instaladas.has(n)));
  }

  /** ¿Existe la tabla (sin prefijo)? */
  async tablaExiste(nombre: string, ej: LegacyEjecutor = this.db): Promise<boolean> {
    return (await this.tablasExistentes([nombre], ej)).has(nombre);
  }

  /** ¿Existe la columna? (módulo reinicializado o no). */
  async columnaExiste(
    tabla: string,
    columna: string,
    ej: LegacyEjecutor = this.db,
  ): Promise<boolean> {
    const clave = `${tabla}.${columna}`;
    if (this.instaladas.has(clave)) return true;
    const [f] = await this.filas(
      ej,
      sql`SELECT COUNT(*) AS n FROM information_schema.columns
          WHERE table_schema = DATABASE() AND table_name = ${PREFIJO_LEGADO + tabla}
            AND column_name = ${columna}`,
    );
    const existe = entero(f?.n) > 0;
    if (existe) this.instaladas.add(clave);
    return existe;
  }

  /**
   * Festivos colombianos (llx_festivos_anios: un JSON fecha → nombre por año) de los años pedidos;
   * sin años, todos los guardados.
   */
  async festivos(anios?: readonly number[], ej: LegacyEjecutor = this.db): Promise<Festivos> {
    if (anios && anios.length === 0) return new Festivos();
    const r = await this.filas(
      ej,
      anios
        ? sql`SELECT days FROM ${t('festivos_anios')} WHERE year IN (${listaIds([...new Set(anios)])})`
        : sql`SELECT days FROM ${t('festivos_anios')}`,
    );
    return Festivos.desdeJson(r.map((f) => f.days));
  }

  /** semana_habil, dia_descanso y es_rotativo de cada empleado (llx_user_extrafields). */
  async jornadas(
    ids: readonly number[],
    ej: LegacyEjecutor = this.db,
  ): Promise<Map<number, JornadaEmpleado>> {
    if (ids.length === 0) return new Map();
    const r = await this.filas(
      ej,
      sql`SELECT fk_object, semana_habil, dia_descanso, es_rotativo FROM ${t('user_extrafields')}
          WHERE fk_object IN (${listaIds(ids)})`,
    );
    return new Map(
      r.map((f) => [
        entero(f.fk_object),
        {
          semanaHabil: enteroONulo(f.semana_habil),
          diaDescanso: enteroONulo(f.dia_descanso),
          esRotativo: entero(f.es_rotativo) !== 0,
        },
      ]),
    );
  }

  /**
   * ¿Es laborable el turno de cada empleado y día? (NominaTurnos::getEsLaborableEnRango). Con
   * `ignorarNovedades` no salen los días pintados por una novedad (V/I/L/X): esos se deciden por la
   * jornada. Un día sin asignación no está en el mapa.
   */
  async laborablesTurnos(
    ids: readonly number[],
    inicio: string,
    fin: string,
    ignorarNovedades: boolean,
    ej: LegacyEjecutor = this.db,
  ): Promise<Map<number, Map<string, boolean>>> {
    const out = new Map<number, Map<string, boolean>>();
    if (ids.length === 0) return out;
    const r = await this.filas(
      ej,
      sql`SELECT a.fk_user, ${diaSql(sql`a.fecha`)} AS fecha, tt.es_laborable
          FROM ${t('nomina_turnos_asignacion')} a
          INNER JOIN ${t('nomina_turnos_tipo')} tt ON tt.rowid = a.fk_turno_tipo
          WHERE a.active = 1 AND a.fk_user IN (${listaIds(ids)})
            AND a.fecha BETWEEN ${inicio} AND ${fin}
            ${
              ignorarNovedades
                ? sql`AND a.fk_vacacion IS NULL AND a.fk_incapacidad IS NULL
                      AND a.fk_licencia IS NULL AND a.fk_inasistencia IS NULL
                      AND tt.codigo NOT IN (${listaTextos(CODIGOS_NOVEDAD)})`
                : sql``
            }
          ORDER BY a.rowid`,
    );
    for (const f of r) {
      const id = entero(f.fk_user);
      let m = out.get(id);
      if (!m) out.set(id, (m = new Map<string, boolean>()));
      m.set(texto(f.fecha) ?? '', entero(f.es_laborable) !== 0);
    }
    return out;
  }

  /**
   * Código y nombre del turno asignado por empleado y día ("F - Descanso"), para explicar por qué un
   * domingo o festivo se paga como descanso o dentro de la jornada (getDominicalesEnJornada).
   */
  async nombresTurnos(
    ids: readonly number[],
    inicio: string,
    fin: string,
    ej: LegacyEjecutor = this.db,
  ): Promise<Map<number, Map<string, string>>> {
    const out = new Map<number, Map<string, string>>();
    if (ids.length === 0) return out;
    const r = await this.filas(
      ej,
      sql`SELECT a.fk_user, ${diaSql(sql`a.fecha`)} AS fecha, t.codigo, t.descripcion
          FROM ${t('nomina_turnos_asignacion')} a
          INNER JOIN ${t('nomina_turnos_tipo')} t ON t.rowid = a.fk_turno_tipo
          WHERE a.active = 1 AND a.fk_user IN (${listaIds(ids)})
            AND a.fecha BETWEEN ${inicio.slice(0, 10)} AND ${fin.slice(0, 10)}`,
    );
    for (const f of r) {
      const id = entero(f.fk_user);
      let m = out.get(id);
      if (!m) out.set(id, (m = new Map<string, string>()));
      const desc = texto(f.descripcion);
      m.set(
        texto(f.fecha) ?? '',
        `${texto(f.codigo) ?? ''}${desc !== null && desc !== '' ? ` - ${desc}` : ''}`.trim(),
      );
    }
    return out;
  }

  /** Novedades que tocan el período, por empleado (para el desglose día a día). */
  async novedadesPeriodo(
    ids: readonly number[],
    inicio: string,
    fin: string,
    ej: LegacyEjecutor = this.db,
  ): Promise<NovedadesPeriodo> {
    if (ids.length === 0)
      return { inasistencias: [], incapacidades: [], vacaciones: [], licencias: [] };
    const en = listaIds(ids);
    const [ina, inc, vac, lic] = await Promise.all([
      this.filas(
        ej,
        sql`SELECT fk_user, ${diaSql(sql`fecha_inicio`)} AS ini, ${diaSql(sql`fecha_fin`)} AS fin,
                   remunerado, suspendido
            FROM ${t('inasistencias')}
            WHERE fk_user IN (${en}) AND fecha_inicio <= ${fin} AND fecha_fin >= ${inicio}
            ORDER BY rowid`,
      ),
      this.filas(
        ej,
        sql`SELECT fk_user, ${diaSql(sql`fechaInicio`)} AS ini, ${diaSql(sql`fechaFin`)} AS fin
            FROM ${t('incapacidades')}
            WHERE fk_user IN (${en}) AND fechaInicio <= ${fin} AND fechaFin >= ${inicio}
            ORDER BY rowid`,
      ),
      this.filas(
        ej,
        sql`SELECT fk_user, ${diaSql(sql`inicia_vacaciones`)} AS ini,
                   ${diaSql(sql`vuelve_vacaciones`)} AS fin, vacaciones_trabajadas
            FROM ${t('vacaciones')}
            WHERE fk_user IN (${en}) AND inicia_vacaciones <= ${fin}
              AND vuelve_vacaciones >= ${inicio}
            ORDER BY rowid`,
      ),
      this.filas(
        ej,
        sql`SELECT fk_user, ${diaSql(sql`fecha_ida`)} AS ini, ${diaSql(sql`fecha_vuelta`)} AS fin
            FROM ${t('licencias')}
            WHERE fk_user IN (${en}) AND fecha_ida <= ${fin} AND fecha_vuelta >= ${inicio}
            ORDER BY rowid`,
      ),
    ]);
    const base = (o: Fila) => ({
      idUsuario: entero(o.fk_user),
      inicio: texto(o.ini) ?? '',
      fin: texto(o.fin) ?? '',
    });
    const conFechas = (o: Fila) => texto(o.ini) !== null && texto(o.fin) !== null;
    return {
      inasistencias: ina.filter(conFechas).map((o) => ({
        ...base(o),
        remunerado: entero(o.remunerado) === 1,
        suspendido: entero(o.suspendido) === 1,
      })),
      incapacidades: inc.filter(conFechas).map(base),
      vacaciones: vac
        .filter(conFechas)
        .map((o) => ({ ...base(o), trabajadas: entero(o.vacaciones_trabajadas) === 1 })),
      licencias: lic.filter(conFechas).map(base),
    };
  }

  /**
   * Salario mínimo y auxilio de transporte del año fiscal exacto (llx_c_nomina_configuracion), como
   * texto; null si ese año no está configurado.
   */
  async valoresAnioFiscal(
    anio: number,
    ej: LegacyEjecutor = this.db,
  ): Promise<{ smmlv: string; auxilio: string } | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT CAST(salario_minimo AS CHAR) AS smmlv, CAST(auxilio_transporte AS CHAR) AS aux
          FROM ${t('c_nomina_configuracion')} WHERE anio_fiscal = ${anio} LIMIT 1`,
    );
    const smmlv = texto(f?.smmlv);
    const auxilio = texto(f?.aux);
    return smmlv && auxilio ? { smmlv, auxilio } : null;
  }

  /**
   * Grupo de usuarios de nómina (nomina_getOrCreateGroupId, sin crearlo nunca): el de la constante
   * NOMINA_GROUP_ID si existe en la entidad; si no, el grupo llamado "Nómina" (la colación de la
   * base no distingue mayúsculas ni tildes, así que también encuentra el "NOMINA" de siempre).
   */
  async grupoNomina(
    idConstante: number,
    entidad: number,
    ej: LegacyEjecutor = this.db,
  ): Promise<number | null> {
    if (idConstante > 0) {
      const [f] = await this.filas(
        ej,
        sql`SELECT rowid FROM ${t('usergroup')}
            WHERE rowid = ${idConstante} AND entity = ${entidad} LIMIT 1`,
      );
      if (f) return entero(f.rowid);
    }
    const [f] = await this.filas(
      ej,
      sql`SELECT rowid FROM ${t('usergroup')} WHERE nom = ${'Nómina'} AND entity = ${entidad}
          ORDER BY rowid LIMIT 1`,
    );
    return f ? entero(f.rowid) : null;
  }

  /**
   * Conceptos de deducción que generó Gastos y viáticos (cobro del saldo de un viático en cuotas):
   * el hook comprobarEditabilidadDeduccion de gastosviaticos. Devuelve concepto → ref del viático.
   * Sin el módulo instalado no hay ninguno.
   */
  async deduccionesDeViaticos(
    idsConcepto: readonly number[],
    ej: LegacyEjecutor = this.db,
  ): Promise<Map<number, string>> {
    const ids = [...new Set(idsConcepto.filter((i) => i > 0))];
    const tabla = 'gastosviaticos_solicitud_viaticos';
    if (ids.length === 0 || !(await this.tablaExiste(tabla, ej))) return new Map();
    const r = await this.filas(
      ej,
      sql`SELECT fk_deduccion_nomina AS id, MIN(ref) AS ref FROM ${t(tabla)}
          WHERE fk_deduccion_nomina IN (${listaIds(ids)})
          GROUP BY fk_deduccion_nomina`,
    );
    return new Map(r.map((o) => [entero(o.id), texto(o.ref) ?? '']));
  }

  /**
   * Novedades que no cuentan para prestaciones (prima, cesantías, vacaciones, liquidación de
   * contrato): inasistencias no remuneradas, suspensiones y licencias no remuneradas
   * (`c_licencias.code = 1`), las que tocan `[desde, hasta]`. Única lectura para todos los bloques.
   *
   * En llx_inasistencias (`fecha_fin`) y llx_licencias (`fecha_vuelta`) la fecha final es el día de
   * REGRESO, como las trata Turnos (NominaTurnos::NOVEDADES, `finExclusivo`): el último día ausente
   * es el anterior. Se devuelven con las dos fechas incluidas, como las espera `prestaciones`.
   * Corrige Dolibarr: las cesantías contaban el día de regreso como ausente y la liquidación de
   * contrato buscaba la licencia por `rowid = 100` en vez de por su código.
   */
  async novedadesNoComputables(
    ids: readonly number[],
    desde: string,
    hasta: string,
    ej: LegacyEjecutor = this.db,
  ): Promise<Map<number, NovedadNoComputable[]>> {
    const out = new Map<number, NovedadNoComputable[]>();
    const unicos = [...new Set(ids.filter((i) => i > 0))];
    if (unicos.length === 0) return out;
    const en = listaIds(unicos);
    const [ina, lic] = await Promise.all([
      this.filas(
        ej,
        sql`SELECT fk_user, ${diaSql(sql`fecha_inicio`)} AS ini, ${diaSql(sql`fecha_fin`)} AS fin,
                   suspendido
            FROM ${t('inasistencias')}
            WHERE fk_user IN (${en}) AND (remunerado = 0 OR suspendido = 1)
              AND fecha_inicio <= ${hasta} AND fecha_fin > ${desde}
            ORDER BY fecha_inicio`,
      ),
      this.filas(
        ej,
        sql`SELECT li.fk_user, ${diaSql(sql`li.fecha_ida`)} AS ini,
                   ${diaSql(sql`li.fecha_vuelta`)} AS fin
            FROM ${t('licencias')} li
            INNER JOIN ${t('c_licencias')} cl ON cl.rowid = li.fk_object
            WHERE li.fk_user IN (${en}) AND cl.code = ${CODIGO_LICENCIA_NO_REMUNERADA}
              AND li.fecha_ida <= ${hasta} AND li.fecha_vuelta > ${desde}
            ORDER BY li.fecha_ida`,
      ),
    ]);
    const agregar = (f: Fila, tipo: NovedadNoComputable['tipo']) => {
      const ini = texto(f.ini);
      const regreso = texto(f.fin);
      if (!ini || !regreso) return;
      const id = entero(f.fk_user);
      const lista = out.get(id) ?? [];
      lista.push({ tipo, desde: ini, hasta: regreso > ini ? masDias(regreso, -1) : ini });
      out.set(id, lista);
    };
    for (const f of ina) {
      agregar(f, entero(f.suspendido) === 1 ? 'suspension' : 'inasistencia_no_remunerada');
    }
    for (const f of lic) agregar(f, 'licencia_no_remunerada');
    return out;
  }
}
