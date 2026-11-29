import { Inject, Injectable } from '@nestjs/common';
import {
  LEGACY_DB,
  type LegacyDb,
  puntosFidelizacion,
  terceros,
  tercerosComerciales,
  tercerosExtrafields,
} from '@erp/database';
import { and, asc, desc, eq, exists, gt, inArray, like, type SQL, sql } from 'drizzle-orm';

/** Columnas por las que el POS puede ordenar (CAMPOS_ORDEN_PERMITIDOS de apipos). */
export const ORDEN_CLIENTES = {
  rowid: terceros.rowid,
  nom: terceros.nom,
  siren: terceros.siren,
  zip: terceros.zip,
  price_level: terceros.priceLevel,
  remise_client: terceros.remiseClient,
  phone: terceros.phone,
  email: terceros.email,
} as const;

export type CampoOrdenCliente = keyof typeof ORDEN_CLIENTES;

export interface FiltroClientes {
  id?: number;
  /** Documento: se busca en code_client o en siren según la configuración. */
  documento?: { valor: string; enCodigoCliente: boolean };
  nombre?: string;
  idVendedor?: number;
  orden?: { campo: CampoOrdenCliente; descendente: boolean };
  limite?: number;
}

/** Cliente con sus campos extra (LEFT JOIN: pueden faltar). */
export interface ClienteFila {
  id: number;
  nom: string | null;
  fkTypent: number | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  siren: string | null;
  zip: string | null;
  town: string | null;
  fkDepartement: number | null;
  tvaAssuj: number | null;
  siret: string | null;
  priceLevel: number | null;
  remiseClient: number | null;
  modeReglement: number | null;
  condReglement: number | null;
  ape: string | null;
  aplicaPuntos: number | null;
  venderSinCupon: number | null;
  venderConFacturasVencidas: number | null;
  clasificacionTributaria: string | null;
  retefuente: number | null;
  reteica: number | null;
  reteiva: number | null;
  fkReteiva: number | null;
}

/** Resumen de puntos de fidelización de un cliente. */
export interface ResumenPuntos {
  idCliente: number;
  historico: number;
  redimibles: number;
  proximosVencer: number;
  fechaVencimiento: string | null;
}

/** Clientes (llx_societe con client > 0) y sus puntos de fidelización. */
@Injectable()
export class ClientesRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  async buscar(filtro: FiltroClientes): Promise<ClienteFila[]> {
    const condiciones: SQL[] = [gt(terceros.client, 0)];
    if (filtro.id !== undefined) condiciones.push(eq(terceros.rowid, filtro.id));
    if (filtro.documento) {
      const columna = filtro.documento.enCodigoCliente ? terceros.codeClient : terceros.siren;
      condiciones.push(eq(columna, filtro.documento.valor));
    }
    if (filtro.nombre !== undefined) condiciones.push(like(terceros.nom, `%${filtro.nombre}%`));
    if (filtro.idVendedor !== undefined) {
      condiciones.push(
        exists(
          this.db
            .select({ uno: sql`1` })
            .from(tercerosComerciales)
            .where(
              and(
                eq(tercerosComerciales.fkSoc, terceros.rowid),
                eq(tercerosComerciales.fkUser, filtro.idVendedor),
              ),
            ),
        ),
      );
    }

    const consulta = this.db
      .select({
        id: terceros.rowid,
        nom: terceros.nom,
        fkTypent: terceros.fkTypent,
        address: terceros.address,
        phone: terceros.phone,
        email: terceros.email,
        siren: terceros.siren,
        zip: terceros.zip,
        town: terceros.town,
        fkDepartement: terceros.fkDepartement,
        tvaAssuj: terceros.tvaAssuj,
        siret: terceros.siret,
        priceLevel: terceros.priceLevel,
        remiseClient: terceros.remiseClient,
        modeReglement: terceros.modeReglement,
        condReglement: terceros.condReglement,
        ape: terceros.ape,
        aplicaPuntos: tercerosExtrafields.aplicaPuntos,
        venderSinCupon: tercerosExtrafields.venderSinCupon,
        venderConFacturasVencidas: tercerosExtrafields.venderConFacturasVencidas,
        clasificacionTributaria: tercerosExtrafields.clasificacionTributaria,
        retefuente: tercerosExtrafields.retefuente,
        reteica: tercerosExtrafields.reteica,
        reteiva: tercerosExtrafields.reteiva,
        fkReteiva: tercerosExtrafields.fkReteiva,
      })
      .from(terceros)
      .leftJoin(tercerosExtrafields, eq(tercerosExtrafields.fkObject, terceros.rowid))
      .where(and(...condiciones))
      .orderBy(
        ...(filtro.orden
          ? [
              filtro.orden.descendente
                ? desc(ORDEN_CLIENTES[filtro.orden.campo])
                : asc(ORDEN_CLIENTES[filtro.orden.campo]),
            ]
          : []),
        asc(terceros.rowid),
      );
    return filtro.limite !== undefined ? consulta.limit(filtro.limite) : consulta;
  }

  /** Resumen de puntos por cliente. Si un cliente tiene varias filas, la primera (como hasOne). */
  async puntosDe(idsClientes: number[]): Promise<Map<number, ResumenPuntos>> {
    if (idsClientes.length === 0) return new Map();
    const filas = await this.db
      .select({
        idCliente: puntosFidelizacion.fkClient,
        historico: puntosFidelizacion.historicoPuntos,
        redimibles: puntosFidelizacion.puntosAcomulados,
        proximosVencer: puntosFidelizacion.proximosVencer,
        fechaVencimiento: puntosFidelizacion.fechaVencimiento,
      })
      .from(puntosFidelizacion)
      .where(inArray(puntosFidelizacion.fkClient, idsClientes))
      .orderBy(desc(puntosFidelizacion.id));
    // Por id descendente: al armar el mapa, la de menor id queda al final y gana.
    return new Map(filas.map((f) => [f.idCliente, f]));
  }

  /**
   * `CALL sp_pos_actualizar_puntos_fidelizacion(0)`: vence los lotes de puntos
   * caducados y recalcula los resúmenes desactualizados (con 0, solo los
   * clientes que tienen algo por vencer).
   */
  async actualizarPuntosVencidos(): Promise<void> {
    await this.db.execute(sql`CALL sp_pos_actualizar_puntos_fidelizacion(0)`);
  }
}
