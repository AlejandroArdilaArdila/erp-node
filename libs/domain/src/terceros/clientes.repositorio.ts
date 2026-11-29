import { Inject, Injectable } from '@nestjs/common';
import {
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  type LegacyTx,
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

/** Cliente con lo que necesita su cartera. */
export interface ClienteCartera {
  id: number;
  nom: string | null;
  address: string | null;
  phone: string | null;
  condReglement: number | null;
  cupoBase: number | null;
}

/** Datos de un tercero que se pueden escribir desde el POS. */
export interface DatosTercero {
  nom?: string | null;
  siren?: string | null;
  siret?: string | null;
  address?: string | null;
  email?: string | null;
  phone?: string | null;
  tvaAssuj?: number;
  fkTypent?: number;
  town?: string | null;
  zip?: string | null;
  fkDepartement?: number | null;
}

/** Cliente nuevo: los datos del POS más lo que fija la creación. */
export interface NuevoCliente extends DatosTercero {
  fkUserCreat: number;
  datec: string;
}

/** Lo que el "Consumidor final" presta a un cliente nuevo que no lo trae. */
export interface DatosConsumidorFinal {
  fkDepartement: number | null;
  town: string | null;
  zip: string | null;
  clasificacionTributaria: string | null;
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

  /**
   * Para la cartera: el tercero con ese documento (siren; el primero, sea
   * cliente o no, como apipos) o todos los que tienen cupo_base > 0, por nombre.
   */
  async paraCartera(filtro: { documento: string } | { conCupo: true }): Promise<ClienteCartera[]> {
    const columnas = {
      id: terceros.rowid,
      nom: terceros.nom,
      address: terceros.address,
      phone: terceros.phone,
      condReglement: terceros.condReglement,
      cupoBase: tercerosExtrafields.cupoBase,
    };
    if ('documento' in filtro) {
      return this.db
        .select(columnas)
        .from(terceros)
        .leftJoin(tercerosExtrafields, eq(tercerosExtrafields.fkObject, terceros.rowid))
        .where(eq(terceros.siren, filtro.documento))
        .orderBy(asc(terceros.rowid))
        .limit(1);
    }
    return this.db
      .select(columnas)
      .from(terceros)
      .innerJoin(tercerosExtrafields, eq(tercerosExtrafields.fkObject, terceros.rowid))
      .where(gt(tercerosExtrafields.cupoBase, 0))
      .orderBy(asc(terceros.nom), asc(terceros.rowid));
  }

  // ---- Escrituras (crear / actualizar desde el POS) ----

  /** nom y status del tercero, para validar antes de actualizar. */
  async estado(
    ej: LegacyEjecutor,
    id: number,
  ): Promise<{ nom: string | null; status: number | null } | null> {
    const [fila] = await ej
      .select({ nom: terceros.nom, status: terceros.status })
      .from(terceros)
      .where(eq(terceros.rowid, id))
      .limit(1);
    return fila ?? null;
  }

  /** ¿Hay algún tercero (cliente o no) con ese documento (siren)? */
  async existeDocumento(ej: LegacyEjecutor, documento: string): Promise<boolean> {
    const [fila] = await ej
      .select({ id: terceros.rowid })
      .from(terceros)
      .where(eq(terceros.siren, documento))
      .limit(1);
    return fila !== undefined;
  }

  /**
   * El tercero "Consumidor final" (por nombre, sin distinguir mayúsculas como
   * la collation de MySQL), el primero por rowid.
   */
  async consumidorFinal(ej: LegacyEjecutor): Promise<DatosConsumidorFinal | null> {
    const [fila] = await ej
      .select({
        fkDepartement: terceros.fkDepartement,
        town: terceros.town,
        zip: terceros.zip,
        clasificacionTributaria: tercerosExtrafields.clasificacionTributaria,
      })
      .from(terceros)
      .leftJoin(tercerosExtrafields, eq(tercerosExtrafields.fkObject, terceros.rowid))
      .where(eq(terceros.nom, 'Consumidor final'))
      .orderBy(asc(terceros.rowid))
      .limit(1);
    return fila ?? null;
  }

  /** Inserta el cliente y sus campos extra; devuelve el rowid. */
  async insertar(
    tx: LegacyTx,
    cliente: NuevoCliente,
    extra: {
      aplicaPuntos: number | null;
      clasificacionTributaria: string | null;
      porActualizar: number;
    },
  ): Promise<number> {
    const [resultado] = await tx.insert(terceros).values({
      ...cliente,
      entity: 1,
      statut: 0,
      status: 1,
      fkPays: 70, // Colombia
      fkAccount: 0,
      fkStcomm: 0,
      client: 1,
      fournisseur: 0,
      fkIncoterms: 0,
      fkUserModif: cliente.fkUserCreat,
      fkMulticurrency: 0,
    });
    const id = resultado.insertId;
    await tx.insert(tercerosExtrafields).values({ fkObject: id, ...extra });
    return id;
  }

  /** Actualiza solo los campos dados. */
  async actualizar(
    tx: LegacyTx,
    id: number,
    datos: DatosTercero & { fkUserModif: number },
  ): Promise<void> {
    await tx.update(terceros).set(datos).where(eq(terceros.rowid, id));
  }

  async actualizarAplicaPuntos(tx: LegacyTx, id: number, aplica: number): Promise<void> {
    await tx
      .update(tercerosExtrafields)
      .set({ aplicaPuntos: aplica })
      .where(eq(tercerosExtrafields.fkObject, id));
  }
}
