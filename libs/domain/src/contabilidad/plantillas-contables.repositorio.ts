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
import { recortarDetalle } from './plantillas-contables.reglas.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const nulo = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : texto(v);
const n = (v: unknown) => Number(v ?? 0);
const nombreUsuario = (alias: string) =>
  `NULLIF(TRIM(CONCAT(COALESCE(${alias}.firstname, ''), ' ', COALESCE(${alias}.lastname, ''))), '')`;

/** Columnas del listado de plantillas (como la grilla de plantillas_conf.php). */
export const CAMPOS_PLANTILLA = {
  ref: { sql: 'ipc.ref', tipo: 'texto' },
  fechaCreacion: { sql: 'DATE(ipc.date_creation)', tipo: 'fecha' },
  creador: { sql: nombreUsuario('uc'), tipo: 'texto' },
  fechaModificacion: { sql: 'DATE(ipc.date_modification)', tipo: 'fecha' },
  modificador: { sql: nombreUsuario('um'), tipo: 'texto' },
  cuentas: {
    sql: `(SELECT COUNT(*) FROM ${P}integros_plantillas_contables_cuentas x WHERE x.fk_plantilla = ipc.rowid)`,
    tipo: 'numero',
  },
  productos: {
    sql: `(SELECT COUNT(*) FROM ${P}product_extrafields x WHERE x.fk_plantilla_contable = ipc.rowid)`,
    tipo: 'numero',
  },
} satisfies Record<string, CampoGrilla>;
export type CampoPlantilla = keyof typeof CAMPOS_PLANTILLA;

/** Columnas del historial (llx_integros_plantillas_historial). */
export const CAMPOS_HISTORIAL_PLANTILLA = {
  fecha: { sql: 'h.tms', tipo: 'fecha' },
  usuario: { sql: nombreUsuario('u'), tipo: 'texto' },
  accion: {
    sql: 'h.tipo_accion',
    tipo: 'lista',
    valores: [
      'crear',
      'editar',
      'eliminar',
      'clonar',
      'importar',
      'cuenta_agregar',
      'cuenta_editar',
      'cuenta_eliminar',
    ],
  },
  referencia: { sql: 'h.referencia', tipo: 'texto' },
  descripcion: { sql: 'h.descripcion', tipo: 'texto' },
} satisfies Record<string, CampoGrilla>;
export type CampoHistorialPlantilla = keyof typeof CAMPOS_HISTORIAL_PLANTILLA;

export interface PlantillaFila {
  id: number;
  ref: string;
  fechaCreacion: string | null;
  creador: string | null;
  fechaModificacion: string | null;
  modificador: string | null;
  /** Líneas (cuentas) de la plantilla. */
  cuentas: number;
  /** Productos que la usan (no se puede eliminar si hay alguno). */
  productos: number;
}

export interface LineaPlantilla {
  id: number;
  idTipoDocumento: number;
  tipoDocumento: string | null;
  idTipoContribuyente: number;
  tipoContribuyente: string | null;
  cuenta: string;
  nombreCuenta: string | null;
  naturaleza: 'D' | 'C';
  /** Rol contable de la línea: el grupo propio o, si es null, el de la cuenta en el PUC. */
  idGrupoOverride: number | null;
  /** Grupo efectivo (el override o el de la cuenta). */
  grupo: string | null;
  /** Forma de pago heredada (integros ya no la edita; se conserva y se copia al clonar). */
  idFormaPago: number | null;
  formaPago: string | null;
}

export interface Plantilla extends PlantillaFila {
  lineas: LineaPlantilla[];
}

export interface CatalogosPlantilla {
  tiposDocumento: Array<{ id: number; nombre: string }>;
  tiposContribuyente: Array<{ id: number; nombre: string }>;
  grupos: Array<{ id: number; nombre: string }>;
}

export interface ValoresLinea {
  tipo_doc: number;
  tipo_contribuyente: number;
  cuenta: number;
  naturaleza: 'D' | 'C';
  fk_grupo_cuenta_override: number | null;
}

export interface HistorialPlantillaFila {
  id: number;
  fecha: string;
  usuario: string | null;
  accion: string;
  idPlantilla: number | null;
  referencia: string | null;
  descripcion: string | null;
  detalle: string | null;
}

const DESDE = sql.raw(`${P}integros_plantillas_contables ipc
  LEFT JOIN ${P}user uc ON uc.rowid = ipc.fk_user_author
  LEFT JOIN ${P}user um ON um.rowid = ipc.fk_user_modif`);

const COLUMNAS = sql.raw(`ipc.rowid, ipc.ref,
  ${CAMPOS_PLANTILLA.fechaCreacion.sql} AS fecha_creacion, ${CAMPOS_PLANTILLA.creador.sql} AS creador,
  ${CAMPOS_PLANTILLA.fechaModificacion.sql} AS fecha_modificacion,
  ${CAMPOS_PLANTILLA.modificador.sql} AS modificador,
  ${CAMPOS_PLANTILLA.cuentas.sql} AS cuentas, ${CAMPOS_PLANTILLA.productos.sql} AS productos`);

/** Fecha válida o null (hay plantillas con 0000-00-00). */
const fecha = (v: unknown): string | null => {
  const s = nulo(v);
  return s && !s.startsWith('0000') ? s : null;
};

function aFila(f: Fila): PlantillaFila {
  return {
    id: n(f.rowid),
    ref: texto(f.ref),
    fechaCreacion: fecha(f.fecha_creacion),
    creador: nulo(f.creador),
    fechaModificacion: fecha(f.fecha_modificacion),
    modificador: nulo(f.modificador),
    cuentas: n(f.cuentas),
    productos: n(f.productos),
  };
}

const idONulo = (v: unknown) => (v === null || v === undefined || n(v) <= 0 ? null : n(v));

/**
 * Plantillas contables (llx_integros_plantillas_contables y _cuentas): listado, ficha con sus
 * líneas, escritura, historial propio (llx_integros_plantillas_historial) y auditoría global.
 */
@Injectable()
export class PlantillasContablesRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor | LegacyDb = this.db): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  async consultar(
    c: ConsultaGrilla<CampoPlantilla>,
  ): Promise<{ filas: PlantillaFila[]; total: number }> {
    const where = condicionesGrilla(CAMPOS_PLANTILLA, c.filtros);
    const [conteo, filas] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS total FROM ${DESDE} WHERE ${where}`),
      this.filas(
        sql`SELECT ${COLUMNAS} FROM ${DESDE} WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_PLANTILLA, c.orden, sql`ipc.ref, ipc.rowid`, 'ipc.rowid')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { total: n(conteo[0]?.total), filas: filas.map(aFila) };
  }

  async ficha(id: number, ej: LegacyEjecutor | LegacyDb = this.db): Promise<PlantillaFila | null> {
    const [f] = await this.filas(sql`SELECT ${COLUMNAS} FROM ${DESDE} WHERE ipc.rowid = ${id}`, ej);
    return f ? aFila(f) : null;
  }

  async lineas(
    idPlantilla: number,
    ej: LegacyEjecutor | LegacyDb = this.db,
    idLinea: number | null = null,
  ): Promise<LineaPlantilla[]> {
    const f = await this.filas(
      sql`SELECT l.rowid, l.tipo_doc, td.label AS tipo_doc_label, l.tipo_contribuyente,
                 ct.label AS contribuyente_label, l.cuenta, cc.nombre AS cuenta_nombre, l.naturaleza,
                 l.fk_grupo_cuenta_override, ac.label AS grupo, l.forma_pago, pa.libelle AS forma
          FROM ${t('integros_plantillas_contables_cuentas')} l
          LEFT JOIN ${t('c_tipos_documentos')} td ON td.rowid = l.tipo_doc
          LEFT JOIN ${t('c_clasificacion_tributaria')} ct ON ct.rowid = l.tipo_contribuyente
          LEFT JOIN ${t('cuentas_contables')} cc ON cc.codigo = l.cuenta
          LEFT JOIN ${t('c_accounting_category')} ac
            ON ac.rowid = COALESCE(l.fk_grupo_cuenta_override, cc.fk_grupo_cuenta)
          LEFT JOIN ${t('c_paiement')} pa ON pa.id = l.forma_pago AND l.forma_pago > 0
          WHERE ${idLinea === null ? sql`l.fk_plantilla = ${idPlantilla}` : sql`l.rowid = ${idLinea}`}
          ORDER BY l.tipo_doc, l.tipo_contribuyente, l.rowid`,
      ej,
    );
    return f.map((o) => ({
      id: n(o.rowid),
      idTipoDocumento: n(o.tipo_doc),
      tipoDocumento: nulo(o.tipo_doc_label),
      idTipoContribuyente: n(o.tipo_contribuyente),
      tipoContribuyente: nulo(o.contribuyente_label),
      cuenta: texto(o.cuenta),
      nombreCuenta: nulo(o.cuenta_nombre),
      naturaleza: texto(o.naturaleza) === 'C' ? 'C' : 'D',
      idGrupoOverride: idONulo(o.fk_grupo_cuenta_override),
      grupo: nulo(o.grupo),
      idFormaPago: idONulo(o.forma_pago),
      formaPago: nulo(o.forma),
    }));
  }

  /** Referencia y fecha de creación tal cual (para la foto de la auditoría). */
  async cabecera(
    id: number,
    ej: LegacyEjecutor | LegacyDb = this.db,
  ): Promise<{ ref: string; fechaCreacionCompleta: string | null } | null> {
    const [f] = await this.filas(
      sql`SELECT ref, date_creation FROM ${t('integros_plantillas_contables')} WHERE rowid = ${id}`,
      ej,
    );
    return f ? { ref: texto(f.ref), fechaCreacionCompleta: nulo(f.date_creation) } : null;
  }

  /** Plantilla a la que pertenece una línea (null si no existe). */
  async plantillaDeLinea(idLinea: number, ej: LegacyEjecutor | LegacyDb = this.db) {
    const [f] = await this.filas(
      sql`SELECT fk_plantilla FROM ${t('integros_plantillas_contables_cuentas')}
          WHERE rowid = ${idLinea}`,
      ej,
    );
    return f ? n(f.fk_plantilla) : null;
  }

  async catalogos(): Promise<CatalogosPlantilla> {
    const [tipos, contribuyentes, grupos] = await Promise.all([
      this.filas(sql`SELECT rowid, label FROM ${t('c_tipos_documentos')} ORDER BY rowid`),
      this.filas(sql`SELECT rowid, label FROM ${t('c_clasificacion_tributaria')} ORDER BY rowid`),
      this.filas(
        sql`SELECT rowid, label FROM ${t('c_accounting_category')} WHERE active = 1 ORDER BY label`,
      ),
    ]);
    const a = (f: Fila[]) => f.map((o) => ({ id: n(o.rowid), nombre: texto(o.label) }));
    return { tiposDocumento: a(tipos), tiposContribuyente: a(contribuyentes), grupos: a(grupos) };
  }

  async existeEnCatalogo(
    tabla: 'c_tipos_documentos' | 'c_clasificacion_tributaria' | 'c_accounting_category',
    id: number,
  ): Promise<boolean> {
    const [f] = await this.filas(sql`SELECT 1 AS si FROM ${t(tabla)} WHERE rowid = ${id} LIMIT 1`);
    return !!f;
  }

  async nombreCuenta(codigo: string): Promise<string | null> {
    const [f] = await this.filas(
      sql`SELECT nombre FROM ${t('cuentas_contables')} WHERE codigo = ${codigo} LIMIT 1`,
    );
    return f ? texto(f.nombre) : null;
  }

  async refRepetida(ref: string, excepto: number | null, ej: LegacyEjecutor): Promise<boolean> {
    const [f] = await this.filas(
      sql`SELECT 1 AS si FROM ${t('integros_plantillas_contables')} WHERE ref = ${ref}
          ${excepto === null ? sql`` : sql`AND rowid <> ${excepto}`} LIMIT 1`,
      ej,
    );
    return !!f;
  }

  /** La misma combinación ya está en la plantilla (el rol contable distingue la línea). */
  async lineaRepetida(
    ej: LegacyEjecutor,
    idPlantilla: number,
    v: ValoresLinea,
    exceptoLinea: number | null,
  ): Promise<boolean> {
    const [f] = await this.filas(
      sql`SELECT 1 AS si FROM ${t('integros_plantillas_contables_cuentas')}
          WHERE fk_plantilla = ${idPlantilla} AND tipo_doc = ${v.tipo_doc}
            AND tipo_contribuyente = ${v.tipo_contribuyente} AND cuenta = ${v.cuenta}
            AND naturaleza = ${v.naturaleza}
            AND ${
              v.fk_grupo_cuenta_override === null
                ? sql`fk_grupo_cuenta_override IS NULL`
                : sql`fk_grupo_cuenta_override = ${v.fk_grupo_cuenta_override}`
            }
            ${exceptoLinea === null ? sql`` : sql`AND rowid <> ${exceptoLinea}`}
          LIMIT 1`,
      ej,
    );
    return !!f;
  }

  async productosQueUsan(id: number, ej: LegacyEjecutor | LegacyDb = this.db): Promise<number> {
    const [f] = await this.filas(
      sql`SELECT COUNT(*) AS n FROM ${t('product_extrafields')} WHERE fk_plantilla_contable = ${id}`,
      ej,
    );
    return n(f?.n);
  }

  async insertarPlantilla(
    tx: LegacyEjecutor,
    ref: string,
    idUsuario: number,
    ahora: string,
  ): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('integros_plantillas_contables')}
            (ref, fk_user_author, date_creation, fk_user_modif, date_modification)
          VALUES (${ref}, ${idUsuario}, ${ahora}, ${idUsuario}, ${ahora})`,
    );
    return n((r as unknown as { insertId: number }).insertId);
  }

  /** Cambia la referencia (si se da) y marca quién y cuándo modificó. */
  async tocarPlantilla(
    tx: LegacyEjecutor,
    id: number,
    idUsuario: number,
    ahora: string,
    ref?: string,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('integros_plantillas_contables')}
          SET ${ref === undefined ? sql`` : sql`ref = ${ref},`} fk_user_modif = ${idUsuario},
              date_modification = ${ahora}
          WHERE rowid = ${id}`,
    );
  }

  async insertarLinea(tx: LegacyEjecutor, idPlantilla: number, v: ValoresLinea): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('integros_plantillas_contables_cuentas')}
            (fk_plantilla, tipo_doc, tipo_contribuyente, cuenta, naturaleza, fk_grupo_cuenta_override)
          VALUES (${idPlantilla}, ${v.tipo_doc}, ${v.tipo_contribuyente}, ${v.cuenta},
                  ${v.naturaleza}, ${v.fk_grupo_cuenta_override})`,
    );
    return n((r as unknown as { insertId: number }).insertId);
  }

  async actualizarLinea(tx: LegacyEjecutor, idLinea: number, v: ValoresLinea): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('integros_plantillas_contables_cuentas')}
          SET tipo_doc = ${v.tipo_doc}, tipo_contribuyente = ${v.tipo_contribuyente},
              cuenta = ${v.cuenta}, naturaleza = ${v.naturaleza},
              fk_grupo_cuenta_override = ${v.fk_grupo_cuenta_override}
          WHERE rowid = ${idLinea}`,
    );
  }

  async borrarLinea(tx: LegacyEjecutor, idLinea: number): Promise<void> {
    await tx.execute(
      sql`DELETE FROM ${t('integros_plantillas_contables_cuentas')} WHERE rowid = ${idLinea}`,
    );
  }

  /** Copia todas las líneas (con forma de pago y rol contable). Devuelve cuántas copió. */
  async copiarLineas(tx: LegacyEjecutor, origen: number, destino: number): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('integros_plantillas_contables_cuentas')}
            (fk_plantilla, tipo_doc, tipo_contribuyente, forma_pago, cuenta, naturaleza,
             fk_grupo_cuenta_override)
          SELECT ${destino}, tipo_doc, tipo_contribuyente, forma_pago, cuenta, naturaleza,
                 fk_grupo_cuenta_override
          FROM ${t('integros_plantillas_contables_cuentas')}
          WHERE fk_plantilla = ${origen} ORDER BY rowid`,
    );
    return n((r as unknown as { affectedRows: number }).affectedRows);
  }

  async borrarPlantilla(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(
      sql`DELETE FROM ${t('integros_plantillas_contables_cuentas')} WHERE fk_plantilla = ${id}`,
    );
    await tx.execute(sql`DELETE FROM ${t('integros_plantillas_contables')} WHERE rowid = ${id}`);
  }

  /** Bloquea la plantilla (para que dos personas no la cambien a la vez). */
  async bloquear(tx: LegacyEjecutor, id: number): Promise<boolean> {
    const [f] = await this.filas(
      sql`SELECT rowid FROM ${t('integros_plantillas_contables')} WHERE rowid = ${id} FOR UPDATE`,
      tx,
    );
    return !!f;
  }

  async historial(
    c: ConsultaGrilla<CampoHistorialPlantilla>,
    idPlantilla: number | null,
  ): Promise<{ filas: HistorialPlantillaFila[]; total: number }> {
    const where = sql`${condicionesGrilla(CAMPOS_HISTORIAL_PLANTILLA, c.filtros)}
      ${idPlantilla === null ? sql`` : sql`AND h.fk_plantilla = ${idPlantilla}`}`;
    const desde = sql`${t('integros_plantillas_historial')} h LEFT JOIN ${t('user')} u ON u.rowid = h.fk_user`;
    const [conteo, filas] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS total FROM ${desde} WHERE ${where}`),
      this.filas(
        sql`SELECT h.rowid, h.tms, ${sql.raw(CAMPOS_HISTORIAL_PLANTILLA.usuario.sql)} AS usuario,
                   h.tipo_accion, h.fk_plantilla, h.referencia, h.descripcion, h.detalle
            FROM ${desde} WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_HISTORIAL_PLANTILLA, c.orden, sql`h.rowid DESC`, 'h.rowid')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return {
      total: n(conteo[0]?.total),
      filas: filas.map((o) => ({
        id: n(o.rowid),
        fecha: texto(o.tms),
        usuario: nulo(o.usuario),
        accion: texto(o.tipo_accion),
        idPlantilla: idONulo(o.fk_plantilla),
        referencia: nulo(o.referencia),
        descripcion: nulo(o.descripcion),
        detalle: nulo(o.detalle),
      })),
    };
  }

  async registrarHistorial(
    tx: LegacyEjecutor,
    h: {
      idUsuario: number;
      ahora: string;
      accion: string;
      idPlantilla: number | null;
      referencia: string | null;
      descripcion: string;
      detalle: string | null;
    },
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('integros_plantillas_historial')}
            (tms, fk_user, tipo_accion, fk_plantilla, referencia, descripcion, detalle)
          VALUES (${h.ahora}, ${h.idUsuario}, ${h.accion}, ${h.idPlantilla},
                  ${h.referencia === null ? null : h.referencia.slice(0, 128)},
                  ${h.descripcion.slice(0, 255)}, ${h.detalle ? recortarDetalle(h.detalle) : null})`,
    );
  }

  /** Auditoría global de integros (integrosConfigContableIniciar('plantillas_contables', ...)). */
  async registrarAuditoria(
    tx: LegacyEjecutor,
    a: {
      id: number;
      idUsuario: number;
      ahora: string;
      pestana: 'ficha' | 'listado';
      cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>;
    },
  ): Promise<void> {
    const card = `/custom/integros/src/configuracion/${
      a.pestana === 'ficha' ? 'plantillas_form.php' : 'plantillas_conf.php'
    }`;
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES ('plantillas_contables', ${card}, 'integros_plantillas_contables', ${a.id},
        NULL, ${a.idUsuario}, ${a.ahora}, ${JSON.stringify(a.cambios)})`);
  }
}
