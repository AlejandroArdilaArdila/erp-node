import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown): number => Number(v ?? 0);
const s = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;

export interface CambioConfiguracion {
  campo: string;
  etiqueta: string;
  antes: string;
  despues: string;
}

/**
 * Lecturas de los diccionarios de Configuración general (integros_global_conf.php) y la auditoría
 * global de integros del módulo config_integros.
 */
@Injectable()
export class ConfiguracionGeneralWebRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: ReturnType<typeof sql>, ej: LegacyEjecutor | LegacyDb = this.db) {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  async paises(): Promise<Array<{ id: number; code: string; label: string }>> {
    const f = await this.filas(
      sql`SELECT rowid, code, label FROM ${t('c_country')} WHERE active = 1 ORDER BY label`,
    );
    return f.map((o) => ({ id: n(o.rowid), code: s(o.code), label: s(o.label) }));
  }

  async pais(id: number): Promise<{ id: number; code: string; label: string } | null> {
    const [o] = await this.filas(
      sql`SELECT rowid, code, label FROM ${t('c_country')} WHERE rowid = ${id}`,
    );
    return o ? { id: n(o.rowid), code: s(o.code), label: s(o.label) } : null;
  }

  /** Departamentos activos con su país (select_state de Dolibarr). */
  async departamentos(): Promise<
    Array<{ id: number; code: string; nombre: string; idPais: number }>
  > {
    const f = await this.filas(sql`
      SELECT d.rowid, d.code_departement, d.nom, r.fk_pays
        FROM ${t('c_departements')} d
        JOIN ${t('c_regions')} r ON r.code_region = d.fk_region
       WHERE d.active = 1 AND r.active = 1
       ORDER BY d.nom`);
    return f.map((o) => ({
      id: n(o.rowid),
      code: s(o.code_departement),
      nombre: s(o.nom),
      idPais: n(o.fk_pays),
    }));
  }

  /** getState: código y nombre del departamento (null si no existe). */
  async departamento(id: number): Promise<{ id: number; code: string; nombre: string } | null> {
    const [o] = await this.filas(
      sql`SELECT rowid, code_departement, nom FROM ${t('c_departements')} WHERE rowid = ${id}`,
    );
    return o
      ? { id: n(o.rowid), code: s(o.code_departement), nombre: s(o.nom) === '-' ? '' : s(o.nom) }
      : null;
  }

  /** Ciudades de la DIAN (c_ciudades_fe). */
  async ciudades(): Promise<Array<{ id: number; ciudad: string; depto: string; zip: string }>> {
    const f = await this.filas(
      sql`SELECT rowid, ciudad, depto, zip FROM ${t('c_ciudades_fe')} ORDER BY ciudad`,
    );
    return f.map((o) => ({
      id: n(o.rowid),
      ciudad: s(o.ciudad),
      depto: s(o.depto),
      zip: s(o.zip),
    }));
  }

  async ciudad(id: number): Promise<{ ciudad: string; zip: string } | null> {
    const [o] = await this.filas(
      sql`SELECT ciudad, zip FROM ${t('c_ciudades_fe')} WHERE rowid = ${id}`,
    );
    return o ? { ciudad: s(o.ciudad), zip: s(o.zip) } : null;
  }

  async ciiu(): Promise<Array<{ codigo: string; descripcion: string }>> {
    const f = await this.filas(
      sql`SELECT codigo, descripcion FROM ${t('c_codigos_ciiu')} ORDER BY codigo`,
    );
    return f.map((o) => ({ codigo: s(o.codigo), descripcion: s(o.descripcion) }));
  }

  async clasificacionesTributarias(): Promise<Array<{ code: string; label: string }>> {
    const f = await this.filas(
      sql`SELECT code, label FROM ${t('c_clasificacion_tributaria')} ORDER BY label`,
    );
    return f.map((o) => ({ code: s(o.code), label: s(o.label) }));
  }

  async autorretenciones(): Promise<Array<{ id: number; porcentaje: string }>> {
    const f = await this.filas(
      sql`SELECT rowid, porcentaje FROM ${t('c_tarifas_autoretencion')} ORDER BY porcentaje ASC`,
    );
    return f.map((o) => ({ id: n(o.rowid), porcentaje: s(o.porcentaje) }));
  }

  async autorretencionesIca(): Promise<Array<{ id: number; label: string }>> {
    const f = await this.filas(
      sql`SELECT rowid, label FROM ${t('c_tarifas_autoretencion_ica')} ORDER BY label ASC`,
    );
    return f.map((o) => ({ id: n(o.rowid), label: s(o.label) }));
  }

  /** integrosConfigTabsValorLegible: el texto que se elige en pantalla para las constantes con un id. */
  async legible(nombre: string, valor: string): Promise<string> {
    const consultas: Record<string, () => ReturnType<typeof sql>> = {
      MAIN_INFO_CLAS_TRIBUTARIA: () =>
        sql`SELECT label AS v FROM ${t('c_clasificacion_tributaria')} WHERE code = ${valor}`,
      MAIN_INFO_APE: () =>
        sql`SELECT CONCAT(codigo, ' - ', descripcion) AS v FROM ${t('c_codigos_ciiu')} WHERE codigo = ${valor}`,
      MAIN_INFO_AUTORETENCION: () =>
        sql`SELECT CONCAT(porcentaje, '%') AS v FROM ${t('c_tarifas_autoretencion')} WHERE rowid = ${Math.trunc(Number(valor)) || 0}`,
      MAIN_INFO_AUTORETEFUENTE: () =>
        sql`SELECT CONCAT(porcentaje, '%') AS v FROM ${t('c_tarifas_autoretencion')} WHERE rowid = ${Math.trunc(Number(valor)) || 0}`,
      MAIN_INFO_AUTORETEICA: () =>
        sql`SELECT label AS v FROM ${t('c_tarifas_autoretencion_ica')} WHERE rowid = ${Math.trunc(Number(valor)) || 0}`,
      MAIN_INFO_SOCIETE_TOWN_ID: () =>
        sql`SELECT CONCAT(ciudad, ' (', depto, ')') AS v FROM ${t('c_ciudades_fe')} WHERE rowid = ${Math.trunc(Number(valor)) || 0}`,
    };
    const q = consultas[nombre];
    if (!q) return valor;
    const [o] = await this.filas(q());
    return o && s(o.v) !== '' ? s(o.v) : valor;
  }

  /** Auditoría global de integros, módulo config_integros (el "documento" es la entidad). */
  async registrarAuditoria(
    tx: LegacyEjecutor,
    a: {
      entidad: number;
      idUsuario: number;
      ahora: string;
      cambios: CambioConfiguracion[];
      card: string;
    },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES ('config_integros', ${a.card}, 'config_integros', ${a.entidad}, NULL, ${a.idUsuario},
        ${a.ahora}, ${JSON.stringify(a.cambios)})`);
  }
}
