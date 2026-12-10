import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { listaSoportes } from './viaticos.repositorio.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const nulo = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : texto(v);
const n = (v: unknown) => Number(v ?? 0);
/** Pesos enteros: la base es DOUBLE (p. ej. "150000.00000000"); se quita la parte decimal en cero. */
const pesos = (v: unknown): string => {
  const s = texto(v ?? 0);
  const [entero = '0'] = s.split('.');
  return /^-?\d+$/.test(entero) ? String(BigInt(entero)) : '0';
};
/** Texto de búsqueda para LIKE, con los comodines escapados. */
const patron = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Gasto como está guardado, para editarlo. */
export interface GastoGuardado {
  id: number;
  idViatico: number;
  concepto: string;
  /** Fecha y hora completas (YYYY-MM-DD HH:MM:SS). */
  fecha: string;
  valor: string;
  base: string;
  soportes: string[];
  ubicacion: number;
  cuenta: string;
  cuentaNombre: string | null;
  idCentroCostos: number;
  centroCostos: string | null;
  tipoResponsable: number;
  idResponsable: number;
  responsable: string | null;
  sinSoporte: boolean;
  estado: number;
}

/** Columnas que escriben crear y editar. */
export interface GastoEscritura {
  concepto: string;
  fecha: string;
  valor: string;
  base: string;
  ubicacion: number;
  cuenta: string;
  idCentroCostos: number;
  tipoResponsable: number;
  idResponsable: number;
  sinSoporte: boolean;
  estado: number;
}

export interface CuentaGasto {
  codigo: string;
  nombre: string;
  grupo: number;
  /** Tarifa de la cuenta (0.15 = 15 %), como texto exacto. */
  porcentaje: string;
}

export interface OpcionGasto {
  id: number;
  nombre: string;
}

/** Gastos del viático (gastosviaticos.lib.php: saveGasto, updateGasto, deleteGasto, deleteEvidencia). */
@Injectable()
export class GastosViaticoRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor | LegacyDb = this.db): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  /** El gasto; con `tx`, FOR UPDATE de su fila (después de la del viático). */
  async gasto(id: number, tx?: LegacyEjecutor): Promise<GastoGuardado | null> {
    const [g] = await this.filas(
      sql`SELECT g.rowid, g.fk_solicitud, g.concepto, DATE_FORMAT(g.fecha, '%Y-%m-%d %H:%i:%s') AS fecha,
                 g.valor, g.base, g.evidencia, g.ubicacion, g.fk_cuenta_contable, g.fk_centro_costos,
                 g.tipo_tercero, g.fk_tercero, g.gastos_sin_soporte, g.estado
            FROM ${t('gastosviaticos_gastos')} g
           WHERE g.rowid = ${id} ${tx ? sql`FOR UPDATE` : sql``}`,
      tx,
    );
    if (!g) return null;
    const idCentro = n(g.fk_centro_costos);
    const tipo = n(g.tipo_tercero);
    const idResp = n(g.fk_tercero);
    // Nombres aparte: sin JOIN en la lectura con FOR UPDATE (no bloquea cuentas, centros ni terceros).
    const [nombres] = await this.filas(
      sql`SELECT (SELECT nombre FROM ${t('cuentas_contables')} WHERE codigo = ${texto(g.fk_cuenta_contable)} LIMIT 1) AS cuenta,
                 (SELECT titulo FROM ${t('integros_centros_costos')} WHERE rowid = ${idCentro}) AS centro,
                 ${
                   tipo === 2
                     ? sql`(SELECT nom FROM ${t('societe')} WHERE rowid = ${idResp})`
                     : sql`(SELECT TRIM(CONCAT(COALESCE(firstname, ''), ' ', COALESCE(lastname, ''))) FROM ${t('user')} WHERE rowid = ${idResp})`
                 } AS responsable`,
      tx,
    );
    return {
      id: n(g.rowid),
      idViatico: n(g.fk_solicitud),
      concepto: texto(g.concepto),
      fecha: texto(g.fecha),
      valor: pesos(g.valor),
      base: pesos(g.base),
      soportes: listaSoportes(g.evidencia),
      ubicacion: n(g.ubicacion),
      cuenta: texto(g.fk_cuenta_contable),
      cuentaNombre: nulo(nombres?.cuenta),
      idCentroCostos: idCentro,
      centroCostos: nulo(nombres?.centro),
      tipoResponsable: tipo,
      idResponsable: idResp,
      responsable: nulo(nombres?.responsable),
      sinSoporte: n(g.gastos_sin_soporte) === 1,
      estado: n(g.estado),
    };
  }

  private columnas(g: GastoEscritura): SQL {
    return sql`concepto = ${g.concepto}, fecha = ${g.fecha}, valor = ${g.valor}, base = ${g.base},
      ubicacion = ${g.ubicacion}, fk_cuenta_contable = ${g.cuenta}, fk_centro_costos = ${g.idCentroCostos},
      tipo_tercero = ${g.tipoResponsable}, fk_tercero = ${g.idResponsable},
      gastos_sin_soporte = ${g.sinSoporte ? 1 : 0}, estado = ${g.estado}`;
  }

  async insertar(tx: LegacyEjecutor, idViatico: number, g: GastoEscritura): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('gastosviaticos_gastos')}
         SET fk_solicitud = ${idViatico}, evidencia = ${JSON.stringify([])}, ${this.columnas(g)}`);
    return n((r as unknown as { insertId: number }).insertId);
  }

  async actualizar(tx: LegacyEjecutor, id: number, g: GastoEscritura): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('gastosviaticos_gastos')} SET ${this.columnas(g)} WHERE rowid = ${id}`,
    );
  }

  async fijarSoportes(tx: LegacyEjecutor, id: number, soportes: string[]): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('gastosviaticos_gastos')} SET evidencia = ${JSON.stringify(soportes)} WHERE rowid = ${id}`,
    );
  }

  async borrar(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(sql`DELETE FROM ${t('gastosviaticos_gastos')} WHERE rowid = ${id}`);
  }

  /**
   * Gastado = suma de los gastos; lo gastado de más = lo que pasa del aprobado (o 0). MySQL asigna
   * de izquierda a derecha: monto_extendido ya ve el monto_gastado nuevo.
   */
  async recalcularMontos(tx: LegacyEjecutor, idViatico: number): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('gastosviaticos_solicitud_viaticos')}
         SET monto_gastado = (SELECT COALESCE(SUM(valor), 0) FROM ${t('gastosviaticos_gastos')} WHERE fk_solicitud = ${idViatico}),
             monto_extendido = GREATEST(monto_gastado - COALESCE(monto_aprobado, 0), 0)
       WHERE rowid = ${idViatico}`);
  }

  /** Cuentas activas de movimiento (sin subcuentas), como selectCuentasContablesViaticos. */
  async cuentas(q: string): Promise<CuentaGasto[]> {
    const f = await this.filas(
      sql`SELECT c.codigo, c.nombre, c.fk_grupo_cuenta, c.porcentaje
            FROM ${t('cuentas_contables')} c
           WHERE c.estado = 1
             AND NOT EXISTS (SELECT 1 FROM ${t('cuentas_contables')} h WHERE h.fk_cuenta_padre = c.codigo)
             ${q ? sql`AND (c.codigo LIKE ${patron(q)} OR c.nombre LIKE ${patron(q)})` : sql``}
           ORDER BY c.codigo LIMIT 30`,
    );
    return f.map((o) => this.cuentaDe(o));
  }

  /** La cuenta si está activa y es de movimiento; si no, null. */
  async cuenta(codigo: string): Promise<CuentaGasto | null> {
    const [o] = await this.filas(
      sql`SELECT c.codigo, c.nombre, c.fk_grupo_cuenta, c.porcentaje
            FROM ${t('cuentas_contables')} c
           WHERE c.codigo = ${codigo} AND c.estado = 1
             AND NOT EXISTS (SELECT 1 FROM ${t('cuentas_contables')} h WHERE h.fk_cuenta_padre = c.codigo)
           LIMIT 1`,
    );
    return o ? this.cuentaDe(o) : null;
  }

  private cuentaDe(o: Fila): CuentaGasto {
    return {
      codigo: texto(o.codigo),
      nombre: texto(o.nombre),
      grupo: n(o.fk_grupo_cuenta),
      porcentaje: texto(o.porcentaje ?? '0'),
    };
  }

  async centros(q: string): Promise<OpcionGasto[]> {
    const f = await this.filas(
      sql`SELECT rowid, titulo FROM ${t('integros_centros_costos')}
           ${q ? sql`WHERE titulo LIKE ${patron(q)} OR rowid = ${Number(q) || 0}` : sql``}
           ORDER BY titulo LIMIT 30`,
    );
    return f.map((o) => ({ id: n(o.rowid), nombre: texto(o.titulo) }));
  }

  async centroExiste(id: number): Promise<boolean> {
    const f = await this.filas(
      sql`SELECT 1 FROM ${t('integros_centros_costos')} WHERE rowid = ${id}`,
    );
    return f.length > 0;
  }

  async terceros(q: string): Promise<OpcionGasto[]> {
    const f = await this.filas(
      sql`SELECT rowid, nom FROM ${t('societe')}
           ${q ? sql`WHERE nom LIKE ${patron(q)} OR siren LIKE ${patron(q)}` : sql``}
           ORDER BY nom LIMIT 30`,
    );
    return f.map((o) => ({ id: n(o.rowid), nombre: texto(o.nom) }));
  }

  async terceroExiste(id: number): Promise<boolean> {
    const f = await this.filas(sql`SELECT 1 FROM ${t('societe')} WHERE rowid = ${id}`);
    return f.length > 0;
  }
}
