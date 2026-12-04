import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import type { TipoCategoria } from './tipos-categoria.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const lista = (ids: number[]) =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );

/** Campos de la categoría que se editan. */
export interface DatosCategoria {
  nombre: string;
  /** Código rápido: 1 a 7 letras o números en mayúsculas, único por tipo; null si no tiene. */
  codigo: string | null;
  descripcion: string | null;
  /** Hexadecimal sin '#' (como lo guarda Dolibarr) o null. */
  color: string | null;
  /** null: categoría raíz (fk_parent = 0). */
  idPadre: number | null;
  visible: boolean;
  posicion: number;
}

export interface CategoriaFila extends DatosCategoria {
  id: number;
  tipo: number;
  /** Elementos vinculados directamente (sin contar subcategorías). */
  total: number;
}

export interface CategoriaGuardada extends CategoriaFila {
  creado: string | null;
  modificado: string | null;
}

export interface ElementoCategoria {
  id: number;
  texto: string;
  detalle: string | null;
  activo: boolean;
}

/**
 * Tablas que apuntan a una categoría fuera de su propia tabla de vínculo: si tienen filas, la
 * categoría no se elimina (Dolibarr borraba los vínculos sin avisar o fallaba por la llave foránea).
 */
const OTRAS_REFERENCIAS: Array<{ tabla: string; columna: string; nombre: string }> = [
  { tabla: 'integros_promociones_categories', columna: 'fk_category', nombre: 'promociones' },
  {
    tabla: 'integros_promociones_categories_suppliers',
    columna: 'fk_category',
    nombre: 'promociones de proveedor',
  },
  { tabla: 'element_categorie', columna: 'fk_categorie', nombre: 'otros documentos' },
];

/** Acceso a llx_categorie y sus tablas de vínculo (aplicación web). */
@Injectable()
export class CategoriasWebRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  private fila(f: Fila): CategoriaGuardada {
    const padre = n(f.fk_parent);
    const color = texto(f.color);
    return {
      id: n(f.rowid),
      tipo: n(f.type),
      nombre: texto(f.label) ?? '',
      codigo: texto(f.codigo),
      descripcion: texto(f.description),
      color: color ? color.replace(/^#/, '').toLowerCase() : null,
      idPadre: padre > 0 ? padre : null,
      visible: n(f.visible) === 1,
      posicion: n(f.position),
      total: n(f.total),
      creado: texto(f.creado),
      modificado: texto(f.modificado),
    };
  }

  private columnasFicha(tipo: TipoCategoria) {
    return sql`c.rowid, c.type, c.label, c.codigo, c.description, c.color, c.fk_parent, c.visible, c.position,
      DATE_FORMAT(c.date_creation, '%Y-%m-%d %H:%i:%s') AS creado,
      DATE_FORMAT(c.tms, '%Y-%m-%d %H:%i:%s') AS modificado,
      (SELECT COUNT(*) FROM ${t(tipo.vinculo)} v WHERE v.fk_categorie = c.rowid) AS total`;
  }

  /** Total de categorías por tipo. */
  async totalesPorTipo(entity: number): Promise<Map<number, number>> {
    const filas = await this.filas(
      this.db,
      sql`SELECT type, COUNT(*) AS total FROM ${t('categorie')}
          WHERE entity IN (0, ${entity}) GROUP BY type`,
    );
    return new Map(filas.map((f) => [n(f.type), n(f.total)]));
  }

  /** Todas las categorías de un tipo con su total de elementos (lista plana; el árbol lo arma quien la usa). */
  async arbol(tipo: TipoCategoria, entity: number): Promise<CategoriaGuardada[]> {
    const filas = await this.filas(
      this.db,
      sql`SELECT ${this.columnasFicha(tipo)} FROM ${t('categorie')} c
          WHERE c.type = ${tipo.tipo} AND c.entity IN (0, ${entity})
          ORDER BY c.position, c.label`,
    );
    return filas.map((f) => this.fila(f));
  }

  /** Tipo (llx_categorie.type) de una categoría de la entidad; null si no existe. */
  async tipoDe(ej: LegacyEjecutor, id: number, entity: number): Promise<number | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT type FROM ${t('categorie')} WHERE rowid = ${id} AND entity IN (0, ${entity})`,
    );
    return f ? n(f.type) : null;
  }

  async ficha(
    ej: LegacyEjecutor,
    id: number,
    tipo: TipoCategoria,
    entity: number,
  ): Promise<CategoriaGuardada | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT ${this.columnasFicha(tipo)} FROM ${t('categorie')} c
          WHERE c.rowid = ${id} AND c.type = ${tipo.tipo} AND c.entity IN (0, ${entity})`,
    );
    return f ? this.fila(f) : null;
  }

  async bloquear(ej: LegacyEjecutor, id: number): Promise<void> {
    await ej.execute(sql`SELECT rowid FROM ${t('categorie')} WHERE rowid = ${id} FOR UPDATE`);
  }

  /** Cadena de padres desde `id` hacia la raíz (id y nombre), con tope por si hay un ciclo. */
  async ancestros(
    ej: LegacyEjecutor,
    id: number | null,
  ): Promise<Array<{ id: number; nombre: string }>> {
    const cadena: Array<{ id: number; nombre: string }> = [];
    const vistos = new Set<number>();
    for (let actual = id; actual && !vistos.has(actual) && cadena.length < 100;) {
      vistos.add(actual);
      const [f] = await this.filas(
        ej,
        sql`SELECT rowid, label, fk_parent FROM ${t('categorie')} WHERE rowid = ${actual}`,
      );
      if (!f) break;
      cadena.push({ id: n(f.rowid), nombre: texto(f.label) ?? '' });
      actual = n(f.fk_parent) || null;
    }
    return cadena;
  }

  /** Otra categoría del mismo tipo y padre con el mismo nombre (already_exists de Dolibarr). */
  async nombreEnUso(
    ej: LegacyEjecutor,
    a: {
      tipo: number;
      idPadre: number | null;
      nombre: string;
      entity: number;
      excepto: number | null;
    },
  ): Promise<boolean> {
    const [f] = await this.filas(
      ej,
      sql`SELECT rowid FROM ${t('categorie')}
          WHERE type = ${a.tipo} AND fk_parent = ${a.idPadre ?? 0} AND label = ${a.nombre}
            AND entity IN (0, ${a.entity}) ${a.excepto ? sql`AND rowid <> ${a.excepto}` : sql``}
          LIMIT 1`,
    );
    return Boolean(f);
  }

  /** Otra categoría del mismo tipo con ese código rápido (columna de sql/2026-12-04_categorias-codigo.sql). */
  async codigoEnUso(
    ej: LegacyEjecutor,
    a: { tipo: number; codigo: string; entity: number; excepto: number | null },
  ): Promise<string | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT label FROM ${t('categorie')}
          WHERE type = ${a.tipo} AND codigo = ${a.codigo} AND entity IN (0, ${a.entity})
            ${a.excepto ? sql`AND rowid <> ${a.excepto}` : sql``}
          LIMIT 1`,
    );
    return f ? (texto(f.label) ?? '') : null;
  }

  private valores(d: DatosCategoria) {
    // Dolibarr guarda la descripción y el color vacíos como '' (no NULL).
    return sql`label = ${d.nombre}, codigo = ${d.codigo}, description = ${d.descripcion ?? ''}, color = ${d.color ?? ''},
      fk_parent = ${d.idPadre ?? 0}, visible = ${d.visible ? 1 : 0}, position = ${d.posicion}`;
  }

  async crear(
    tx: LegacyEjecutor,
    d: DatosCategoria,
    a: { tipo: number; entity: number; idAutor: number; ahora: string },
  ): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('categorie')} SET ${this.valores(d)}, type = ${a.tipo},
          entity = ${a.entity}, ref_ext = '', date_creation = ${a.ahora},
          fk_user_creat = ${a.idAutor}`,
    );
    return (r as unknown as { insertId: number }).insertId;
  }

  async actualizar(tx: LegacyEjecutor, id: number, d: DatosCategoria, idAutor: number) {
    await tx.execute(
      sql`UPDATE ${t('categorie')} SET ${this.valores(d)}, fk_user_modif = ${idAutor}
          WHERE rowid = ${id}`,
    );
  }

  /** Subcategorías directas (id y nombre). */
  async hijas(ej: LegacyEjecutor, id: number): Promise<Array<{ id: number; nombre: string }>> {
    const filas = await this.filas(
      ej,
      sql`SELECT rowid, label FROM ${t('categorie')} WHERE fk_parent = ${id} ORDER BY rowid`,
    );
    return filas.map((f) => ({ id: n(f.rowid), nombre: texto(f.label) ?? '' }));
  }

  /** Ids de la categoría y de todas sus descendientes. */
  async subarbol(ej: LegacyEjecutor, id: number): Promise<number[]> {
    const todos = [id];
    for (let nivel = [id]; nivel.length > 0 && todos.length < 10_000;) {
      const filas = await this.filas(
        ej,
        sql`SELECT rowid FROM ${t('categorie')} WHERE fk_parent IN (${lista(nivel)})`,
      );
      nivel = filas.map((f) => n(f.rowid)).filter((x) => !todos.includes(x));
      todos.push(...nivel);
    }
    return todos;
  }

  /** Elementos vinculados a cualquiera de las categorías (sin repetir). */
  async idsElementosDe(ej: LegacyEjecutor, tipo: TipoCategoria, categorias: number[]) {
    if (categorias.length === 0) return [];
    const filas = await this.filas(
      ej,
      sql`SELECT DISTINCT ${sql.raw(tipo.columna)} AS id FROM ${t(tipo.vinculo)}
          WHERE fk_categorie IN (${lista(categorias)})`,
    );
    return filas.map((f) => n(f.id));
  }

  /** Tablas ajenas a su vínculo que usan la categoría (promociones…). */
  async otrasReferencias(ej: LegacyEjecutor, id: number): Promise<string[]> {
    const usadas: string[] = [];
    for (const r of OTRAS_REFERENCIAS) {
      const [f] = await this.filas(
        ej,
        sql`SELECT 1 AS hay FROM ${t(r.tabla)} WHERE ${sql.raw(r.columna)} = ${id} LIMIT 1`,
      );
      if (f) usadas.push(r.nombre);
    }
    return usadas;
  }

  /**
   * Borra la categoría (sin elementos): sus subcategorías suben al padre (Categorie::delete), y se
   * borran sus traducciones y campos adicionales.
   */
  async eliminar(tx: LegacyEjecutor, id: number, tipo: TipoCategoria, idPadre: number | null) {
    await tx.execute(
      sql`UPDATE ${t('categorie')} SET fk_parent = ${idPadre ?? 0} WHERE fk_parent = ${id}`,
    );
    await tx.execute(sql`DELETE FROM ${t(tipo.vinculo)} WHERE fk_categorie = ${id}`);
    await tx.execute(sql`DELETE FROM ${t('categorie_lang')} WHERE fk_category = ${id}`);
    await tx.execute(sql`DELETE FROM ${t('categories_extrafields')} WHERE fk_object = ${id}`);
    await tx.execute(sql`DELETE FROM ${t('categorie')} WHERE rowid = ${id}`);
  }

  // ── Elementos ───────────────────────────────────────────────────────────────────────────

  private columnasElemento(tipo: TipoCategoria) {
    return sql.raw(
      `o.rowid AS id, ${tipo.principal} AS texto, ${tipo.secundario} AS detalle, ${tipo.activo} AS activo`,
    );
  }

  private busqueda(tipo: TipoCategoria, buscar: string | null): SQL {
    if (!buscar) return sql``;
    const patron = `%${buscar.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    return sql`AND (${sql.raw(tipo.principal)} LIKE ${patron} OR ${sql.raw(tipo.secundario)} LIKE ${patron})`;
  }

  private elemento(f: Fila): ElementoCategoria {
    return {
      id: n(f.id),
      texto: texto(f.texto) ?? `#${n(f.id)}`,
      detalle: texto(f.detalle),
      activo: n(f.activo) === 1,
    };
  }

  async elementos(
    tipo: TipoCategoria,
    id: number,
    a: { buscar: string | null; desde: number; cantidad: number },
  ): Promise<{ total: number; elementos: ElementoCategoria[] }> {
    const desde = sql`FROM ${t(tipo.vinculo)} v
      JOIN ${t(tipo.tabla)} o ON o.rowid = v.${sql.raw(tipo.columna)}
      WHERE v.fk_categorie = ${id} ${this.busqueda(tipo, a.buscar)}`;
    const [conteo, filas] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(*) AS total ${desde}`),
      this.filas(
        this.db,
        sql`SELECT ${this.columnasElemento(tipo)} ${desde}
            ORDER BY texto, o.rowid LIMIT ${a.cantidad} OFFSET ${a.desde}`,
      ),
    ]);
    return { total: n(conteo[0]?.total), elementos: filas.map((f) => this.elemento(f)) };
  }

  /** Elementos que se pueden agregar (de la entidad, del filtro del tipo y aún no vinculados). */
  async candidatos(
    tipo: TipoCategoria,
    id: number,
    entity: number,
    buscar: string | null,
    cantidad: number,
  ): Promise<ElementoCategoria[]> {
    const filas = await this.filas(
      this.db,
      sql`SELECT ${this.columnasElemento(tipo)} FROM ${t(tipo.tabla)} o
          WHERE ${this.condicionElemento(tipo, entity)} ${this.busqueda(tipo, buscar)}
            AND NOT EXISTS (SELECT 1 FROM ${t(tipo.vinculo)} v
                            WHERE v.fk_categorie = ${id}
                              AND v.${sql.raw(tipo.columna)} = o.rowid)
          ORDER BY texto, o.rowid LIMIT ${cantidad}`,
    );
    return filas.map((f) => this.elemento(f));
  }

  private condicionElemento(tipo: TipoCategoria, entity: number): SQL {
    const partes: SQL[] = [sql`1 = 1`];
    if (tipo.entidad) partes.push(sql`${sql.raw(tipo.entidad)} IN (0, ${entity})`);
    if (tipo.filtro) partes.push(sql.raw(tipo.filtro));
    return sql.join(partes, sql` AND `);
  }

  /** De `ids`, los elementos válidos para el tipo (existen, de la entidad y del filtro). */
  async elementosValidos(
    ej: LegacyEjecutor,
    tipo: TipoCategoria,
    ids: number[],
    entity: number,
  ): Promise<ElementoCategoria[]> {
    if (ids.length === 0) return [];
    const filas = await this.filas(
      ej,
      sql`SELECT ${this.columnasElemento(tipo)} FROM ${t(tipo.tabla)} o
          WHERE o.rowid IN (${lista(ids)}) AND ${this.condicionElemento(tipo, entity)}`,
    );
    return filas.map((f) => this.elemento(f));
  }

  /**
   * De `ids`, los que ya están en la categoría (con su texto, para la auditoría). Sin FOR UPDATE:
   * quien llama ya bloqueó la fila de la categoría, y así no se bloquean filas del elemento
   * (llx_product, llx_bank_account…), que además exigiría permiso de UPDATE sobre ellas.
   */
  async vinculados(
    ej: LegacyEjecutor,
    tipo: TipoCategoria,
    id: number,
    ids: number[],
  ): Promise<ElementoCategoria[]> {
    if (ids.length === 0) return [];
    const filas = await this.filas(
      ej,
      sql`SELECT ${this.columnasElemento(tipo)} FROM ${t(tipo.vinculo)} v
          JOIN ${t(tipo.tabla)} o ON o.rowid = v.${sql.raw(tipo.columna)}
          WHERE v.fk_categorie = ${id} AND v.${sql.raw(tipo.columna)} IN (${lista(ids)})`,
    );
    return filas.map((f) => this.elemento(f));
  }

  async vincular(tx: LegacyEjecutor, tipo: TipoCategoria, id: number, ids: number[]) {
    if (ids.length === 0) return;
    await tx.execute(
      sql`INSERT INTO ${t(tipo.vinculo)} (fk_categorie, ${sql.raw(tipo.columna)})
          VALUES ${sql.join(
            ids.map((x) => sql`(${id}, ${x})`),
            sql`, `,
          )}`,
    );
  }

  async desvincular(tx: LegacyEjecutor, tipo: TipoCategoria, id: number, ids: number[]) {
    if (ids.length === 0) return;
    await tx.execute(
      sql`DELETE FROM ${t(tipo.vinculo)}
          WHERE fk_categorie = ${id} AND ${sql.raw(tipo.columna)} IN (${lista(ids)})`,
    );
  }

  // ── Auditoría ───────────────────────────────────────────────────────────────────────────

  /**
   * Detalle de cambios de la auditoría de integros (módulo categorias, elementtype 'category'). Las
   * categorías no tienen eventos de agenda en Dolibarr: fk_actioncomm queda vacío.
   */
  async registrarCambios(
    tx: LegacyEjecutor,
    a: {
      idCategoria: number;
      idAutor: number;
      ahora: string;
      card: '/categories/edit.php' | '/categories/viewcat.php';
      cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>;
    },
  ): Promise<void> {
    if (a.cambios.length === 0) return;
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES ('categorias', ${a.card}, 'category', ${a.idCategoria}, NULL, ${a.idAutor},
        ${a.ahora}, ${JSON.stringify(a.cambios)})`);
  }
}
