import { Injectable } from '@nestjs/common';
import { ConsultasPdoLegado, type LegacyTx, TransaccionesLegado } from '@erp/database';
import { phpJsonEncode } from '@erp/shared';
import { sql } from 'drizzle-orm';
import { type FacturaParaEnvio, trimPhp } from './envio-dian-json.js';
import {
  constanciaEnvio,
  logAAprobar,
  type LogDian,
  type RespuestaInterpretada,
  TABLA_CUENTA_COBRO,
} from './envio-dian-respuesta.js';

/** Tablas de transacciones DIAN que envía el lote (obtenerFacturas de Dolibarr). */
export const TABLAS_TRANSACCION_DIAN = [
  'llx_facturacione_config_factura_transaccion_dian',
  'llx_facturacione_config_factura_pos_transaccion_dian',
  'llx_facturacione_config_cuenta_cobro_transaccion_dian',
] as const;
export type TablaTransaccionDian = (typeof TABLAS_TRANSACCION_DIAN)[number];

/** Documento por enviar (fila de obtenerFacturas). */
export interface TransaccionDian {
  tabla: TablaTransaccionDian;
  rowid: number;
  typeCode: string | null;
  jsonDian: string;
  idDian: string | null;
  fkFactura: number;
}

const txt = (v: unknown): string | null =>
  v === null || v === undefined
    ? null
    : typeof v === 'string'
      ? v
      : typeof v === 'number' || typeof v === 'bigint'
        ? String(v)
        : null;

function aTransaccion(tabla: TablaTransaccionDian, f: Record<string, unknown>): TransaccionDian {
  return {
    tabla,
    rowid: Number(f.rowid),
    typeCode: txt(f.type_code),
    jsonDian: txt(f.json_dian) ?? '',
    idDian: txt(f.id_dian),
    fkFactura: Number(f.fk_factura ?? 0),
  };
}

/** Datos del envío a la DIAN en la base legado (transacciones, factura y productos). */
@Injectable()
export class EnvioDianRepositorio {
  constructor(
    private readonly consultas: ConsultasPdoLegado,
    private readonly legado: TransaccionesLegado,
  ) {}

  /** Transacciones de las facturas indicadas (o pendientes, estado < 0, si no se indican). */
  async transacciones(fkFacturas?: number[]): Promise<TransaccionDian[]> {
    const out: TransaccionDian[] = [];
    for (const tabla of TABLAS_TRANSACCION_DIAN) {
      const filtro = fkFacturas
        ? fkFacturas.length
          ? `fk_factura IN (${fkFacturas.map(() => '?').join(',')})`
          : '0'
        : 'estado < 0';
      const filas = await this.consultas.filas(
        `SELECT rowid, type_code, json_dian, id_dian, fk_factura FROM ${tabla} WHERE ${filtro} ORDER BY date_creation, rowid`,
        fkFacturas ?? [],
      );
      for (const f of filas) out.push(aTransaccion(tabla, f));
    }
    return out;
  }

  /**
   * Documentos pendientes (estado < 0) de las tres tablas, como obtenerFacturas() de Dolibarr;
   * con `fkFactura` > 0, solo los de esa factura.
   */
  async pendientes(fkFactura = 0): Promise<TransaccionDian[]> {
    const out: TransaccionDian[] = [];
    for (const tabla of TABLAS_TRANSACCION_DIAN) {
      const filas = await this.consultas.filas(
        `SELECT rowid, type_code, json_dian, id_dian, fk_factura FROM ${tabla}
          WHERE estado < 0${fkFactura > 0 ? ' AND fk_factura = ?' : ''} ORDER BY date_creation, rowid`,
        fkFactura > 0 ? [fkFactura] : [],
      );
      for (const f of filas) out.push(aTransaccion(tabla, f));
    }
    return out;
  }

  /** Factura con lo que cargan fetch(), fetch_optionals() y fetch_lines() de Dolibarr; null si no existe. */
  async factura(id: number, textoLibre: string): Promise<FacturaParaEnvio | null> {
    const [f] = await this.consultas.filas(
      `SELECT f.rowid, f.type, f.total_ht, f.total_tva, f.total_ttc, f.ref_client, f.note_public,
              p.ref AS proyecto_ref, p.title AS proyecto_titulo,
              e.nota_facturacion, e.orden_compra, e.retefuente, e.reteiva, e.reteica
         FROM llx_facture f
         LEFT JOIN llx_facture_extrafields e ON e.fk_object = f.rowid
         LEFT JOIN llx_projet p ON p.rowid = f.fk_projet AND f.fk_projet > 0
        WHERE f.rowid = ?`,
      [id],
    );
    if (!f) return null;
    const lineas = await this.consultas.filas(
      `SELECT d.fk_product, d.qty, pe.unidad_peso, pe.unidad_medida
         FROM llx_facturedet d
         LEFT JOIN llx_product_extrafields pe ON pe.fk_object = d.fk_product
        WHERE d.fk_facture = ? ORDER BY d.rang, d.rowid`,
      [id],
    );
    const retenciones = await this.consultas.filas(
      `SELECT d.total_ht, d.total_tva, de.retefuente, de.reteiva, de.ica
         FROM llx_facturedet d INNER JOIN llx_facturedet_extrafields de ON de.fk_object = d.rowid
        WHERE d.fk_facture = ?`,
      [id],
    );
    return {
      id,
      type: Number(f.type),
      totalHt: f.total_ht,
      totalTva: f.total_tva,
      totalTtc: f.total_ttc,
      refClient: txt(f.ref_client),
      notePublic: txt(f.note_public),
      proyecto:
        f.proyecto_ref !== null && f.proyecto_ref !== undefined
          ? { ref: txt(f.proyecto_ref) ?? '', title: txt(f.proyecto_titulo) }
          : null,
      extras: {
        nota_facturacion: f.nota_facturacion,
        orden_compra: f.orden_compra,
        retefuente: f.retefuente,
        reteiva: f.reteiva,
        reteica: f.reteica,
      },
      lineas: lineas.map((l) => ({
        fkProduct: l.fk_product,
        qty: l.qty,
        unidadPeso: l.unidad_peso,
        unidadMedida: l.unidad_medida,
      })),
      retencionesLineas: retenciones.map((r) => ({
        total_ht: r.total_ht,
        total_tva: r.total_tva,
        retefuente: r.retefuente,
        reteiva: r.reteiva,
        ica: r.ica,
      })),
      textoLibre,
    };
  }

  /** integrosUmEmbalajeProducto($ref): embalaje del producto por ref (recortado), o null. */
  async embalaje(ref: string): Promise<string | null> {
    if (ref === '') return null;
    const [f] = await this.consultas.filas(
      `SELECT pe.unidad_embalaje FROM llx_product p
        INNER JOIN llx_product_extrafields pe ON pe.fk_object = p.rowid
        WHERE p.ref = ? LIMIT 1`,
      [ref],
    );
    const v = trimPhp(txt(f?.unidad_embalaje) ?? '');
    return v !== '' ? v : null;
  }

  /** Guarda el json_dian completado antes de enviarlo (como integrosJsonDianParaEnvio). */
  async guardarJson(tabla: TablaTransaccionDian, rowid: number, json: string): Promise<void> {
    await this.legado.ejecutar((tx) =>
      tx.execute(sql`UPDATE ${tablaSql(tabla)} SET json_dian = ${json} WHERE rowid = ${rowid}`),
    );
  }

  /** Log de un envío que no llegó a respuesta 200 (conexión, HTTP, respuesta no válida). */
  async registrarLog(fkFactura: number, tipo: number, texto: string, estado: 0 | 1): Promise<void> {
    await this.legado.ejecutar((tx) => insertarLog(tx, fkFactura, tipo, texto, estado));
  }

  /**
   * Resultado de una respuesta 200 del facturador, en una sola transacción (en Dolibarr eran
   * consultas sueltas: si una fallaba quedaba, p. ej., el documento aceptado sin su log):
   * borra los logs de error anteriores (aceptado), actualiza la transacción y su CUFE/CUDE,
   * guarda el log y, con la regla 90, aprueba el log del envío que la DIAN sí aceptó.
   */
  async registrarRespuesta(
    t: Pick<TransaccionDian, 'tabla' | 'rowid' | 'fkFactura'>,
    tipo: number,
    r: RespuestaInterpretada,
  ): Promise<void> {
    const a = r.actualizacion;
    await this.legado.ejecutar(async (tx) => {
      if (r.borrarLogsDeError) {
        // Menos los de "procesado anteriormente": dicen qué CUFE quedó realmente en la DIAN.
        await tx.execute(
          sql`DELETE FROM llx_facturacione_log_dian
               WHERE fk_facture = ${t.fkFactura} AND tipo_factura = ${tipo} AND estado = 0
                 AND (log_txt IS NULL OR log_txt NOT LIKE '%procesado anteriormente%')`,
        );
      }
      const columnaRequest = sql.raw(
        t.tabla === TABLA_CUENTA_COBRO ? 'request_cc_dian' : 'request_factura_dian',
      );
      await tx.execute(
        sql`UPDATE ${tablaSql(t.tabla)}
               SET estado = ${String(a.estado)}, response_dian = ${a.responseDian},
                   estado_descripcion = ${a.estadoDescripcion}, estado_mensaje = ${a.estadoMensaje},
                   file_name = ${a.fileName}, ${columnaRequest} = ${a.requestDian},
                   ad_file_name = ${a.adFileName}
             WHERE rowid = ${t.rowid}`,
      );
      if (a.clave) {
        await tx.execute(
          sql`UPDATE ${tablaSql(t.tabla)} SET ${sql.raw(a.clave.campo)} = ${a.clave.valor}
               WHERE rowid = ${t.rowid}`,
        );
      }
      await insertarLog(tx, t.fkFactura, tipo, r.logTexto, r.logEstado);
      if (r.procesadoAntes) await aprobarProcesadoAnterior(tx, t, tipo);
    });
  }

  /**
   * Constancia del envío en la auditoría (llx_integros_auditoria_cambios), con usuario 0
   * ("Sistema (lote)"). Una por envío. `fecha`: hora local 'YYYY-MM-DD HH:mm:ss'.
   */
  async guardarConstancia(c: NonNullable<ReturnType<typeof constanciaEnvio>>, fecha: string) {
    await this.legado.ejecutar((tx) =>
      tx.execute(
        sql`INSERT INTO llx_integros_auditoria_cambios
              (modulo, card, elementtype, fk_element, fk_actioncomm, fk_user, datec, cambios)
            VALUES (${c.modulo}, ${c.card}, ${c.elementtype}, ${c.fkElemento}, NULL, 0, ${fecha},
                    ${phpJsonEncode(c.cambios)})`,
      ),
    );
  }
}

/** Nombre de tabla validado contra la lista (nunca se interpola un valor que no esté en ella). */
function tablaSql(tabla: TablaTransaccionDian) {
  if (!(TABLAS_TRANSACCION_DIAN as readonly string[]).includes(tabla)) {
    throw new Error(`Tabla de transacción DIAN inválida: ${tabla}`);
  }
  return sql.raw(tabla);
}

async function insertarLog(
  tx: LegacyTx,
  fkFactura: number,
  tipo: number,
  texto: string,
  estado: 0 | 1,
): Promise<void> {
  await tx.execute(
    sql`INSERT INTO llx_facturacione_log_dian (fk_facture, tipo_factura, log_txt, estado)
        VALUES (${fkFactura}, ${tipo}, ${texto}, ${estado})`,
  );
}

/** integrosAprobarLogProcesadoAnterior con la transacción (los logs se bloquean para leerlos). */
async function aprobarProcesadoAnterior(
  tx: LegacyTx,
  t: Pick<TransaccionDian, 'tabla' | 'rowid' | 'fkFactura'>,
  tipo: number,
): Promise<void> {
  const filtro = tipo > 0 ? sql` AND tipo_factura = ${tipo}` : sql``;
  const [aprobados] = await tx.execute(
    sql`SELECT COUNT(*) AS n FROM llx_facturacione_log_dian
         WHERE fk_facture = ${t.fkFactura}${filtro} AND estado = 1`,
  );
  if (Number((aprobados as unknown as Array<{ n: unknown }>)[0]?.n ?? 0) > 0) return;
  const [filas] = await tx.execute(
    sql`SELECT rowid, log_txt FROM llx_facturacione_log_dian
         WHERE fk_facture = ${t.fkFactura}${filtro} ORDER BY rowid DESC LIMIT 200 FOR UPDATE`,
  );
  const logs: LogDian[] = (filas as unknown as Array<{ rowid: unknown; log_txt: unknown }>).map(
    (f) => ({ rowid: Number(f.rowid), logTxt: txt(f.log_txt) ?? '' }),
  );
  const elegido = logAAprobar(logs);
  if (!elegido) return;
  await tx.execute(
    sql`UPDATE llx_facturacione_log_dian SET estado = 1 WHERE rowid = ${elegido.rowid}`,
  );
  // Las notas crédito guardan el código en cude.
  await tx.execute(
    sql`UPDATE ${tablaSql(t.tabla)} SET estado = '1',
          cufe = IF(COALESCE(cude, '') <> '' AND COALESCE(cufe, '') = '', cufe, ${elegido.cufe}),
          cude = IF(COALESCE(cude, '') <> '' AND COALESCE(cufe, '') = '', ${elegido.cufe}, cude)
        WHERE rowid = ${t.rowid}`,
  );
}
