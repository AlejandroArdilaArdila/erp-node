import { Inject, Injectable } from '@nestjs/common';
import { domicilios, facturas, LEGACY_DB, type LegacyDb, type LegacyTx } from '@erp/database';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  isNotNull,
  isNull,
  like,
  lt,
  lte,
  ne,
  sql,
  type SQL,
} from 'drizzle-orm';

/** Columnas de llx_domicilios por las que el grid puede filtrar y ordenar. */
export const COLUMNAS_DOMICILIO = {
  rowid: domicilios.rowid,
  estado: domicilios.estado,
  numero_bolsas: domicilios.numeroBolsas,
  fecha_asignacion: domicilios.fechaAsignacion,
  fecha_entrega: domicilios.fechaEntrega,
} as const;

export type CampoDomicilio = keyof typeof COLUMNAS_DOMICILIO;

/** Predicado ya validado del filtro tipo Syncfusion (todos se combinan con AND). */
export type PredicadoDomicilio =
  | { campo: CampoDomicilio; operador: OperadorSyncfusion; valor: string | number | null }
  | { grupo: PredicadoDomicilio[] };

export type OperadorSyncfusion =
  | 'startswith'
  | 'endswith'
  | 'contains'
  | 'equal'
  | 'notequal'
  | 'greaterthan'
  | 'greaterthanorequal'
  | 'lessthan'
  | 'lessthanorequal';

export interface FiltroDomicilios {
  predicados: PredicadoDomicilio[];
  /** Fecha de la factura (datec) en [desde, hasta): 'YYYY-MM-DD HH:mm:ss'. `null` = ningún resultado. */
  rangoFactura?: { desde: string; hasta: string } | null;
  /** Solo asignados o entregados (estado != 0), de un domiciliario o de todos ('T'). */
  domiciliario?: number | 'T';
}

export interface FilaDomicilio {
  rowid: number;
  fkFacture: number;
  direccionEntrega: string;
  telefonoEntrega: string;
  detalleEntrega: string;
  numeroBolsas: number;
  fkTipoDomicilio: number | null;
  estado: number;
  fkDomiciliario: number | null;
  fechaAsignacion: string | null;
  fechaEntrega: string | null;
  comentario: string | null;
  auditoria: string | null;
  ref: string | null;
  datec: string | null;
  totalTtc: number | null;
  idVendedor: number | null;
}

export interface DatosDomicilio {
  direccionEntrega: string;
  telefonoEntrega: string;
  detalleEntrega: string;
  numeroBolsas: number;
  fkTipoDomicilio: number | null;
}

/** `$query->where($campo, $operador, $valor)` de Eloquent (null con = / <> es IS [NOT] NULL). */
function condicionSyncfusion(
  columna: (typeof COLUMNAS_DOMICILIO)[CampoDomicilio],
  operador: OperadorSyncfusion,
  valor: string | number | null,
): SQL | undefined {
  const texto = valor === null ? '' : String(valor);
  switch (operador) {
    case 'startswith':
      return like(columna, `${texto}%`);
    case 'endswith':
      return like(columna, `%${texto}`);
    case 'contains':
      return like(columna, `%${texto}%`);
    case 'equal':
      return valor === null ? isNull(columna) : eq(columna, valor);
    case 'notequal':
      return valor === null ? isNotNull(columna) : ne(columna, valor);
    case 'greaterthan':
      return valor === null ? sql`false` : gt(columna, valor);
    case 'greaterthanorequal':
      return valor === null ? sql`false` : gte(columna, valor);
    case 'lessthan':
      return valor === null ? sql`false` : lt(columna, valor);
    case 'lessthanorequal':
      return valor === null ? sql`false` : lte(columna, valor);
  }
}

function condiciones(predicados: PredicadoDomicilio[]): SQL[] {
  return predicados.flatMap((p) => {
    if ('grupo' in p) {
      const internas = condiciones(p.grupo);
      return internas.length > 0 ? [and(...internas) ?? sql`true`] : [];
    }
    const c = condicionSyncfusion(COLUMNAS_DOMICILIO[p.campo], p.operador, p.valor);
    return c ? [c] : [];
  });
}

/** llx_domicilios: pedidos que se entregan a domicilio, con su factura. */
@Injectable()
export class DomiciliosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private where(filtro: FiltroDomicilios): SQL | undefined {
    const todas = condiciones(filtro.predicados);
    if (filtro.rangoFactura === null) todas.push(sql`false`);
    else if (filtro.rangoFactura) {
      todas.push(gte(facturas.datec, filtro.rangoFactura.desde));
      todas.push(lt(facturas.datec, filtro.rangoFactura.hasta));
    }
    if (filtro.domiciliario !== undefined) {
      todas.push(ne(domicilios.estado, 0));
      if (filtro.domiciliario !== 'T')
        todas.push(eq(domicilios.fkDomiciliario, filtro.domiciliario));
    }
    return todas.length > 0 ? and(...todas) : undefined;
  }

  async contar(filtro: FiltroDomicilios): Promise<number> {
    const [fila] = await this.db
      .select({ total: count() })
      .from(domicilios)
      .leftJoin(facturas, eq(facturas.rowid, domicilios.fkFacture))
      .where(this.where(filtro));
    return Number(fila?.total ?? 0);
  }

  async listar(
    filtro: FiltroDomicilios,
    orden: { campo: CampoDomicilio; descendente: boolean },
    pagina: { saltar: number; tomar: number },
  ): Promise<FilaDomicilio[]> {
    const columna = COLUMNAS_DOMICILIO[orden.campo];
    const consulta = this.db
      .select({
        rowid: domicilios.rowid,
        fkFacture: domicilios.fkFacture,
        direccionEntrega: domicilios.direccionEntrega,
        telefonoEntrega: domicilios.telefonoEntrega,
        detalleEntrega: domicilios.detalleEntrega,
        numeroBolsas: domicilios.numeroBolsas,
        fkTipoDomicilio: domicilios.fkTipoDomicilio,
        estado: domicilios.estado,
        fkDomiciliario: domicilios.fkDomiciliario,
        fechaAsignacion: domicilios.fechaAsignacion,
        fechaEntrega: domicilios.fechaEntrega,
        comentario: domicilios.comentario,
        // JSON de MySQL como texto, igual que lo entrega PDO a apipos.
        auditoria: sql<string | null>`CAST(${domicilios.auditoria} AS CHAR)`,
        ref: facturas.ref,
        datec: facturas.datec,
        totalTtc: facturas.totalTtc,
        idVendedor: facturas.fkUserValid,
      })
      .from(domicilios)
      .leftJoin(facturas, eq(facturas.rowid, domicilios.fkFacture))
      .where(this.where(filtro))
      // rowid desempata: sin él, las páginas de un orden con empates pueden repetir filas.
      .orderBy(orden.descendente ? desc(columna) : asc(columna), asc(domicilios.rowid));
    // MySQL no acepta OFFSET sin LIMIT: sin `tomar` se usa el máximo, como Laravel.
    return consulta
      .limit(pagina.tomar > 0 ? pagina.tomar : Number.MAX_SAFE_INTEGER)
      .offset(pagina.saltar);
  }

  async facturaExiste(id: number): Promise<boolean> {
    const [fila] = await this.db
      .select({ id: facturas.rowid })
      .from(facturas)
      .where(eq(facturas.rowid, id))
      .limit(1);
    return fila !== undefined;
  }

  /** Domicilio de la factura (el primero si hubiera varios), bloqueado hasta el commit. */
  async deFacturaParaActualizar(
    tx: LegacyTx,
    idFactura: number,
  ): Promise<{ rowid: number; estado: number } | null> {
    const [fila] = await tx
      .select({ rowid: domicilios.rowid, estado: domicilios.estado })
      .from(domicilios)
      .where(eq(domicilios.fkFacture, idFactura))
      .orderBy(asc(domicilios.rowid))
      .limit(1)
      .for('update');
    return fila ?? null;
  }

  async crear(tx: LegacyTx, idFactura: number, datos: DatosDomicilio): Promise<void> {
    await tx.insert(domicilios).values({ fkFacture: idFactura, estado: 0, ...datos });
  }

  async actualizar(tx: LegacyTx, rowid: number, datos: DatosDomicilio): Promise<void> {
    await tx.update(domicilios).set(datos).where(eq(domicilios.rowid, rowid));
  }
}
