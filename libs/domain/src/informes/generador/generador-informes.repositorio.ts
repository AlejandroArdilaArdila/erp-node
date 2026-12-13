import { Inject, Injectable } from '@nestjs/common';
import {
  ConsultasPdoLegado,
  consultasGenerador,
  LEGACY_DB,
  type LegacyDb,
  PREFIJO_LEGADO as P,
} from '@erp/database';
import { desc, eq } from 'drizzle-orm';

/** Una tabla física de la base con su nombre del diccionario de datos (si lo tiene). */
export interface TablaBase {
  nombre: string;
  alias: string | null;
  descripcion: string | null;
  /** Estimado de information_schema (0 en tablas vacías o sin estadísticas). */
  filas: number;
}

/** Una columna de una tabla, con lo que diga el diccionario de datos. */
export interface ColumnaBase {
  nombre: string;
  tipo: string;
  tipoBase: string;
  pk: boolean;
  alias: string | null;
  descripcion: string | null;
  formato: string | null;
  ancho: number | null;
}

export interface RelacionBase {
  tablaA: string;
  campoA: string;
  tablaB: string;
  campoB: string;
  /** fk = clave foránea de la base; diccionario = relación registrada en el módulo informes. */
  origen: 'fk' | 'diccionario';
}

export interface ConsultaGuardada {
  id: number;
  nombre: string;
  descripcion: string | null;
  payload: string;
  menuNombre: string | null;
  idAutor: number;
  fechaCreacion: string;
  tms: string | null;
}

export interface DatosConsulta {
  nombre: string;
  descripcion: string | null;
  payload: string;
}

export interface PlantillaGuardada {
  id: number;
  nombre: string;
  descripcion: string;
  sql: string;
  idAutor: number;
}

/** La conexión de solo lectura que recibe el trabajo de soloLectura. */
type ConsultaSoloLectura = Parameters<Parameters<ConsultasPdoLegado['soloLectura']>[0]>[0];

const columnasConsulta = {
  id: consultasGenerador.rowid,
  nombre: consultasGenerador.nombre,
  descripcion: consultasGenerador.descripcion,
  payload: consultasGenerador.payload,
  menuNombre: consultasGenerador.menuNombre,
  idAutor: consultasGenerador.fkUserCreat,
  fechaCreacion: consultasGenerador.dateCreation,
  tms: consultasGenerador.tms,
};

/** Texto de un valor escalar de MySQL ('' para null u otros tipos). */
const cadena = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'bigint' ? String(v) : '';

const texto = (v: unknown): string | null => (cadena(v) === '' ? null : cadena(v));

/**
 * Catálogo de la base (information_schema), diccionario de datos del módulo informes
 * (llx_informes_dic_*, llx_informes_cd_ia_relaciones) y consultas guardadas del Generador de
 * informes (llx_informes_cd_consulta).
 */
@Injectable()
export class GeneradorInformesRepositorio {
  constructor(
    @Inject(LEGACY_DB) private readonly db: LegacyDb,
    private readonly consultas: ConsultasPdoLegado,
  ) {}

  /**
   * Tablas de la base con su alias del diccionario. El diccionario se lee aparte (no con JOIN):
   * information_schema y llx_informes_dic_tabla tienen collations distintas.
   */
  async tablas(): Promise<TablaBase[]> {
    const [fisicas, diccionario] = await Promise.all([
      this.consultas.filas(
        `SELECT TABLE_NAME AS nombre, TABLE_ROWS AS filas FROM information_schema.TABLES
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME`,
      ),
      this.consultas.filas(
        `SELECT nombre_tabla, alias, descripcion FROM ${P}informes_dic_tabla WHERE visible = 1`,
      ),
    ]);
    const dic = new Map(diccionario.map((d) => [String(d.nombre_tabla), d]));
    return fisicas.map((t) => {
      const nombre = String(t.nombre);
      const d = dic.get(nombre);
      return {
        nombre,
        alias: texto(d?.alias),
        descripcion: texto(d?.descripcion),
        filas: Number(t.filas ?? 0) || 0,
      };
    });
  }

  async existeTabla(tabla: string): Promise<boolean> {
    const filas = await this.consultas.filas(
      `SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
      [tabla],
    );
    return filas.length > 0;
  }

  async columnas(tabla: string): Promise<ColumnaBase[]> {
    const [fisicas, diccionario] = await Promise.all([
      this.consultas.filas(
        `SELECT COLUMN_NAME AS nombre, COLUMN_TYPE AS tipo, DATA_TYPE AS tipo_base, COLUMN_KEY AS clave
           FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION`,
        [tabla],
      ),
      this.consultas.filas(
        `SELECT c.nombre_campo, c.alias, c.descripcion, c.formato, c.ancho
           FROM ${P}informes_dic_campo c
           JOIN ${P}informes_dic_tabla t ON t.rowid = c.fk_tabla
          WHERE t.nombre_tabla = ? AND c.visible = 1`,
        [tabla],
      ),
    ]);
    const dic = new Map(diccionario.map((d) => [String(d.nombre_campo), d]));
    return fisicas.map((c) => {
      const nombre = String(c.nombre);
      const d = dic.get(nombre);
      const ancho = Number(d?.ancho ?? 0);
      return {
        nombre,
        tipo: cadena(c.tipo),
        tipoBase: cadena(c.tipo_base).toLowerCase(),
        pk: c.clave === 'PRI',
        alias: texto(d?.alias),
        descripcion: texto(d?.descripcion),
        formato: texto(d?.formato),
        ancho: ancho > 0 ? ancho : null,
      };
    });
  }

  /** Claves foráneas entre esas tablas y las relaciones activas del diccionario. */
  async relaciones(tablas: string[]): Promise<RelacionBase[]> {
    if (tablas.length < 2) return [];
    const marcas = tablas.map(() => '?').join(', ');
    const [fks, dic] = await Promise.all([
      this.consultas.filas(
        `SELECT TABLE_NAME AS ta, COLUMN_NAME AS ca, REFERENCED_TABLE_NAME AS tb, REFERENCED_COLUMN_NAME AS cb
           FROM information_schema.KEY_COLUMN_USAGE
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${marcas})
            AND REFERENCED_TABLE_NAME IN (${marcas})`,
        [...tablas, ...tablas],
      ),
      this.consultas.filas(
        `SELECT tabla_a AS ta, campo_a AS ca, tabla_b AS tb, campo_b AS cb
           FROM ${P}informes_cd_ia_relaciones
          WHERE activo = 1 AND tabla_a IN (${marcas}) AND tabla_b IN (${marcas})
          ORDER BY orden, rowid`,
        [...tablas, ...tablas],
      ),
    ]);
    const una = (f: Record<string, unknown>, origen: RelacionBase['origen']): RelacionBase => ({
      tablaA: String(f.ta),
      campoA: String(f.ca),
      tablaB: String(f.tb),
      campoB: String(f.cb),
      origen,
    });
    return [...fks.map((f) => una(f, 'fk')), ...dic.map((f) => una(f, 'diccionario'))];
  }

  /** Todas las relaciones de una tabla con cualquier otra (claves foráneas y del diccionario). */
  async relacionesDe(tabla: string): Promise<RelacionBase[]> {
    const [fks, dic] = await Promise.all([
      this.consultas.filas(
        `SELECT TABLE_NAME AS ta, COLUMN_NAME AS ca, REFERENCED_TABLE_NAME AS tb, REFERENCED_COLUMN_NAME AS cb
           FROM information_schema.KEY_COLUMN_USAGE
          WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL
            AND (TABLE_NAME = ? OR REFERENCED_TABLE_NAME = ?)
          ORDER BY TABLE_NAME, COLUMN_NAME`,
        [tabla, tabla],
      ),
      this.consultas.filas(
        `SELECT tabla_a AS ta, campo_a AS ca, tabla_b AS tb, campo_b AS cb
           FROM ${P}informes_cd_ia_relaciones
          WHERE activo = 1 AND (tabla_a = ? OR tabla_b = ?)
          ORDER BY orden, rowid`,
        [tabla, tabla],
      ),
    ]);
    const una = (f: Record<string, unknown>, origen: RelacionBase['origen']): RelacionBase => ({
      tablaA: cadena(f.ta),
      campoA: cadena(f.ca),
      tablaB: cadena(f.tb),
      campoB: cadena(f.cb),
      origen,
    });
    return [...fks.map((f) => una(f, 'fk')), ...dic.map((f) => una(f, 'diccionario'))];
  }

  listarConsultas(): Promise<ConsultaGuardada[]> {
    return this.db
      .select(columnasConsulta)
      .from(consultasGenerador)
      .orderBy(desc(consultasGenerador.tms), desc(consultasGenerador.rowid));
  }

  async consulta(id: number): Promise<ConsultaGuardada | null> {
    const [fila] = await this.db
      .select(columnasConsulta)
      .from(consultasGenerador)
      .where(eq(consultasGenerador.rowid, id))
      .limit(1);
    return fila ?? null;
  }

  /** Crea la consulta y devuelve su id. Sin opción de menú (eso se configura en Dolibarr). */
  async crearConsulta(datos: DatosConsulta, idAutor: number): Promise<number> {
    const [r] = await this.db.insert(consultasGenerador).values({
      nombre: datos.nombre,
      descripcion: datos.descripcion,
      payload: datos.payload,
      fkUserCreat: idAutor,
    });
    return r.insertId;
  }

  /** Cambia nombre, descripción y contenido; conserva su autor y sus datos de menú. */
  async actualizarConsulta(id: number, datos: DatosConsulta): Promise<void> {
    await this.db
      .update(consultasGenerador)
      .set({ nombre: datos.nombre, descripcion: datos.descripcion, payload: datos.payload })
      .where(eq(consultasGenerador.rowid, id));
  }

  async eliminarConsulta(id: number): Promise<void> {
    await this.db.delete(consultasGenerador).where(eq(consultasGenerador.rowid, id));
  }

  /** Plantillas personalizadas de «Consultas predeterminadas» (llx_informes_gen_plantilla). */
  async plantillas(): Promise<PlantillaGuardada[]> {
    const filas = await this.consultas.filas(
      `SELECT rowid, nombre, descripcion, raw_sql, fk_user_creat
         FROM ${P}informes_gen_plantilla ORDER BY tms DESC, rowid DESC`,
    );
    return filas.map((f) => ({
      id: Number(f.rowid),
      nombre: cadena(f.nombre),
      descripcion: cadena(f.descripcion),
      sql: cadena(f.raw_sql),
      idAutor: Number(f.fk_user_creat) || 0,
    }));
  }

  /** Ver ConsultasPdoLegado.soloLectura. */
  soloLectura<T>(trabajo: (c: ConsultaSoloLectura) => Promise<T>, limiteMs?: number): Promise<T> {
    return this.consultas.soloLectura(trabajo, limiteMs);
  }
}
