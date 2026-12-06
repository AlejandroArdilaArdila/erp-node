import { Inject, Injectable } from '@nestjs/common';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  ordenGrilla,
  PREFIJO_LEGADO,
} from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const nulo = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : texto(v);
const n = (v: unknown) => Number(v ?? 0);

/** Columnas del listado del PUC (como la grilla de puc_conf.php). */
export const CAMPOS_PUC = {
  codigo: { sql: 'cc.codigo', tipo: 'texto' },
  nombre: { sql: 'cc.nombre', tipo: 'texto' },
  padre: { sql: 'pa.nombre', tipo: 'texto' },
  grupo: { sql: 'ac.label', tipo: 'texto' },
  tipo: { sql: 'tc.label', tipo: 'texto' },
  porcentaje: { sql: '(cc.porcentaje * 100)', tipo: 'numero' },
  base: { sql: 'cc.base', tipo: 'numero' },
  clasificacion: { sql: 'cl.label', tipo: 'texto' },
  nivel: { sql: 'CHAR_LENGTH(cc.codigo)', tipo: 'lista', valores: ['1', '2', '4', '6', '8', '10'] },
  manejaTercero: { sql: 'cc.tercero', tipo: 'lista', valores: ['0', '1'] },
  oculta: { sql: 'cc.oculto', tipo: 'lista', valores: ['0', '1'] },
  activa: { sql: 'cc.estado', tipo: 'lista', valores: ['0', '1'] },
} satisfies Record<string, CampoGrilla>;
export type CampoPuc = keyof typeof CAMPOS_PUC;

const DESDE = sql.raw(`${P}cuentas_contables cc
  LEFT JOIN ${P}cuentas_contables pa ON pa.codigo = cc.fk_cuenta_padre
  LEFT JOIN ${P}c_tipos_cuentas tc ON tc.rowid = cc.fk_tipo_cuenta
  LEFT JOIN ${P}c_accounting_category ac ON ac.rowid = cc.fk_grupo_cuenta
  LEFT JOIN ${P}c_clasificaciones cl ON cl.rowid = cc.fk_clasificacion`);

export interface CuentaPucFila {
  id: number;
  codigo: string;
  nombre: string;
  codigoPadre: string | null;
  padre: string | null;
  grupo: string | null;
  tipo: string | null;
  /** Porcentaje (×100 de lo guardado), texto decimal. */
  porcentaje: string;
  /** UVT. */
  base: number;
  clasificacion: string | null;
  manejaTercero: boolean;
  oculta: boolean;
  activa: boolean;
}

export interface CuentaPuc extends CuentaPucFila {
  idTipo: number | null;
  idGrupo: number | null;
  idClasificacion: number | null;
  /** 1 no aplica, 2 exenta, 3 aplica (cuentas de bancos). */
  impuesto: number | null;
  idTercero: number | null;
  nombreTercero: string | null;
  /** 1 fuente/renta, 2 ICA, 3 especial (cuentas de autorretenciones). */
  conceptoAutorretencion: number | null;
  inflacion: boolean;
  monedaExtranjera: boolean;
}

export interface CatalogosPuc {
  tipos: Array<{ id: number; nombre: string }>;
  grupos: Array<{ id: number; nombre: string }>;
  clasificaciones: Array<{ id: number; nombre: string }>;
}

/** Columnas de llx_cuentas_contables que se escriben. */
export interface ValoresCuenta {
  codigo: string;
  nombre: string;
  fk_cuenta_padre: string | null;
  fk_tipo_cuenta: number;
  fk_grupo_cuenta: number;
  fk_clasificacion: number;
  tercero: number;
  inflacion: number;
  oculto: number;
  moneda_extranjera: number;
  fk_impuesto: number | null;
  fk_tercero: number | null;
  base: number;
  porcentaje: number;
  estado: number;
  concepto_autorretencion: number | null;
}

const COLUMNAS = sql.raw(`cc.rowid, cc.codigo, cc.nombre, cc.fk_cuenta_padre, pa.nombre AS padre,
  ac.label AS grupo, tc.label AS tipo, CAST(cc.porcentaje * 100 AS DECIMAL(24,4)) AS porcentaje,
  cc.base, cl.label AS clasificacion, cc.tercero, cc.oculto, cc.estado`);

function aFila(f: Fila): CuentaPucFila {
  return {
    id: n(f.rowid),
    codigo: texto(f.codigo),
    nombre: texto(f.nombre),
    codigoPadre: nulo(f.fk_cuenta_padre),
    padre: nulo(f.padre),
    grupo: nulo(f.grupo),
    tipo: nulo(f.tipo),
    porcentaje: String(Number(f.porcentaje ?? 0)),
    base: n(f.base),
    clasificacion: nulo(f.clasificacion),
    manejaTercero: n(f.tercero) === 1,
    oculta: n(f.oculto) === 1,
    activa: n(f.estado) === 1,
  };
}

/**
 * Plan de cuentas (llx_cuentas_contables): listado, ficha y escritura. Las demás tablas apuntan a
 * la cuenta por su código, no por el rowid; por eso los usos se buscan por código.
 */
@Injectable()
export class PucRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor | LegacyDb = this.db): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  async consultar(c: ConsultaGrilla<CampoPuc>): Promise<{ filas: CuentaPucFila[]; total: number }> {
    const where = condicionesGrilla(CAMPOS_PUC, c.filtros);
    const [conteo, filas] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS total FROM ${DESDE} WHERE ${where}`),
      this.filas(
        // Por código como texto: cada auxiliar queda debajo de su padre.
        sql`SELECT ${COLUMNAS} FROM ${DESDE} WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_PUC, c.orden, sql`cc.codigo, cc.rowid`, 'cc.rowid')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { total: n(conteo[0]?.total), filas: filas.map(aFila) };
  }

  async ficha(id: number, ej: LegacyEjecutor | LegacyDb = this.db): Promise<CuentaPuc | null> {
    const [f] = await this.filas(
      sql`SELECT ${COLUMNAS}, cc.fk_tipo_cuenta, cc.fk_grupo_cuenta, cc.fk_clasificacion,
                 cc.fk_impuesto, cc.fk_tercero, s.nom AS nombre_tercero, cc.concepto_autorretencion,
                 cc.inflacion, cc.moneda_extranjera
          FROM ${DESDE} LEFT JOIN ${t('societe')} s ON s.rowid = cc.fk_tercero
          WHERE cc.rowid = ${id}`,
      ej,
    );
    if (!f) return null;
    const idONulo = (v: unknown) => (v === null || v === undefined || n(v) <= 0 ? null : n(v));
    return {
      ...aFila(f),
      idTipo: idONulo(f.fk_tipo_cuenta),
      idGrupo: idONulo(f.fk_grupo_cuenta),
      idClasificacion: idONulo(f.fk_clasificacion),
      impuesto: idONulo(f.fk_impuesto),
      idTercero: idONulo(f.fk_tercero),
      nombreTercero: nulo(f.nombre_tercero),
      conceptoAutorretencion: idONulo(f.concepto_autorretencion),
      inflacion: n(f.inflacion) === 1,
      monedaExtranjera: n(f.moneda_extranjera) === 1,
    };
  }

  async catalogos(): Promise<CatalogosPuc> {
    const [tipos, grupos, clasificaciones] = await Promise.all([
      this.filas(
        sql`SELECT rowid, label FROM ${t('c_tipos_cuentas')} WHERE active = 1 ORDER BY label`,
      ),
      this.filas(
        sql`SELECT rowid, label FROM ${t('c_accounting_category')}
            WHERE fk_country = 70 AND active = 1 ORDER BY rowid`,
      ),
      this.filas(
        sql`SELECT rowid, label FROM ${t('c_clasificaciones')} WHERE active = 1 ORDER BY rowid`,
      ),
    ]);
    const m = (l: Fila[]) => l.map((o) => ({ id: n(o.rowid), nombre: texto(o.label) }));
    return { tipos: m(tipos), grupos: m(grupos), clasificaciones: m(clasificaciones) };
  }

  async porCodigo(
    codigo: string,
    ej: LegacyEjecutor | LegacyDb = this.db,
  ): Promise<{ id: number; nombre: string } | null> {
    const [o] = await this.filas(
      sql`SELECT rowid, nombre FROM ${t('cuentas_contables')} WHERE codigo = ${codigo}
          ORDER BY rowid LIMIT 1`,
      ej,
    );
    return o ? { id: n(o.rowid), nombre: texto(o.nombre) } : null;
  }

  async codigoRepetido(
    codigo: string,
    excepto: number | null,
    ej: LegacyEjecutor,
  ): Promise<boolean> {
    const [o] = await this.filas(
      sql`SELECT 1 AS x FROM ${t('cuentas_contables')} WHERE codigo = ${codigo}
          ${excepto === null ? sql`` : sql`AND rowid <> ${excepto}`} LIMIT 1`,
      ej,
    );
    return !!o;
  }

  async existeEnCatalogo(
    tabla: 'c_tipos_cuentas' | 'c_accounting_category' | 'c_clasificaciones',
    id: number,
  ): Promise<boolean> {
    const [o] = await this.filas(sql`SELECT 1 AS x FROM ${t(tabla)} WHERE rowid = ${id}`);
    return !!o;
  }

  async buscarTerceros(
    q: string,
  ): Promise<Array<{ id: number; nombre: string; nit: string | null }>> {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const f = await this.filas(
      sql`SELECT rowid, nom, siren FROM ${t('societe')}
          WHERE status = 1 AND (nom LIKE ${like} OR siren LIKE ${like})
          ORDER BY nom LIMIT 20`,
    );
    return f.map((o) => ({ id: n(o.rowid), nombre: texto(o.nom), nit: nulo(o.siren) }));
  }

  async terceroExiste(id: number): Promise<boolean> {
    const [o] = await this.filas(sql`SELECT 1 AS x FROM ${t('societe')} WHERE rowid = ${id}`);
    return !!o;
  }

  /**
   * Dónde se usa el código (para no borrarlo ni cambiarlo dejando referencias rotas): movimientos,
   * plantillas, cuentas hijas, bancos, actividades ICA, ReteICA por ciudad, conceptos de retención,
   * cuentas por defecto y constantes de cuentas de integros.
   */
  async usos(codigo: string): Promise<Array<{ donde: string; cantidad: number }>> {
    const [o] = await this.filas(
      sql`SELECT
        (SELECT COUNT(*) FROM ${t('integros_accounting_bookkeeping')} WHERE numero_compte = ${codigo}) AS movimientos,
        (SELECT COUNT(*) FROM ${t('integros_plantillas_contables_cuentas')} WHERE cuenta = ${codigo}) AS plantillas,
        (SELECT COUNT(*) FROM ${t('cuentas_contables')} WHERE fk_cuenta_padre = ${codigo}) AS hijas,
        (SELECT COUNT(*) FROM ${t('bank_account')} WHERE account_number = ${codigo}) AS bancos,
        (SELECT COUNT(*) FROM ${t('c_actividad_economica_ica')}
          WHERE cuenta_contable = ${codigo} OR cuenta_contable_compra = ${codigo}) AS ica,
        (SELECT COUNT(*) FROM ${t('c_reteica_ciudad')}
          WHERE cuenta_contable = ${codigo} OR cuenta_contable_compra = ${codigo}) AS reteica,
        (SELECT COUNT(*) FROM ${t('retenciones_conf')}
          WHERE cuenta_contable_default = ${codigo} OR cuenta_contable_compra = ${codigo}) AS retenciones,
        (SELECT COUNT(*) FROM ${t('cuentas_contables_defecto')}
          WHERE fk_cuenta_venta = ${codigo} OR fk_cuenta_compra = ${codigo}) AS defecto,
        (SELECT COUNT(*) FROM ${t('const')}
          WHERE (name LIKE 'INTEGROS\\_CUENTA\\_%' OR name LIKE 'CIERRE\\_FISCAL\\_CUENTA\\_%'
                 OR name LIKE 'INTEGROS\\_RET\\_CUENTA\\_%') AND value = ${codigo}) AS constantes`,
    );
    const etiquetas: Array<[string, string]> = [
      ['movimientos', 'movimientos contables'],
      ['plantillas', 'líneas de plantillas contables'],
      ['hijas', 'cuentas hijas'],
      ['bancos', 'bancos o cajas'],
      ['ica', 'actividades ICA'],
      ['reteica', 'tarifas de ReteICA por ciudad'],
      ['retenciones', 'conceptos de retención'],
      ['defecto', 'cuentas por defecto'],
      ['constantes', 'parámetros de la configuración'],
    ];
    return etiquetas
      .map(([k, donde]) => ({ donde, cantidad: n(o?.[k]) }))
      .filter((u) => u.cantidad > 0);
  }

  async insertar(tx: LegacyEjecutor, v: ValoresCuenta): Promise<number> {
    const columnas = Object.keys(v) as Array<keyof ValoresCuenta>;
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('cuentas_contables')} (${sql.raw(columnas.map((c) => `\`${c}\``).join(', '))})
          VALUES (${sql.join(
            columnas.map((c) => sql`${v[c]}`),
            sql`, `,
          )})`,
    );
    return n((r as unknown as { insertId: number }).insertId);
  }

  async actualizar(tx: LegacyEjecutor, id: number, v: Partial<ValoresCuenta>): Promise<void> {
    const columnas = Object.keys(v) as Array<keyof ValoresCuenta>;
    await tx.execute(
      sql`UPDATE ${t('cuentas_contables')} SET ${sql.join(
        columnas.map((c) => sql`${sql.raw(`\`${c}\``)} = ${v[c] ?? null}`),
        sql`, `,
      )} WHERE rowid = ${id}`,
    );
  }

  async borrar(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(sql`DELETE FROM ${t('cuentas_contables')} WHERE rowid = ${id}`);
  }

  /** Auditoría de integros del PUC (integrosConfigContableIniciar('puc', id, 'ficha')). */
  async registrarAuditoria(
    tx: LegacyEjecutor,
    a: {
      id: number;
      idUsuario: number;
      ahora: string;
      cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>;
    },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES ('puc', '/custom/integros/src/configuracion/puc_conf.php', 'cuentas_contables', ${a.id},
        NULL, ${a.idUsuario}, ${a.ahora}, ${JSON.stringify(a.cambios)})`);
  }
}
