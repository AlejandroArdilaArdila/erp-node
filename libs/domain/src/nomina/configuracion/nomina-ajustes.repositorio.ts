import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import type { CambioAuditoria } from './auditoria-nomina.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;

export interface OpcionAjuste {
  valor: string;
  label: string;
}

/**
 * Listas de la pantalla de Ajustes de nómina (custom/nomina/admin/setup.php) y su auditoría
 * config_nomina. Lee (sin escribir) llx_c_ciudades_fe y llx_c_integros_tipos_nota_contable,
 * diccionarios de otros módulos que aún no exponen estas listas.
 */
@Injectable()
export class NominaAjustesRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /** Ciudades activas de la DIAN: código de 5 dígitos (departamento + municipio). */
  async ciudades(): Promise<OpcionAjuste[]> {
    const f = await this.filas(
      sql`SELECT code, depto, ciudad FROM ${t('c_ciudades_fe')} WHERE active = 1 ORDER BY ciudad, depto`,
    );
    return f.map((o) => ({
      valor: texto(o.code),
      label: `${texto(o.ciudad)} (${texto(o.depto)}) - ${texto(o.code)}`,
    }));
  }

  /** Tipos de nota contable activos con numeración (máscara), para las causaciones de nómina. */
  async tiposNota(): Promise<OpcionAjuste[]> {
    const f = await this.filas(
      sql`SELECT rowid, label, mascara FROM ${t('c_integros_tipos_nota_contable')} WHERE active = 1 ORDER BY label`,
    );
    return f
      .filter((o) => texto(o.mascara).trim() !== '')
      .map((o) => ({ valor: texto(o.rowid), label: texto(o.label) }));
  }

  /** getSeguridadSocial($code): filas activas del código (RIESGO_ARL con su porcentaje). */
  async seguridadSocial(code: 'ARL' | 'CAJA' | 'RIESGO_ARL'): Promise<OpcionAjuste[]> {
    const f = await this.filas(
      sql`SELECT rowid, descripcion, valor FROM ${t('c_nomina_configuracion_seguridad_social')} WHERE active = 1 AND code = ${code}`,
    );
    return f.map((o) => ({
      valor: texto(o.rowid),
      label:
        code === 'RIESGO_ARL'
          ? `${texto(o.valor)} - ${texto(o.descripcion)}`
          : texto(o.descripcion),
    }));
  }

  /** Auditoría global de integros, módulo config_nomina (pestaña Ajustes); sin evento de agenda. */
  async registrarAuditoria(
    tx: LegacyEjecutor,
    a: { entidad: number; idUsuario: number; ahora: string; cambios: CambioAuditoria[] },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES ('config_nomina', '/custom/nomina/admin/setup.php', 'config_nomina', ${a.entidad}, NULL,
        ${a.idUsuario}, ${a.ahora}, ${JSON.stringify(a.cambios)})`);
  }
}
