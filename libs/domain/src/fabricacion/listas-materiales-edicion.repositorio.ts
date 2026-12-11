import { Inject, Injectable } from '@nestjs/common';
import {
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  type LegacyTx,
  PREFIJO_LEGADO,
} from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import type { DatosFotoLista, Movimiento } from './lista-materiales-reglas.js';

/*
 * Escrituras de las listas de materiales (llx_bom_bom / llx_bom_bomline) de la fase 2b, y las
 * lecturas que necesitan (productos, unidades, puestos y bodegas elegibles, la foto de la
 * auditoría). Cantidades y eficiencias DOUBLE: se leen con CAST a DECIMAL (texto) y se escriben
 * como texto decimal ya validado, nunca number. El producto, la bodega, la unidad y el puesto se
 * leen aquí con SQL propio (como la ficha de la fase 2a), no hay servicio público de esas tablas.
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

async function filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
  const [r] = await ej.execute(consulta);
  return r as unknown as Fila[];
}

async function insertar(ej: LegacyEjecutor, consulta: SQL): Promise<number> {
  const [r] = await ej.execute(consulta);
  return (r as unknown as { insertId: number }).insertId;
}

/** Cabecera de la lista bloqueada para cambiarla. */
export interface ListaBloqueada {
  id: number;
  ref: string;
  etiqueta: string | null;
  estado: number;
  idProducto: number | null;
  /** 'AAAA-MM-DD HH:MM:SS' local. */
  creado: string;
  /** Texto decimal (efficiency de la cabecera, null si no tiene). */
  eficiencia: string | null;
}

/** Línea de la lista con lo necesario para editarla. */
export interface LineaEdicion {
  id: number;
  posicion: number;
  idProducto: number;
  /** null: el producto ya no existe. */
  tipoProducto: number | null;
  idSublista: number | null;
  idPuesto: number | null;
  idUnidad: number | null;
  /** Textos decimales como los guarda la base. */
  cantidad: string;
  eficiencia: string;
  congelada: 0 | 1;
  sinStock: 0 | 1;
}

/** Producto elegible (a fabricar o para una línea). */
export interface ProductoLista {
  id: number;
  ref: string;
  nombre: string | null;
  /** 0 producto, 1 servicio. */
  tipo: number;
  /** finished: 1 manufacturado, 0 materia prima, null sin definir. */
  fabricado: number | null;
  idUnidad: number | null;
  /** fk_default_workstation (servicios). */
  idPuesto: number | null;
}

export interface DatosCabecera {
  etiqueta: string;
  tipo: 0 | 1;
  idProducto: number;
  /** Texto decimal > 0. */
  cantidad: string;
  descripcion: string | null;
  /** Segundos (entero) o null. */
  duracion: number | null;
  idBodega: number | null;
}

export interface DatosLinea {
  idProducto: number;
  idSublista: number | null;
  cantidad: string;
  congelada: 0 | 1;
  sinStock: 0 | 1;
  eficiencia: string;
  idUnidad: number | null;
  idPuesto: number | null;
  posicion: number;
}

/** Usos que impiden eliminar la lista. */
export interface UsosLista {
  /** Líneas de otras listas que la usan como lista hija. */
  lineasPadre: number;
  /** Órdenes de fabricación hechas desde la lista. */
  ordenes: number;
}

export interface EventoLista {
  codigo: string;
  titulo: string;
  nota: string;
  idLista: number;
  idUsuario: number;
  entity: number;
  ahora: string;
}

@Injectable()
export class ListasMaterialesEdicionRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  // ── Lecturas para validar ─────────────────────────────────────────────────────────────────

  /** Cabecera con su fila bloqueada (todas las escrituras de la lista y sus líneas pasan por aquí). */
  async bloquear(tx: LegacyTx, idLista: number, entity: number): Promise<ListaBloqueada | null> {
    const [f] = await filas(
      tx,
      sql`SELECT rowid AS id, ref, label AS etiqueta, status AS estado, fk_product AS idProducto,
                 DATE_FORMAT(date_creation, '%Y-%m-%d %H:%i:%s') AS creado,
                 CAST(efficiency AS DECIMAL(24,8)) AS eficiencia
          FROM ${t('bom_bom')}
          WHERE rowid = ${idLista} AND entity IN (0, ${entity})
          FOR UPDATE`,
    );
    if (!f) return null;
    return {
      id: Number(f.id),
      ref: texto(f.ref) ?? '',
      etiqueta: texto(f.etiqueta),
      estado: Number(f.estado ?? 0),
      idProducto: id(f.idProducto),
      creado: texto(f.creado) ?? '',
      eficiencia: texto(f.eficiencia),
    };
  }

  async lineas(ej: LegacyEjecutor, idLista: number): Promise<LineaEdicion[]> {
    const r = await filas(
      ej,
      sql`SELECT l.rowid AS id, l.position AS posicion, l.fk_product AS idProducto,
                 p.fk_product_type AS tipoProducto, p.rowid AS existe,
                 l.fk_bom_child AS idSublista, l.fk_default_workstation AS idPuesto,
                 l.fk_unit AS idUnidad, CAST(l.qty AS DECIMAL(24,8)) AS cantidad,
                 CAST(l.efficiency AS DECIMAL(24,8)) AS eficiencia, l.qty_frozen AS congelada,
                 l.disable_stock_change AS sinStock
          FROM ${t('bom_bomline')} l
          LEFT JOIN ${t('product')} p ON p.rowid = l.fk_product
          WHERE l.fk_bom = ${idLista}
          ORDER BY l.position, l.rowid`,
    );
    return r.map((f) => ({
      id: Number(f.id),
      posicion: Number(f.posicion ?? 0),
      idProducto: Number(f.idProducto),
      tipoProducto: f.existe === null ? null : Number(f.tipoProducto ?? 0),
      idSublista: id(f.idSublista),
      idPuesto: id(f.idPuesto),
      idUnidad: id(f.idUnidad),
      cantidad: texto(f.cantidad) ?? '0',
      eficiencia: texto(f.eficiencia) ?? '1',
      congelada: Number(f.congelada ?? 0) ? 1 : 0,
      sinStock: Number(f.sinStock ?? 0) ? 1 : 0,
    }));
  }

  async producto(ej: LegacyEjecutor, idProducto: number, entity: number) {
    const [f] = await filas(
      ej,
      sql`SELECT rowid AS id, ref, label AS nombre, fk_product_type AS tipo, finished AS fabricado,
                 fk_unit AS idUnidad, fk_default_workstation AS idPuesto
          FROM ${t('product')}
          WHERE rowid = ${idProducto} AND entity IN (0, ${entity})`,
    );
    return f ? aProducto(f) : null;
  }

  /**
   * Productos para el selector (ref, nombre o código de barras), máximo 30. `tipo` 0 productos,
   * 1 servicios; `fabricables`: solo los que se pueden fabricar (finished vacío o distinto de 0,
   * el filtro del campo Producto de la cabecera en el clásico).
   */
  async buscarProductos(
    entity: number,
    textoBuscado: string,
    o: { tipo: 0 | 1 | null; fabricables: boolean; excepto: number | null },
  ): Promise<ProductoLista[]> {
    const patron = `%${textoBuscado.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const condiciones = [
      sql`entity IN (0, ${entity})`,
      sql`(ref LIKE ${patron} OR label LIKE ${patron} OR barcode LIKE ${patron})`,
    ];
    if (o.tipo !== null) condiciones.push(sql`fk_product_type = ${o.tipo}`);
    if (o.fabricables) condiciones.push(sql`(finished IS NULL OR finished <> 0)`);
    if (o.excepto) condiciones.push(sql`rowid <> ${o.excepto}`);
    const r = await filas(
      this.db,
      sql`SELECT rowid AS id, ref, label AS nombre, fk_product_type AS tipo, finished AS fabricado,
                 fk_unit AS idUnidad, fk_default_workstation AS idPuesto
          FROM ${t('product')}
          WHERE ${sql.join(condiciones, sql` AND `)}
          ORDER BY (ref = ${textoBuscado}) DESC, ref
          LIMIT 30`,
    );
    return r.map(aProducto);
  }

  /** Listas de la entidad que fabrican esos productos (para elegir una lista hija), por ref. */
  async listasDeProductos(
    idsProducto: number[],
    entity: number,
  ): Promise<Array<{ id: number; ref: string; etiqueta: string | null; idProducto: number }>> {
    if (idsProducto.length === 0) return [];
    const r = await filas(
      this.db,
      sql`SELECT rowid AS id, ref, label AS etiqueta, fk_product AS idProducto
          FROM ${t('bom_bom')}
          WHERE fk_product IN (${sql.join(
            idsProducto.map((i) => sql`${i}`),
            sql`, `,
          )}) AND entity IN (0, ${entity})
          ORDER BY ref`,
    );
    return r.map((f) => ({
      id: Number(f.id),
      ref: texto(f.ref) ?? '',
      etiqueta: texto(f.etiqueta),
      idProducto: Number(f.idProducto),
    }));
  }

  /** Lista hija: su producto (null si no existe en la entidad). */
  async sublista(
    ej: LegacyEjecutor,
    idLista: number,
    entity: number,
  ): Promise<{ id: number; ref: string; idProducto: number | null } | null> {
    const [f] = await filas(
      ej,
      sql`SELECT rowid AS id, ref, fk_product AS idProducto FROM ${t('bom_bom')}
          WHERE rowid = ${idLista} AND entity IN (0, ${entity})`,
    );
    return f ? { id: Number(f.id), ref: texto(f.ref) ?? '', idProducto: id(f.idProducto) } : null;
  }

  /** Listas cuyas líneas usan alguna de esas como lista hija (un nivel de getParentBomTreeRecursive). */
  async padres(ej: LegacyEjecutor, ids: number[]): Promise<number[]> {
    if (ids.length === 0) return [];
    const r = await filas(
      ej,
      sql`SELECT DISTINCT fk_bom AS id FROM ${t('bom_bomline')}
          WHERE fk_bom_child IN (${sql.join(
            ids.map((i) => sql`${i}`),
            sql`, `,
          )})`,
    );
    return r.map((f) => Number(f.id));
  }

  async unidadExiste(ej: LegacyEjecutor, idUnidad: number): Promise<boolean> {
    const [f] = await filas(ej, sql`SELECT rowid FROM ${t('c_units')} WHERE rowid = ${idUnidad}`);
    return !!f;
  }

  async puesto(
    ej: LegacyEjecutor,
    idPuesto: number,
    entity: number,
  ): Promise<{ id: number; activo: boolean } | null> {
    const [f] = await filas(
      ej,
      sql`SELECT rowid AS id, status FROM ${t('workstation_workstation')}
          WHERE rowid = ${idPuesto} AND entity IN (0, ${entity})`,
    );
    return f ? { id: Number(f.id), activo: Number(f.status ?? 0) === 1 } : null;
  }

  async bodegaExiste(ej: LegacyEjecutor, idBodega: number, entity: number): Promise<boolean> {
    const [f] = await filas(
      ej,
      sql`SELECT rowid FROM ${t('entrepot')} WHERE rowid = ${idBodega} AND entity IN (0, ${entity})`,
    );
    return !!f;
  }

  /** Bodegas de la entidad (el selector de bodega de producción del clásico no filtra estado). */
  async bodegas(entity: number): Promise<Array<{ id: number; nombre: string; abierta: boolean }>> {
    const r = await filas(
      this.db,
      sql`SELECT rowid AS id, ref, lieu, statut FROM ${t('entrepot')}
          WHERE entity IN (0, ${entity}) ORDER BY ref, rowid`,
    );
    return r.map((f) => ({
      id: Number(f.id),
      nombre: texto(f.lieu)
        ? `${texto(f.ref) ?? ''} · ${texto(f.lieu) ?? ''}`
        : (texto(f.ref) ?? `#${String(f.id)}`),
      abierta: Number(f.statut ?? 0) !== 0,
    }));
  }

  /** Unidades activas (diccionario c_units), en el orden del diccionario. */
  async unidades(): Promise<
    Array<{ id: number; corta: string | null; etiqueta: string | null; tipo: string | null }>
  > {
    const r = await filas(
      this.db,
      sql`SELECT rowid AS id, short_label AS corta, label AS etiqueta, unit_type AS tipo
          FROM ${t('c_units')} WHERE active = 1 ORDER BY sortorder, rowid`,
    );
    return r.map((f) => ({
      id: Number(f.id),
      corta: texto(f.corta),
      etiqueta: texto(f.etiqueta),
      tipo: texto(f.tipo),
    }));
  }

  /** Puestos de trabajo activos de la entidad (el selector de la grilla de integros), por ref. */
  async puestosActivos(entity: number): Promise<Array<{ id: number; nombre: string }>> {
    const r = await filas(
      this.db,
      sql`SELECT rowid AS id, ref, label FROM ${t('workstation_workstation')}
          WHERE entity IN (0, ${entity}) AND status = 1 ORDER BY ref, rowid`,
    );
    return r.map((f) => ({
      id: Number(f.id),
      nombre: texto(f.label)
        ? `${texto(f.ref) ?? ''} - ${texto(f.label) ?? ''}`
        : (texto(f.ref) ?? ''),
    }));
  }

  /** Mayor número de las refs 'BOM____-%' de la entidad (mod_bom_standard). Bajo el candado. */
  async maxNumeroRef(ej: LegacyEjecutor, prefijo: string, entity: number): Promise<number> {
    const [f] = await filas(
      ej,
      sql`SELECT MAX(CAST(SUBSTRING(ref FROM ${prefijo.length + 6}) AS SIGNED)) AS max
          FROM ${t('bom_bom')}
          WHERE ref LIKE ${`${prefijo}____-%`} AND entity = ${entity}`,
    );
    return Math.trunc(Number(f?.max ?? 0)) || 0;
  }

  async refEnUso(ej: LegacyEjecutor, ref: string, entity: number): Promise<boolean> {
    const [f] = await filas(
      ej,
      sql`SELECT COUNT(*) AS n FROM ${t('bom_bom')} WHERE ref = ${ref} AND entity = ${entity}`,
    );
    return Number(f?.n ?? 0) > 0;
  }

  /** Otras listas que la usan como hija y órdenes de fabricación hechas desde ella. */
  async usos(ej: LegacyEjecutor, idLista: number): Promise<UsosLista> {
    const [f] = await filas(
      ej,
      sql`SELECT
            (SELECT COUNT(*) FROM ${t('bom_bomline')} WHERE fk_bom_child = ${idLista} AND fk_bom <> ${idLista}) AS lineasPadre,
            (SELECT COUNT(*) FROM ${t('mrp_mo')} WHERE fk_bom = ${idLista}) AS ordenes`,
    );
    return { lineasPadre: Number(f?.lineasPadre ?? 0), ordenes: Number(f?.ordenes ?? 0) };
  }

  // ── Escrituras ────────────────────────────────────────────────────────────────────────────

  /**
   * Bom::create (createCommon): ref '(PROV)' que se vuelve '(PROV<id>)', estado borrador,
   * eficiencia 1 (create la fuerza si no está entre 0 y 1), fecha y usuario de creación.
   */
  async crear(
    tx: LegacyTx,
    d: DatosCabecera & { entity: number; idUsuario: number; ahora: string },
  ): Promise<number> {
    const nuevo = await insertar(
      tx,
      sql`INSERT INTO ${t('bom_bom')} (entity, ref, bomtype, label, fk_product, description,
            fk_warehouse, qty, efficiency, duration, date_creation, fk_user_creat, status)
          VALUES (${d.entity}, '(PROV)', ${d.tipo}, ${d.etiqueta}, ${d.idProducto}, ${d.descripcion},
            ${d.idBodega}, ${doble(d.cantidad)}, 1, ${d.duracion}, ${d.ahora}, ${d.idUsuario}, 0)`,
    );
    await tx.execute(
      sql`UPDATE ${t('bom_bom')} SET ref = ${`(PROV${nuevo})`}
          WHERE rowid = ${nuevo} AND (ref = '(PROV)' OR ref = '')`,
    );
    return nuevo;
  }

  /** Bom::update (updateCommon): campos de la ficha, eficiencia fuera de (0, 1] a 1 y fk_user_modif. */
  async actualizar(
    tx: LegacyTx,
    idLista: number,
    d: DatosCabecera & { eficiencia: string; idUsuario: number },
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('bom_bom')} SET label = ${d.etiqueta}, bomtype = ${d.tipo},
            fk_product = ${d.idProducto}, description = ${d.descripcion},
            fk_warehouse = ${d.idBodega}, qty = ${doble(d.cantidad)},
            efficiency = ${doble(d.eficiencia)}, duration = ${d.duracion},
            fk_user_modif = ${d.idUsuario}
          WHERE rowid = ${idLista}`,
    );
  }

  /** Bom::validate: ref definitiva, estado validada, fecha y usuario de validación. */
  async validar(
    tx: LegacyTx,
    idLista: number,
    v: { ref: string; ahora: string; idUsuario: number },
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('bom_bom')} SET ref = ${v.ref}, status = 1, date_valid = ${v.ahora},
            fk_user_valid = ${v.idUsuario}
          WHERE rowid = ${idLista}`,
    );
  }

  /** setStatusCommon: solo la columna status. */
  async cambiarEstado(tx: LegacyTx, idLista: number, estado: number): Promise<void> {
    await tx.execute(sql`UPDATE ${t('bom_bom')} SET status = ${estado} WHERE rowid = ${idLista}`);
  }

  /** BOMLine::create (createCommon). */
  async insertarLinea(tx: LegacyTx, idLista: number, l: DatosLinea): Promise<number> {
    return insertar(
      tx,
      sql`INSERT INTO ${t('bom_bomline')} (fk_bom, fk_product, fk_bom_child, qty, qty_frozen,
            disable_stock_change, efficiency, fk_unit, position, fk_default_workstation, import_key)
          VALUES (${idLista}, ${l.idProducto}, ${l.idSublista}, ${doble(l.cantidad)}, ${l.congelada},
            ${l.sinStock}, ${doble(l.eficiencia)}, ${l.idUnidad}, ${l.posicion}, ${l.idPuesto}, '')`,
    );
  }

  /** BOMLine::update (updateCommon) con lo que cambia Bom::updateLine (no el producto ni la hija). */
  async actualizarLinea(
    tx: LegacyTx,
    idLinea: number,
    l: Omit<DatosLinea, 'idProducto' | 'idSublista'>,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('bom_bomline')} SET qty = ${doble(l.cantidad)}, qty_frozen = ${l.congelada},
            disable_stock_change = ${l.sinStock}, efficiency = ${doble(l.eficiencia)},
            fk_unit = ${l.idUnidad}, position = ${l.posicion},
            fk_default_workstation = ${l.idPuesto}
          WHERE rowid = ${idLinea}`,
    );
  }

  async moverLineas(tx: LegacyTx, movimientos: Movimiento[]): Promise<void> {
    for (const m of movimientos) {
      await tx.execute(
        sql`UPDATE ${t('bom_bomline')} SET position = ${m.posicion} WHERE rowid = ${m.id}`,
      );
    }
  }

  /** BOMLine::delete (deleteCommon): sus campos adicionales y la línea. */
  async eliminarLinea(tx: LegacyTx, idLinea: number): Promise<void> {
    await tx.execute(sql`DELETE FROM ${t('bom_bomline_extrafields')} WHERE fk_object = ${idLinea}`);
    await tx.execute(sql`DELETE FROM ${t('bom_bomline')} WHERE rowid = ${idLinea}`);
  }

  /**
   * Bom::createFromClone: copia de la cabecera (ref provisional, "Copia de" en la etiqueta,
   * borrador, creada ahora por quien clona) y de sus líneas con la misma posición. Los DOUBLE se
   * copian columna a columna en SQL (sin pasar por number).
   */
  async clonar(
    tx: LegacyTx,
    idOrigen: number,
    c: { etiqueta: string; entity: number; idUsuario: number; ahora: string },
  ): Promise<number> {
    const nuevo = await insertar(
      tx,
      sql`INSERT INTO ${t('bom_bom')} (entity, ref, bomtype, label, fk_product, description,
            note_public, note_private, fk_warehouse, qty, efficiency, duration, date_creation,
            fk_user_creat, model_pdf, status)
          SELECT ${c.entity}, '(PROV)', bomtype, ${c.etiqueta}, fk_product, description,
            note_public, note_private, fk_warehouse, qty,
            CASE WHEN efficiency IS NULL OR efficiency <= 0 OR efficiency > 1 THEN 1 ELSE efficiency END,
            duration, ${c.ahora},
            ${c.idUsuario}, model_pdf, 0
          FROM ${t('bom_bom')} WHERE rowid = ${idOrigen}`,
    );
    await tx.execute(
      sql`UPDATE ${t('bom_bom')} SET ref = ${`(PROV${nuevo})`}
          WHERE rowid = ${nuevo} AND (ref = '(PROV)' OR ref = '')`,
    );
    await tx.execute(
      sql`INSERT INTO ${t('bom_bomline')} (fk_bom, fk_product, fk_bom_child, description, qty,
            qty_frozen, disable_stock_change, efficiency, fk_unit, position, fk_default_workstation,
            import_key)
          SELECT ${nuevo}, fk_product, fk_bom_child, description, qty, qty_frozen,
            disable_stock_change,
            CASE WHEN efficiency < 0 OR efficiency > 1 THEN 1 ELSE efficiency END,
            fk_unit, position, fk_default_workstation, import_key
          FROM ${t('bom_bomline')} WHERE fk_bom = ${idOrigen}
          ORDER BY position, rowid`,
    );
    return nuevo;
  }

  /**
   * Bom::delete (deleteCommon): líneas (y sus campos adicionales), vínculos con otros objetos,
   * campos adicionales de la cabecera y la cabecera. El índice y la carpeta de documentos los
   * borra el servicio después del commit.
   */
  async eliminar(tx: LegacyTx, idLista: number): Promise<void> {
    await tx.execute(
      sql`DELETE e FROM ${t('bom_bomline_extrafields')} e
          JOIN ${t('bom_bomline')} l ON l.rowid = e.fk_object
          WHERE l.fk_bom = ${idLista}`,
    );
    await tx.execute(sql`DELETE FROM ${t('bom_bomline')} WHERE fk_bom = ${idLista}`);
    await tx.execute(
      sql`DELETE FROM ${t('element_element')}
          WHERE (fk_source = ${idLista} AND sourcetype = 'bom')
             OR (fk_target = ${idLista} AND targettype = 'bom')`,
    );
    await tx.execute(sql`DELETE FROM ${t('bom_bom_extrafields')} WHERE fk_object = ${idLista}`);
    await tx.execute(sql`DELETE FROM ${t('bom_bom')} WHERE rowid = ${idLista}`);
  }

  // ── Agenda y auditoría ────────────────────────────────────────────────────────────────────

  /**
   * ActionComm::create del evento automático (interface_50_modAgenda_ActionsAuto): tipo
   * AC_OTH_AUTO, elementtype 'bom@bom', la nota igual al título, y el usuario como recurso.
   */
  async registrarEvento(tx: LegacyTx, e: EventoLista): Promise<number> {
    const idEvento = await insertar(
      tx,
      sql`INSERT INTO ${t('actioncomm')} (ref, entity, datep, datep2, fk_action, code, datec,
            fk_user_author, fk_user_action, fk_soc, fk_contact, fk_parent, transparency, priority,
            visibility, fulldayevent, percent, location, durationp, label, note, event_paid, status,
            fk_element, elementtype)
          SELECT '(PROV)', ${e.entity}, ${e.ahora}, ${e.ahora}, ca.id, ${e.codigo}, ${e.ahora},
            ${e.idUsuario}, ${e.idUsuario}, NULL, NULL, 0, 0, 0, 'default', 0, -1, '', 0,
            ${e.titulo.slice(0, 255)}, ${e.nota}, 0, 0, ${e.idLista}, 'bom@bom'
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

  /** integrosAuditoriaAgregar('bom', 'bom@bom', …) desde la ficha de la lista. */
  async registrarAuditoria(
    tx: LegacyTx,
    a: { idLista: number; idEvento: number; idUsuario: number; ahora: string; cambios: string },
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
            fk_actioncomm, fk_user, datec, cambios)
          VALUES ('bom', '/bom/bom_card.php', 'bom@bom', ${a.idLista}, ${a.idEvento || null},
            ${a.idUsuario}, ${a.ahora}, ${a.cambios})`,
    );
  }

  /** Lo que mira coreDocsFotoBom, con los nombres resueltos (null si la lista no existe). */
  async datosFoto(ej: LegacyEjecutor, idLista: number): Promise<DatosFotoLista | null> {
    const [c] = await filas(
      ej,
      sql`SELECT b.ref, b.label, b.bomtype, b.status, b.description, b.note_public, b.note_private,
                 CAST(b.qty AS DECIMAL(24,8)) AS qty, CAST(b.efficiency AS DECIMAL(24,8)) AS efficiency,
                 CAST(b.duration AS DECIMAL(24,8)) AS duration,
                 CONCAT(p.ref, ' - ', p.label) AS producto, e.ref AS bodega
          FROM ${t('bom_bom')} b
          LEFT JOIN ${t('product')} p ON p.rowid = b.fk_product AND b.fk_product > 0
          LEFT JOIN ${t('entrepot')} e ON e.rowid = b.fk_warehouse AND b.fk_warehouse > 0
          WHERE b.rowid = ${idLista}`,
    );
    if (!c) return null;
    const lineas = await filas(
      ej,
      sql`SELECT l.rowid AS id, CONCAT(p.ref, ' - ', p.label) AS producto,
                 CAST(l.qty AS DECIMAL(24,8)) AS qty, l.qty_frozen, l.disable_stock_change,
                 CAST(l.efficiency AS DECIMAL(24,8)) AS efficiency, l.fk_unit, u.label AS unidad,
                 l.fk_bom_child, h.ref AS sublista, l.fk_default_workstation, w.ref AS puesto,
                 l.description
          FROM ${t('bom_bomline')} l
          LEFT JOIN ${t('product')} p ON p.rowid = l.fk_product AND l.fk_product > 0
          LEFT JOIN ${t('c_units')} u ON u.rowid = l.fk_unit
          LEFT JOIN ${t('bom_bom')} h ON h.rowid = l.fk_bom_child
          LEFT JOIN ${t('workstation_workstation')} w ON w.rowid = l.fk_default_workstation
          WHERE l.fk_bom = ${idLista}
          ORDER BY l.position, l.rowid`,
    );
    return {
      ref: texto(c.ref) ?? '',
      etiqueta: texto(c.label),
      tipo: entero(c.bomtype),
      producto: texto(c.producto) ?? '',
      cantidad: texto(c.qty),
      eficiencia: texto(c.efficiency),
      duracion: texto(c.duration),
      bodega: texto(c.bodega) ?? '',
      descripcion: texto(c.description),
      estado: Number(c.status ?? 0),
      notaPublica: texto(c.note_public),
      notaPrivada: texto(c.note_private),
      lineas: lineas.map((l) => ({
        id: Number(l.id),
        producto: texto(l.producto) ?? '',
        cantidad: texto(l.qty),
        congelada: Number(l.qty_frozen ?? 0),
        sinStock: Number(l.disable_stock_change ?? 0),
        eficiencia: texto(l.efficiency),
        unidad: (texto(l.unidad) ?? '').trim(),
        sublista: (texto(l.sublista) ?? '').trim(),
        idSublista: entero(l.fk_bom_child),
        puesto: (texto(l.puesto) ?? '').trim(),
        idPuesto: entero(l.fk_default_workstation),
        idUnidad: entero(l.fk_unit),
        descripcion: texto(l.description),
      })),
    };
  }
}

function aProducto(f: Fila): ProductoLista {
  return {
    id: Number(f.id),
    ref: texto(f.ref) ?? '',
    nombre: texto(f.nombre),
    tipo: Number(f.tipo ?? 0),
    fabricado: entero(f.fabricado),
    idUnidad: id(f.idUnidad),
    idPuesto: id(f.idPuesto),
  };
}
