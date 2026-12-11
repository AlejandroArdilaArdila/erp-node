import { Inject, Injectable } from '@nestjs/common';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  type LegacyTx,
  ordenGrilla,
  PREFIJO_LEGADO,
} from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import type {
  DatosFotoOrden,
  LineaNuevaOrden,
  ListaParaOrden,
} from './orden-fabricacion-reglas.js';

/*
 * Órdenes de fabricación (llx_mrp_mo / llx_mrp_production) de la fase 4a: listado, ficha y
 * escrituras sin stock (cabecera, líneas planeadas, estados, clonar, eliminar), con las lecturas
 * que necesitan (listas de materiales, productos, terceros, proyectos, foto de la auditoría).
 * Cantidades DOUBLE: se leen con CAST a DECIMAL (texto) y se escriben como texto decimal ya
 * validado, nunca number. Producto, lista, bodega, tercero y proyecto van con LEFT JOIN: una orden
 * cuyo producto ya no existe se muestra igual.
 */

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null;
const entero = (v: unknown): number | null =>
  v === null || v === undefined || v === '' ? null : Number(v);
const id = (v: unknown): number | null => {
  const n = entero(v);
  return n !== null && n > 0 ? n : null;
};
/** Texto decimal (o null) como parámetro: MySQL lo convierte a DOUBLE sin pasar por number. */
const doble = (v: string | null) => (v === null ? sql`NULL` : sql`${v}`);
const lista = (ids: number[]) =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );

async function filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
  const [r] = await ej.execute(consulta);
  return r as unknown as Fila[];
}

async function insertar(ej: LegacyEjecutor, consulta: SQL): Promise<number> {
  const [r] = await ej.execute(consulta);
  return (r as unknown as { insertId: number }).insertId;
}

const DESDE = sql.raw(`${PREFIJO_LEGADO}mrp_mo m
  LEFT JOIN ${PREFIJO_LEGADO}product p ON p.rowid = m.fk_product
  LEFT JOIN ${PREFIJO_LEGADO}bom_bom b ON b.rowid = m.fk_bom
  LEFT JOIN ${PREFIJO_LEGADO}entrepot e ON e.rowid = m.fk_warehouse
  LEFT JOIN ${PREFIJO_LEGADO}societe s ON s.rowid = m.fk_soc
  LEFT JOIN ${PREFIJO_LEGADO}projet pr ON pr.rowid = m.fk_project`);

/** Columnas del listado (expresiones SQL fijas: el usuario elige campo, operador y valores). */
export const CAMPOS_ORDEN_FABRICACION = {
  id: { sql: 'm.rowid', tipo: 'numero' },
  ref: { sql: 'm.ref', tipo: 'texto' },
  etiqueta: { sql: 'm.label', tipo: 'texto' },
  producto: { sql: "CONCAT_WS(' · ', p.ref, p.label)", tipo: 'texto' },
  lista: { sql: 'b.ref', tipo: 'texto' },
  tipo: { sql: 'COALESCE(m.mrptype, 0)', tipo: 'lista', valores: ['0', '1'] },
  estado: { sql: 'm.status', tipo: 'lista', valores: ['0', '1', '2', '3', '9'] },
  cantidad: { sql: 'm.qty', tipo: 'numero' },
  bodega: { sql: 'e.ref', tipo: 'texto' },
  tercero: { sql: 's.nom', tipo: 'texto' },
  proyecto: { sql: "CONCAT_WS(' · ', pr.ref, pr.title)", tipo: 'texto' },
  inicio: { sql: 'm.date_start_planned', tipo: 'fecha' },
  fin: { sql: 'm.date_end_planned', tipo: 'fecha' },
  creado: { sql: 'm.date_creation', tipo: 'fecha' },
  modificado: { sql: 'm.tms', tipo: 'fecha' },
} satisfies Record<string, CampoGrilla>;

export type CampoOrdenFabricacion = keyof typeof CAMPOS_ORDEN_FABRICACION;

export interface OrdenFabricacionFila {
  id: number;
  ref: string;
  etiqueta: string | null;
  idProducto: number | null;
  refProducto: string | null;
  nombreProducto: string | null;
  idLista: number | null;
  refLista: string | null;
  /** 0 fabricación, 1 desmontaje. */
  tipo: number;
  /** 0 borrador, 1 validada, 2 en curso, 3 producida, 9 cancelada. */
  estado: number;
  /** Texto decimal. */
  cantidad: string;
  bodega: string | null;
  tercero: string | null;
  proyecto: string | null;
  /** 'AAAA-MM-DD HH:MM:SS', hora local. */
  inicio: string | null;
  fin: string | null;
  creado: string | null;
  modificado: string | null;
}

/** Cabecera de la orden para la ficha. */
export interface CabeceraOrden {
  id: number;
  ref: string;
  etiqueta: string | null;
  tipo: number;
  estado: number;
  idProducto: number | null;
  refProducto: string | null;
  nombreProducto: string | null;
  idLista: number | null;
  refLista: string | null;
  etiquetaLista: string | null;
  cantidad: string;
  idBodega: number | null;
  bodega: string | null;
  idTercero: number | null;
  tercero: string | null;
  idProyecto: number | null;
  proyecto: string | null;
  inicioPrevisto: string | null;
  finPrevisto: string | null;
  notaPublica: string | null;
  notaPrivada: string | null;
  /** Línea de la orden padre (fk_parent_line) y su orden, si es una orden hija. */
  idOrdenPadre: number | null;
  refOrdenPadre: string | null;
  creado: string | null;
  validado: string | null;
  modificado: string | null;
  creadoPor: string | null;
  validadoPor: string | null;
  modificadoPor: string | null;
}

/** Línea de la orden (planeada o hecha) con sus nombres resueltos. */
export interface LineaOrdenLeida {
  id: number;
  rol: string | null;
  posicion: number;
  idProducto: number;
  refProducto: string | null;
  nombreProducto: string | null;
  /** null: el producto no existe. */
  tipoProducto: number | null;
  cantidad: string;
  congelada: boolean;
  sinStock: boolean;
  idBodega: number | null;
  bodega: string | null;
  lote: string | null;
  idUnidad: number | null;
  unidad: string | null;
  idPuesto: number | null;
  puesto: string | null;
  /** 'bomline', 'free' o null (principal). */
  origen: string | null;
  /** fk_mrp_production: la línea planeada de un consumo o producción. */
  idLineaPlaneada: number | null;
  idMovimiento: number | null;
  creado: string | null;
  creadoPor: string | null;
}

/** Cabecera bloqueada para cambiarla. */
export interface OrdenBloqueada {
  id: number;
  ref: string;
  etiqueta: string | null;
  estado: number;
  tipo: number;
  idProducto: number;
  idLista: number | null;
  /** Texto decimal. */
  cantidad: string;
  idBodega: number | null;
  idTercero: number | null;
  idProyecto: number | null;
  /** 'AAAA-MM-DD HH:MM:SS' local. */
  creado: string;
}

/** Línea planeada o hecha, para editar. */
export interface LineaOrdenEdicion {
  id: number;
  rol: string | null;
  idProducto: number;
  /** null: el producto no existe. */
  tipoProducto: number | null;
  cantidad: string;
  congelada: boolean;
  idBodega: number | null;
  idPuesto: number | null;
  idLineaPlaneada: number | null;
}

/** Producto de la orden o de una línea. */
export interface ProductoOrden {
  id: number;
  ref: string;
  nombre: string | null;
  /** 0 producto, 1 servicio. */
  tipo: number;
  /** finished: 1 manufacturado, 0 materia prima, null sin definir. */
  fabricado: number | null;
  idUnidad: number | null;
  idPuesto: number | null;
  /** llx_product.duration tal cual ('8h', '30mn', '' …). */
  duracion: string | null;
}

/** Lista de materiales elegible para una orden (con lo que la orden copia de ella). */
export interface ListaElegible {
  id: number;
  ref: string;
  etiqueta: string | null;
  estado: number;
  tipo: number;
  idProducto: number | null;
  refProducto: string | null;
  nombreProducto: string | null;
  /** Texto decimal. */
  cantidad: string | null;
  idBodega: number | null;
}

export interface DatosCabeceraOrden {
  etiqueta: string | null;
  tipo: 0 | 1;
  idProducto: number;
  idLista: number | null;
  /** Texto decimal > 0. */
  cantidad: string;
  idBodega: number | null;
  idTercero: number | null;
  idProyecto: number | null;
  /** 'AAAA-MM-DD HH:MM:SS' o null. */
  inicioPrevisto: string | null;
  finPrevisto: string | null;
  notaPublica: string | null;
  notaPrivada: string | null;
}

export interface EventoOrden {
  codigo: string;
  titulo: string;
  nota: string;
  idOrden: number;
  idTercero: number | null;
  idProyecto: number | null;
  idUsuario: number;
  entity: number;
  ahora: string;
}

@Injectable()
export class OrdenesFabricacionRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  // ── Listado y ficha ───────────────────────────────────────────────────────────────────────

  async consultar(
    c: ConsultaGrilla<CampoOrdenFabricacion>,
    entity: number,
  ): Promise<{ filas: OrdenFabricacionFila[]; total: number }> {
    const where = sql`m.entity IN (0, ${entity}) AND ${condicionesGrilla(CAMPOS_ORDEN_FABRICACION, c.filtros)}`;
    const orden = ordenGrilla(
      CAMPOS_ORDEN_FABRICACION,
      c.orden,
      sql`m.date_creation DESC, m.rowid DESC`,
      'm.rowid DESC',
    );
    const [conteo, datos] = await Promise.all([
      filas(this.db, sql`SELECT COUNT(*) AS total FROM ${DESDE} WHERE ${where}`),
      filas(
        this.db,
        sql`SELECT m.rowid AS id, m.ref, m.label AS etiqueta, m.fk_product AS idProducto,
                   p.ref AS refProducto, p.label AS nombreProducto, m.fk_bom AS idLista,
                   b.ref AS refLista, COALESCE(m.mrptype, 0) AS tipo, m.status AS estado,
                   CAST(m.qty AS DECIMAL(24,8)) AS cantidad, e.ref AS bodega, s.nom AS tercero,
                   CONCAT_WS(' · ', pr.ref, pr.title) AS proyecto,
                   DATE_FORMAT(m.date_start_planned, '%Y-%m-%d %H:%i:%s') AS inicio,
                   DATE_FORMAT(m.date_end_planned, '%Y-%m-%d %H:%i:%s') AS fin,
                   DATE_FORMAT(m.date_creation, '%Y-%m-%d %H:%i:%s') AS creado,
                   DATE_FORMAT(m.tms, '%Y-%m-%d %H:%i:%s') AS modificado
            FROM ${DESDE}
            WHERE ${where}
            ORDER BY ${orden}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return {
      total: Number(conteo[0]?.total ?? 0),
      filas: datos.map((f) => ({
        id: Number(f.id),
        ref: texto(f.ref) ?? '',
        etiqueta: texto(f.etiqueta),
        idProducto: id(f.idProducto),
        refProducto: texto(f.refProducto),
        nombreProducto: texto(f.nombreProducto),
        idLista: id(f.idLista),
        refLista: texto(f.refLista),
        tipo: Number(f.tipo ?? 0),
        estado: Number(f.estado ?? 0),
        cantidad: texto(f.cantidad) ?? '0',
        bodega: texto(f.bodega),
        tercero: texto(f.tercero),
        proyecto: texto(f.proyecto) || null,
        inicio: texto(f.inicio),
        fin: texto(f.fin),
        creado: texto(f.creado),
        modificado: texto(f.modificado),
      })),
    };
  }

  async cabecera(idOrden: number, entity: number): Promise<CabeceraOrden | null> {
    const [f] = await filas(
      this.db,
      sql`SELECT m.rowid AS id, m.ref, m.label AS etiqueta, COALESCE(m.mrptype, 0) AS tipo,
                 m.status AS estado, m.fk_product AS idProducto, p.ref AS refProducto,
                 p.label AS nombreProducto, m.fk_bom AS idLista, b.ref AS refLista,
                 b.label AS etiquetaLista, CAST(m.qty AS DECIMAL(24,8)) AS cantidad,
                 m.fk_warehouse AS idBodega, e.ref AS bodega, m.fk_soc AS idTercero,
                 s.nom AS tercero, m.fk_project AS idProyecto,
                 CONCAT_WS(' · ', pr.ref, pr.title) AS proyecto,
                 DATE_FORMAT(m.date_start_planned, '%Y-%m-%d %H:%i:%s') AS inicioPrevisto,
                 DATE_FORMAT(m.date_end_planned, '%Y-%m-%d %H:%i:%s') AS finPrevisto,
                 m.note_public AS notaPublica, m.note_private AS notaPrivada,
                 lp.fk_mo AS idOrdenPadre, mp.ref AS refOrdenPadre,
                 DATE_FORMAT(m.date_creation, '%Y-%m-%d %H:%i:%s') AS creado,
                 DATE_FORMAT(m.date_valid, '%Y-%m-%d %H:%i:%s') AS validado,
                 DATE_FORMAT(m.tms, '%Y-%m-%d %H:%i:%s') AS modificado,
                 uc.login AS creadoPor, uv.login AS validadoPor, um.login AS modificadoPor
          FROM ${DESDE}
          LEFT JOIN ${t('mrp_production')} lp ON lp.rowid = m.fk_parent_line AND m.fk_parent_line > 0
          LEFT JOIN ${t('mrp_mo')} mp ON mp.rowid = lp.fk_mo
          LEFT JOIN ${t('user')} uc ON uc.rowid = m.fk_user_creat
          LEFT JOIN ${t('user')} uv ON uv.rowid = m.fk_user_valid
          LEFT JOIN ${t('user')} um ON um.rowid = m.fk_user_modif
          WHERE m.rowid = ${idOrden} AND m.entity IN (0, ${entity})`,
    );
    if (!f) return null;
    return {
      id: Number(f.id),
      ref: texto(f.ref) ?? '',
      etiqueta: texto(f.etiqueta),
      tipo: Number(f.tipo ?? 0),
      estado: Number(f.estado ?? 0),
      idProducto: id(f.idProducto),
      refProducto: texto(f.refProducto),
      nombreProducto: texto(f.nombreProducto),
      idLista: id(f.idLista),
      refLista: texto(f.refLista),
      etiquetaLista: texto(f.etiquetaLista),
      cantidad: texto(f.cantidad) ?? '0',
      idBodega: id(f.idBodega),
      bodega: texto(f.bodega),
      idTercero: id(f.idTercero),
      tercero: texto(f.tercero),
      idProyecto: id(f.idProyecto),
      proyecto: texto(f.proyecto) || null,
      inicioPrevisto: texto(f.inicioPrevisto),
      finPrevisto: texto(f.finPrevisto),
      notaPublica: texto(f.notaPublica),
      notaPrivada: texto(f.notaPrivada),
      idOrdenPadre: id(f.idOrdenPadre),
      refOrdenPadre: texto(f.refOrdenPadre),
      creado: texto(f.creado),
      validado: texto(f.validado),
      modificado: texto(f.modificado),
      creadoPor: texto(f.creadoPor),
      validadoPor: texto(f.validadoPor),
      modificadoPor: texto(f.modificadoPor),
    };
  }

  /** Todas las líneas de la orden (planeadas, consumos y producciones), por posición. */
  async lineasFicha(idOrden: number): Promise<LineaOrdenLeida[]> {
    const r = await filas(
      this.db,
      sql`SELECT l.rowid AS id, l.role AS rol, l.position AS posicion, l.fk_product AS idProducto,
                 p.ref AS refProducto, p.label AS nombreProducto, p.fk_product_type AS tipoProducto,
                 p.rowid AS existe, CAST(l.qty AS DECIMAL(24,8)) AS cantidad,
                 l.qty_frozen AS congelada, l.disable_stock_change AS sinStock,
                 l.fk_warehouse AS idBodega, e.ref AS bodega, l.batch AS lote,
                 l.fk_unit AS idUnidad, COALESCE(u.short_label, u.label) AS unidad,
                 l.fk_default_workstation AS idPuesto,
                 CASE WHEN w.label IS NULL OR w.label = '' THEN w.ref
                      ELSE CONCAT(w.ref, ' - ', w.label) END AS puesto,
                 l.origin_type AS origen, l.fk_mrp_production AS idLineaPlaneada,
                 l.fk_stock_movement AS idMovimiento,
                 DATE_FORMAT(l.date_creation, '%Y-%m-%d %H:%i:%s') AS creado,
                 uc.login AS creadoPor
          FROM ${t('mrp_production')} l
          LEFT JOIN ${t('product')} p ON p.rowid = l.fk_product
          LEFT JOIN ${t('entrepot')} e ON e.rowid = l.fk_warehouse AND l.fk_warehouse > 0
          LEFT JOIN ${t('c_units')} u ON u.rowid = l.fk_unit
          LEFT JOIN ${t('workstation_workstation')} w ON w.rowid = l.fk_default_workstation
          LEFT JOIN ${t('user')} uc ON uc.rowid = l.fk_user_creat
          WHERE l.fk_mo = ${idOrden}
          ORDER BY l.position, l.rowid`,
    );
    return r.map((f) => ({
      id: Number(f.id),
      rol: texto(f.rol),
      posicion: Number(f.posicion ?? 0),
      idProducto: Number(f.idProducto),
      refProducto: texto(f.refProducto),
      nombreProducto: texto(f.nombreProducto),
      tipoProducto: f.existe === null ? null : Number(f.tipoProducto ?? 0),
      cantidad: texto(f.cantidad) ?? '0',
      congelada: Number(f.congelada ?? 0) !== 0,
      sinStock: Number(f.sinStock ?? 0) !== 0,
      idBodega: id(f.idBodega),
      bodega: texto(f.bodega),
      lote: texto(f.lote) || null,
      idUnidad: id(f.idUnidad),
      unidad: texto(f.unidad),
      idPuesto: id(f.idPuesto),
      puesto: texto(f.puesto),
      origen: texto(f.origen),
      idLineaPlaneada: id(f.idLineaPlaneada),
      idMovimiento: id(f.idMovimiento),
      creado: texto(f.creado),
      creadoPor: texto(f.creadoPor),
    }));
  }

  // ── Lecturas para validar ─────────────────────────────────────────────────────────────────

  /** Cabecera con su fila bloqueada (todas las escrituras de la orden y sus líneas pasan por aquí). */
  async bloquear(tx: LegacyTx, idOrden: number, entity: number): Promise<OrdenBloqueada | null> {
    const [f] = await filas(
      tx,
      sql`SELECT rowid AS id, ref, label AS etiqueta, status AS estado, COALESCE(mrptype, 0) AS tipo,
                 fk_product AS idProducto, fk_bom AS idLista, CAST(qty AS DECIMAL(24,8)) AS cantidad,
                 fk_warehouse AS idBodega, fk_soc AS idTercero, fk_project AS idProyecto,
                 DATE_FORMAT(date_creation, '%Y-%m-%d %H:%i:%s') AS creado
          FROM ${t('mrp_mo')}
          WHERE rowid = ${idOrden} AND entity IN (0, ${entity})
          FOR UPDATE`,
    );
    if (!f) return null;
    return {
      id: Number(f.id),
      ref: texto(f.ref) ?? '',
      etiqueta: texto(f.etiqueta),
      estado: Number(f.estado ?? 0),
      tipo: Number(f.tipo ?? 0),
      idProducto: Number(f.idProducto),
      idLista: id(f.idLista),
      cantidad: texto(f.cantidad) ?? '0',
      idBodega: id(f.idBodega),
      idTercero: id(f.idTercero),
      idProyecto: id(f.idProyecto),
      creado: texto(f.creado) ?? '',
    };
  }

  async lineas(ej: LegacyEjecutor, idOrden: number): Promise<LineaOrdenEdicion[]> {
    const r = await filas(
      ej,
      sql`SELECT l.rowid AS id, l.role AS rol, l.fk_product AS idProducto,
                 p.fk_product_type AS tipoProducto, p.rowid AS existe,
                 CAST(l.qty AS DECIMAL(24,8)) AS cantidad, l.qty_frozen AS congelada,
                 l.fk_warehouse AS idBodega, l.fk_default_workstation AS idPuesto,
                 l.fk_mrp_production AS idLineaPlaneada
          FROM ${t('mrp_production')} l
          LEFT JOIN ${t('product')} p ON p.rowid = l.fk_product
          WHERE l.fk_mo = ${idOrden}
          ORDER BY l.position, l.rowid`,
    );
    return r.map((f) => ({
      id: Number(f.id),
      rol: texto(f.rol),
      idProducto: Number(f.idProducto),
      tipoProducto: f.existe === null ? null : Number(f.tipoProducto ?? 0),
      cantidad: texto(f.cantidad) ?? '0',
      congelada: Number(f.congelada ?? 0) !== 0,
      idBodega: id(f.idBodega),
      idPuesto: id(f.idPuesto),
      idLineaPlaneada: id(f.idLineaPlaneada),
    }));
  }

  /**
   * IntegrosMrpProteccion::contarMovimientos: consumos y producciones registrados (filas
   * 'consumed' / 'produced', las que movieron stock).
   */
  async contarMovimientos(ej: LegacyEjecutor, idOrden: number): Promise<number> {
    const [f] = await filas(
      ej,
      sql`SELECT COUNT(*) AS n FROM ${t('mrp_production')}
          WHERE fk_mo = ${idOrden} AND role IN ('consumed', 'produced')`,
    );
    return Number(f?.n ?? 0);
  }

  /** Órdenes hijas (Mo::getMoChilds: fk_parent_line en una línea de esta orden). */
  async contarHijas(ej: LegacyEjecutor, idOrden: number): Promise<number> {
    const [f] = await filas(
      ej,
      sql`SELECT COUNT(*) AS n FROM ${t('mrp_mo')} h
          JOIN ${t('mrp_production')} l ON l.rowid = h.fk_parent_line
          WHERE l.fk_mo = ${idOrden}`,
    );
    return Number(f?.n ?? 0);
  }

  async producto(ej: LegacyEjecutor, idProducto: number, entity: number) {
    const [f] = await filas(
      ej,
      sql`SELECT rowid AS id, ref, label AS nombre, fk_product_type AS tipo, finished AS fabricado,
                 fk_unit AS idUnidad, fk_default_workstation AS idPuesto, duration AS duracion
          FROM ${t('product')}
          WHERE rowid = ${idProducto} AND entity IN (0, ${entity})`,
    );
    if (!f) return null;
    return {
      id: Number(f.id),
      ref: texto(f.ref) ?? '',
      nombre: texto(f.nombre),
      tipo: Number(f.tipo ?? 0),
      fabricado: entero(f.fabricado),
      idUnidad: id(f.idUnidad),
      idPuesto: id(f.idPuesto),
      duracion: texto(f.duracion),
    } satisfies ProductoOrden;
  }

  /** Product::hasFatherOrChild(1): el producto es un kit (tiene subproductos). */
  async esKit(ej: LegacyEjecutor, idProducto: number): Promise<boolean> {
    const [f] = await filas(
      ej,
      sql`SELECT COUNT(*) AS n FROM ${t('product_association')} WHERE fk_product_pere = ${idProducto}`,
    );
    return Number(f?.n ?? 0) > 0;
  }

  /** Unidad de tiempo por su nombre corto (CUnits::fetch(0, '', $corta, 'time')). */
  async unidadTiempo(ej: LegacyEjecutor, corta: string): Promise<number | null> {
    const [f] = await filas(
      ej,
      sql`SELECT rowid FROM ${t('c_units')} WHERE short_label = ${corta} AND unit_type = 'time'
          ORDER BY rowid LIMIT 1`,
    );
    return f ? Number(f.rowid) : null;
  }

  /** Lista de materiales (de la entidad) con lo que la orden copia de ella. */
  async lista(ej: LegacyEjecutor, idLista: number, entity: number): Promise<ListaElegible | null> {
    const r = await this.listasDonde(ej, sql`b.rowid = ${idLista} AND b.entity IN (0, ${entity})`);
    return r[0] ?? null;
  }

  /** Listas validadas de la entidad (el selector de mo_card.php filtra status = 1). */
  listasValidadas(entity: number): Promise<ListaElegible[]> {
    return this.listasDonde(this.db, sql`b.status = 1 AND b.entity IN (0, ${entity})`);
  }

  private async listasDonde(ej: LegacyEjecutor, donde: SQL): Promise<ListaElegible[]> {
    const r = await filas(
      ej,
      sql`SELECT b.rowid AS id, b.ref, b.label AS etiqueta, b.status AS estado,
                 COALESCE(b.bomtype, 0) AS tipo, b.fk_product AS idProducto, p.ref AS refProducto,
                 p.label AS nombreProducto, CAST(b.qty AS DECIMAL(24,8)) AS cantidad,
                 b.fk_warehouse AS idBodega
          FROM ${t('bom_bom')} b
          LEFT JOIN ${t('product')} p ON p.rowid = b.fk_product
          WHERE ${donde}
          ORDER BY b.ref, b.rowid`,
    );
    return r.map((f) => ({
      id: Number(f.id),
      ref: texto(f.ref) ?? '',
      etiqueta: texto(f.etiqueta),
      estado: Number(f.estado ?? 0),
      tipo: Number(f.tipo ?? 0),
      idProducto: id(f.idProducto),
      refProducto: texto(f.refProducto),
      nombreProducto: texto(f.nombreProducto),
      cantidad: texto(f.cantidad),
      idBodega: id(f.idBodega),
    }));
  }

  /**
   * Listas (y sus líneas) para generar las líneas de la orden: la lista y, por niveles, las
   * sublistas que usan sus líneas (las de otra entidad o que no existen no vienen).
   */
  async listasParaOrden(
    ej: LegacyEjecutor,
    idLista: number,
    entity: number,
  ): Promise<Map<number, ListaParaOrden>> {
    const salida = new Map<number, ListaParaOrden>();
    let pendientes = [idLista];
    const pedidas = new Set(pendientes);
    for (let nivel = 0; pendientes.length > 0 && nivel < 25; nivel++) {
      const cab = await filas(
        ej,
        sql`SELECT rowid AS id, ref, CAST(qty AS DECIMAL(24,8)) AS cantidad,
                   COALESCE(bomtype, 0) AS tipo
            FROM ${t('bom_bom')} WHERE rowid IN (${lista(pendientes)}) AND entity IN (0, ${entity})`,
      );
      const lin = cab.length
        ? await filas(
            ej,
            sql`SELECT rowid AS id, fk_bom AS idLista, position AS posicion, fk_product AS idProducto,
                       fk_bom_child AS idSublista, CAST(qty AS DECIMAL(24,8)) AS cantidad,
                       CAST(efficiency AS DECIMAL(24,8)) AS eficiencia, qty_frozen AS congelada,
                       disable_stock_change AS sinStock, fk_unit AS idUnidad,
                       fk_default_workstation AS idPuesto
                FROM ${t('bom_bomline')}
                WHERE fk_bom IN (${lista(cab.map((c) => Number(c.id)))})
                ORDER BY fk_bom, position, rowid`,
          )
        : [];
      for (const c of cab) {
        const idL = Number(c.id);
        salida.set(idL, {
          id: idL,
          ref: texto(c.ref) ?? '',
          cantidad: texto(c.cantidad),
          tipo: Number(c.tipo ?? 0),
          lineas: lin
            .filter((l) => Number(l.idLista) === idL)
            .map((l) => ({
              id: Number(l.id),
              posicion: Number(l.posicion ?? 0),
              idProducto: Number(l.idProducto),
              idSublista: id(l.idSublista),
              cantidad: texto(l.cantidad) ?? '0',
              eficiencia: texto(l.eficiencia),
              congelada: Number(l.congelada ?? 0) !== 0,
              sinStock: Number(l.sinStock ?? 0) !== 0,
              idUnidad: id(l.idUnidad),
              idPuesto: id(l.idPuesto),
            })),
        });
      }
      pendientes = [
        ...new Set(
          lin
            .map((l) => id(l.idSublista))
            .filter((i): i is number => i !== null && !pedidas.has(i)),
        ),
      ];
      for (const i of pendientes) pedidas.add(i);
    }
    return salida;
  }

  async terceroExiste(ej: LegacyEjecutor, idTercero: number, entity: number): Promise<boolean> {
    const [f] = await filas(
      ej,
      sql`SELECT rowid FROM ${t('societe')} WHERE rowid = ${idTercero} AND entity IN (0, ${entity})`,
    );
    return !!f;
  }

  /** Terceros para el selector (nombre, alias o código de cliente), máximo 30. */
  async buscarTerceros(
    entity: number,
    textoBuscado: string,
  ): Promise<Array<{ id: number; nombre: string }>> {
    const patron = `%${textoBuscado.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const r = await filas(
      this.db,
      sql`SELECT rowid AS id, nom, name_alias AS alias FROM ${t('societe')}
          WHERE entity IN (0, ${entity}) AND status = 1
            AND (nom LIKE ${patron} OR name_alias LIKE ${patron} OR code_client LIKE ${patron})
          ORDER BY nom, rowid
          LIMIT 30`,
    );
    return r.map((f) => ({
      id: Number(f.id),
      nombre: texto(f.alias)
        ? `${texto(f.nom) ?? ''} (${texto(f.alias) ?? ''})`
        : (texto(f.nom) ?? ''),
    }));
  }

  /** Proyecto de la entidad: null si no existe; `abierto` si fk_statut = 1. */
  async proyecto(
    ej: LegacyEjecutor,
    idProyecto: number,
    entity: number,
  ): Promise<{ id: number; abierto: boolean } | null> {
    const [f] = await filas(
      ej,
      sql`SELECT rowid AS id, fk_statut AS estado FROM ${t('projet')}
          WHERE rowid = ${idProyecto} AND entity IN (0, ${entity})`,
    );
    return f ? { id: Number(f.id), abierto: Number(f.estado ?? 0) === 1 } : null;
  }

  /** Proyectos abiertos de la entidad (el selector de mo_card.php filtra fk_statut = 1). */
  async proyectosAbiertos(entity: number): Promise<Array<{ id: number; nombre: string }>> {
    const r = await filas(
      this.db,
      sql`SELECT rowid AS id, ref, title FROM ${t('projet')}
          WHERE entity IN (0, ${entity}) AND fk_statut = 1 ORDER BY ref, rowid`,
    );
    return r.map((f) => ({
      id: Number(f.id),
      nombre: texto(f.title)
        ? `${texto(f.ref) ?? ''} · ${texto(f.title) ?? ''}`
        : (texto(f.ref) ?? ''),
    }));
  }

  /** Mayor número de las refs 'MO____-%' de la entidad (mod_mo_standard). Bajo el candado. */
  async maxNumeroRef(ej: LegacyEjecutor, prefijo: string, entity: number): Promise<number> {
    const [f] = await filas(
      ej,
      sql`SELECT MAX(CAST(SUBSTRING(ref FROM ${prefijo.length + 6}) AS SIGNED)) AS max
          FROM ${t('mrp_mo')}
          WHERE ref LIKE ${`${prefijo}____-%`} AND entity = ${entity}`,
    );
    return Math.trunc(Number(f?.max ?? 0)) || 0;
  }

  async refEnUso(ej: LegacyEjecutor, ref: string, entity: number): Promise<boolean> {
    const [f] = await filas(
      ej,
      sql`SELECT COUNT(*) AS n FROM ${t('mrp_mo')} WHERE ref = ${ref} AND entity = ${entity}`,
    );
    return Number(f?.n ?? 0) > 0;
  }

  /** ¿Existe llx_categorie_mo? (Mo::delete borra las categorías; en mercavil no hay tabla). */
  async hayCategorias(ej: LegacyEjecutor): Promise<boolean> {
    const [f] = await filas(
      ej,
      sql`SELECT COUNT(*) AS n FROM information_schema.tables
          WHERE table_schema = DATABASE() AND table_name = ${`${PREFIJO_LEGADO}categorie_mo`}`,
    );
    return Number(f?.n ?? 0) > 0;
  }

  // ── Escrituras ────────────────────────────────────────────────────────────────────────────

  /**
   * Mo::create (createCommon): ref '(PROV)' que se vuelve '(PROV<id>)', borrador, fecha y usuario
   * de creación. Las líneas las inserta el servicio (createProduction).
   */
  async crear(
    tx: LegacyTx,
    d: DatosCabeceraOrden & { entity: number; idUsuario: number; ahora: string },
  ): Promise<number> {
    const nuevo = await insertar(
      tx,
      sql`INSERT INTO ${t('mrp_mo')} (entity, ref, fk_bom, mrptype, fk_product, qty, label, fk_soc,
            fk_project, fk_warehouse, note_public, note_private, date_creation, fk_user_creat,
            date_start_planned, date_end_planned, status)
          VALUES (${d.entity}, '(PROV)', ${d.idLista}, ${d.tipo}, ${d.idProducto}, ${doble(d.cantidad)},
            ${d.etiqueta}, ${d.idTercero}, ${d.idProyecto}, ${d.idBodega}, ${d.notaPublica},
            ${d.notaPrivada}, ${d.ahora}, ${d.idUsuario}, ${d.inicioPrevisto}, ${d.finPrevisto}, 0)`,
    );
    await tx.execute(
      sql`UPDATE ${t('mrp_mo')} SET ref = ${`(PROV${nuevo})`}
          WHERE rowid = ${nuevo} AND (ref = '(PROV)' OR ref = '')`,
    );
    return nuevo;
  }

  /** Mo::update (updateCommon): campos de la ficha y fk_user_modif. */
  async actualizar(
    tx: LegacyTx,
    idOrden: number,
    d: DatosCabeceraOrden & { idUsuario: number },
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('mrp_mo')} SET fk_bom = ${d.idLista}, mrptype = ${d.tipo},
            fk_product = ${d.idProducto}, qty = ${doble(d.cantidad)}, label = ${d.etiqueta},
            fk_soc = ${d.idTercero}, fk_project = ${d.idProyecto}, fk_warehouse = ${d.idBodega},
            note_public = ${d.notaPublica}, note_private = ${d.notaPrivada},
            date_start_planned = ${d.inicioPrevisto}, date_end_planned = ${d.finPrevisto},
            fk_user_modif = ${d.idUsuario}
          WHERE rowid = ${idOrden}`,
    );
  }

  /** MoLine::create de cada línea (createCommon). */
  async insertarLineas(
    tx: LegacyTx,
    idOrden: number,
    lineas: Array<LineaNuevaOrden & { origen?: 'free' | null }>,
    c: { idUsuario: number; ahora: string },
  ): Promise<void> {
    for (const l of lineas) {
      const origen = l.idLineaLista ? 'bomline' : (l.origen ?? null);
      await tx.execute(
        sql`INSERT INTO ${t('mrp_production')} (fk_mo, origin_id, origin_type, position, fk_product,
              fk_warehouse, qty, qty_frozen, disable_stock_change, role, date_creation,
              fk_user_creat, fk_default_workstation, fk_unit)
            VALUES (${idOrden}, ${l.idLineaLista}, ${origen}, ${l.posicion}, ${l.idProducto},
              ${l.idBodega}, ${doble(l.cantidad)}, ${l.congelada}, ${l.sinStock}, ${l.rol},
              ${c.ahora}, ${c.idUsuario}, ${l.idPuesto}, ${l.idUnidad})`,
      );
    }
  }

  /** createProduction: borra las líneas de la orden (solo sin consumos ni producción). */
  async borrarLineas(tx: LegacyTx, idOrden: number): Promise<void> {
    await tx.execute(
      sql`DELETE e FROM ${t('mrp_production_extrafields')} e
          JOIN ${t('mrp_production')} l ON l.rowid = e.fk_object
          WHERE l.fk_mo = ${idOrden}`,
    );
    await tx.execute(sql`DELETE FROM ${t('mrp_production')} WHERE fk_mo = ${idOrden}`);
  }

  /** MoLine::update (updateCommon) de cantidad, bodega y puesto. */
  async actualizarLinea(
    tx: LegacyTx,
    idLinea: number,
    l: { cantidad: string; idBodega: number | null; idPuesto: number | null; idUsuario: number },
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('mrp_production')} SET qty = ${doble(l.cantidad)}, fk_warehouse = ${l.idBodega},
            fk_default_workstation = ${l.idPuesto}, fk_user_modif = ${l.idUsuario}
          WHERE rowid = ${idLinea}`,
    );
  }

  async actualizarCantidades(
    tx: LegacyTx,
    cambios: Array<{ id: number; cantidad: string }>,
    idUsuario: number,
  ): Promise<void> {
    for (const c of cambios) {
      await tx.execute(
        sql`UPDATE ${t('mrp_production')} SET qty = ${doble(c.cantidad)}, fk_user_modif = ${idUsuario}
            WHERE rowid = ${c.id}`,
      );
    }
  }

  /** Mo::deleteLine sin consumos (deleteLineCommon): sus campos adicionales y la línea. */
  async eliminarLinea(tx: LegacyTx, idLinea: number): Promise<void> {
    await tx.execute(
      sql`DELETE FROM ${t('mrp_production_extrafields')} WHERE fk_object = ${idLinea}`,
    );
    await tx.execute(sql`DELETE FROM ${t('mrp_production')} WHERE rowid = ${idLinea}`);
  }

  /** Mo::validate: ref definitiva, validada, fecha y usuario de validación (y de modificación). */
  async validar(
    tx: LegacyTx,
    idOrden: number,
    v: { ref: string; ahora: string; idUsuario: number },
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('mrp_mo')} SET ref = ${v.ref}, status = 1, date_valid = ${v.ahora},
            fk_user_valid = ${v.idUsuario}, fk_user_modif = ${v.idUsuario}
          WHERE rowid = ${idOrden}`,
    );
  }

  /** setStatusCommon + setUserModif de Mo: estado y usuario de la última modificación. */
  async cambiarEstado(
    tx: LegacyTx,
    idOrden: number,
    estado: number,
    idUsuario: number,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('mrp_mo')} SET status = ${estado}, fk_user_modif = ${idUsuario}
          WHERE rowid = ${idOrden}`,
    );
  }

  /**
   * Mo::createFromClone: copia de la cabecera (ref provisional, "Copia de" en la etiqueta,
   * borrador, creada ahora por quien clona, sin validación ni modificación) y de las líneas a
   * consumir / a producir (no las consumidas ni producidas). Los DOUBLE se copian en SQL.
   */
  async clonar(
    tx: LegacyTx,
    idOrigen: number,
    c: { etiqueta: string; entity: number; idUsuario: number; ahora: string },
  ): Promise<number> {
    const nuevo = await insertar(
      tx,
      sql`INSERT INTO ${t('mrp_mo')} (entity, ref, fk_bom, mrptype, fk_product, qty, label, fk_soc,
            fk_project, fk_warehouse, note_public, note_private, date_creation, fk_user_creat,
            date_start_planned, date_end_planned, model_pdf, fk_parent_line, status)
          SELECT ${c.entity}, '(PROV)', fk_bom, mrptype, fk_product, qty, ${c.etiqueta}, fk_soc,
            fk_project, fk_warehouse, note_public, note_private, ${c.ahora}, ${c.idUsuario},
            date_start_planned, date_end_planned, model_pdf, fk_parent_line, 0
          FROM ${t('mrp_mo')} WHERE rowid = ${idOrigen}`,
    );
    await tx.execute(
      sql`UPDATE ${t('mrp_mo')} SET ref = ${`(PROV${nuevo})`}
          WHERE rowid = ${nuevo} AND (ref = '(PROV)' OR ref = '')`,
    );
    await tx.execute(
      sql`INSERT INTO ${t('mrp_production')} (fk_mo, origin_id, origin_type, position, fk_product,
            fk_warehouse, qty, qty_frozen, disable_stock_change, batch, role, date_creation,
            fk_user_creat, import_key, fk_default_workstation, fk_unit)
          SELECT ${nuevo}, origin_id, origin_type, position, fk_product, fk_warehouse, qty, qty_frozen,
            disable_stock_change, batch, role, ${c.ahora}, ${c.idUsuario}, import_key,
            fk_default_workstation, fk_unit
          FROM ${t('mrp_production')}
          WHERE fk_mo = ${idOrigen} AND role IN ('toconsume', 'toproduce')
          ORDER BY position, rowid`,
    );
    return nuevo;
  }

  /**
   * Mo::delete (sin anular consumos): categorías (si la tabla existe), líneas (cascada de
   * deleteCommon, con sus campos adicionales), vínculos con otros objetos, campos adicionales y la
   * cabecera. El índice y la carpeta de documentos los borra el servicio después del commit.
   */
  async eliminar(tx: LegacyTx, idOrden: number, categorias: boolean): Promise<void> {
    if (categorias) {
      await tx.execute(sql`DELETE FROM ${t('categorie_mo')} WHERE fk_mo = ${idOrden}`);
    }
    await this.borrarLineas(tx, idOrden);
    await tx.execute(
      sql`DELETE FROM ${t('element_element')}
          WHERE (fk_source = ${idOrden} AND sourcetype = 'mo')
             OR (fk_target = ${idOrden} AND targettype = 'mo')`,
    );
    await tx.execute(sql`DELETE FROM ${t('mrp_mo_extrafields')} WHERE fk_object = ${idOrden}`);
    await tx.execute(sql`DELETE FROM ${t('mrp_mo')} WHERE rowid = ${idOrden}`);
  }

  // ── Agenda y auditoría ────────────────────────────────────────────────────────────────────

  /**
   * ActionComm::create del evento automático (interface_50_modAgenda_ActionsAuto): tipo
   * AC_OTH_AUTO, elementtype 'mo', con el tercero y el proyecto de la orden, la nota igual al
   * título y el usuario como recurso.
   */
  async registrarEvento(tx: LegacyTx, e: EventoOrden): Promise<number> {
    const idEvento = await insertar(
      tx,
      sql`INSERT INTO ${t('actioncomm')} (ref, entity, datep, datep2, fk_action, code, datec,
            fk_user_author, fk_user_action, fk_soc, fk_contact, fk_project, fk_parent, transparency,
            priority, visibility, fulldayevent, percent, location, durationp, label, note,
            event_paid, status, fk_element, elementtype)
          SELECT '(PROV)', ${e.entity}, ${e.ahora}, ${e.ahora}, ca.id, ${e.codigo}, ${e.ahora},
            ${e.idUsuario}, ${e.idUsuario}, ${e.idTercero}, NULL, ${e.idProyecto}, 0, 0, 0,
            'default', 0, -1, '', 0, ${e.titulo.slice(0, 255)}, ${e.nota}, 0, 0, ${e.idOrden}, 'mo'
          FROM ${t('c_actioncomm')} ca WHERE ca.code = 'AC_OTH_AUTO'`,
    );
    if (!idEvento) return 0;
    await tx.execute(
      sql`UPDATE ${t('actioncomm')} SET ref = ${String(idEvento)} WHERE id = ${idEvento}`,
    );
    await tx.execute(
      sql`INSERT INTO ${t('actioncomm_resources')} (fk_actioncomm, element_type, fk_element,
            answer_status, mandatory, transparency)
          VALUES (${idEvento}, 'user', ${e.idUsuario}, 0, 0, 0)`,
    );
    return idEvento;
  }

  /** integrosAuditoriaAgregar('mo', 'mo', …) desde la ficha o la pestaña Producción. */
  async registrarAuditoria(
    tx: LegacyTx,
    a: {
      idOrden: number;
      idEvento: number;
      idUsuario: number;
      ahora: string;
      card: string;
      cambios: string;
    },
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
            fk_actioncomm, fk_user, datec, cambios)
          VALUES ('mo', ${a.card}, 'mo', ${a.idOrden}, ${a.idEvento || null}, ${a.idUsuario},
            ${a.ahora}, ${a.cambios})`,
    );
  }

  /** Lo que mira coreDocsFotoMo, con los nombres resueltos (null si la orden no existe). */
  async datosFoto(ej: LegacyEjecutor, idOrden: number): Promise<DatosFotoOrden | null> {
    const [c] = await filas(
      ej,
      sql`SELECT m.ref, m.label, m.mrptype, m.status, m.note_public, m.note_private,
                 CAST(m.qty AS DECIMAL(24,8)) AS qty, CONCAT(p.ref, ' - ', p.label) AS producto,
                 b.ref AS lista, e.ref AS bodega, s.nom AS tercero,
                 CONCAT(pr.ref, ' - ', pr.title) AS proyecto,
                 DATE_FORMAT(m.date_start_planned, '%Y-%m-%d %H:%i:%s') AS inicio,
                 DATE_FORMAT(m.date_end_planned, '%Y-%m-%d %H:%i:%s') AS fin
          FROM ${t('mrp_mo')} m
          LEFT JOIN ${t('product')} p ON p.rowid = m.fk_product AND m.fk_product > 0
          LEFT JOIN ${t('bom_bom')} b ON b.rowid = m.fk_bom AND m.fk_bom > 0
          LEFT JOIN ${t('entrepot')} e ON e.rowid = m.fk_warehouse AND m.fk_warehouse > 0
          LEFT JOIN ${t('societe')} s ON s.rowid = m.fk_soc AND m.fk_soc > 0
          LEFT JOIN ${t('projet')} pr ON pr.rowid = m.fk_project AND m.fk_project > 0
          WHERE m.rowid = ${idOrden}`,
    );
    if (!c) return null;
    const lineas = await filas(
      ej,
      sql`SELECT l.rowid AS id, l.role, CONCAT(p.ref, ' - ', p.label) AS producto,
                 CAST(l.qty AS DECIMAL(24,8)) AS qty, l.fk_warehouse, e.ref AS bodega, l.batch,
                 l.qty_frozen, l.disable_stock_change
          FROM ${t('mrp_production')} l
          LEFT JOIN ${t('product')} p ON p.rowid = l.fk_product AND l.fk_product > 0
          LEFT JOIN ${t('entrepot')} e ON e.rowid = l.fk_warehouse AND l.fk_warehouse > 0
          WHERE l.fk_mo = ${idOrden}
          ORDER BY l.position, l.rowid`,
    );
    const nombre = (v: unknown) => (texto(v) ?? '').trim();
    return {
      ref: texto(c.ref) ?? '',
      etiqueta: texto(c.label),
      tipo: entero(c.mrptype),
      producto: nombre(c.producto),
      cantidad: texto(c.qty),
      lista: nombre(c.lista),
      bodega: nombre(c.bodega),
      tercero: nombre(c.tercero),
      proyecto: nombre(c.proyecto),
      inicioPrevisto: texto(c.inicio),
      finPrevisto: texto(c.fin),
      estado: Number(c.status ?? 0),
      notaPublica: texto(c.note_public),
      notaPrivada: texto(c.note_private),
      lineas: lineas.map((l) => ({
        id: Number(l.id),
        rol: texto(l.role),
        producto: nombre(l.producto),
        cantidad: texto(l.qty),
        bodega: nombre(l.bodega),
        idBodega: entero(l.fk_warehouse),
        lote: texto(l.batch),
        congelada: Number(l.qty_frozen ?? 0),
        sinStock: Number(l.disable_stock_change ?? 0),
      })),
    };
  }
}
