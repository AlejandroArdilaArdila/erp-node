import { Injectable } from '@nestjs/common';
import { ConsultasPdoLegado, PREFIJO_LEGADO as P } from '@erp/database';

type Fila = Record<string, unknown>;
const marcas = (n: number) => Array.from({ length: n }, () => '?').join(', ');

/**
 * Lecturas de GET integrospos/pos/configuracion (ConfiguracionService::
 * getConfiguracion de apipos). Modelo de lectura: la configuración global del
 * POS junta ciudades, almacenes, bancos, comisiones, domicilios, retenciones,
 * resoluciones y pasarelas en consultas propias.
 */
@Injectable()
export class ConfiguracionAppPosRepositorio {
  private readonly tablas = new Map<string, boolean>();

  constructor(private readonly consultas: ConsultasPdoLegado) {}

  private en(sql: string, ids: unknown[], extra: unknown[] = []): Promise<Fila[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.consultas.filas(sql.replace('(:ids)', `(${marcas(ids.length)})`), [
      ...ids,
      ...extra,
    ]);
  }

  /** Schema::hasTable / hasColumn (cacheado por proceso). */
  async existe(tabla: string, columna?: string): Promise<boolean> {
    const clave = `${tabla}.${columna ?? ''}`;
    let valor = this.tablas.get(clave);
    if (valor === undefined) {
      const filas = columna
        ? await this.consultas.filas(
            `SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?`,
            [`${P}${tabla}`, columna],
          )
        : await this.consultas.filas(
            `SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?`,
            [`${P}${tabla}`],
          );
      valor = filas.length > 0;
      this.tablas.set(clave, valor);
    }
    return valor;
  }

  async ciudadPorId(id: number): Promise<Fila | null> {
    const [f] = await this.consultas.filas(
      `SELECT rowid, code, ciudad, depto FROM ${P}c_ciudades_fe WHERE rowid = ? LIMIT 1`,
      [id],
    );
    return f ?? null;
  }

  async ciudadPorNombre(nombre: string): Promise<Fila | null> {
    const [f] = await this.consultas.filas(
      `SELECT rowid, code, ciudad, depto FROM ${P}c_ciudades_fe WHERE ciudad LIKE ? ORDER BY rowid LIMIT 1`,
      [`%${nombre}%`],
    );
    return f ?? null;
  }

  almacenesActivos(): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT rowid, ref FROM ${P}entrepot WHERE statut = 1 ORDER BY rowid`,
    );
  }

  /** rowid de las categorías con label 'POS' (cualquier tipo). */
  categoriasPos(): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT rowid FROM ${P}categorie WHERE label = 'POS' ORDER BY rowid`,
    );
  }

  hijas(ids: number[]): Promise<Fila[]> {
    return this.en(`SELECT rowid FROM ${P}categorie WHERE fk_parent IN (:ids) ORDER BY rowid`, ids);
  }

  raicesSucursal(): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT rowid FROM ${P}categorie WHERE type = 5 AND UPPER(TRIM(label)) = 'SUCURSAL' ORDER BY rowid`,
    );
  }

  async cuentasPos(idsPos: number[], conDian: boolean): Promise<Fila[]> {
    const dian = conDian
      ? `, (SELECT e.medio_pago_dian FROM ${P}bank_account_extrafields e WHERE e.fk_object = ba.rowid LIMIT 1) AS medio_pago_dian`
      : '';
    return this.en(
      `SELECT ba.rowid, ba.ref, ba.label${dian} FROM ${P}bank_account ba
        WHERE EXISTS (SELECT 1 FROM ${P}categorie c INNER JOIN ${P}categorie_account ca ON ca.fk_categorie = c.rowid
                       WHERE ca.fk_account = ba.rowid AND c.rowid IN (:ids))
        ORDER BY (ba.ref = 'LIQ') DESC, ba.ref ASC`,
      idsPos,
    );
  }

  /** Categorías (de las pedidas) de esas cuentas, por cuenta y por rowid. */
  categoriasDeCuentas(idsCuenta: number[], idsCategoria: number[]): Promise<Fila[]> {
    if (idsCuenta.length === 0 || idsCategoria.length === 0) return Promise.resolve([]);
    return this.consultas.filas(
      `SELECT ca.fk_account, c.rowid, c.label, c.fk_parent FROM ${P}categorie c
         INNER JOIN ${P}categorie_account ca ON ca.fk_categorie = c.rowid
        WHERE ca.fk_account IN (${marcas(idsCuenta.length)}) AND c.rowid IN (${marcas(idsCategoria.length)})
        ORDER BY ca.fk_account, c.rowid`,
      [...idsCuenta, ...idsCategoria],
    );
  }

  async comisiones(conPin: boolean): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT c.rowid, c.fk_account, c.fk_product, c.porcentaje, c.monto_fijo, c.agregar_automatico${conPin ? ', c.pedir_pin' : ''},
              p.ref, p.label, p.price, p.price_ttc, p.tva_tx, pe.fk_plantilla_contable
         FROM ${P}pos_comision_metodo_pago c
         LEFT JOIN ${P}product p ON p.rowid = c.fk_product
         LEFT JOIN ${P}product_extrafields pe ON pe.fk_object = c.fk_product
        WHERE c.active = 1 ORDER BY c.rowid`,
    );
  }

  tiposDomicilio(): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT d.rowid, d.tipo, d.descripcion, d.fk_product, p.rowid AS p_rowid, p.ref, p.label, p.price, p.price_ttc, p.tva_tx,
              (SELECT pe.fk_plantilla_contable FROM ${P}product_extrafields pe WHERE pe.fk_object = p.rowid ORDER BY pe.rowid LIMIT 1) AS fk_plantilla_contable,
              (SELECT COUNT(*) FROM ${P}product_extrafields pe WHERE pe.fk_object = p.rowid) AS tiene_extrafields
         FROM ${P}pos_tipo_domicilio d
         LEFT JOIN ${P}product p ON p.rowid = d.fk_product
        WHERE d.active = 1 ORDER BY d.rowid`,
    );
  }

  plantillasTirilla(ids: number[]): Promise<Fila[]> {
    return this.en(
      `SELECT rowid, nombre, label, config, columnas, variables FROM ${P}integrospos_ticket_template WHERE rowid IN (:ids)`,
      ids,
    );
  }

  turnosActivos(): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT rowid, nombre, hora_inicio, hora_fin FROM ${P}integrospos_turnos WHERE activo = 1 ORDER BY hora_inicio, rowid`,
    );
  }

  async uvt(anio: number): Promise<Fila | null> {
    const [f] = await this.consultas.filas(
      `SELECT valor, anio FROM ${P}c_uvt WHERE anio = ? ORDER BY rowid LIMIT 1`,
      [anio],
    );
    return f ?? null;
  }

  gruposExcluidosVenta(clasificacion: number): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT fk_grupo_cuenta FROM ${P}integros_exclusiones_grupo_cuenta
        WHERE active = 1 AND aplica_venta = 1 AND ambito = 'empresa' AND fk_clasificacion_tributaria = ?`,
      [clasificacion],
    );
  }

  conceptosReteiva(): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT rowid, concepto, porcentaje, base_uvt FROM ${P}retenciones_conf WHERE tipo = 2 ORDER BY rowid`,
    );
  }

  tarifasRetefuente(): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT DISTINCT plc.tipo_contribuyente, cc.porcentaje, cc.base
         FROM ${P}integros_plantillas_contables_cuentas plc
         INNER JOIN ${P}cuentas_contables cc ON cc.codigo = plc.cuenta
        WHERE cc.fk_grupo_cuenta = 11 AND plc.tipo_doc = 2
        ORDER BY plc.tipo_contribuyente`,
    );
  }

  async actividadIca(ciiu: string): Promise<Fila | null> {
    const [f] = await this.consultas.filas(
      `SELECT aei.agrupacion, aei.tarifa, aei.base_imponible FROM ${P}c_codigos_ciiu cc
         INNER JOIN ${P}c_actividad_economica_ica aei ON aei.agrupacion = cc.agrupacion
        WHERE cc.codigo = ? LIMIT 1`,
      [ciiu],
    );
    return f ?? null;
  }

  async resolucionActivaErp(tabla: string, conQr: boolean): Promise<Fila | null> {
    const [f] = await this.consultas.filas(
      `SELECT rowid, prefijo, resolucion, tipo_factura, de, a, fecha_desde, fecha_hasta, estado${conQr ? ', info_qr' : ''}
         FROM ${P}${tabla} WHERE estado = 1 AND tipo_factura = 1 ORDER BY rowid DESC LIMIT 1`,
    );
    return f ?? null;
  }

  async ultimoConsecutivo(prefijo: string): Promise<number> {
    const largo = Buffer.byteLength(prefijo) + 1;
    const [f] = await this.consultas.filas(
      `SELECT CAST(SUBSTRING(ref, ?) AS UNSIGNED) AS ultimo FROM ${P}facture
        WHERE ref COLLATE utf8mb4_unicode_ci LIKE CONCAT(?, '%')
          AND ref COLLATE utf8mb4_unicode_ci NOT LIKE '%PROV%'
          AND SUBSTRING(ref, ?, 1) REGEXP '^[0-9]$'
        ORDER BY CAST(SUBSTRING(ref, ?) AS UNSIGNED) DESC LIMIT 1`,
      [largo, prefijo, largo, largo],
    );
    return Number(f?.ultimo ?? 0);
  }

  reglasRedondeo(): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT desde, hasta, termina_en FROM ${P}precios_redondeo_regla WHERE entity = 1 ORDER BY desde, orden, rowid`,
    );
  }

  /** Configuración de una pasarela (wompi / bold) global o por sucursal. */
  pasarela(tabla: string, porSucursal: boolean): Promise<Fila[]> {
    const filtro = porSucursal
      ? 'x.fk_sucursal > 0 AND e.fk_parent IS NULL AND e.statut = 1'
      : 'x.fk_sucursal = 0';
    return this.consultas.filas(
      `SELECT x.*, e.ref AS sucursal_ref FROM ${P}${tabla} x
         LEFT JOIN ${P}entrepot e ON e.rowid = x.fk_sucursal
        WHERE x.entity = 1 AND ${filtro} ORDER BY x.fk_sucursal, x.rowid`,
    );
  }
}
