import { Injectable } from '@nestjs/common';
import { ConsultasPdoLegado, PREFIJO_LEGADO as P } from '@erp/database';

export interface EntradaHistorialIa {
  id: number;
  pedido: string;
  sql: string;
  explicacion: string;
  modelo: string;
  error: string;
  fecha: string;
  tokensEntrada: number;
  tokensSalida: number;
  idAutor: number;
}

export interface ReglaIa {
  id: number;
  texto: string;
  activo: boolean;
  idAutor: number;
  fecha: string;
}

export interface EjemploIa {
  id: number;
  pedido: string;
  sql: string;
  descripcion: string;
  etiquetas: string;
  activo: boolean;
  orden: number;
  idAutor: number;
}

export interface RelacionIaEditable {
  id: number;
  tablaA: string;
  campoA: string;
  tablaB: string;
  campoB: string;
  descripcion: string;
  activo: boolean;
  orden: number;
}

export interface TablaEsquemaIa {
  nombre: string;
  alias: string;
  descripcion: string;
  palabrasClave: string;
  campos: Array<{ nombre: string; alias: string; descripcion: string; tipo: string }>;
}

export interface RelacionIa {
  tablaA: string;
  campoA: string;
  tablaB: string;
  campoB: string;
  descripcion: string;
}

const cadena = (v: unknown): string =>
  typeof v === 'string'
    ? v
    : typeof v === 'number' || typeof v === 'bigint'
      ? String(v)
      : v instanceof Date
        ? v.toISOString()
        : '';
const entero = (v: unknown): number => Number(v) || 0;

/**
 * Lo que la Consulta Inteligente le cuenta al modelo: el diccionario de datos visible, las reglas
 * y las relaciones que el equipo registró en el módulo informes de Dolibarr.
 */
@Injectable()
export class ConsultaIaRepositorio {
  constructor(private readonly consultas: ConsultasPdoLegado) {}

  /** Tablas visibles del diccionario con sus campos visibles y el tipo SQL real. */
  async esquema(): Promise<TablaEsquemaIa[]> {
    const [tablas, campos, tipos] = await Promise.all([
      this.consultas.filas(
        `SELECT rowid, nombre_tabla, alias, descripcion, palabras_clave_ia
           FROM ${P}informes_dic_tabla WHERE visible = 1 ORDER BY nombre_tabla`,
      ),
      this.consultas.filas(
        `SELECT fk_tabla, nombre_campo, alias, descripcion
           FROM ${P}informes_dic_campo WHERE visible = 1 ORDER BY fk_tabla, orden, nombre_campo`,
      ),
      this.consultas.filas(
        `SELECT TABLE_NAME AS t, COLUMN_NAME AS c, COLUMN_TYPE AS tipo
           FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()`,
      ),
    ]);
    const tipo = new Map(tipos.map((f) => [`${cadena(f.t)}.${cadena(f.c)}`, cadena(f.tipo)]));
    const porTabla = new Map<number, Array<Record<string, unknown>>>();
    for (const c of campos) {
      const id = Number(c.fk_tabla);
      porTabla.set(id, [...(porTabla.get(id) ?? []), c]);
    }
    return tablas.map((t) => {
      const nombre = cadena(t.nombre_tabla);
      return {
        nombre,
        alias: cadena(t.alias),
        descripcion: cadena(t.descripcion).trim(),
        palabrasClave: cadena(t.palabras_clave_ia).trim(),
        campos: (porTabla.get(Number(t.rowid)) ?? []).map((c) => ({
          nombre: cadena(c.nombre_campo),
          alias: cadena(c.alias),
          descripcion: cadena(c.descripcion).trim(),
          tipo: tipo.get(`${nombre}.${cadena(c.nombre_campo)}`) ?? '',
        })),
      };
    });
  }

  async reglas(): Promise<string[]> {
    const filas = await this.consultas.filas(
      `SELECT texto FROM ${P}informes_cd_ia_reglas WHERE activo = 1 ORDER BY rowid`,
    );
    return filas.map((f) => cadena(f.texto).trim()).filter((t) => t !== '');
  }

  async relaciones(): Promise<RelacionIa[]> {
    const filas = await this.consultas.filas(
      `SELECT tabla_a, campo_a, tabla_b, campo_b, descripcion
         FROM ${P}informes_cd_ia_relaciones WHERE activo = 1 ORDER BY orden, rowid`,
    );
    return filas.map((f) => ({
      tablaA: cadena(f.tabla_a),
      campoA: cadena(f.campo_a),
      tablaB: cadena(f.tabla_b),
      campoB: cadena(f.campo_b),
      descripcion: cadena(f.descripcion),
    }));
  }

  /** Nombres de las tablas físicas de la base (para validar lo que devuelve el modelo). */
  async tablasFisicas(): Promise<Set<string>> {
    const filas = await this.consultas.filas(
      `SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()`,
    );
    return new Set(filas.map((f) => cadena(f.t)));
  }

  // ── Historial ──

  async historial(limite: number): Promise<EntradaHistorialIa[]> {
    const filas = await this.consultas.filas(
      `SELECT rowid, prompt, sql_generado, explicacion, modelo, error_msg,
              DATE_FORMAT(date_creation, '%Y-%m-%d %H:%i:%s') AS fecha, tokens_in, tokens_out,
              fk_user_creat
         FROM ${P}informes_cd_ia_historial ORDER BY date_creation DESC, rowid DESC LIMIT ?`,
      [limite],
    );
    return filas.map((f) => ({
      id: entero(f.rowid),
      pedido: cadena(f.prompt),
      sql: cadena(f.sql_generado),
      explicacion: cadena(f.explicacion),
      modelo: cadena(f.modelo),
      error: cadena(f.error_msg),
      fecha: cadena(f.fecha),
      tokensEntrada: entero(f.tokens_in),
      tokensSalida: entero(f.tokens_out),
      idAutor: entero(f.fk_user_creat),
    }));
  }

  async autorHistorial(id: number): Promise<number | null> {
    const [f] = await this.consultas.filas(
      `SELECT fk_user_creat FROM ${P}informes_cd_ia_historial WHERE rowid = ?`,
      [id],
    );
    return f ? entero(f.fk_user_creat) : null;
  }

  async crearHistorial(d: Omit<EntradaHistorialIa, 'id' | 'fecha' | 'error'>): Promise<number> {
    const r = await this.ejecutar(
      `INSERT INTO ${P}informes_cd_ia_historial
         (fk_user_creat, prompt, sql_generado, explicacion, modelo, tokens_in, tokens_out)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [d.idAutor, d.pedido, d.sql, d.explicacion, d.modelo, d.tokensEntrada, d.tokensSalida],
    );
    return r.insertId;
  }

  async eliminarHistorial(id: number): Promise<void> {
    await this.ejecutar(`DELETE FROM ${P}informes_cd_ia_historial WHERE rowid = ?`, [id]);
  }

  // ── Reglas ──

  async todasLasReglas(): Promise<ReglaIa[]> {
    const filas = await this.consultas.filas(
      `SELECT rowid, texto, activo, fk_user_creat,
              DATE_FORMAT(date_creation, '%Y-%m-%d %H:%i:%s') AS fecha
         FROM ${P}informes_cd_ia_reglas ORDER BY rowid DESC`,
    );
    return filas.map((f) => ({
      id: entero(f.rowid),
      texto: cadena(f.texto),
      activo: entero(f.activo) === 1,
      idAutor: entero(f.fk_user_creat),
      fecha: cadena(f.fecha),
    }));
  }

  async guardarRegla(
    id: number | null,
    texto: string,
    activo: boolean,
    idAutor: number,
  ): Promise<number> {
    if (id) {
      const r = await this.ejecutar(
        `UPDATE ${P}informes_cd_ia_reglas SET texto = ?, activo = ? WHERE rowid = ?`,
        [texto, activo ? 1 : 0, id],
      );
      return r.filasAfectadas > 0 || (await this.existe('reglas', id)) ? id : 0;
    }
    const r = await this.ejecutar(
      `INSERT INTO ${P}informes_cd_ia_reglas (fk_user_creat, texto, activo) VALUES (?, ?, ?)`,
      [idAutor, texto, activo ? 1 : 0],
    );
    return r.insertId;
  }

  async eliminarRegla(id: number): Promise<void> {
    await this.ejecutar(`DELETE FROM ${P}informes_cd_ia_reglas WHERE rowid = ?`, [id]);
  }

  // ── Ejemplos ──

  async ejemplos(soloActivos: boolean): Promise<EjemploIa[]> {
    const filas = await this.consultas.filas(
      `SELECT rowid, prompt, sql_generado, descripcion, tags, activo, orden, fk_user_creat
         FROM ${P}informes_cd_ia_ejemplos ${soloActivos ? 'WHERE activo = 1' : ''}
        ORDER BY ${soloActivos ? 'orden, rowid' : 'activo DESC, orden, rowid DESC'}`,
    );
    return filas.map((f) => ({
      id: entero(f.rowid),
      pedido: cadena(f.prompt),
      sql: cadena(f.sql_generado),
      descripcion: cadena(f.descripcion),
      etiquetas: cadena(f.tags),
      activo: entero(f.activo) === 1,
      orden: entero(f.orden),
      idAutor: entero(f.fk_user_creat),
    }));
  }

  async guardarEjemplo(id: number | null, e: Omit<EjemploIa, 'id'>): Promise<number> {
    const valores = [e.pedido, e.sql, e.descripcion, e.etiquetas, e.activo ? 1 : 0, e.orden];
    if (id) {
      if (!(await this.existe('ejemplos', id))) return 0;
      await this.ejecutar(
        `UPDATE ${P}informes_cd_ia_ejemplos SET prompt = ?, sql_generado = ?, descripcion = ?,
            tags = ?, activo = ?, orden = ? WHERE rowid = ?`,
        [...valores, id],
      );
      return id;
    }
    const r = await this.ejecutar(
      `INSERT INTO ${P}informes_cd_ia_ejemplos
         (prompt, sql_generado, descripcion, tags, activo, orden, fk_user_creat)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [...valores, e.idAutor],
    );
    return r.insertId;
  }

  async eliminarEjemplo(id: number): Promise<void> {
    await this.ejecutar(`DELETE FROM ${P}informes_cd_ia_ejemplos WHERE rowid = ?`, [id]);
  }

  // ── Relaciones ──

  async todasLasRelaciones(): Promise<RelacionIaEditable[]> {
    const filas = await this.consultas.filas(
      `SELECT rowid, tabla_a, campo_a, tabla_b, campo_b, descripcion, activo, orden
         FROM ${P}informes_cd_ia_relaciones ORDER BY activo DESC, orden, tabla_a`,
    );
    return filas.map((f) => ({
      id: entero(f.rowid),
      tablaA: cadena(f.tabla_a),
      campoA: cadena(f.campo_a),
      tablaB: cadena(f.tabla_b),
      campoB: cadena(f.campo_b),
      descripcion: cadena(f.descripcion),
      activo: entero(f.activo) === 1,
      orden: entero(f.orden),
    }));
  }

  /** Crea o cambia la relación (tabla_a, campo_a, tabla_b, campo_b es única). */
  async guardarRelacion(
    id: number | null,
    r: Omit<RelacionIaEditable, 'id'>,
    idAutor: number,
  ): Promise<number> {
    if (id) {
      if (!(await this.existe('relaciones', id))) return 0;
      await this.ejecutar(
        `UPDATE ${P}informes_cd_ia_relaciones SET tabla_a = ?, campo_a = ?, tabla_b = ?,
            campo_b = ?, descripcion = ?, activo = ?, orden = ? WHERE rowid = ?`,
        [r.tablaA, r.campoA, r.tablaB, r.campoB, r.descripcion, r.activo ? 1 : 0, r.orden, id],
      );
      return id;
    }
    const x = await this.ejecutar(
      `INSERT INTO ${P}informes_cd_ia_relaciones
         (tabla_a, campo_a, tabla_b, campo_b, descripcion, activo, orden, fk_user_creat)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE descripcion = VALUES(descripcion), activo = VALUES(activo),
         orden = VALUES(orden)`,
      [r.tablaA, r.campoA, r.tablaB, r.campoB, r.descripcion, r.activo ? 1 : 0, r.orden, idAutor],
    );
    return x.insertId;
  }

  async eliminarRelacion(id: number): Promise<void> {
    await this.ejecutar(`DELETE FROM ${P}informes_cd_ia_relaciones WHERE rowid = ?`, [id]);
  }

  async existeColumna(tabla: string, columna: string): Promise<boolean> {
    const filas = await this.consultas.filas(
      `SELECT 1 FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      [tabla, columna],
    );
    return filas.length > 0;
  }

  private async existe(tabla: 'reglas' | 'ejemplos' | 'relaciones', id: number): Promise<boolean> {
    const filas = await this.consultas.filas(
      `SELECT 1 FROM ${P}informes_cd_ia_${tabla} WHERE rowid = ?`,
      [id],
    );
    return filas.length > 0;
  }

  // ── Caché (llx_informes_cd_ia_cache, opcional como en Dolibarr) ──

  async hayCache(): Promise<boolean> {
    const filas = await this.consultas.filas(
      `SELECT 1 FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '${P}informes_cd_ia_cache'`,
    );
    return filas.length > 0;
  }

  async buscarCache(
    hash: string,
  ): Promise<{ sql: string; explicacion: string; modelo: string } | null> {
    const [f] = await this.consultas.filas(
      `SELECT rowid, sql_generado, explicacion, modelo FROM ${P}informes_cd_ia_cache
        WHERE prompt_hash = ? LIMIT 1`,
      [hash],
    );
    if (!f) return null;
    await this.ejecutar(
      `UPDATE ${P}informes_cd_ia_cache SET hits = hits + 1, last_used = NOW() WHERE rowid = ?`,
      [entero(f.rowid)],
    );
    return {
      sql: cadena(f.sql_generado),
      explicacion: cadena(f.explicacion),
      modelo: cadena(f.modelo),
    };
  }

  async guardarCache(
    hash: string,
    normalizado: string,
    sql: string,
    explicacion: string,
    modelo: string,
    idAutor: number,
  ): Promise<void> {
    await this.ejecutar(
      `INSERT INTO ${P}informes_cd_ia_cache
         (prompt_hash, prompt_norm, sql_generado, explicacion, modelo, fk_user_creat)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE sql_generado = VALUES(sql_generado),
         explicacion = VALUES(explicacion), modelo = VALUES(modelo), last_used = NOW()`,
      [hash, normalizado, sql, explicacion, modelo, idAutor],
    );
  }

  /** Vacía la caché (DELETE y no TRUNCATE: no necesita permiso DROP). */
  async limpiarCache(): Promise<number> {
    const r = await this.ejecutar(`DELETE FROM ${P}informes_cd_ia_cache`);
    return r.filasAfectadas;
  }

  /** Una sentencia de escritura (autocommit). */
  private ejecutar(
    sql: string,
    valores: unknown[] = [],
  ): Promise<{ insertId: number; filasAfectadas: number }> {
    return this.consultas.sesion((s) => s.ejecutar(sql, valores));
  }
}
