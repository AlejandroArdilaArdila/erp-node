import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined ? null : typeof v === 'string' ? v : `${v as number}`;

/** Un tipo de costo (llx_integros_tipo_costo). */
export interface TipoCosto {
  id: number;
  codigo: string;
  nombre: string;
  porHoras: boolean;
  posicion: number;
  activo: boolean;
  usos: number;
}

/** Columnas de llx_integros_factura_costo que se escriben (como api_costosfactura /save). */
export interface DatosCosto {
  idTipo: number;
  idLinea: number | null;
  idEmpleado: number | null;
  tipoHora: string | null;
  recargo: string | null;
  salarioBase: string | null;
  horasMes: string | null;
  idCentro: number | null;
  fecha: string;
  descripcion: string | null;
  cantidad: string;
  valorUnitario: string;
  total: string;
}

/** Costo guardado, para la foto de la auditoría. */
export interface CostoGuardado {
  id: number;
  idTipo: number;
  tipo: string | null;
  fecha: string;
  descripcion: string | null;
  tipoHora: string | null;
  cantidad: string;
  valorUnitario: string;
  total: string;
  idEmpleado: number | null;
  empleado: string | null;
  centro: string | null;
  idLinea: number | null;
  lineaRef: string | null;
  lineaDescripcion: string | null;
  origen: string;
  salarioBase: string | null;
  horasMes: string | null;
  recargo: string | null;
}

/** Escrituras de la pestaña Costos y utilidad (custom/integros/class/api_costosfactura.class.php). */
@Injectable()
export class CostosFacturaWebRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(ej: LegacyEjecutor | LegacyDb, consulta: ReturnType<typeof sql>) {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  async tipos(entity: number, ej: LegacyEjecutor | LegacyDb = this.db): Promise<TipoCosto[]> {
    const f = await this.filas(
      ej,
      sql`SELECT t.rowid, t.codigo, t.label, t.es_mano_obra, t.position, t.active,
            (SELECT COUNT(*) FROM ${t('integros_factura_costo')} c WHERE c.fk_tipo_costo = t.rowid) AS usos
          FROM ${t('integros_tipo_costo')} t WHERE t.entity IN (0, ${entity})
          ORDER BY t.position, t.label`,
    );
    return f.map((x) => ({
      id: Number(x.rowid),
      codigo: texto(x.codigo) ?? '',
      nombre: texto(x.label) ?? '',
      porHoras: Number(x.es_mano_obra) === 1,
      posicion: Number(x.position ?? 0),
      activo: Number(x.active) === 1,
      usos: Number(x.usos ?? 0),
    }));
  }

  async empleados(entity: number): Promise<Array<{ id: number; nombre: string }>> {
    const f = await this.filas(
      this.db,
      sql`SELECT rowid, firstname, lastname, login FROM ${t('user')}
          WHERE statut = 1 AND entity IN (0, ${entity}) ORDER BY lastname, firstname`,
    );
    return f.map((x) => {
      const n = `${texto(x.firstname) ?? ''} ${texto(x.lastname) ?? ''}`.trim();
      return { id: Number(x.rowid), nombre: n !== '' ? n : (texto(x.login) ?? '') };
    });
  }

  async centros(): Promise<Array<{ id: number; nombre: string }>> {
    const f = await this.filas(
      this.db,
      sql`SELECT rowid, titulo FROM ${t('integros_centros_costos')} ORDER BY titulo`,
    );
    return f.map((x) => ({ id: Number(x.rowid), nombre: texto(x.titulo) ?? '' }));
  }

  async lineas(
    idFactura: number,
  ): Promise<Array<{ id: number; ref: string; nombre: string; total: string }>> {
    const f = await this.filas(
      this.db,
      sql`SELECT fd.rowid, fd.total_ht, COALESCE(p.ref, '') AS ref,
            COALESCE(p.label, fd.description, '') AS label
          FROM ${t('facturedet')} fd LEFT JOIN ${t('product')} p ON p.rowid = fd.fk_product
          WHERE fd.fk_facture = ${idFactura} ORDER BY fd.rang, fd.rowid`,
    );
    return f.map((x) => ({
      id: Number(x.rowid),
      ref: texto(x.ref) ?? '',
      nombre: (texto(x.label) ?? '').replace(/<[^>]*>/g, '').slice(0, 60),
      total: texto(x.total_ht) ?? '0',
    }));
  }

  async salario(
    idUsuario: number,
    ej: LegacyEjecutor | LegacyDb = this.db,
  ): Promise<string | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT salary FROM ${t('user')} WHERE rowid = ${idUsuario}`,
    );
    return f ? (texto(f.salary) ?? '0') : null;
  }

  async lineaDeFactura(tx: LegacyEjecutor, idLinea: number, idFactura: number): Promise<boolean> {
    const [f] = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('facturedet')} WHERE rowid = ${idLinea} AND fk_facture = ${idFactura}`,
    );
    return !!f;
  }

  /** Costos de la factura con lo que muestra la foto de la auditoría (por rowid). */
  async costos(
    idFactura: number,
    ej: LegacyEjecutor | LegacyDb = this.db,
  ): Promise<CostoGuardado[]> {
    const f = await this.filas(
      ej,
      sql`SELECT c.*, t.label AS tipo, cc.titulo AS centro, fd.description AS linea, p.ref AS linea_ref,
            u.login AS emp_login, TRIM(CONCAT(COALESCE(u.firstname, ''), ' ', COALESCE(u.lastname, ''))) AS emp_nombre
          FROM ${t('integros_factura_costo')} c
          LEFT JOIN ${t('integros_tipo_costo')} t ON t.rowid = c.fk_tipo_costo
          LEFT JOIN ${t('integros_centros_costos')} cc ON cc.rowid = c.fk_centro_costos
          LEFT JOIN ${t('facturedet')} fd ON fd.rowid = c.fk_facturedet
          LEFT JOIN ${t('product')} p ON p.rowid = fd.fk_product
          LEFT JOIN ${t('user')} u ON u.rowid = c.fk_user_empleado
          WHERE c.fk_facture = ${idFactura} ORDER BY c.rowid`,
    );
    return f.map((x) => ({
      id: Number(x.rowid),
      idTipo: Number(x.fk_tipo_costo),
      tipo: texto(x.tipo),
      fecha: (texto(x.fecha) ?? '').slice(0, 10),
      descripcion: texto(x.descripcion),
      tipoHora: texto(x.tipo_hora),
      cantidad: texto(x.cantidad) ?? '0',
      valorUnitario: texto(x.valor_unitario) ?? '0',
      total: texto(x.total) ?? '0',
      idEmpleado: Number(x.fk_user_empleado) > 0 ? Number(x.fk_user_empleado) : null,
      empleado:
        Number(x.fk_user_empleado) > 0
          ? texto(x.emp_nombre) || texto(x.emp_login) || `#${String(x.fk_user_empleado)}`
          : null,
      centro: texto(x.centro),
      idLinea: Number(x.fk_facturedet) > 0 ? Number(x.fk_facturedet) : null,
      lineaRef: texto(x.linea_ref),
      lineaDescripcion: texto(x.linea),
      origen: texto(x.origen) ?? 'manual',
      salarioBase: texto(x.salario_base),
      horasMes: texto(x.horas_mes),
      recargo: texto(x.porcentaje_recargo),
    }));
  }

  private columnas(d: DatosCosto): Array<[string, unknown]> {
    return [
      ['fk_tipo_costo', d.idTipo],
      ['fk_facturedet', d.idLinea],
      ['fk_user_empleado', d.idEmpleado],
      ['tipo_hora', d.tipoHora],
      ['porcentaje_recargo', d.recargo],
      ['salario_base', d.salarioBase],
      ['horas_mes', d.horasMes],
      ['fk_centro_costos', d.idCentro],
      ['fecha', d.fecha],
      ['descripcion', d.descripcion],
      ['cantidad', d.cantidad],
      ['valor_unitario', d.valorUnitario],
      ['total', d.total],
    ];
  }

  async insertar(
    tx: LegacyEjecutor,
    a: { idFactura: number; origen: string; ahora: string; idUsuario: number; datos: DatosCosto },
  ): Promise<number> {
    const v = [
      ...this.columnas(a.datos),
      ['entity', 1],
      ['fk_facture', a.idFactura],
      ['origen', a.origen],
      ['date_creation', a.ahora],
      ['fk_user_creat', a.idUsuario],
    ] as Array<[string, unknown]>;
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('integros_factura_costo')} (${sql.raw(v.map(([c]) => c).join(', '))})
      VALUES (${sql.join(
        v.map(([, x]) => sql`${x}`),
        sql`, `,
      )})`);
    return (r as unknown as { insertId: number }).insertId;
  }

  async actualizar(
    tx: LegacyEjecutor,
    a: { id: number; origen: string | null; idUsuario: number; datos: DatosCosto },
  ): Promise<void> {
    const v = this.columnas(a.datos);
    if (a.origen) v.push(['origen', a.origen]);
    v.push(['fk_user_modif', a.idUsuario]);
    await tx.execute(sql`
      UPDATE ${t('integros_factura_costo')} SET ${sql.join(
        v.map(([c, x]) => sql`${sql.raw(c)} = ${x}`),
        sql`, `,
      )} WHERE rowid = ${a.id}`);
  }

  async eliminar(tx: LegacyEjecutor, id: number, idFactura: number): Promise<number> {
    const [r] = await tx.execute(
      sql`DELETE FROM ${t('integros_factura_costo')} WHERE rowid = ${id} AND fk_facture = ${idFactura}`,
    );
    return (r as unknown as { affectedRows: number }).affectedRows;
  }

  // ── Tipos ──────────────────────────────────────────────────────────────────────────────

  async nombreRepetido(tx: LegacyEjecutor, entity: number, nombre: string, excluir: number) {
    const [f] = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('integros_tipo_costo')}
          WHERE LOWER(label) = ${nombre.toLowerCase()} AND entity IN (0, ${entity}) AND rowid <> ${excluir}`,
    );
    return !!f;
  }

  async codigoUsado(tx: LegacyEjecutor, entity: number, codigo: string) {
    const [f] = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('integros_tipo_costo')} WHERE codigo = ${codigo} AND entity = ${entity}`,
    );
    return !!f;
  }

  async crearTipo(
    tx: LegacyEjecutor,
    a: {
      entity: number;
      codigo: string;
      nombre: string;
      porHoras: boolean;
      posicion: number;
      ahora: string;
      idUsuario: number;
    },
  ): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('integros_tipo_costo')} (entity, codigo, label, es_mano_obra, position, active,
        date_creation, fk_user_creat)
      VALUES (${a.entity}, ${a.codigo}, ${a.nombre}, ${a.porHoras ? 1 : 0}, ${a.posicion}, 1, ${a.ahora},
        ${a.idUsuario})`);
    return (r as unknown as { insertId: number }).insertId;
  }

  async editarTipo(
    tx: LegacyEjecutor,
    a: { id: number; entity: number; nombre: string; porHoras: boolean; posicion: number },
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('integros_tipo_costo')} SET label = ${a.nombre}, es_mano_obra = ${a.porHoras ? 1 : 0},
        position = ${a.posicion}
      WHERE rowid = ${a.id} AND entity IN (0, ${a.entity})`);
  }

  async estadoTipo(tx: LegacyEjecutor, id: number, entity: number, activo: boolean): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('integros_tipo_costo')} SET active = ${activo ? 1 : 0}
      WHERE rowid = ${id} AND entity IN (0, ${entity})`);
  }

  async eliminarTipo(tx: LegacyEjecutor, id: number, entity: number): Promise<number> {
    const [r] = await tx.execute(
      sql`DELETE FROM ${t('integros_tipo_costo')} WHERE rowid = ${id} AND entity IN (0, ${entity})`,
    );
    return (r as unknown as { affectedRows: number }).affectedRows;
  }

  // ── Auditoría y agenda ─────────────────────────────────────────────────────────────────

  /** Evento de la agenda de la factura (AC_BILL_MODIFY), como integrosAuditoriaTabsEvento. */
  async registrarEvento(
    tx: LegacyEjecutor,
    e: {
      titulo: string;
      nota: string;
      idFactura: number;
      idAutor: number;
      ahora: string;
      entity: number;
    },
  ): Promise<number | null> {
    const [tipo] = await this.filas(
      tx,
      sql`SELECT id FROM ${t('c_actioncomm')} WHERE code = 'AC_OTH_AUTO' LIMIT 1`,
    );
    if (!tipo) return null;
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('actioncomm')} (ref, datec, datep, datep2, durationp, fk_action, code, note,
        fk_user_author, fk_user_action, label, percent, priority, fulldayevent, location,
        transparency, fk_element, elementtype, entity, status)
      VALUES ('(PROV)', ${e.ahora}, ${e.ahora}, ${e.ahora}, 0, ${Number(tipo.id)}, 'AC_BILL_MODIFY',
        ${e.nota}, ${e.idAutor}, ${e.idAutor}, ${e.titulo.slice(0, 250)}, -1, 0, 0, '', 0,
        ${e.idFactura}, 'invoice', ${e.entity}, 0)`);
    const id = (r as unknown as { insertId: number }).insertId;
    await tx.execute(sql`UPDATE ${t('actioncomm')} SET ref = ${String(id)} WHERE id = ${id}`);
    await tx.execute(sql`
      INSERT INTO ${t('actioncomm_resources')} (fk_actioncomm, element_type, fk_element, mandatory,
        transparency, answer_status)
      VALUES (${id}, 'user', ${e.idAutor}, 0, 0, 0)`);
    return id;
  }

  async registrarAuditoria(
    tx: LegacyEjecutor,
    a: {
      modulo: 'costos_factura' | 'costos_tipos';
      elementtype: string;
      card: string;
      idElemento: number;
      idEvento: number | null;
      idUsuario: number;
      ahora: string;
      cambios: unknown[];
    },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES (${a.modulo}, ${a.card}, ${a.elementtype}, ${a.idElemento}, ${a.idEvento}, ${a.idUsuario},
        ${a.ahora}, ${JSON.stringify(a.cambios)})`);
  }

  /** Ref y ref_client de la factura (para el título del evento). */
  async factura(
    tx: LegacyEjecutor,
    id: number,
  ): Promise<{ ref: string; refCliente: string | null; tipo: number } | null> {
    const [f] = await this.filas(
      tx,
      sql`SELECT ref, ref_client, type FROM ${t('facture')} WHERE rowid = ${id}`,
    );
    return f
      ? { ref: texto(f.ref) ?? '', refCliente: texto(f.ref_client), tipo: Number(f.type) }
      : null;
  }
}
