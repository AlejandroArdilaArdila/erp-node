import type { SesionLegado } from '@erp/database';

/**
 * Base para portar procedimientos almacenados sentencia por sentencia cuando sus variables
 * tipadas importan (modo estricto, EXIT HANDLER FOR SQLWARNING):
 *
 *  - Las variables viven en una tabla temporal de una fila, con columnas del MISMO nombre y tipo
 *    que las del procedimiento. Asignar una columna da los mismos errores, notas y redondeos que
 *    asignar la variable, con el mismo texto (`Data truncated for column 'v_amount' at row 1`).
 *  - `SELECT … INTO` se escribe como `UPDATE tabla t JOIN …`: sin filas, las variables conservan
 *    su valor, igual que en MySQL.
 *  - Los cursores se materializan al abrirse (como hace MySQL) en otra tabla temporal numerada;
 *    `FETCH` es un `UPDATE … JOIN` por número de fila.
 *  - Con `avisos` (EXIT HANDLER FOR SQLWARNING) cada sentencia revisa SHOW WARNINGS y una
 *    advertencia o nota se lanza como `ErrorSql`.
 *
 * Ojo: una tabla temporal no se puede abrir dos veces en la misma consulta (se usa
 * `UPDATE a, b` o `INSERT … SELECT … FROM tabla`, nunca dos subconsultas a la misma), y es
 * InnoDB: un ROLLBACK también deshace las asignaciones hechas dentro de la transacción.
 */

/** Condición SQL que el procedimiento atraparía (advertencia de SHOW WARNINGS). */
export class ErrorSql extends Error {
  constructor(readonly mensaje: string) {
    super(mensaje);
  }
}

/** Mensaje de un error SQL (de mysql2 o `ErrorSql`), o null si es otro error. */
export function mensajeErrorSql(error: unknown): string | null {
  if (error instanceof ErrorSql) return error.mensaje;
  const e = error as { sqlState?: string; sqlMessage?: string } | null;
  return e?.sqlState !== undefined ? (e.sqlMessage ?? '') : null;
}

export const texto = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v;
  if (Buffer.isBuffer(v)) return v.toString('utf8');
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  return null;
};

export class ProcedimientoEmulado {
  private readonly cursores = new Set<string>();
  private readonly tablas = new Set<string>();

  constructor(
    readonly s: SesionLegado,
    /** Tabla temporal de las variables. */
    readonly tabla: string,
    /** EXIT HANDLER FOR SQLWARNING: revisar advertencias después de cada sentencia. */
    private readonly avisos = true,
  ) {}

  /** DECLARE de todas las variables (con sus DEFAULT) y una fila. */
  async declarar(columnas: string): Promise<void> {
    await this.s.ejecutar(`DROP TEMPORARY TABLE IF EXISTS ${this.tabla}`);
    await this.s.ejecutar(
      `CREATE TEMPORARY TABLE ${this.tabla} (${columnas}) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
    );
    await this.s.ejecutar(`INSERT INTO ${this.tabla} () VALUES ()`);
    this.tablas.add(this.tabla);
  }

  /** Lanza la primera advertencia de la última sentencia, si el procedimiento la atrapa. */
  async revisarAvisos(ignorar: number[] = []): Promise<void> {
    if (!this.avisos) return;
    const avisos = await this.s.filas('SHOW WARNINGS');
    const m = avisos.find((a) => !ignorar.includes(Number(a.Code)));
    if (m) throw new ErrorSql(texto(m.Message) ?? '');
  }

  /** Una sentencia del procedimiento (INSERT/UPDATE/DELETE…), con su revisión de avisos. */
  async ejecutar(sql: string, valores: unknown[] = []): Promise<void> {
    await this.s.ejecutar(sql, valores);
    await this.revisarAvisos();
  }

  /** SET v_a = …, v_b = … (en orden, como SETs seguidos). */
  async asignar(asignaciones: string, valores: unknown[] = []): Promise<void> {
    await this.ejecutar(`UPDATE ${this.tabla} SET ${asignaciones}`, valores);
  }

  /**
   * SELECT … INTO como `UPDATE tabla t JOIN …` (sin filas, las variables conservan su valor).
   * `existe` (SELECT con la misma unión) decide si hubo filas: si no, y el procedimiento no tiene
   * CONTINUE HANDLER FOR NOT FOUND en ese bloque, su EXIT HANDLER FOR SQLWARNING atrapa la
   * condición 02000 ("No data") y termina: `sinFilasEsError`.
   */
  async seleccionarEn(
    actualizar: string,
    existe: string,
    sinFilasEsError: boolean,
    valores: unknown[] = [],
  ): Promise<void> {
    const filas = await this.s.filas(existe, valores);
    if (filas.length === 0) {
      if (sinFilasEsError)
        throw new ErrorSql('No data - zero rows fetched, selected, or processed');
      return;
    }
    await this.ejecutar(actualizar, valores);
  }

  /** Valor de una expresión sobre las variables. */
  async valor(expresion: string, valores: unknown[] = []): Promise<unknown> {
    const [f] = await this.s.filas(`SELECT ${expresion} AS v FROM ${this.tabla}`, valores);
    await this.revisarAvisos();
    return f?.v ?? null;
  }

  /** IF condición THEN: NULL o 0 es falso. */
  async si(condicion: string, valores: unknown[] = []): Promise<boolean> {
    const v = await this.valor(condicion, valores);
    return v !== null && Number(v) !== 0;
  }

  async texto(expresion: string): Promise<string | null> {
    return texto(await this.valor(expresion));
  }

  async entero(expresion: string): Promise<number | null> {
    const v = await this.valor(expresion);
    return v === null ? null : Number(v);
  }

  /** OPEN cursor: materializa el SELECT (columnas c1, c2…) y devuelve cuántas filas tiene. */
  async abrirCursor(nombre: string, select: string, valores: unknown[] = []): Promise<number> {
    await this.s.ejecutar(`DROP TEMPORARY TABLE IF EXISTS ${nombre}`);
    await this.s.ejecutar(
      `CREATE TEMPORARY TABLE ${nombre} (n_fila INT AUTO_INCREMENT PRIMARY KEY) ${select}`,
      valores,
    );
    // 1681: el CREATE copia tipos como double(24,2) y avisa que están obsoletos; el OPEN del
    // cursor no crea tabla ni da ese aviso. Las demás advertencias del SELECT sí cuentan.
    await this.revisarAvisos([1681]);
    this.cursores.add(nombre);
    const [f] = await this.s.filas(`SELECT COUNT(*) AS n FROM ${nombre}`);
    return Number(f?.n ?? 0);
  }

  /** FETCH fila n (desde 1) INTO: asignaciones `t.v_a = c.c1, …`. */
  async leerFila(nombre: string, n: number, asignaciones: string): Promise<void> {
    await this.ejecutar(
      `UPDATE ${this.tabla} t JOIN ${nombre} c ON c.n_fila = ? SET ${asignaciones}`,
      [n],
    );
  }

  /** Borra las tablas temporales propias (cursores y variables). */
  async limpiar(): Promise<void> {
    for (const t of [...this.cursores, ...this.tablas]) {
      await this.s.ejecutar(`DROP TEMPORARY TABLE IF EXISTS ${t}`);
    }
    this.cursores.clear();
    this.tablas.clear();
  }
}
