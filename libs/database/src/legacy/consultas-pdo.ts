import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { Pool, TypeCast } from 'mysql2/promise';
import { LEGACY_DB_POOL } from './legacy-db.js';

/**
 * Tipos como los entrega PDO (PHP 8.1+) a Laravel, para endpoints que
 * devuelven filas crudas (p. ej. un modelo Eloquent serializado):
 *  - enteros y flotantes → number (BIGINT fuera de rango seguro → string)
 *  - DECIMAL, fechas, JSON, TEXT → string (PDO no interpreta JSON)
 */
export const typeCastComoPdo: TypeCast = (campo, siguiente) => {
  switch (campo.type) {
    case 'JSON':
      // Como bytes UTF-8: campo.string() avisa por consola en cada fila JSON
      // (mysql2 lo hace aunque se le pase 'utf8').
      return campo.buffer()?.toString('utf8') ?? null;
    case 'NEWDECIMAL':
    case 'DECIMAL':
    case 'BLOB':
    case 'TINY_BLOB':
    case 'MEDIUM_BLOB':
    case 'LONG_BLOB':
    case 'DATE':
    case 'DATETIME':
    case 'TIMESTAMP':
    case 'TIME':
      return campo.string();
    case 'LONGLONG': {
      const valor = campo.string();
      if (valor === null) return null;
      const numero = Number(valor);
      return Number.isSafeInteger(numero) ? numero : valor;
    }
    default:
      return siguiente();
  }
};

/**
 * Consultas SQL crudas con tipos compatibles con PDO. Usar SOLO cuando el
 * contrato legado devuelve filas completas; lo normal es Drizzle.
 */
@Injectable()
export class ConsultasPdoLegado {
  constructor(@Inject(LEGACY_DB_POOL) private readonly pool: Pool) {}

  async filas(sql: string, valores: unknown[] = []): Promise<Array<Record<string, unknown>>> {
    const [filas] = await this.pool.query({ sql, values: valores, typeCast: typeCastComoPdo });
    return filas as Array<Record<string, unknown>>;
  }

  /**
   * Ejecuta `trabajo` en una conexión propia dentro de una transacción
   * `READ ONLY` (MySQL rechaza cualquier escritura) con un límite de tiempo por
   * SELECT (`max_execution_time`) y sin ONLY_FULL_GROUP_BY, y la deshace al
   * final. Para SQL armado con datos guardados (consultas dinámicas): aunque una
   * validación fallara, no puede modificar la base.
   */
  async soloLectura<T>(
    trabajo: (consulta: {
      filas: (sql: string) => Promise<Array<Record<string, unknown>>>;
      columnas: (sql: string) => Promise<string[]>;
      filasYColumnas: (
        sql: string,
      ) => Promise<{ filas: Array<Record<string, unknown>>; columnas: string[] }>;
    }) => Promise<T>,
    limiteMs = 15_000,
  ): Promise<T> {
    const conexion = await this.pool.getConnection();
    try {
      await conexion.query(
        `SET SESSION max_execution_time = ${Math.max(1, Math.trunc(limiteMs))}, ` +
          `SESSION sql_mode = REPLACE(@@SESSION.sql_mode, 'ONLY_FULL_GROUP_BY', '')`,
      );
      await conexion.query('START TRANSACTION READ ONLY');
      try {
        return await trabajo({
          filas: async (sql) => {
            const [filas] = await conexion.query({ sql, typeCast: typeCastComoPdo });
            return filas as Array<Record<string, unknown>>;
          },
          columnas: async (sql) => {
            const [, campos] = await conexion.query({ sql, typeCast: typeCastComoPdo });
            return (campos ?? []).map((c) => c.name);
          },
          filasYColumnas: async (sql) => {
            const [filas, campos] = await conexion.query({ sql, typeCast: typeCastComoPdo });
            return {
              filas: filas as Array<Record<string, unknown>>,
              columnas: (campos ?? []).map((c) => c.name),
            };
          },
        });
      } finally {
        await conexion.query('ROLLBACK');
      }
    } finally {
      // La conexión vuelve al pool: se restauran los valores de la sesión.
      try {
        await conexion.query(
          'SET SESSION max_execution_time = DEFAULT, SESSION sql_mode = @@GLOBAL.sql_mode',
        );
        conexion.release();
      } catch {
        conexion.destroy();
      }
    }
  }

  /**
   * `CALL procedimiento(?, …)` y la primera fila de su ÚLTIMO resultado no
   * vacío (como `ejecutarProcedimientoUltimoResultado` de apipos), con:
   *
   * - una conexión propia en READ COMMITTED (ADR 0004 regla 7): el
   *   procedimiento abre sus transacciones con el aislamiento de la sesión;
   * - un candado con nombre (GET_LOCK) tomado antes del CALL y liberado
   *   después, en la misma conexión. El procedimiento hace sus propios COMMIT.
   *   El nombre va como SHA-256 de base:nombre (MySQL admite hasta 64 caracteres).
   *
   * Los `boolean` se envían como 1/0, igual que apipos.
   */
  async llamarProcedimientoConBloqueo(
    procedimiento: string,
    valores: unknown[],
    candado: string,
    esperaSegundos = 15,
    /**
     * 'ultimo' (por defecto): la primera fila del último resultado no vacío.
     * 'primero': la primera fila del PRIMER resultado (como `DB::select()` de
     * apipos, `ejecutarProcedimientoConResultado`), o {} si no trae filas.
     */
    cual: 'primero' | 'ultimo' = 'ultimo',
  ): Promise<Record<string, unknown>> {
    if (!/^[a-z0-9_]+$/i.test(procedimiento)) {
      throw new Error(`Nombre de procedimiento inválido: ${procedimiento}`);
    }
    const conexion = await this.pool.getConnection();
    try {
      await conexion.query("SET SESSION transaction_isolation = 'READ-COMMITTED'");
      const [candados] = await conexion.query(
        "SELECT GET_LOCK(SHA2(CONCAT(DATABASE(), ':', ?), 256), ?) AS ok",
        [candado, esperaSegundos],
      );
      // GET_LOCK devuelve un BIGINT: según la conversión de tipos llega como número o texto.
      if (Number((candados as Array<{ ok: number | string | null }>)[0]?.ok) !== 1) {
        throw new ServiceUnavailableException('Operación en curso, intente de nuevo.');
      }
      try {
        const marcadores = valores.map(() => '?').join(', ');
        const [resultados] = await conexion.query({
          sql: `CALL ${procedimiento}(${marcadores})`,
          values: valores.map((v) => (typeof v === 'boolean' ? Number(v) : v)),
          typeCast: typeCastComoPdo,
        });
        if (cual === 'primero') {
          const primero = (resultados as unknown[])[0];
          return Array.isArray(primero) && primero.length > 0
            ? (primero[0] as Record<string, unknown>)
            : {};
        }
        let ultima: Record<string, unknown> = {};
        for (const conjunto of resultados as unknown[]) {
          if (Array.isArray(conjunto) && conjunto.length > 0) {
            ultima = conjunto[0] as Record<string, unknown>;
          }
        }
        return ultima;
      } finally {
        await conexion.query("SELECT RELEASE_LOCK(SHA2(CONCAT(DATABASE(), ':', ?), 256))", [
          candado,
        ]);
      }
    } finally {
      conexion.release();
    }
  }
}
