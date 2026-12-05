import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

/** Campos de la ficha de bodega (Entrepot) que se editan. */
export interface DatosBodega {
  ref: string;
  lugar: string | null;
  descripcion: string | null;
  idPadre: number | null;
  /** 0 cerrada, 1 abierta, 2 abierta solo para movimientos internos. */
  estado: 0 | 1 | 2;
  direccion: string | null;
  codigoPostal: string | null;
  ciudad: string | null;
  telefono: string | null;
}

export interface BodegaGuardada extends DatosBodega {
  id: number;
  padre: string | null;
  idCentroCostos: number | null;
  centroCostos: string | null;
  creada: string | null;
  modificada: string | null;
}

/** Acceso a llx_entrepot para la ficha de bodega de la aplicación web. */
@Injectable()
export class BodegasRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  async ficha(ej: LegacyEjecutor, id: number, entity: number): Promise<BodegaGuardada | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT e.rowid, e.ref, e.lieu, e.description, e.fk_parent, ep.ref AS padre, e.statut,
                 e.address, e.zip, e.town, e.phone, ee.fk_centro_costos, cc.titulo AS centro,
                 DATE_FORMAT(e.datec, '%Y-%m-%d %H:%i:%s') AS creada,
                 DATE_FORMAT(e.tms, '%Y-%m-%d %H:%i:%s') AS modificada
          FROM ${t('entrepot')} e
          LEFT JOIN ${t('entrepot')} ep ON ep.rowid = e.fk_parent
          LEFT JOIN ${t('entrepot_extrafields')} ee ON ee.fk_object = e.rowid
          LEFT JOIN ${t('integros_centros_costos')} cc ON cc.rowid = ee.fk_centro_costos
          WHERE e.rowid = ${id} AND e.entity IN (0, ${entity})`,
    );
    if (!f) return null;
    const estado = n(f.statut);
    return {
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      lugar: texto(f.lieu),
      descripcion: texto(f.description),
      idPadre: n(f.fk_parent) || null,
      padre: texto(f.padre),
      estado: estado === 0 || estado === 2 ? estado : 1,
      direccion: texto(f.address),
      codigoPostal: texto(f.zip),
      ciudad: texto(f.town),
      telefono: texto(f.phone),
      idCentroCostos: n(f.fk_centro_costos) || null,
      centroCostos: texto(f.centro),
      creada: texto(f.creada),
      modificada: texto(f.modificada),
    };
  }

  /** Todas las bodegas de la entidad (id, ref, padre, estado): para elegir el padre y validar. */
  async todas(ej: LegacyEjecutor, entity: number) {
    const filas = await this.filas(
      ej,
      sql`SELECT rowid, ref, fk_parent, statut FROM ${t('entrepot')}
          WHERE entity IN (0, ${entity}) ORDER BY ref`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      idPadre: n(f.fk_parent) || null,
      estado: n(f.statut),
    }));
  }

  async bloquear(ej: LegacyEjecutor, id: number): Promise<void> {
    await ej.execute(sql`SELECT rowid FROM ${t('entrepot')} WHERE rowid = ${id} FOR UPDATE`);
  }

  async refEnUso(ej: LegacyEjecutor, ref: string, entity: number, excepto: number | null) {
    const [f] = await this.filas(
      ej,
      sql`SELECT rowid FROM ${t('entrepot')} WHERE ref = ${ref} AND entity = ${entity}
          ${excepto ? sql`AND rowid <> ${excepto}` : sql``} LIMIT 1`,
    );
    return Boolean(f);
  }

  private valores(d: DatosBodega) {
    return sql`ref = ${d.ref}, lieu = ${d.lugar}, description = ${d.descripcion},
      fk_parent = ${d.idPadre}, statut = ${d.estado}, address = ${d.direccion},
      zip = ${d.codigoPostal}, town = ${d.ciudad}, phone = ${d.telefono}`;
  }

  async crear(
    tx: LegacyEjecutor,
    d: DatosBodega,
    a: { entity: number; idAutor: number; ahora: string },
  ): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('entrepot')} SET ${this.valores(d)}, entity = ${a.entity},
          datec = ${a.ahora}, fk_user_author = ${a.idAutor}`,
    );
    return (r as unknown as { insertId: number }).insertId;
  }

  async actualizar(tx: LegacyEjecutor, id: number, d: DatosBodega) {
    await tx.execute(sql`UPDATE ${t('entrepot')} SET ${this.valores(d)} WHERE rowid = ${id}`);
  }

  // ── Centros de costos (integrosVincularAlmacenACC de integros) ──────────────────────────

  async centroDe(tx: LegacyEjecutor, idBodega: number): Promise<number | null> {
    const [f] = await this.filas(
      tx,
      sql`SELECT fk_centro_costos FROM ${t('entrepot_extrafields')} WHERE fk_object = ${idBodega}`,
    );
    return n(f?.fk_centro_costos) || null;
  }

  async hayCentros(tx: LegacyEjecutor): Promise<boolean> {
    const [f] = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('integros_centros_costos')} LIMIT 1`,
    );
    return Boolean(f);
  }

  async crearCentro(tx: LegacyEjecutor, titulo: string, descripcion: string): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('integros_centros_costos')} (titulo, descripcion)
          VALUES (${titulo}, ${descripcion})`,
    );
    return (r as unknown as { insertId: number }).insertId;
  }

  async vincularCentro(tx: LegacyEjecutor, idBodega: number, idCentro: number) {
    await tx.execute(
      sql`INSERT INTO ${t('entrepot_extrafields')} (fk_object, fk_centro_costos)
          VALUES (${idBodega}, ${idCentro})
          ON DUPLICATE KEY UPDATE fk_centro_costos = ${idCentro}`,
    );
  }

  /** fk_padre del centro de costos (null = sin padre). */
  async padreDeCentro(tx: LegacyEjecutor, idCentro: number, idPadre: number | null) {
    await tx.execute(
      sql`UPDATE ${t('integros_centros_costos')} SET fk_padre = ${idPadre} WHERE rowid = ${idCentro}`,
    );
  }

  // ── Auditoría ───────────────────────────────────────────────────────────────────────────

  /** Detalle de cambios de la auditoría de integros (módulo almacenes, elementtype 'stock'). */
  async registrarCambios(
    tx: LegacyEjecutor,
    a: {
      idBodega: number;
      idAutor: number;
      ahora: string;
      cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>;
    },
  ): Promise<void> {
    if (a.cambios.length === 0) return;
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES ('almacenes', '/product/stock/card.php', 'stock', ${a.idBodega}, NULL, ${a.idAutor},
        ${a.ahora}, ${JSON.stringify(a.cambios)})`);
  }
}
