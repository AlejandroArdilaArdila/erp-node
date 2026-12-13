import { Injectable } from '@nestjs/common';
import { ConsultasPdoLegado, type LegacyEjecutor, PREFIJO_LEGADO as P } from '@erp/database';
import { sql } from 'drizzle-orm';

/** Una tabla física de la base con lo que tenga en el diccionario (llx_informes_dic_tabla). */
export interface TablaDiccionario {
  nombre: string;
  /** rowid en el diccionario; null si la tabla no está registrada. */
  id: number | null;
  alias: string | null;
  descripcion: string | null;
  palabrasClaveIa: string | null;
  visible: boolean;
}

/** Una columna física con lo que tenga en el diccionario (llx_informes_dic_campo). */
export interface CampoDiccionario {
  nombre: string;
  tipo: string;
  pk: boolean;
  nulo: boolean;
  /** rowid en el diccionario; null si el campo no está registrado. */
  id: number | null;
  alias: string;
  descripcion: string;
  visible: boolean;
  orden: number;
  formato: string;
  fija: string;
  ancho: number;
}

export interface DatosTablaDiccionario {
  alias: string;
  descripcion: string;
  palabrasClaveIa: string;
  visible: boolean;
}

export interface DatosCampoDiccionario {
  nombre: string;
  alias: string;
  descripcion: string;
  visible: boolean;
  orden: number;
  formato: string;
  fija: string;
  ancho: number;
}

const t = (nombre: string) => sql.raw(`${P}${nombre}`);

const cadena = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'bigint' ? String(v) : '';
const texto = (v: unknown): string | null => (cadena(v) === '' ? null : cadena(v));

/**
 * Diccionario de datos del módulo informes de Dolibarr (llx_informes_dic_tabla y
 * llx_informes_dic_campo): los nombres, descripciones y formatos con que el Generador de informes
 * muestra las tablas y columnas. Solo datos: nunca cambia el esquema.
 */
@Injectable()
export class DiccionarioDatosRepositorio {
  constructor(private readonly consultas: ConsultasPdoLegado) {}

  /**
   * Todas las tablas de la base con su entrada del diccionario. Se leen aparte (no con JOIN):
   * information_schema y el diccionario tienen collations distintas.
   */
  async tablas(): Promise<TablaDiccionario[]> {
    const [fisicas, dic] = await Promise.all([
      this.consultas.filas(
        `SELECT TABLE_NAME AS nombre FROM information_schema.TABLES
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME`,
      ),
      this.consultas.filas(
        `SELECT rowid, nombre_tabla, alias, descripcion, palabras_clave_ia, visible
           FROM ${P}informes_dic_tabla`,
      ),
    ]);
    const porNombre = new Map(dic.map((d) => [cadena(d.nombre_tabla), d]));
    return fisicas.map((f) => {
      const nombre = cadena(f.nombre);
      const d = porNombre.get(nombre);
      return {
        nombre,
        id: d ? Number(d.rowid) : null,
        alias: texto(d?.alias),
        descripcion: texto(d?.descripcion),
        palabrasClaveIa: texto(d?.palabras_clave_ia),
        visible: d ? Number(d.visible) === 1 : false,
      };
    });
  }

  async tabla(nombre: string): Promise<TablaDiccionario | null> {
    const fisica = await this.consultas.filas(
      `SELECT 1 FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' AND TABLE_NAME = ?`,
      [nombre],
    );
    if (fisica.length === 0) return null;
    const [d] = await this.consultas.filas(
      `SELECT rowid, alias, descripcion, palabras_clave_ia, visible
         FROM ${P}informes_dic_tabla WHERE nombre_tabla = ?`,
      [nombre],
    );
    return {
      nombre,
      id: d ? Number(d.rowid) : null,
      alias: texto(d?.alias),
      descripcion: texto(d?.descripcion),
      palabrasClaveIa: texto(d?.palabras_clave_ia),
      visible: d ? Number(d.visible) === 1 : false,
    };
  }

  /** Columnas físicas de la tabla, en su orden, con lo que tengan en el diccionario. */
  async campos(tabla: string, idTabla: number | null): Promise<CampoDiccionario[]> {
    const [fisicas, dic] = await Promise.all([
      this.consultas.filas(
        `SELECT COLUMN_NAME AS nombre, COLUMN_TYPE AS tipo, COLUMN_KEY AS clave, IS_NULLABLE AS nulo
           FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION`,
        [tabla],
      ),
      idTabla === null
        ? Promise.resolve([])
        : this.consultas.filas(
            `SELECT rowid, nombre_campo, alias, descripcion, visible, orden, formato, fija, ancho
               FROM ${P}informes_dic_campo WHERE fk_tabla = ?`,
            [idTabla],
          ),
    ]);
    const porNombre = new Map(dic.map((d) => [cadena(d.nombre_campo), d]));
    return fisicas.map((f, i) => {
      const nombre = cadena(f.nombre);
      const d = porNombre.get(nombre);
      return {
        nombre,
        tipo: cadena(f.tipo),
        pk: f.clave === 'PRI',
        nulo: f.nulo === 'YES',
        id: d ? Number(d.rowid) : null,
        alias: cadena(d?.alias),
        descripcion: cadena(d?.descripcion),
        visible: d ? Number(d.visible) === 1 : true,
        orden: d ? Number(d.orden) || 0 : i,
        formato: cadena(d?.formato),
        fija: cadena(d?.fija),
        ancho: d ? Number(d.ancho) || 0 : 0,
      };
    });
  }

  /** Crea o actualiza la entrada de la tabla (nombre_tabla es único) y devuelve su rowid. */
  async guardarTabla(
    ej: LegacyEjecutor,
    nombre: string,
    datos: DatosTablaDiccionario,
    idAutor: number,
  ): Promise<number> {
    await ej.execute(sql`
      INSERT INTO ${t('informes_dic_tabla')}
        (nombre_tabla, alias, descripcion, palabras_clave_ia, visible, fk_user_creat)
      VALUES (${nombre}, ${datos.alias}, ${datos.descripcion}, ${datos.palabrasClaveIa},
        ${datos.visible ? 1 : 0}, ${idAutor})
      ON DUPLICATE KEY UPDATE alias = VALUES(alias), descripcion = VALUES(descripcion),
        palabras_clave_ia = VALUES(palabras_clave_ia), visible = VALUES(visible)`);
    const [filas] = (await ej.execute(
      sql`SELECT rowid FROM ${t('informes_dic_tabla')} WHERE nombre_tabla = ${nombre}`,
    )) as unknown as [Array<{ rowid: number }>];
    return Number(filas[0]?.rowid);
  }

  async guardarCampo(
    ej: LegacyEjecutor,
    idTabla: number,
    c: DatosCampoDiccionario,
    idAutor: number,
  ): Promise<void> {
    await ej.execute(sql`
      INSERT INTO ${t('informes_dic_campo')}
        (fk_tabla, nombre_campo, alias, descripcion, visible, orden, formato, fija, ancho, fk_user_creat)
      VALUES (${idTabla}, ${c.nombre}, ${c.alias}, ${c.descripcion}, ${c.visible ? 1 : 0},
        ${c.orden}, ${c.formato}, ${c.fija}, ${c.ancho}, ${idAutor})
      ON DUPLICATE KEY UPDATE alias = VALUES(alias), descripcion = VALUES(descripcion),
        visible = VALUES(visible), orden = VALUES(orden), formato = VALUES(formato),
        fija = VALUES(fija), ancho = VALUES(ancho)`);
  }

  async quitarCampo(ej: LegacyEjecutor, idTabla: number, nombre: string): Promise<void> {
    await ej.execute(sql`
      DELETE FROM ${t('informes_dic_campo')} WHERE fk_tabla = ${idTabla} AND nombre_campo = ${nombre}`);
  }
}
