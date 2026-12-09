import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined ? null : typeof v === 'string' ? v : `${v as number}`;

/** Tipo de resolución: el id de la pestaña de integros (setupFacturacion.php?id=N) y su tabla. */
export interface TipoResolucion {
  id: number;
  tabla: string;
  nombre: string;
  /** Nombre en la auditoría de integros (integrosConfigTabsFoto). */
  auditoria: string;
  grupo: string;
  claveTecnica: boolean;
  fechas: boolean;
  /** Fechas opcionales (precuenta). */
  fechasOpcionales?: boolean;
  infoQr?: boolean;
  /** Vínculo de las facturas con la resolución (llx_facturacione_resolucion_*_dian). */
  vinculo?: string;
  /** Columna de cajas y terminales que la usan. */
  columnaCaja?: string;
  /** Interruptor del POS de su grupo (setupFacturacion.php de integrospos). */
  constante?: string;
}

export const TIPOS_RESOLUCION: readonly TipoResolucion[] = [
  {
    id: 1,
    tabla: 'facturacione_config_invoice',
    nombre: 'Facturas',
    auditoria: 'Facturación electrónica',
    grupo: 'Facturación electrónica',
    claveTecnica: true,
    fechas: true,
    vinculo: 'facturacione_resolucion_factura_dian',
    columnaCaja: 'fk_resolucion_factura',
    constante: 'FACTURA_ELECTRONICA',
  },
  {
    id: 3,
    tabla: 'facturacione_config_creditnote',
    nombre: 'Notas crédito',
    auditoria: 'Facturación electrónica - Notas crédito',
    grupo: 'Facturación electrónica',
    claveTecnica: true,
    fechas: true,
    vinculo: 'facturacione_resolucion_nota_credito_dian',
    constante: 'FACTURA_ELECTRONICA',
  },
  {
    id: 4,
    tabla: 'facturacione_config_debitnote',
    nombre: 'Notas débito',
    auditoria: 'Facturación electrónica - Notas débito',
    grupo: 'Facturación electrónica',
    claveTecnica: false,
    fechas: true,
    vinculo: 'facturacione_resolucion_nota_debito_dian',
    constante: 'FACTURA_ELECTRONICA',
  },
  {
    id: 2,
    tabla: 'facturacione_config_invoice_pos',
    nombre: 'Documentos equivalentes',
    auditoria: 'POS',
    grupo: 'Documento equivalente electrónico (POS)',
    claveTecnica: true,
    fechas: true,
    vinculo: 'facturacione_resolucion_factura_pos_dian',
    columnaCaja: 'fk_resolucion_pos',
    constante: 'FACTURA_POS',
  },
  {
    id: 6,
    tabla: 'facturacione_config_creditnote_pos',
    nombre: 'Notas crédito',
    auditoria: 'POS - Notas crédito',
    grupo: 'Documento equivalente electrónico (POS)',
    claveTecnica: true,
    fechas: true,
    vinculo: 'facturacione_resolucion_nota_credito_pos_dian',
    constante: 'FACTURA_POS',
  },
  {
    id: 7,
    tabla: 'facturacione_config_invoice_borrador',
    nombre: 'Precuentas',
    auditoria: 'Borrador',
    grupo: 'Precuenta',
    claveTecnica: true,
    fechas: true,
    fechasOpcionales: true,
    infoQr: true,
    vinculo: 'facturacione_resolucion_factura_borrador_dian',
    columnaCaja: 'fk_resolucion_borrador',
    constante: 'FACTURA_BORRADOR',
  },
  {
    id: 8,
    tabla: 'facturacione_config_creditnote_borrador',
    nombre: 'Notas crédito',
    auditoria: 'Borrador - Notas crédito',
    grupo: 'Precuenta',
    claveTecnica: true,
    fechas: false,
    constante: 'FACTURA_BORRADOR',
  },
  {
    id: 5,
    tabla: 'facturacione_config_cuenta_cobro',
    nombre: 'Documentos soporte',
    auditoria: 'Documento soporte',
    grupo: 'Documento soporte',
    claveTecnica: false,
    fechas: true,
    vinculo: 'facturacione_resolucion_cuenta_cobro_dian',
  },
  {
    id: 9,
    tabla: 'facturacione_config_creditnote_cuenta_cobro',
    nombre: 'Notas de ajuste',
    auditoria: 'Documento soporte - Notas de ajuste',
    grupo: 'Documento soporte',
    claveTecnica: false,
    fechas: true,
  },
];

/** Una resolución tal como está en su tabla. */
export interface Resolucion {
  id: number;
  prefijo: string;
  resolucion: string;
  claveTecnica: string | null;
  tipoFactura: number;
  desde: number;
  hasta: number;
  fechaDesde: string | null;
  fechaHasta: string | null;
  infoQr: string | null;
  activa: boolean;
}

export interface DatosResolucion {
  prefijo: string;
  resolucion: string;
  claveTecnica: string | null;
  tipoFactura: number;
  desde: number;
  hasta: number;
  fechaDesde: string | null;
  fechaHasta: string | null;
  infoQr: string | null;
}

/** Tablas de cajas y terminales que apuntan a una resolución. */
const CAJAS = ['integrospos_cajas', 'pos_cash', 'pos_cash_sucursal'];

@Injectable()
export class ResolucionesWebRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(ej: LegacyEjecutor | LegacyDb, consulta: ReturnType<typeof sql>) {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  private columnas(tipo: TipoResolucion) {
    return sql.raw(
      [
        'rowid',
        'prefijo',
        'resolucion',
        tipo.claveTecnica ? 'clave_tecnica' : 'NULL AS clave_tecnica',
        'tipo_factura',
        'de',
        'a',
        tipo.fechas ? 'fecha_desde' : 'NULL AS fecha_desde',
        tipo.fechas ? 'fecha_hasta' : 'NULL AS fecha_hasta',
        tipo.infoQr ? 'info_qr' : 'NULL AS info_qr',
        'estado',
      ].join(', '),
    );
  }

  private aResolucion(f: Fila): Resolucion {
    return {
      id: Number(f.rowid),
      prefijo: texto(f.prefijo) ?? '',
      resolucion: texto(f.resolucion) ?? '',
      claveTecnica: texto(f.clave_tecnica),
      tipoFactura: Number(f.tipo_factura),
      desde: Number(f.de),
      hasta: Number(f.a),
      fechaDesde: texto(f.fecha_desde)?.slice(0, 10) ?? null,
      fechaHasta: texto(f.fecha_hasta)?.slice(0, 10) ?? null,
      infoQr: texto(f.info_qr),
      activa: Number(f.estado) === 1,
    };
  }

  async listar(
    tipo: TipoResolucion,
    ej: LegacyEjecutor | LegacyDb = this.db,
  ): Promise<Resolucion[]> {
    const f = await this.filas(
      ej,
      sql`SELECT ${this.columnas(tipo)} FROM ${t(tipo.tabla)} ORDER BY rowid`,
    );
    return f.map((x) => this.aResolucion(x));
  }

  async una(tipo: TipoResolucion, id: number, ej: LegacyEjecutor | LegacyDb = this.db) {
    const [f] = await this.filas(
      ej,
      sql`SELECT ${this.columnas(tipo)} FROM ${t(tipo.tabla)} WHERE rowid = ${id} FOR UPDATE`,
    );
    return f ? this.aResolucion(f) : null;
  }

  private valores(tipo: TipoResolucion, d: DatosResolucion) {
    const v: Array<[string, unknown]> = [
      ['prefijo', d.prefijo],
      ['resolucion', d.resolucion],
    ];
    if (tipo.claveTecnica) v.push(['clave_tecnica', d.claveTecnica]);
    v.push(['tipo_factura', d.tipoFactura], ['de', d.desde], ['a', d.hasta]);
    if (tipo.fechas) v.push(['fecha_desde', d.fechaDesde], ['fecha_hasta', d.fechaHasta]);
    if (tipo.infoQr) v.push(['info_qr', d.infoQr]);
    return v;
  }

  async insertar(tx: LegacyEjecutor, tipo: TipoResolucion, d: DatosResolucion): Promise<number> {
    const v = this.valores(tipo, d);
    const [r] = await tx.execute(sql`
      INSERT INTO ${t(tipo.tabla)} (${sql.raw(v.map(([c]) => `\`${c}\``).join(', '))})
      VALUES (${sql.join(
        v.map(([, x]) => sql`${x}`),
        sql`, `,
      )})`);
    return (r as unknown as { insertId: number }).insertId;
  }

  async actualizar(tx: LegacyEjecutor, tipo: TipoResolucion, id: number, d: DatosResolucion) {
    const v = this.valores(tipo, d);
    await tx.execute(sql`
      UPDATE ${t(tipo.tabla)} SET ${sql.join(
        v.map(([c, x]) => sql`${sql.raw(`\`${c}\``)} = ${x}`),
        sql`, `,
      )} WHERE rowid = ${id}`);
  }

  async estado(tx: LegacyEjecutor, tipo: TipoResolucion, id: number, activa: boolean) {
    await tx.execute(
      sql`UPDATE ${t(tipo.tabla)} SET estado = ${activa ? 1 : 0} WHERE rowid = ${id}`,
    );
  }

  async eliminar(tx: LegacyEjecutor, tipo: TipoResolucion, id: number) {
    await tx.execute(sql`DELETE FROM ${t(tipo.tabla)} WHERE rowid = ${id}`);
  }

  /** Documentos emitidos con la resolución y cajas / terminales que la tienen asignada. */
  async usos(
    tx: LegacyEjecutor,
    tipo: TipoResolucion,
    id: number,
  ): Promise<{ documentos: number; cajas: number }> {
    let documentos = 0;
    let cajas = 0;
    if (tipo.vinculo) {
      const [f] = await this.filas(
        tx,
        sql`SELECT COUNT(*) AS n FROM ${t(tipo.vinculo)} WHERE fk_config_resolution = ${id}`,
      );
      documentos = Number(f?.n ?? 0);
    }
    if (tipo.columnaCaja) {
      for (const tabla of CAJAS) {
        const [f] = await this.filas(
          tx,
          sql`SELECT COUNT(*) AS n FROM ${t(tabla)} WHERE ${sql.raw(tipo.columnaCaja)} = ${id}`,
        );
        cajas += Number(f?.n ?? 0);
      }
    }
    return { documentos, cajas };
  }

  /** Auditoría global de integros, módulo config_integros (pestaña setupFacturacion.php#N). */
  async registrarAuditoria(
    tx: LegacyEjecutor,
    a: { idTipo: number; entidad: number; idUsuario: number; ahora: string; cambios: unknown[] },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES ('config_integros', ${`/custom/integros/admin/setupFacturacion.php#${a.idTipo}`},
        'config_integros', ${a.entidad}, NULL, ${a.idUsuario}, ${a.ahora},
        ${JSON.stringify(a.cambios)})`);
  }
}
