import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import type { ActivoFoto, PeriodoNuevo } from './activos-fijos.reglas.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const nulo = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : texto(v);
const n = (v: unknown) => Number(v ?? 0);
const fecha = (v: unknown): string | null => {
  const s = texto(v).slice(0, 10);
  return s === '' || s.startsWith('0000') ? null : s;
};
const nombreUsuario = (alias: string) =>
  sql.raw(
    `NULLIF(TRIM(CONCAT(COALESCE(${alias}.firstname, ''), ' ', COALESCE(${alias}.lastname, ''))), '')`,
  );
/** integrosContabilidadTabsCuenta: «código nombre» con los espacios (\s de JS incluye el duro) en uno. */
const cuentaFoto = (codigo: string, nombre: string | null): string => {
  const c = codigo.trim();
  if (c === '' || c === '0') return '';
  return `${c} ${(nombre ?? '').replace(/\s+/g, ' ').trim()}`.trim();
};

/** Fila de la lista de activos. */
export interface ActivoLista {
  id: number;
  ref: string;
  label: string;
  esVehiculo: number;
  esInmueble: number;
  aplicaPoliza: number;
  esMaquinaria: number;
  esComputo: number;
  metodo: string;
  responsable: string | null;
  centroCosto: string | null;
  fechaIngreso: string | null;
  vidaUtil: number;
  valor: string;
  salvamento: string;
  periodos: number;
  contabilizados: number;
  depreciacionContabilizada: string;
  creador: string | null;
  estado: number;
}

/** Activo completo (columnas de llx_integros_activosfijos). */
export interface ActivoGuardado {
  id: number;
  ref: string;
  label: string;
  descripcion: string;
  fechaIngreso: string | null;
  vidaUtil: number;
  valor: string;
  salvamento: string;
  idResponsable: number | null;
  idUbicacion: number | null;
  idCentroCosto: number | null;
  cuentaActivo: string;
  cuentaDepAcumulada: string;
  cuentaGasto: string;
  esVehiculo: number;
  idVehiculo: number;
  esInmueble: number;
  idInmueble: number;
  aplicaPoliza: number;
  idPoliza: number;
  esMaquinaria: number;
  esComputo: number;
  metodo: string;
  capacidad: string | null;
  unidad: string | null;
  fechaInicioDeprec: string | null;
  estado: number;
}

/** Lo que se escribe del activo (sin ref ni ubicación: esas no las cambia el formulario). */
export type ActivoEscritura = Omit<
  ActivoGuardado,
  'id' | 'ref' | 'idUbicacion' | 'fechaIngreso'
> & {
  /** null = hoy (CURDATE(), como integros). */
  fechaIngreso: string | null;
};

export interface Opcion {
  id: number;
  nombre: string;
}

/**
 * Activos fijos de integros (api_activosfijos: getActivosFijosSF, getActivoByIdSF, saveActivoSF y
 * los catálogos del formulario) y su cronograma (Depreciacion::guardarCronograma).
 */
@Injectable()
export class ActivosFijosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor | LegacyDb = this.db): Promise<Fila[]> {
    const [f] = await ej.execute(consulta);
    return f as unknown as Fila[];
  }

  async lista(entidad: number): Promise<ActivoLista[]> {
    const f = await this.filas(sql`
      SELECT af.rowid, af.ref, af.label, af.es_vehiculo, af.es_inmueble, af.aplica_poliza,
             af.es_maquinaria_equipo, af.es_equipo_computo, af.metodo_depreciacion, af.fecha_ingreso,
             af.vida_util, af.valor_vida_util, af.valor_salvamento, af.estado,
             cc.titulo AS centro, ${nombreUsuario('ur')} AS responsable, ${nombreUsuario('uc')} AS creador,
             (SELECT COUNT(*) FROM ${t('integros_depreciacion_cronograma')} c WHERE c.fk_activo = af.rowid) AS periodos,
             (SELECT COUNT(*) FROM ${t('integros_depreciacion_cronograma')} c
               WHERE c.fk_activo = af.rowid AND c.estado = 1) AS contabilizados,
             (SELECT COALESCE(SUM(c.depreciacion_periodo), 0) FROM ${t('integros_depreciacion_cronograma')} c
               WHERE c.fk_activo = af.rowid AND c.estado = 1) AS contabilizada
        FROM ${t('integros_activosfijos')} af
        LEFT JOIN ${t('user')} ur ON ur.rowid = af.fk_user_responsable
        LEFT JOIN ${t('user')} uc ON uc.rowid = af.fk_user_creat
        LEFT JOIN ${t('integros_centros_costos')} cc ON cc.rowid = af.fk_centro_costo
       WHERE af.entity = ${entidad}
       ORDER BY af.rowid DESC`);
    return f.map((o) => ({
      id: n(o.rowid),
      ref: texto(o.ref),
      label: texto(o.label),
      esVehiculo: n(o.es_vehiculo),
      esInmueble: n(o.es_inmueble),
      aplicaPoliza: n(o.aplica_poliza),
      esMaquinaria: n(o.es_maquinaria_equipo),
      esComputo: n(o.es_equipo_computo),
      metodo: texto(o.metodo_depreciacion) || 'linea_recta',
      responsable: nulo(o.responsable),
      centroCosto: nulo(o.centro),
      fechaIngreso: fecha(o.fecha_ingreso),
      vidaUtil: n(o.vida_util),
      valor: texto(o.valor_vida_util ?? '0'),
      salvamento: texto(o.valor_salvamento ?? '0'),
      periodos: n(o.periodos),
      contabilizados: n(o.contabilizados),
      depreciacionContabilizada: texto(o.contabilizada ?? '0'),
      creador: nulo(o.creador),
      estado: n(o.estado),
    }));
  }

  /** El activo de la entidad; con `bloquear`, FOR UPDATE de su fila. */
  async activo(
    entidad: number,
    id: number,
    ej: LegacyEjecutor | LegacyDb = this.db,
    bloquear = false,
  ): Promise<ActivoGuardado | null> {
    const [o] = await this.filas(
      sql`SELECT * FROM ${t('integros_activosfijos')}
           WHERE rowid = ${id} AND entity = ${entidad} ${bloquear ? sql`FOR UPDATE` : sql``}`,
      ej,
    );
    if (!o) return null;
    const idOpc = (v: unknown) => (n(v) > 0 ? n(v) : null);
    return {
      id: n(o.rowid),
      ref: texto(o.ref),
      label: texto(o.label),
      descripcion: texto(o.descripcion),
      fechaIngreso: fecha(o.fecha_ingreso),
      vidaUtil: n(o.vida_util),
      valor: texto(o.valor_vida_util ?? '0'),
      salvamento: texto(o.valor_salvamento ?? '0'),
      idResponsable: idOpc(o.fk_user_responsable),
      idUbicacion: idOpc(o.fk_catuser_ubicacion),
      idCentroCosto: idOpc(o.fk_centro_costo),
      cuentaActivo: texto(o.cuenta_contable_codigo),
      cuentaDepAcumulada: texto(o.cuenta_depreciacion_activo),
      cuentaGasto: texto(o.cuenta_depreciacion_gasto),
      esVehiculo: n(o.es_vehiculo),
      idVehiculo: n(o.fk_activofijo_vehiculo),
      esInmueble: n(o.es_inmueble),
      idInmueble: n(o.fk_activofijo_inmueble),
      aplicaPoliza: n(o.aplica_poliza),
      idPoliza: n(o.fk_integros_poliza),
      esMaquinaria: n(o.es_maquinaria_equipo),
      esComputo: n(o.es_equipo_computo),
      metodo: texto(o.metodo_depreciacion) || 'linea_recta',
      capacidad: nulo(o.capacidad_produccion),
      unidad: nulo(o.unidad_produccion),
      fechaInicioDeprec: fecha(o.fecha_inicio_deprec),
      estado: n(o.estado),
    };
  }

  /** Datos de integrosActivoFijoTabsFoto (la ficha con sus nombres). */
  async foto(id: number, ej: LegacyEjecutor | LegacyDb = this.db): Promise<ActivoFoto | null> {
    const [o] = await this.filas(
      sql`SELECT a.*,
                 NULLIF(TRIM(CONCAT(COALESCE(ur.firstname, ''), ' ', COALESCE(ur.lastname, ''))), '') AS n_responsable,
                 cc.titulo AS n_centro, cat.label AS n_ubicacion,
                 c1.nombre AS n_cuenta, c2.nombre AS n_dep, c3.nombre AS n_gasto,
                 TRIM(CONCAT(v.ref, ' ', COALESCE(v.marca, ''))) AS n_vehiculo,
                 i.ref AS n_inmueble,
                 TRIM(CONCAT(p.ref, ' ', COALESCE(p.aseguradora, ''))) AS n_poliza
            FROM ${t('integros_activosfijos')} a
            LEFT JOIN ${t('user')} ur ON ur.rowid = a.fk_user_responsable
            LEFT JOIN ${t('integros_centros_costos')} cc ON cc.rowid = a.fk_centro_costo
            LEFT JOIN ${t('categorie')} cat ON cat.rowid = a.fk_catuser_ubicacion
            LEFT JOIN ${t('cuentas_contables')} c1 ON c1.rowid = (
              SELECT MAX(x.rowid) FROM ${t('cuentas_contables')} x WHERE x.codigo = a.cuenta_contable_codigo)
            LEFT JOIN ${t('cuentas_contables')} c2 ON c2.rowid = (
              SELECT MAX(x.rowid) FROM ${t('cuentas_contables')} x WHERE x.codigo = a.cuenta_depreciacion_activo)
            LEFT JOIN ${t('cuentas_contables')} c3 ON c3.rowid = (
              SELECT MAX(x.rowid) FROM ${t('cuentas_contables')} x WHERE x.codigo = a.cuenta_depreciacion_gasto)
            LEFT JOIN ${t('integros_activosfijosvehiculos')} v ON v.rowid = a.fk_activofijo_vehiculo
            LEFT JOIN ${t('integros_activosfijosinmuebles')} i ON i.rowid = a.fk_activofijo_inmueble
            LEFT JOIN ${t('integros_polizas')} p ON p.rowid = a.fk_integros_poliza
           WHERE a.rowid = ${id}`,
      ej,
    );
    if (!o) return null;
    const conId = (flag: unknown, idv: unknown, nombre: unknown, siempre = false) =>
      (siempre || n(flag)) && n(idv) > 0 ? texto(nombre).trim() : '';
    return {
      ref: texto(o.ref),
      label: texto(o.label),
      descripcion: texto(o.descripcion),
      estado: n(o.estado),
      fechaIngreso: fecha(o.fecha_ingreso),
      vidaUtil: n(o.vida_util),
      valorVidaUtil: texto(o.valor_vida_util ?? '0'),
      valorSalvamento: texto(o.valor_salvamento ?? '0'),
      amount: nulo(o.amount),
      responsable: conId(1, o.fk_user_responsable, o.n_responsable, true),
      centroCosto: conId(1, o.fk_centro_costo, o.n_centro, true),
      ubicacion: conId(1, o.fk_catuser_ubicacion, o.n_ubicacion, true),
      cuentaActivo: cuentaFoto(texto(o.cuenta_contable_codigo), nulo(o.n_cuenta)),
      cuentaDepAcumulada: cuentaFoto(texto(o.cuenta_depreciacion_activo), nulo(o.n_dep)),
      cuentaGasto: cuentaFoto(texto(o.cuenta_depreciacion_gasto), nulo(o.n_gasto)),
      metodo: texto(o.metodo_depreciacion),
      fechaInicioDeprec: fecha(o.fecha_inicio_deprec),
      capacidad: nulo(o.capacidad_produccion),
      unidad: nulo(o.unidad_produccion),
      esVehiculo: n(o.es_vehiculo),
      vehiculo: conId(o.es_vehiculo, o.fk_activofijo_vehiculo, o.n_vehiculo),
      esInmueble: n(o.es_inmueble),
      inmueble: conId(o.es_inmueble, o.fk_activofijo_inmueble, o.n_inmueble),
      aplicaPoliza: n(o.aplica_poliza),
      poliza: conId(o.aplica_poliza, o.fk_integros_poliza, o.n_poliza),
      esMaquinaria: n(o.es_maquinaria_equipo),
      esComputo: n(o.es_equipo_computo),
    };
  }

  /** Cuántos períodos contabilizados y con unidades registradas tiene el activo. */
  async usoCronograma(
    id: number,
    ej: LegacyEjecutor | LegacyDb = this.db,
  ): Promise<{ periodos: number; contabilizados: number; conUnidades: number }> {
    const [o] = await this.filas(
      sql`SELECT COUNT(*) AS periodos, COALESCE(SUM(estado = 1), 0) AS contabilizados,
                 COALESCE(SUM(unidades_produccion IS NOT NULL), 0) +
                 (SELECT COUNT(*) FROM ${t('integros_depreciacion_unidades')} u WHERE u.fk_activo = ${id}) AS con_unidades
            FROM ${t('integros_depreciacion_cronograma')}
           WHERE fk_activo = ${id}`,
      ej,
    );
    return {
      periodos: n(o?.periodos),
      contabilizados: n(o?.contabilizados),
      conUnidades: n(o?.con_unidades),
    };
  }

  // ------------------------------------------------------------------ catálogos del formulario

  /** getResponsablesSF: usuarios activos. */
  async responsables(): Promise<Opcion[]> {
    const f = await this.filas(sql`
      SELECT rowid, ${nombreUsuario('u')} AS nombre, login FROM ${t('user')} u
       WHERE statut = 1 ORDER BY nombre, login`);
    return f.map((o) => ({ id: n(o.rowid), nombre: texto(o.nombre) || texto(o.login) }));
  }

  /** getCentrosCostosSF. */
  async centrosCosto(): Promise<Opcion[]> {
    const f = await this.filas(
      sql`SELECT rowid, titulo FROM ${t('integros_centros_costos')} ORDER BY titulo`,
    );
    return f.map((o) => ({ id: n(o.rowid), nombre: texto(o.titulo) }));
  }

  /** getDropdownListSF: vehículos, inmuebles y pólizas por referencia. */
  async enlazables(
    tabla: 'integros_activosfijosvehiculos' | 'integros_activosfijosinmuebles' | 'integros_polizas',
  ): Promise<Opcion[]> {
    const f = await this.filas(sql`SELECT rowid, ref FROM ${t(tabla)} ORDER BY ref`);
    return f.map((o) => ({ id: n(o.rowid), nombre: texto(o.ref) }));
  }

  /** ¿Existe el registro? (usuario, centro de costo, vehículo, inmueble o póliza). */
  async existe(
    tabla:
      | 'user'
      | 'integros_centros_costos'
      | 'integros_activosfijosvehiculos'
      | 'integros_activosfijosinmuebles'
      | 'integros_polizas',
    id: number,
  ): Promise<boolean> {
    const [o] = await this.filas(sql`SELECT 1 AS si FROM ${t(tabla)} WHERE rowid = ${id}`);
    return !!o;
  }

  /** Cuentas activas sin subcuentas (las que sirven para el asiento). */
  async cuentasImputables(): Promise<Array<{ codigo: string; nombre: string }>> {
    const f = await this.filas(sql`
      SELECT cc.codigo, cc.nombre FROM ${t('cuentas_contables')} cc
       WHERE cc.estado = 1
         AND NOT EXISTS (SELECT 1 FROM ${t('cuentas_contables')} h WHERE h.fk_cuenta_padre = cc.codigo)
       ORDER BY cc.codigo`);
    return f.map((o) => ({ codigo: texto(o.codigo), nombre: texto(o.nombre) }));
  }

  // ------------------------------------------------------------------ escrituras

  /** Referencias que encajan con la máscara (get_next_value), bajo el candado del consecutivo. */
  async refs(tx: LegacyEjecutor, like: string): Promise<string[]> {
    const f = await this.filas(
      sql`SELECT ref FROM ${t('integros_activosfijos')} WHERE ref LIKE ${like}`,
      tx,
    );
    return f.map((o) => texto(o.ref));
  }

  private columnas(a: ActivoEscritura) {
    return sql`label = ${a.label}, descripcion = ${a.descripcion},
      fk_centro_costo = ${a.idCentroCosto}, fk_user_responsable = ${a.idResponsable},
      fecha_ingreso = ${a.fechaIngreso === null ? sql`CURDATE()` : sql`${a.fechaIngreso}`},
      vida_util = ${a.vidaUtil}, valor_vida_util = ${a.valor}, valor_salvamento = ${a.salvamento},
      amount = ${a.valor},
      cuenta_contable_codigo = ${a.cuentaActivo}, cuenta_depreciacion_activo = ${a.cuentaDepAcumulada},
      cuenta_depreciacion_gasto = ${a.cuentaGasto},
      es_vehiculo = ${a.esVehiculo}, fk_activofijo_vehiculo = ${a.idVehiculo},
      es_inmueble = ${a.esInmueble}, fk_activofijo_inmueble = ${a.idInmueble},
      aplica_poliza = ${a.aplicaPoliza}, fk_integros_poliza = ${a.idPoliza},
      es_maquinaria_equipo = ${a.esMaquinaria}, es_equipo_computo = ${a.esComputo},
      metodo_depreciacion = ${a.metodo}, capacidad_produccion = ${a.capacidad},
      unidad_produccion = ${a.unidad}, fecha_inicio_deprec = ${a.fechaInicioDeprec},
      estado = ${a.estado}`;
  }

  async insertar(
    tx: LegacyEjecutor,
    a: ActivoEscritura & { ref: string; entidad: number; idUsuario: number; ahora: string },
  ): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('integros_activosfijos')}
         SET ref = ${a.ref}, entity = ${a.entidad}, ${this.columnas(a)},
             date_creation = ${a.ahora}, tms = ${a.ahora}, fk_user_creat = ${a.idUsuario}`);
    return n((r as unknown as { insertId: number }).insertId);
  }

  async actualizar(
    tx: LegacyEjecutor,
    id: number,
    a: ActivoEscritura & { idUsuario: number },
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('integros_activosfijos')}
         SET ${this.columnas(a)}, fk_user_modif = ${a.idUsuario}
       WHERE rowid = ${id}`);
  }

  /** guardarCronograma: borra el cronograma anterior y lo vuelve a insertar. */
  async reemplazarCronograma(
    tx: LegacyEjecutor,
    c: {
      idActivo: number;
      entidad: number;
      periodos: readonly PeriodoNuevo[];
      ahora: string;
      idUsuario: number;
    },
  ): Promise<void> {
    // Por activo (ya revisado como de la entidad): integros deja entity = 0 en el cronograma porque
    // ActivosFijos no carga su entidad sin multicompany; filtrar por entidad dejaría esas cuotas.
    await tx.execute(
      sql`DELETE FROM ${t('integros_depreciacion_cronograma')} WHERE fk_activo = ${c.idActivo}`,
    );
    for (let i = 0; i < c.periodos.length; i += 500) {
      const lote = c.periodos.slice(i, i + 500);
      await tx.execute(sql`
        INSERT INTO ${t('integros_depreciacion_cronograma')}
          (fk_activo, periodo, fecha_inicio, fecha_fin, valor_libros_inicio, depreciacion_periodo,
           depreciacion_acumulada, valor_libros_fin, fraccion_aplicada, tasa_aplicada,
           unidades_produccion, estado, entity, date_creation, fk_user_creat)
        VALUES ${sql.join(
          lote.map(
            (p) => sql`(${c.idActivo}, ${p.periodo}, ${p.fechaInicio}, ${p.fechaFin},
              ${p.valorLibrosInicio}, ${p.depreciacionPeriodo}, ${p.depreciacionAcumulada},
              ${p.valorLibrosFin}, ${p.fraccion}, ${p.tasa}, NULL, 0, ${c.entidad}, ${c.ahora},
              ${c.idUsuario})`,
          ),
          sql`, `,
        )}`);
    }
  }

  /** Auditoría del activo (integrosActivoFijoTabsAuditoria(id, 'ficha')). */
  async auditoria(
    tx: LegacyEjecutor,
    a: {
      idActivo: number;
      idUsuario: number;
      ahora: string;
      cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>;
    },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES ('activos_fijos', '/custom/integros/src/activosFijos/activosfijos_list.php#activos',
        'integros_activofijo', ${a.idActivo}, NULL, ${a.idUsuario}, ${a.ahora},
        ${JSON.stringify(a.cambios)})`);
  }
}
