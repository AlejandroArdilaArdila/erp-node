import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

/** Lado del rack en el pasillo (llx_ewm_rack.orientacion). */
export type LadoRack = 'izquierdo' | 'derecho';
export const ORIENTACION: Record<LadoRack, number> = { izquierdo: 1, derecho: 2 };
const LADO: Record<number, LadoRack> = { 1: 'izquierdo', 2: 'derecho' };

export interface RackGuardado {
  id: number;
  idPasillo: number;
  lado: LadoRack;
  niveles: number;
  estibas: number;
  capacidad: number;
  idCategoria: number | null;
}

/** Lo que hay ubicado en un rack (llx_ewm_product_ubicacion con cantidad). */
export interface StockRack {
  unidades: number;
  /** Posiciones (nivel, estiba) con producto. */
  posiciones: number;
  /** El nivel y la estiba más altos con producto (0 si está vacío). */
  nivelMaximo: number;
  estibaMaxima: number;
}

export interface RackFila extends RackGuardado, StockRack {}

export interface PasilloGuardado {
  id: number;
  idAlmacen: number | null;
  codigo: string;
  tipo: string;
  capacidad: number | null;
  color: string;
  rackIzquierdo: boolean;
  rackDerecho: boolean;
  /** dataposicion tal como está guardado (JSON del plano). */
  posicion: string | null;
}

export interface PasilloFila extends PasilloGuardado {
  racks: RackFila[];
}

export interface CategoriaRack {
  id: number;
  nombre: string;
  activa: boolean;
}

export interface PasilloEscritura {
  idAlmacen: number;
  codigo: string;
  tipo: string;
  capacidad: number;
  color: string;
  rackIzquierdo: boolean;
  rackDerecho: boolean;
}

export interface RackEscritura {
  niveles: number;
  estibas: number;
  capacidad: number;
  idCategoria: number;
}

/**
 * Pasillos, racks y categorías de rack de integrosewm (lib/pasillos.lib.php). El stock ubicado se
 * lee de llx_ewm_product_ubicacion: ubicacion_id es el rack y coordenada lleva nivel y estiba.
 */
@Injectable()
export class BodegaRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor | LegacyDb = this.db): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  private pasilloDe(f: Fila): PasilloGuardado {
    return {
      id: n(f.rowid),
      idAlmacen: f.almacen_id === null || f.almacen_id === undefined ? null : n(f.almacen_id),
      codigo: texto(f.name),
      tipo: texto(f.type),
      capacidad: f.capacity === null || f.capacity === undefined ? null : n(f.capacity),
      color: texto(f.color),
      rackIzquierdo: n(f.rack_i) === 1,
      rackDerecho: n(f.rack_d) === 1,
      posicion:
        f.dataposicion === null || f.dataposicion === undefined
          ? null
          : typeof f.dataposicion === 'string'
            ? f.dataposicion
            : JSON.stringify(f.dataposicion),
    };
  }

  private rackDe(f: Fila): RackGuardado {
    return {
      id: n(f.rowid),
      idPasillo: n(f.pasillo_id),
      lado: LADO[n(f.orientacion)] ?? 'izquierdo',
      niveles: n(f.niveles),
      estibas: n(f.estibas),
      capacidad: n(f.capacidad),
      idCategoria: f.categoria === null || f.categoria === undefined ? null : n(f.categoria),
    };
  }

  /** Pasillos (de un almacén o de todos) con sus racks y lo ubicado en cada uno. */
  async pasillos(idAlmacen: number | null): Promise<PasilloFila[]> {
    const ps = await this.filas(
      sql`SELECT rowid, almacen_id, name, type, capacity, color, rack_i, rack_d, dataposicion
            FROM ${t('ewm_pasillo')}
           ${idAlmacen === null ? sql`` : sql`WHERE almacen_id = ${idAlmacen}`}
           ORDER BY almacen_id, name, rowid`,
    );
    if (ps.length === 0) return [];
    const ids = ps.map((p) => n(p.rowid));
    const rs = await this.filas(
      sql`SELECT r.rowid, r.pasillo_id, r.orientacion, r.niveles, r.estibas, r.capacidad, r.categoria,
                 COALESCE(SUM(u.qty), 0) AS unidades,
                 COUNT(DISTINCT CASE WHEN u.qty > 0 THEN CONCAT(
                   JSON_UNQUOTE(JSON_EXTRACT(u.coordenada, '$.nivel')), '-',
                   JSON_UNQUOTE(JSON_EXTRACT(u.coordenada, '$.estiba'))) END) AS posiciones,
                 COALESCE(MAX(CAST(JSON_UNQUOTE(JSON_EXTRACT(u.coordenada, '$.nivel')) AS SIGNED)), 0) AS nivel_max,
                 COALESCE(MAX(CAST(JSON_UNQUOTE(JSON_EXTRACT(u.coordenada, '$.estiba')) AS SIGNED)), 0) AS estiba_max
            FROM ${t('ewm_rack')} r
            LEFT JOIN ${t('ewm_product_ubicacion')} u ON u.ubicacion_id = r.rowid AND u.qty > 0
           WHERE r.pasillo_id IN (${sql.join(
             ids.map((i) => sql`${i}`),
             sql`, `,
           )})
           GROUP BY r.rowid, r.pasillo_id, r.orientacion, r.niveles, r.estibas, r.capacidad, r.categoria
           ORDER BY r.pasillo_id, r.orientacion, r.rowid`,
    );
    const porPasillo = new Map<number, RackFila[]>();
    for (const r of rs) {
      const lista = porPasillo.get(n(r.pasillo_id)) ?? [];
      lista.push({
        ...this.rackDe(r),
        unidades: n(r.unidades),
        posiciones: n(r.posiciones),
        nivelMaximo: n(r.nivel_max),
        estibaMaxima: n(r.estiba_max),
      });
      porPasillo.set(n(r.pasillo_id), lista);
    }
    return ps.map((p) => ({ ...this.pasilloDe(p), racks: porPasillo.get(n(p.rowid)) ?? [] }));
  }

  /** El pasillo; con `tx`, FOR UPDATE de su fila. */
  async pasillo(id: number, tx?: LegacyEjecutor): Promise<PasilloGuardado | null> {
    const [f] = await this.filas(
      sql`SELECT rowid, almacen_id, name, type, capacity, color, rack_i, rack_d, dataposicion
            FROM ${t('ewm_pasillo')} WHERE rowid = ${id} ${tx ? sql`FOR UPDATE` : sql``}`,
      tx,
    );
    return f ? this.pasilloDe(f) : null;
  }

  /** Otro pasillo del almacén con ese código (bloquea el rango para que no se repita). */
  async codigoUsado(
    tx: LegacyEjecutor,
    idAlmacen: number,
    codigo: string,
    excluir: number | null,
  ): Promise<boolean> {
    const f = await this.filas(
      sql`SELECT rowid FROM ${t('ewm_pasillo')}
           WHERE almacen_id = ${idAlmacen} AND name = ${codigo}
             ${excluir === null ? sql`` : sql`AND rowid <> ${excluir}`}
           FOR UPDATE`,
      tx,
    );
    return f.length > 0;
  }

  /** Posiciones guardadas de los pasillos del almacén (para ubicar uno nuevo sin encimarlo). */
  async posicionesDelAlmacen(tx: LegacyEjecutor, idAlmacen: number): Promise<Array<string | null>> {
    const f = await this.filas(
      sql`SELECT dataposicion FROM ${t('ewm_pasillo')} WHERE almacen_id = ${idAlmacen} ORDER BY rowid`,
      tx,
    );
    return f.map((p) =>
      p.dataposicion === null || p.dataposicion === undefined
        ? null
        : typeof p.dataposicion === 'string'
          ? p.dataposicion
          : JSON.stringify(p.dataposicion),
    );
  }

  async crearPasillo(
    tx: LegacyEjecutor,
    p: PasilloEscritura,
    posicion: string,
    idUsuario: number,
    ahora: string,
  ): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('ewm_pasillo')}
            (almacen_id, name, type, capacity, usuario_creacion, fecha_creacion, usuario_edicion,
             fecha_edicion, rack_i, rack_d, color, dataposicion)
          VALUES (${p.idAlmacen}, ${p.codigo}, ${p.tipo}, ${p.capacidad}, ${idUsuario}, ${ahora},
                  ${idUsuario}, ${ahora}, ${p.rackIzquierdo ? 1 : 0}, ${p.rackDerecho ? 1 : 0},
                  ${p.color}, ${posicion})`,
    );
    return (r as unknown as { insertId: number }).insertId;
  }

  async editarPasillo(
    tx: LegacyEjecutor,
    id: number,
    p: PasilloEscritura,
    posicion: string,
    idUsuario: number,
    ahora: string,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('ewm_pasillo')}
             SET almacen_id = ${p.idAlmacen}, name = ${p.codigo}, type = ${p.tipo},
                 capacity = ${p.capacidad}, rack_i = ${p.rackIzquierdo ? 1 : 0},
                 rack_d = ${p.rackDerecho ? 1 : 0}, color = ${p.color}, dataposicion = ${posicion},
                 usuario_edicion = ${idUsuario}, fecha_edicion = ${ahora}
           WHERE rowid = ${id}`,
    );
  }

  async moverPasillo(
    id: number,
    posicion: string,
    idUsuario: number,
    ahora: string,
  ): Promise<void> {
    await this.db.execute(
      sql`UPDATE ${t('ewm_pasillo')}
             SET dataposicion = ${posicion}, usuario_edicion = ${idUsuario}, fecha_edicion = ${ahora}
           WHERE rowid = ${id}`,
    );
  }

  async borrarPasillo(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(sql`DELETE FROM ${t('ewm_rack')} WHERE pasillo_id = ${id}`);
    await tx.execute(sql`DELETE FROM ${t('ewm_pasillo')} WHERE rowid = ${id}`);
  }

  /** Racks del pasillo, FOR UPDATE ordenados por id. */
  async racks(tx: LegacyEjecutor, idPasillo: number): Promise<RackGuardado[]> {
    const f = await this.filas(
      sql`SELECT rowid, pasillo_id, orientacion, niveles, estibas, capacidad, categoria
            FROM ${t('ewm_rack')} WHERE pasillo_id = ${idPasillo} ORDER BY rowid FOR UPDATE`,
      tx,
    );
    return f.map((r) => this.rackDe(r));
  }

  /** Lo ubicado (cantidad > 0) en esos racks, por rack. */
  async stockRacks(tx: LegacyEjecutor, ids: number[]): Promise<Map<number, StockRack>> {
    const m = new Map<number, StockRack>();
    if (ids.length === 0) return m;
    const f = await this.filas(
      sql`SELECT ubicacion_id, COALESCE(SUM(qty), 0) AS unidades,
                 COUNT(DISTINCT CONCAT(JSON_UNQUOTE(JSON_EXTRACT(coordenada, '$.nivel')), '-',
                   JSON_UNQUOTE(JSON_EXTRACT(coordenada, '$.estiba')))) AS posiciones,
                 COALESCE(MAX(CAST(JSON_UNQUOTE(JSON_EXTRACT(coordenada, '$.nivel')) AS SIGNED)), 0) AS nivel_max,
                 COALESCE(MAX(CAST(JSON_UNQUOTE(JSON_EXTRACT(coordenada, '$.estiba')) AS SIGNED)), 0) AS estiba_max
            FROM ${t('ewm_product_ubicacion')}
           WHERE qty > 0 AND ubicacion_id IN (${sql.join(
             ids.map((i) => sql`${i}`),
             sql`, `,
           )})
           GROUP BY ubicacion_id`,
      tx,
    );
    for (const r of f) {
      m.set(n(r.ubicacion_id), {
        unidades: n(r.unidades),
        posiciones: n(r.posiciones),
        nivelMaximo: n(r.nivel_max),
        estibaMaxima: n(r.estiba_max),
      });
    }
    return m;
  }

  async crearRack(
    tx: LegacyEjecutor,
    idPasillo: number,
    lado: LadoRack,
    r: RackEscritura,
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('ewm_rack')} (pasillo_id, niveles, estibas, capacidad, orientacion, categoria)
          VALUES (${idPasillo}, ${r.niveles}, ${r.estibas}, ${r.capacidad}, ${ORIENTACION[lado]},
                  ${r.idCategoria})`,
    );
  }

  async editarRack(tx: LegacyEjecutor, id: number, r: RackEscritura): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('ewm_rack')}
             SET niveles = ${r.niveles}, estibas = ${r.estibas}, capacidad = ${r.capacidad},
                 categoria = ${r.idCategoria}
           WHERE rowid = ${id}`,
    );
  }

  async borrarRacks(tx: LegacyEjecutor, ids: number[]): Promise<void> {
    if (ids.length === 0) return;
    await tx.execute(
      sql`DELETE FROM ${t('ewm_rack')} WHERE rowid IN (${sql.join(
        ids.map((i) => sql`${i}`),
        sql`, `,
      )})`,
    );
  }

  async categorias(ej?: LegacyEjecutor): Promise<CategoriaRack[]> {
    const f = await this.filas(
      sql`SELECT rowid, label, active FROM ${t('c_categorias_rack')} ORDER BY label, rowid`,
      ej,
    );
    return f.map((c) => ({ id: n(c.rowid), nombre: texto(c.label), activa: n(c.active) === 1 }));
  }

  async crearCategoria(tx: LegacyEjecutor, nombre: string): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('c_categorias_rack')} (label, active) VALUES (${nombre}, 1)`,
    );
    return (r as unknown as { insertId: number }).insertId;
  }

  async editarCategoria(
    tx: LegacyEjecutor,
    id: number,
    nombre: string,
    activa: boolean,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('c_categorias_rack')} SET label = ${nombre}, active = ${activa ? 1 : 0}
           WHERE rowid = ${id}`,
    );
  }

  /** Categorías, FOR UPDATE (para que el nombre no se repita al crear o renombrar). */
  async categoriasParaEditar(tx: LegacyEjecutor): Promise<CategoriaRack[]> {
    const f = await this.filas(
      sql`SELECT rowid, label, active FROM ${t('c_categorias_rack')} ORDER BY rowid FOR UPDATE`,
      tx,
    );
    return f.map((c) => ({ id: n(c.rowid), nombre: texto(c.label), activa: n(c.active) === 1 }));
  }
}
