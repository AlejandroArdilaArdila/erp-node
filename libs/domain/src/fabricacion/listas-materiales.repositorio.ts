import { Inject, Injectable } from '@nestjs/common';
import {
  almacenes,
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  lineasListaMateriales,
  listasMateriales,
  ordenGrilla,
  PREFIJO_LEGADO,
  productos,
  puestosTrabajo,
  unidadesMedida,
  usuarios,
} from '@erp/database';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/mysql-core';

/*
 * Listas de materiales (llx_bom_bom / llx_bom_bomline), solo lectura. El producto a fabricar y el
 * de cada línea van con LEFT JOIN: una lista o línea cuyo producto ya no existe se muestra igual
 * (en mercavil las dos listas apuntan a productos borrados). Cantidades y montos DOUBLE de la base:
 * CAST a DECIMAL (texto), nunca number.
 */

/** Lista con su producto, su bodega y cuántas líneas tiene. */
const DESDE = sql.raw(`${PREFIJO_LEGADO}bom_bom b
  LEFT JOIN ${PREFIJO_LEGADO}product p ON p.rowid = b.fk_product
  LEFT JOIN ${PREFIJO_LEGADO}entrepot e ON e.rowid = b.fk_warehouse`);
const LINEAS = `(SELECT COUNT(*) FROM ${PREFIJO_LEGADO}bom_bomline l WHERE l.fk_bom = b.rowid)`;

/** Columnas del listado (expresiones SQL fijas: el usuario elige campo, operador y valores). */
export const CAMPOS_LISTA_MATERIALES = {
  id: { sql: 'b.rowid', tipo: 'numero' },
  ref: { sql: 'b.ref', tipo: 'texto' },
  etiqueta: { sql: 'b.label', tipo: 'texto' },
  producto: { sql: "CONCAT_WS(' · ', p.ref, p.label)", tipo: 'texto' },
  tipo: { sql: 'COALESCE(b.bomtype, 0)', tipo: 'lista', valores: ['0', '1'] },
  estado: { sql: 'b.status', tipo: 'lista', valores: ['0', '1', '9'] },
  cantidad: { sql: 'b.qty', tipo: 'numero' },
  lineas: { sql: LINEAS, tipo: 'numero' },
  bodega: { sql: 'e.ref', tipo: 'texto' },
  creado: { sql: 'b.date_creation', tipo: 'fecha' },
  validado: { sql: 'b.date_valid', tipo: 'fecha' },
  modificado: { sql: 'b.tms', tipo: 'fecha' },
} satisfies Record<string, CampoGrilla>;

export type CampoListaMateriales = keyof typeof CAMPOS_LISTA_MATERIALES;

export interface ListaMaterialesFila {
  id: number;
  ref: string;
  etiqueta: string | null;
  /** Producto a fabricar (fk_product); su ref y nombre son null si ya no existe. */
  idProducto: number | null;
  refProducto: string | null;
  nombreProducto: string | null;
  /** 0 fabricación, 1 desmontaje. */
  tipo: number;
  /** 0 borrador, 1 validada, 9 cancelada. */
  estado: number;
  /** Texto decimal. */
  cantidad: string | null;
  lineas: number;
  bodega: string | null;
  /** 'Y-m-d H:i:s', hora local. */
  creado: string | null;
  validado: string | null;
  modificado: string | null;
}

/** Cabecera de una lista para la ficha. */
export interface CabeceraLeida {
  id: number;
  ref: string;
  etiqueta: string | null;
  tipo: number;
  estado: number;
  idProducto: number | null;
  refProducto: string | null;
  nombreProducto: string | null;
  cantidad: string | null;
  eficiencia: string | null;
  descripcion: string | null;
  /** Duración estimada en segundos (texto decimal), null si no tiene. */
  duracion: string | null;
  idBodega: number | null;
  bodega: string | null;
  creado: string | null;
  validado: string | null;
  creadoPor: string | null;
  validadoPor: string | null;
}

/** Línea de una lista con su producto, unidad, sublista y puesto (todos pueden faltar). */
export interface LineaLeida {
  id: number;
  idLista: number;
  posicion: number;
  idProducto: number;
  /** null: el producto no existe. */
  refProducto: string | null;
  nombreProducto: string | null;
  tipoProducto: number | null;
  precioCosto: string | null;
  pmp: string | null;
  duracion: string | null;
  cantidad: string;
  cantidadCongelada: boolean;
  sinMovimientoStock: boolean;
  eficiencia: string;
  idUnidad: number | null;
  /** null: sin unidad o la unidad no existe. */
  unidad: {
    corta: string | null;
    etiqueta: string | null;
    escala: number | null;
    tipo: string | null;
  } | null;
  idSublista: number | null;
  refSublista: string | null;
  idPuesto: number | null;
  /** null: sin puesto o el puesto no existe. */
  puesto: {
    ref: string;
    etiqueta: string | null;
    tarifaOperario: string | null;
    tarifaMaquina: string | null;
  } | null;
}

const decimal = (col: unknown) => sql<string | null>`CAST(${col} AS DECIMAL(24,8))`;
const fecha = (col: unknown) => sql<string | null>`DATE_FORMAT(${col}, '%Y-%m-%d %H:%i:%s')`;
const texto = (v: unknown) =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null;
const id = (v: number | null) => (v && v > 0 ? v : null);

@Injectable()
export class ListasMaterialesRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  async consultar(
    c: ConsultaGrilla<CampoListaMateriales>,
    entity: number,
  ): Promise<{ filas: ListaMaterialesFila[]; total: number }> {
    const where = sql`b.entity IN (0, ${entity}) AND ${condicionesGrilla(CAMPOS_LISTA_MATERIALES, c.filtros)}`;
    const orden = ordenGrilla(
      CAMPOS_LISTA_MATERIALES,
      c.orden,
      sql`b.date_creation DESC, b.rowid DESC`,
      'b.rowid DESC',
    );
    const [conteo, datos] = await Promise.all([
      this.db.execute(sql`SELECT COUNT(*) AS total FROM ${DESDE} WHERE ${where}`),
      this.db.execute(sql`
        SELECT b.rowid AS id, b.ref, b.label AS etiqueta, b.fk_product AS idProducto,
               p.ref AS refProducto, p.label AS nombreProducto,
               COALESCE(b.bomtype, 0) AS tipo, b.status AS estado,
               CAST(b.qty AS DECIMAL(24,8)) AS cantidad, ${sql.raw(LINEAS)} AS lineas,
               e.ref AS bodega,
               DATE_FORMAT(b.date_creation, '%Y-%m-%d %H:%i:%s') AS creado,
               DATE_FORMAT(b.date_valid, '%Y-%m-%d %H:%i:%s') AS validado,
               DATE_FORMAT(b.tms, '%Y-%m-%d %H:%i:%s') AS modificado
        FROM ${DESDE}
        WHERE ${where}
        ORDER BY ${orden}
        LIMIT ${c.cantidad} OFFSET ${c.desde}`),
    ]);
    const total = Number((conteo[0] as unknown as Array<{ total: unknown }>)[0]?.total ?? 0);
    const filas = (datos[0] as unknown as Array<Record<string, unknown>>).map((f) => ({
      id: Number(f.id),
      ref: String(f.ref as string),
      etiqueta: texto(f.etiqueta),
      idProducto: id(f.idProducto === null ? null : Number(f.idProducto)),
      refProducto: texto(f.refProducto),
      nombreProducto: texto(f.nombreProducto),
      tipo: Number(f.tipo ?? 0),
      estado: Number(f.estado ?? 0),
      cantidad: texto(f.cantidad),
      lineas: Number(f.lineas ?? 0),
      bodega: texto(f.bodega),
      creado: texto(f.creado),
      validado: texto(f.validado),
      modificado: texto(f.modificado),
    }));
    return { filas, total };
  }

  async cabecera(idLista: number, entity: number): Promise<CabeceraLeida | null> {
    const creador = alias(usuarios, 'uc');
    const validador = alias(usuarios, 'uv');
    const b = listasMateriales;
    const [f] = await this.db
      .select({
        id: b.rowid,
        ref: b.ref,
        etiqueta: b.label,
        tipo: b.bomtype,
        estado: b.status,
        idProducto: b.fkProduct,
        refProducto: productos.ref,
        nombreProducto: productos.label,
        cantidad: decimal(b.qty),
        eficiencia: decimal(b.efficiency),
        descripcion: b.description,
        duracion: decimal(b.duration),
        idBodega: b.fkWarehouse,
        bodega: almacenes.ref,
        creado: fecha(b.dateCreation),
        validado: fecha(b.dateValid),
        creadoPor: creador.login,
        validadoPor: validador.login,
      })
      .from(b)
      .leftJoin(productos, eq(productos.rowid, b.fkProduct))
      .leftJoin(almacenes, eq(almacenes.rowid, b.fkWarehouse))
      .leftJoin(creador, eq(creador.rowid, b.fkUserCreat))
      .leftJoin(validador, eq(validador.rowid, b.fkUserValid))
      .where(and(eq(b.rowid, idLista), inArray(b.entity, [0, entity])))
      .limit(1);
    if (!f) return null;
    return {
      ...f,
      tipo: f.tipo ?? 0,
      idProducto: id(f.idProducto),
      idBodega: id(f.idBodega),
    };
  }

  /** Cantidad que produce cada lista (las sublistas de fk_bom_child), de la entidad. */
  async cantidades(ids: number[], entity: number): Promise<Map<number, string | null>> {
    if (ids.length === 0) return new Map();
    const filas = await this.db
      .select({ id: listasMateriales.rowid, cantidad: decimal(listasMateriales.qty) })
      .from(listasMateriales)
      .where(
        and(inArray(listasMateriales.rowid, ids), inArray(listasMateriales.entity, [0, entity])),
      );
    return new Map(filas.map((f) => [f.id, f.cantidad]));
  }

  /** Líneas de esas listas, por lista y posición. */
  async lineas(idsListas: number[]): Promise<LineaLeida[]> {
    if (idsListas.length === 0) return [];
    const l = lineasListaMateriales;
    const hija = alias(listasMateriales, 'hija');
    const filas = await this.db
      .select({
        id: l.rowid,
        idLista: l.fkBom,
        posicion: l.position,
        idProducto: l.fkProduct,
        refProducto: productos.ref,
        nombreProducto: productos.label,
        tipoProducto: productos.fkProductType,
        precioCosto: decimal(productos.costPrice),
        pmp: decimal(productos.pmp),
        duracion: productos.duration,
        cantidad: decimal(l.qty),
        cantidadCongelada: l.qtyFrozen,
        sinMovimientoStock: l.disableStockChange,
        eficiencia: decimal(l.efficiency),
        idUnidad: l.fkUnit,
        unidadExiste: unidadesMedida.rowid,
        unidadCorta: unidadesMedida.shortLabel,
        unidadEtiqueta: unidadesMedida.label,
        unidadEscala: unidadesMedida.scale,
        unidadTipo: unidadesMedida.unitType,
        idSublista: l.fkBomChild,
        refSublista: hija.ref,
        idPuesto: l.fkDefaultWorkstation,
        puestoRef: puestosTrabajo.ref,
        puestoEtiqueta: puestosTrabajo.label,
        tarifaOperario: decimal(puestosTrabajo.thmOperatorEstimated),
        tarifaMaquina: decimal(puestosTrabajo.thmMachineEstimated),
      })
      .from(l)
      .leftJoin(productos, eq(productos.rowid, l.fkProduct))
      .leftJoin(unidadesMedida, eq(unidadesMedida.rowid, l.fkUnit))
      .leftJoin(hija, eq(hija.rowid, l.fkBomChild))
      .leftJoin(puestosTrabajo, eq(puestosTrabajo.rowid, l.fkDefaultWorkstation))
      .where(inArray(l.fkBom, idsListas))
      .orderBy(asc(l.fkBom), asc(l.position), asc(l.rowid));
    return filas.map((f) => ({
      id: f.id,
      idLista: f.idLista,
      posicion: f.posicion,
      idProducto: f.idProducto,
      refProducto: f.refProducto,
      nombreProducto: f.nombreProducto,
      tipoProducto: f.refProducto === null ? null : (f.tipoProducto ?? 0),
      precioCosto: f.precioCosto,
      pmp: f.pmp,
      duracion: f.duracion,
      cantidad: f.cantidad ?? '0',
      cantidadCongelada: Number(f.cantidadCongelada ?? 0) === 1,
      sinMovimientoStock: Number(f.sinMovimientoStock ?? 0) === 1,
      eficiencia: f.eficiencia ?? '1',
      idUnidad: id(f.idUnidad),
      unidad:
        f.unidadExiste === null
          ? null
          : {
              corta: f.unidadCorta,
              etiqueta: f.unidadEtiqueta,
              escala: f.unidadEscala,
              tipo: f.unidadTipo,
            },
      idSublista: id(f.idSublista),
      refSublista: f.refSublista,
      idPuesto: id(f.idPuesto),
      puesto:
        f.puestoRef === null
          ? null
          : {
              ref: f.puestoRef,
              etiqueta: f.puestoEtiqueta,
              tarifaOperario: f.tarifaOperario,
              tarifaMaquina: f.tarifaMaquina,
            },
    }));
  }

  /**
   * Precios de proveedor de esos productos, de proveedores activos (los que considera
   * ProductFournisseur::find_min_price_product_fournisseur): precio unitario y descuento %.
   */
  async preciosProveedor(
    idsProducto: number[],
    entity: number,
  ): Promise<Array<{ idProducto: number; unitario: string; descuento: string | null }>> {
    if (idsProducto.length === 0) return [];
    const [filas] = await this.db.execute(sql`
      SELECT pfp.fk_product AS idProducto,
             CAST(pfp.unitprice AS DECIMAL(24,8)) AS unitario,
             CAST(pfp.remise_percent AS DECIMAL(24,8)) AS descuento
      FROM ${sql.raw(`${PREFIJO_LEGADO}product_fournisseur_price`)} pfp
      JOIN ${sql.raw(`${PREFIJO_LEGADO}societe`)} s ON s.rowid = pfp.fk_soc
      WHERE pfp.fk_product IN (${sql.join(
        idsProducto.map((i) => sql`${i}`),
        sql`, `,
      )})
        AND s.status = 1 AND s.entity IN (0, ${entity}) AND pfp.entity IN (0, ${entity})`);
    return (filas as unknown as Array<Record<string, unknown>>).map((f) => ({
      idProducto: Number(f.idProducto),
      unitario: texto(f.unitario) ?? '0',
      descuento: texto(f.descuento),
    }));
  }
}
