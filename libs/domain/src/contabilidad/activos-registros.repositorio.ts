import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import {
  DEF_REGISTRO,
  type RegistroActivo,
  type TipoRegistro,
} from './activos-registros.reglas.js';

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

/** Columna del activo fijo que apunta a cada tipo. */
const COLUMNA_ACTIVO: Record<TipoRegistro, SQL> = {
  inmuebles: sql.raw('fk_activofijo_inmueble'),
  vehiculos: sql.raw('fk_activofijo_vehiculo'),
  polizas: sql.raw('fk_integros_poliza'),
};
const MARCA_ACTIVO: Record<TipoRegistro, SQL> = {
  inmuebles: sql.raw('es_inmueble'),
  vehiculos: sql.raw('es_vehiculo'),
  polizas: sql.raw('aplica_poliza'),
};

/** Lo que se escribe (las columnas del tipo; las demás se ignoran). */
export type RegistroEscritura = Omit<RegistroActivo, 'id'>;

/** Fila de la lista: el registro con quién lo creó o modificó y cuántos activos lo usan. */
export interface RegistroLista extends RegistroActivo {
  fechaCreacion: string | null;
  creador: string | null;
  modificador: string | null;
  activos: number;
}

/** Activo fijo asociado a un registro. */
export interface ActivoAsociado {
  id: number;
  ref: string;
  label: string;
}

const registro = (tipo: TipoRegistro, o: Fila): RegistroActivo => ({
  id: n(o.rowid),
  tipo,
  ref: texto(o.ref),
  estado: n(o.status),
  descripcion: tipo === 'vehiculos' ? null : nulo(o.descripcion),
  notaria: tipo === 'inmuebles' ? nulo(o.notaria) : null,
  direccion: tipo === 'inmuebles' ? nulo(o.direccion) : null,
  marca: tipo === 'vehiculos' ? nulo(o.marca) : null,
  modelo: tipo === 'vehiculos' && o.modelo !== null && o.modelo !== undefined ? n(o.modelo) : null,
  cilindraje: tipo === 'vehiculos' ? nulo(o.cilindraje) : null,
  color: tipo === 'vehiculos' ? nulo(o.color) : null,
  numeroMatricula: tipo === 'vehiculos' ? nulo(o.numero_matricula) : null,
  fechaMatricula: tipo === 'vehiculos' ? fecha(o.fecha_matricula) : null,
  fechaLicencia: tipo === 'vehiculos' ? fecha(o.fecha_licencia_transito) : null,
  aseguradora: tipo === 'polizas' ? nulo(o.aseguradora) : null,
  montoAsegurado: tipo === 'polizas' ? texto(o.monto_asegurado ?? '0') : null,
  fechaInicial: tipo === 'polizas' ? fecha(o.fecha_inicial) : null,
  fechaFinal: tipo === 'polizas' ? fecha(o.fecha_final) : null,
});

/**
 * Inmuebles, vehículos y pólizas de los activos fijos (api_activosfijos de integros: getXxxSF,
 * getXxxByIdSF y saveXxxSF).
 */
@Injectable()
export class ActivosRegistrosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor | LegacyDb = this.db): Promise<Fila[]> {
    const [f] = await ej.execute(consulta);
    return f as unknown as Fila[];
  }

  async lista(tipo: TipoRegistro, entidad: number): Promise<RegistroLista[]> {
    const def = DEF_REGISTRO[tipo];
    const f = await this.filas(sql`
      SELECT r.*, ${nombreUsuario('uc')} AS creador, ${nombreUsuario('um')} AS modificador,
             (SELECT COUNT(*) FROM ${t('integros_activosfijos')} a
               WHERE a.${COLUMNA_ACTIVO[tipo]} = r.rowid AND a.${MARCA_ACTIVO[tipo]} = 1) AS activos
        FROM ${t(def.tabla)} r
        LEFT JOIN ${t('user')} uc ON uc.rowid = r.${sql.raw(def.columnaCreador)}
        LEFT JOIN ${t('user')} um ON um.rowid = r.fk_user_modif
       WHERE r.entity = ${entidad}
       ORDER BY r.rowid DESC`);
    return f.map((o) => ({
      ...registro(tipo, o),
      fechaCreacion: fecha(o.date_creation),
      creador: nulo(o.creador),
      modificador: nulo(o.modificador),
      activos: n(o.activos),
    }));
  }

  /** El registro de la entidad; con `bloquear`, FOR UPDATE de su fila. */
  async uno(
    tipo: TipoRegistro,
    entidad: number,
    id: number,
    ej: LegacyEjecutor | LegacyDb = this.db,
    bloquear = false,
  ): Promise<RegistroActivo | null> {
    const [o] = await this.filas(
      sql`SELECT * FROM ${t(DEF_REGISTRO[tipo].tabla)}
           WHERE rowid = ${id} AND entity = ${entidad}${bloquear ? sql` FOR UPDATE` : sql``}`,
      ej,
    );
    return o ? registro(tipo, o) : null;
  }

  /** Activos fijos que tienen el registro asociado (con la marca encendida). */
  async activos(tipo: TipoRegistro, id: number): Promise<ActivoAsociado[]> {
    const f = await this.filas(sql`
      SELECT rowid, ref, label FROM ${t('integros_activosfijos')}
       WHERE ${COLUMNA_ACTIVO[tipo]} = ${id} AND ${MARCA_ACTIVO[tipo]} = 1
       ORDER BY ref`);
    return f.map((o) => ({ id: n(o.rowid), ref: texto(o.ref), label: texto(o.label) }));
  }

  /** Los registros de la entidad (para no repetir placa, referencia o póliza). */
  async todos(
    tx: LegacyEjecutor,
    tipo: TipoRegistro,
    entidad: number,
  ): Promise<Array<{ id: number; ref: string; aseguradora: string | null }>> {
    const f = await this.filas(
      sql`SELECT rowid, ref${tipo === 'polizas' ? sql`, aseguradora` : sql``}
            FROM ${t(DEF_REGISTRO[tipo].tabla)} WHERE entity = ${entidad}`,
      tx,
    );
    return f.map((o) => ({ id: n(o.rowid), ref: texto(o.ref), aseguradora: nulo(o.aseguradora) }));
  }

  private columnas(r: RegistroEscritura): SQL {
    const base = sql`ref = ${r.ref}, status = ${r.estado}`;
    if (r.tipo === 'inmuebles') {
      return sql`${base}, notaria = ${r.notaria ?? ''}, direccion = ${r.direccion ?? ''},
        descripcion = ${r.descripcion ?? ''}`;
    }
    if (r.tipo === 'vehiculos') {
      return sql`${base}, marca = ${r.marca ?? ''}, modelo = ${r.modelo},
        cilindraje = ${r.cilindraje ?? ''}, color = ${r.color ?? ''},
        numero_matricula = ${r.numeroMatricula ?? ''}, fecha_matricula = ${r.fechaMatricula},
        fecha_licencia_transito = ${r.fechaLicencia}`;
    }
    return sql`${base}, aseguradora = ${r.aseguradora ?? ''}, monto_asegurado = ${r.montoAsegurado},
      descripcion = ${r.descripcion ?? ''}, fecha_inicial = ${r.fechaInicial},
      fecha_final = ${r.fechaFinal}`;
  }

  async insertar(
    tx: LegacyEjecutor,
    r: RegistroEscritura & { entidad: number; idUsuario: number; ahora: string },
  ): Promise<number> {
    const def = DEF_REGISTRO[r.tipo];
    const [res] = await tx.execute(sql`
      INSERT INTO ${t(def.tabla)}
         SET ${this.columnas(r)}, entity = ${r.entidad}, date_creation = ${r.ahora},
             tms = ${r.ahora}, ${sql.raw(def.columnaCreador)} = ${r.idUsuario}`);
    return n((res as unknown as { insertId: number }).insertId);
  }

  async actualizar(
    tx: LegacyEjecutor,
    id: number,
    r: RegistroEscritura & { idUsuario: number },
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t(DEF_REGISTRO[r.tipo].tabla)}
         SET ${this.columnas(r)}, fk_user_modif = ${r.idUsuario}
       WHERE rowid = ${id}`);
  }

  /** integrosAuditoriaTabsIniciar(modulo, id, 'ficha'). */
  async auditoria(
    tx: LegacyEjecutor,
    a: {
      tipo: TipoRegistro;
      id: number;
      idUsuario: number;
      ahora: string;
      cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>;
    },
  ): Promise<void> {
    const def = DEF_REGISTRO[a.tipo];
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES (${def.modulo}, ${def.card}, ${def.elementtype}, ${a.id}, NULL, ${a.idUsuario},
        ${a.ahora}, ${JSON.stringify(a.cambios)})`);
  }
}
