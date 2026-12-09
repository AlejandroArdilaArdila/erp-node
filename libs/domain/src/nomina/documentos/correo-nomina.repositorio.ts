import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { entero, texto } from '../comun/valores.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const dia = (c: SQL) => sql`DATE_FORMAT(${c}, '%Y-%m-%d')`;

export interface NominaCorreo {
  id: number;
  ref: string;
  estado: number;
  inicio: string;
  fin: string;
  pago: string;
}

export interface EmpleadoCorreo {
  idFila: number;
  idUsuario: number;
  nombres: string;
  apellidos: string;
  cedula: string;
  /** Correo del usuario y el personal (el primero que sirva). */
  correos: string[];
}

export interface UsuarioCorreo {
  nombre: string;
  email: string;
  alias: string;
  firma: string;
}

export interface PlantillaCorreo {
  id: number;
  nombre: string;
  asunto: string;
  mensaje: string;
  /** Del tipo de los desprendibles (nomina_send); las demás son de uso general ('all'). */
  propia: boolean;
}

/** Lecturas del envío de desprendibles por correo (NominaCorreo de custom/nomina). */
@Injectable()
export class CorreoNominaRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  async nomina(id: number): Promise<NominaCorreo | null> {
    const [o] = await this.filas(
      sql`SELECT rowid, ref, status, ${dia(sql`fechainicio`)} AS inicio, ${dia(sql`fechafin`)} AS fin,
                 ${dia(sql`fechaconsignacion`)} AS pago
          FROM ${t('liquidaciones_totales')} WHERE rowid = ${id}`,
    );
    if (!o) return null;
    return {
      id: entero(o.rowid),
      ref: texto(o.ref) ?? '',
      estado: entero(o.status),
      inicio: texto(o.inicio) ?? '',
      fin: texto(o.fin) ?? '',
      pago: texto(o.pago) ?? '',
    };
  }

  /** Empleados de la nómina (sin los quitados: status 3); con idUsuario, solo ese. */
  async empleados(idNomina: number, idUsuario = 0): Promise<EmpleadoCorreo[]> {
    const r = await this.filas(
      sql`SELECT nl.rowid, nl.fk_user, u.firstname, u.lastname, u.email, u.personal_email, ue.cedula
          FROM ${t('nomina_liquidador')} nl
          LEFT JOIN ${t('user')} u ON u.rowid = nl.fk_user
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          WHERE nl.fk_liquidaciones_totales = ${idNomina} AND nl.status <> 3
            ${idUsuario > 0 ? sql`AND nl.fk_user = ${idUsuario}` : sql``}
          ORDER BY u.lastname, u.firstname`,
    );
    return r.map((o) => ({
      idFila: entero(o.rowid),
      idUsuario: entero(o.fk_user),
      nombres: texto(o.firstname) ?? '',
      apellidos: texto(o.lastname) ?? '',
      cedula: texto(o.cedula) ?? '',
      correos: [texto(o.email), texto(o.personal_email)]
        .map((c) => (c ?? '').trim())
        .filter(Boolean),
    }));
  }

  /** Quien envía: nombre, correo, alias y firma. */
  async usuario(id: number): Promise<UsuarioCorreo> {
    const [o] = await this.filas(
      sql`SELECT firstname, lastname, email, signature FROM ${t('user')} WHERE rowid = ${id}`,
    );
    return {
      nombre: `${texto(o?.firstname) ?? ''} ${texto(o?.lastname) ?? ''}`.trim(),
      email: (texto(o?.email) ?? '').trim(),
      // Esta versión de Dolibarr no tiene llx_user.email_aliases (el PHP lo lee vacío).
      alias: '',
      firma: texto(o?.signature) ?? '',
    };
  }

  /** Perfiles de envío activos (públicos o del usuario), en su orden. */
  async perfilesEnvio(
    idUsuario: number,
  ): Promise<Array<{ id: number; nombre: string; email: string }>> {
    const r = await this.filas(
      sql`SELECT rowid, label, email FROM ${t('c_email_senderprofile')}
          WHERE active = 1 AND (private = 0 OR private = ${idUsuario}) ORDER BY position`,
    );
    return r.map((o) => ({
      id: entero(o.rowid),
      nombre: texto(o.label) ?? '',
      email: texto(o.email) ?? '',
    }));
  }

  /**
   * Plantillas de desprendible (nomina_send) y de uso general (all): primero las del tipo (la
   * predeterminada adelante), luego las generales.
   */
  async plantillas(idUsuario: number, entidad: number): Promise<PlantillaCorreo[]> {
    const r = await this.filas(
      sql`SELECT rowid, label, topic, content, type_template FROM ${t('c_email_templates')}
          WHERE type_template IN ('nomina_send', 'all') AND active = 1 AND entity IN (0, ${entidad})
            AND (private = 0 OR fk_user = ${idUsuario})
          ORDER BY (type_template = 'nomina_send') DESC, defaultfortype DESC, position, label`,
    );
    return r.map((o) => ({
      id: entero(o.rowid),
      nombre: texto(o.label) ?? '',
      asunto: texto(o.topic) ?? '',
      mensaje: texto(o.content) ?? '',
      propia: texto(o.type_template) === 'nomina_send',
    }));
  }
}
