import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import type { ClienteEnvio, ElementoCliente, PromocionEnvio } from './envio-clientes-tienda.js';
import { activaPorcentaje, pendientePromocion } from './promociones-tienda.repositorio.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const s = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const fecha = (v: unknown): string | null =>
  v === null || v === undefined || v === ''
    ? null
    : v instanceof Date
      ? v.toISOString().slice(0, 19).replace('T', ' ')
      : s(v);
const primeros = (v: string, max: number) => {
  const c = Array.from(v);
  return c.length > max ? c.slice(0, max).join('') : v;
};

/** Resultado de un cliente o una promoción para su cola (save*Result del ERP clásico). */
export interface ResultadoCola {
  accion: string;
  error?: string | null;
  tipoError?: 'datos' | 'red';
  idTienda?: number | null;
  externalId?: string;
}

/**
 * Lecturas y escrituras del envío de clientes y promociones a la tienda (EcommerceSync). Las
 * fechas de las colas son UTC, como las guarda el ERP clásico. Cada escritura es una sentencia
 * sobre la fila del cliente o la promoción (sin transacción: repetirla no hace daño).
 */
@Injectable()
export class EnvioClientesTiendaRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /** Hora UTC de la base (cuándo se leyó el cliente). */
  async ahoraUtc(): Promise<string> {
    const [f] = await this.filas(
      sql`SELECT DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-%d %H:%i:%s') AS u`,
    );
    return s(f?.u);
  }

  /**
   * Clientes pendientes (syncPendingCustomers): los errores de datos esperan un cambio; los de
   * red se reintentan a los 10 minutos.
   */
  async pendientes(): Promise<{ elemento: ElementoCliente; id: number }[]> {
    const f = await this.filas(
      sql`SELECT element, fk_object FROM ${t('integrosecommerce_customer')}
           WHERE pending = 1
             AND (error_type IS NULL OR (error_type = 'red'
                  AND (date_error IS NULL OR date_error < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 10 MINUTE))))
             AND element IN ('societe', 'contact')
           ORDER BY rowid LIMIT 500`,
    );
    return f.map((x) => ({ elemento: s(x.element) as ElementoCliente, id: n(x.fk_object) }));
  }

  /** El tercero o el contacto, con lo que necesita buildCustomerPayload. */
  async cliente(elemento: ElementoCliente, id: number): Promise<ClienteEnvio | null> {
    if (elemento === 'societe') {
      const [o] = await this.filas(
        sql`SELECT s.rowid, s.nom, s.email, s.phone, s.phone_mobile, s.siren, s.siret, s.client,
                   s.status, s.address, ef.sync_ecommerce
              FROM ${t('societe')} s
              LEFT JOIN ${t('societe_extrafields')} ef ON ef.fk_object = s.rowid
             WHERE s.rowid = ${id}`,
      );
      if (!o) return null;
      return {
        elemento,
        id,
        nombre: s(o.nom),
        empresa: '',
        correo: s(o.email),
        telefonos: [s(o.phone_mobile), s(o.phone)],
        tipoDocumento: s(o.siret),
        numeroDocumento: s(o.siren),
        direccion: s(o.address),
        marcado: n(o.sync_ecommerce) === 1,
        tipoTercero: n(o.client),
        activo: n(o.status) === 1,
      };
    }
    const [o] = await this.filas(
      sql`SELECT c.rowid, c.firstname, c.lastname, c.email, c.phone, c.phone_mobile, c.phone_perso,
                 c.address, c.statut, ef.sync_ecommerce, so.siren, so.siret, so.nom AS empresa
            FROM ${t('socpeople')} c
            LEFT JOIN ${t('socpeople_extrafields')} ef ON ef.fk_object = c.rowid
            LEFT JOIN ${t('societe')} so ON so.rowid = c.fk_soc
           WHERE c.rowid = ${id}`,
    );
    if (!o) return null;
    return {
      elemento,
      id,
      nombre: `${s(o.firstname)} ${s(o.lastname)}`.trim(),
      empresa: s(o.empresa),
      correo: s(o.email),
      telefonos: [s(o.phone_mobile), s(o.phone_perso), s(o.phone)],
      tipoDocumento: s(o.siret),
      numeroDocumento: s(o.siren),
      direccion: s(o.address),
      marcado: n(o.sync_ecommerce) === 1,
      tipoTercero: 0,
      activo: n(o.statut) === 1,
    };
  }

  /**
   * saveCustomerResult. `cargado`: hora UTC en que se leyó el cliente; si se volvió a marcar
   * después, sigue pendiente (corrige el ERP clásico, que lo dejaba como enviado y ese cambio no
   * llegaba nunca a la tienda).
   */
  async guardarCliente(
    elemento: ElementoCliente,
    id: number,
    r: ResultadoCola,
    cargado: string,
  ): Promise<void> {
    await this.db.execute(
      sql`INSERT IGNORE INTO ${t('integrosecommerce_customer')} (element, fk_object)
          VALUES (${elemento}, ${id})`,
    );
    const donde = sql`WHERE element = ${elemento} AND fk_object = ${id}`;
    if (r.accion === 'error') {
      await this.db.execute(
        sql`UPDATE ${t('integrosecommerce_customer')}
               SET last_error = ${primeros(r.error ?? '', 2000)}, error_type = ${r.tipoError ?? 'datos'},
                   date_error = UTC_TIMESTAMP()
             ${donde}`,
      );
      return;
    }
    const nota = r.accion === 'omitido' && r.error ? r.error : null;
    await this.db.execute(
      sql`UPDATE ${t('integrosecommerce_customer')}
             SET pending = IF(pending = 1 AND date_change >= ${cargado}, 1, 0), error_type = NULL,
                 last_action = ${r.accion}, last_error = ${nota}
                 ${r.accion !== 'omitido' ? sql`, date_sync = UTC_TIMESTAMP()` : sql``}
                 ${r.idTienda ? sql`, store_id = ${r.idTienda}` : sql``}
                 ${r.externalId ? sql`, external_id = ${r.externalId}` : sql``}
           ${donde}`,
    );
  }

  /** Promociones que cambiaron desde su último envío (syncChangedPromotions), máximo 50. */
  async promocionesCambiadas(): Promise<number[]> {
    const f = await this.filas(
      sql`SELECT pr.rowid FROM ${t('integros_promociones')} pr
            LEFT JOIN ${t('integrosecommerce_promotion')} s ON s.fk_prom = pr.rowid
           WHERE ${pendientePromocion()}
           ORDER BY pr.rowid LIMIT 50`,
    );
    return f.map((x) => n(x.rowid));
  }

  /** Activas de descuento porcentual vigentes («Enviar las activas» de promociones.php). */
  async promocionesActivas(): Promise<number[]> {
    const f = await this.filas(
      sql`SELECT pr.rowid FROM ${t('integros_promociones')} pr
           WHERE ${activaPorcentaje()} ORDER BY pr.rowid`,
    );
    return f.map((x) => n(x.rowid));
  }

  async promocion(id: number): Promise<PromocionEnvio | null> {
    const [o] = await this.filas(
      sql`SELECT rowid, code, description, status, discount_type, discount, date_start, date_end
            FROM ${t('integros_promociones')} WHERE rowid = ${id}`,
    );
    if (!o) return null;
    const skus = await this.filas(
      sql`SELECT DISTINCT p.ref FROM ${t('integros_promociones_products')} pp
            JOIN ${t('product')} p ON p.rowid = pp.fk_product
           WHERE pp.fk_prom = ${id}`,
    );
    return {
      id,
      codigo: s(o.code),
      descripcion: s(o.description),
      estado: n(o.status),
      tipoDescuento: n(o.discount_type),
      descuento: s(o.discount),
      desde: fecha(o.date_start),
      hasta: fecha(o.date_end),
      skus: skus.map((x) => s(x.ref)),
    };
  }

  /** La promoción ya está en la tienda. */
  async promocionEnTienda(id: number): Promise<boolean> {
    const [o] = await this.filas(
      sql`SELECT store_id FROM ${t('integrosecommerce_promotion')} WHERE fk_prom = ${id}`,
    );
    return n(o?.store_id) > 0;
  }

  /** savePromotionResult. */
  async guardarPromocion(id: number, r: ResultadoCola): Promise<void> {
    await this.db.execute(
      sql`INSERT IGNORE INTO ${t('integrosecommerce_promotion')} (fk_prom) VALUES (${id})`,
    );
    if (r.accion === 'error') {
      await this.db.execute(
        sql`UPDATE ${t('integrosecommerce_promotion')}
               SET last_error = ${primeros(r.error ?? '', 2000)}, date_error = UTC_TIMESTAMP()
             WHERE fk_prom = ${id}`,
      );
      return;
    }
    await this.db.execute(
      sql`UPDATE ${t('integrosecommerce_promotion')}
             SET last_action = ${r.accion}, last_error = NULL, date_sync = UTC_TIMESTAMP()
                 ${r.idTienda ? sql`, store_id = ${r.idTienda}` : sql``}
                 ${r.externalId ? sql`, external_id = ${r.externalId}` : sql``}
           WHERE fk_prom = ${id}`,
    );
  }

  /**
   * La promoción quedó borrada en la tienda. Corrige el ERP clásico: borraba la fila de la cola y,
   * si la promoción seguía activa, el siguiente envío automático la volvía a subir. La fila queda
   * como «borrado» y solo se vuelve a enviar si la promoción cambia en el ERP.
   */
  async marcarBorrada(id: number): Promise<void> {
    await this.db.execute(
      sql`INSERT IGNORE INTO ${t('integrosecommerce_promotion')} (fk_prom) VALUES (${id})`,
    );
    await this.db.execute(
      sql`UPDATE ${t('integrosecommerce_promotion')}
             SET store_id = NULL, external_id = NULL, last_action = 'borrado', last_error = NULL,
                 date_error = NULL, date_sync = UTC_TIMESTAMP()
           WHERE fk_prom = ${id}`,
    );
  }
}
