import { Inject, Injectable } from '@nestjs/common';
import {
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  type LegacyTx,
  PREFIJO_LEGADO,
} from '@erp/database';
import { sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;

/** Como json_encode de PHP: sin parámetros queda "[]" (lo que el agente ya recibe hoy). */
const parametrosJson = (p: Record<string, unknown>) =>
  Object.keys(p).length === 0 ? '[]' : JSON.stringify(p);

/** Empleado activo con su vínculo al lector (si lo tiene). */
export interface EmpleadoLectorFila {
  idUsuario: number;
  login: string;
  nombres: string;
  apellidos: string;
  cargo: string | null;
  email: string | null;
  celular: string | null;
  numero: string;
  sincronizado: boolean;
  tieneHuella: boolean;
  tieneRostro: boolean;
  fechaSync: string | null;
  esAdmin: boolean;
  /** El PIN no sale del servidor: solo si tiene uno. */
  tienePin: boolean;
}

/** Vínculo empleado ↔ employeeNo del lector (llx_integrostime_dispositivo_empleado). */
export interface MapeoLector {
  idUsuario: number;
  numero: string;
  sincronizado: boolean;
  esAdmin: boolean;
  pin: string;
}

export interface ComandoLectorFila {
  id: number;
  tipo: string;
  idUsuario: number;
  empleado: string;
  numero: string | null;
  estado: string;
  /** JSON del resultado tal como lo dejó el agente (sin limpiar). */
  resultado: string | null;
  fechaCreacion: string;
  fechaProcesado: string | null;
}

/**
 * Lector biométrico (custom/integrostime, IntegrosTimeDispositivo): el vínculo de cada empleado
 * con el lector y la cola de comandos que consume el agente local.
 */
@Injectable()
export class LectorRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(ej: LegacyEjecutor | null, consulta: ReturnType<typeof sql>) {
    const [r] = await (ej ?? this.db).execute(consulta);
    return r as unknown as Fila[];
  }

  /** listarEmpleadosDispositivo: empleados activos con su estado en el lector. */
  async empleados(entity: number): Promise<EmpleadoLectorFila[]> {
    const r = await this.filas(
      null,
      sql`SELECT u.rowid AS fk_user, u.login, u.firstname, u.lastname, cargo.descripcion AS job,
                 u.email, u.user_mobile, COALESCE(d.employee_no, '') AS employee_no,
                 COALESCE(d.sincronizado, 0) AS sincronizado,
                 COALESCE(d.tiene_huella, 0) AS tiene_huella,
                 COALESCE(d.tiene_rostro, 0) AS tiene_rostro, d.fecha_sync,
                 COALESCE(d.es_admin, 0) AS es_admin, COALESCE(d.pin, '') AS pin
          FROM ${t('user')} u
          LEFT JOIN ${t('c_nomina_roles')} cargo ON cargo.rowid = u.job
          LEFT JOIN ${t('integrostime_dispositivo_empleado')} d
                 ON d.fk_user = u.rowid AND d.status = 1
          WHERE u.statut = 1 AND u.employee = 1 AND (u.entity = 0 OR u.entity = ${entity})
          ORDER BY u.lastname, u.firstname, u.rowid`,
    );
    return r.map((f) => ({
      idUsuario: n(f.fk_user),
      login: texto(f.login) ?? '',
      nombres: texto(f.firstname) ?? '',
      apellidos: texto(f.lastname) ?? '',
      cargo: texto(f.job),
      email: texto(f.email),
      celular: texto(f.user_mobile),
      numero: texto(f.employee_no) ?? '',
      sincronizado: n(f.sincronizado) === 1,
      tieneHuella: n(f.tiene_huella) === 1,
      tieneRostro: n(f.tiene_rostro) === 1,
      fechaSync: texto(f.fecha_sync),
      esAdmin: n(f.es_admin) === 1,
      tienePin: (texto(f.pin) ?? '') !== '',
    }));
  }

  /** Empleado activo de la entidad (para no vincular a cualquiera). */
  async empleadoActivo(
    ej: LegacyEjecutor | null,
    idUsuario: number,
    entity: number,
  ): Promise<{ nombre: string } | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT firstname, lastname FROM ${t('user')}
          WHERE rowid = ${idUsuario} AND statut = 1 AND employee = 1
            AND (entity = 0 OR entity = ${entity})`,
    );
    if (!f) return null;
    return { nombre: `${texto(f.firstname) ?? ''} ${texto(f.lastname) ?? ''}`.trim() };
  }

  private aMapeo(f: Fila): MapeoLector {
    return {
      idUsuario: n(f.fk_user),
      numero: texto(f.employee_no) ?? '',
      sincronizado: n(f.sincronizado) === 1,
      esAdmin: n(f.es_admin) === 1,
      pin: texto(f.pin) ?? '',
    };
  }

  async mapeoPorUsuario(ej: LegacyEjecutor | null, idUsuario: number): Promise<MapeoLector | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT fk_user, employee_no, sincronizado, es_admin, pin
          FROM ${t('integrostime_dispositivo_empleado')}
          WHERE fk_user = ${idUsuario} AND status = 1 LIMIT 1`,
    );
    return f ? this.aMapeo(f) : null;
  }

  /**
   * listarMapeosNoAdmin: los vinculados al lector sin permiso de administrador en el equipo
   * (borrado en bloque), ordenados por id para bloquear siempre en el mismo orden.
   */
  async mapeosNoAdmin(ej: LegacyEjecutor | null): Promise<MapeoLector[]> {
    const r = await this.filas(
      ej,
      sql`SELECT fk_user, employee_no, sincronizado, es_admin, pin
          FROM ${t('integrostime_dispositivo_empleado')}
          WHERE status = 1 AND es_admin = 0
          ORDER BY fk_user`,
    );
    return r.map((f) => this.aMapeo(f));
  }

  async mapeoPorNumero(ej: LegacyEjecutor | null, numero: string): Promise<MapeoLector | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT fk_user, employee_no, sincronizado, es_admin, pin
          FROM ${t('integrostime_dispositivo_empleado')}
          WHERE employee_no = ${numero} AND status = 1 LIMIT 1`,
    );
    return f ? this.aMapeo(f) : null;
  }

  /** Una fila del empleado aunque esté inactiva (fk_user es único en la tabla). */
  async existeFila(tx: LegacyTx, idUsuario: number): Promise<boolean> {
    const r = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('integrostime_dispositivo_empleado')} WHERE fk_user = ${idUsuario}`,
    );
    return r.length > 0;
  }

  /** getSiguienteEmployeeNo: máximo numérico actual + 1. */
  async siguienteNumero(tx: LegacyTx): Promise<number> {
    const [f] = await this.filas(
      tx,
      sql`SELECT MAX(CAST(employee_no AS UNSIGNED)) AS maximo
          FROM ${t('integrostime_dispositivo_empleado')} WHERE status = 1`,
    );
    return n(f?.maximo) + 1;
  }

  /** guardarMapeo: crea el vínculo. */
  async insertarMapeo(
    tx: LegacyTx,
    m: {
      idUsuario: number;
      numero: string;
      pin: string;
      esAdmin: boolean;
      ahora: string;
      actor: number;
    },
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('integrostime_dispositivo_empleado')}
            (fk_user, employee_no, pin, es_admin, status, date_creation, fk_user_creat)
          VALUES (${m.idUsuario}, ${m.numero}, ${m.pin}, ${m.esAdmin ? 1 : 0}, 1, ${m.ahora},
                  ${m.actor})`,
    );
  }

  /** guardarMapeo sobre una fila existente (la reactiva si estaba inactiva). */
  async actualizarMapeo(
    tx: LegacyTx,
    m: { idUsuario: number; numero: string; pin: string; esAdmin: boolean },
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('integrostime_dispositivo_empleado')}
          SET employee_no = ${m.numero}, pin = ${m.pin}, es_admin = ${m.esAdmin ? 1 : 0},
              status = 1
          WHERE fk_user = ${m.idUsuario}`,
    );
  }

  /** eliminarMapeo: borra la fila (no solo status = 0). */
  async borrarMapeo(tx: LegacyTx, idUsuario: number): Promise<void> {
    await tx.execute(
      sql`DELETE FROM ${t('integrostime_dispositivo_empleado')} WHERE fk_user = ${idUsuario}`,
    );
  }

  /** crearComando: lo deja 'pendiente' para el agente local. */
  async crearComando(
    tx: LegacyTx,
    c: {
      tipo: string;
      idUsuario: number;
      numero: string | null;
      parametros: Record<string, unknown>;
      ahora: string;
      actor: number;
    },
  ): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('integrostime_dispositivo_comando')}
            (tipo, fk_user, employee_no, parametros, estado, date_creation, fk_user_creat)
          VALUES (${c.tipo}, ${c.idUsuario}, ${c.numero}, ${parametrosJson(c.parametros)},
                  'pendiente', ${c.ahora}, ${c.actor})`,
    );
    return (r as unknown as { insertId: number }).insertId;
  }

  private aComando(f: Fila): ComandoLectorFila {
    return {
      id: n(f.rowid),
      tipo: texto(f.tipo) ?? '',
      idUsuario: n(f.fk_user),
      empleado: `${texto(f.firstname) ?? ''} ${texto(f.lastname) ?? ''}`.trim(),
      numero: texto(f.employee_no),
      estado: texto(f.estado) ?? '',
      resultado: texto(f.resultado),
      fechaCreacion: texto(f.date_creation) ?? '',
      fechaProcesado: texto(f.date_procesado),
    };
  }

  /** listarComandos: los más recientes primero (sin los parámetros: llevan fotos y el PIN). */
  async comandos(limite: number): Promise<ComandoLectorFila[]> {
    const r = await this.filas(
      null,
      sql`SELECT c.rowid, c.tipo, c.fk_user, c.employee_no, c.estado, c.resultado,
                 c.date_creation, c.date_procesado, u.firstname, u.lastname
          FROM ${t('integrostime_dispositivo_comando')} c
          LEFT JOIN ${t('user')} u ON u.rowid = c.fk_user
          ORDER BY c.date_creation DESC, c.rowid DESC
          LIMIT ${limite}`,
    );
    return r.map((f) => this.aComando(f));
  }

  async comando(id: number): Promise<ComandoLectorFila | null> {
    const [f] = await this.filas(
      null,
      sql`SELECT c.rowid, c.tipo, c.fk_user, c.employee_no, c.estado, c.resultado,
                 c.date_creation, c.date_procesado, u.firstname, u.lastname
          FROM ${t('integrostime_dispositivo_comando')} c
          LEFT JOIN ${t('user')} u ON u.rowid = c.fk_user
          WHERE c.rowid = ${id}`,
    );
    return f ? this.aComando(f) : null;
  }
}
