import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { Pool, TypeCast } from 'mysql2/promise';
import { LEGACY_DB_POOL } from './legacy-db.js';

/**
 * Tipos como los entrega PDO (PHP 8.1+) a Laravel, para endpoints que
 * devuelven filas crudas (p. ej. un modelo Eloquent serializado):
 *  - enteros y flotantes → number (BIGINT fuera de rango seguro → string)
 *  - DECIMAL, fechas, JSON, TEXT → string (PDO no interpreta JSON)
 */
/** Tipo de una columna de un resultado, como lo informa Dolibarr (columnas_tipo). */
export type TipoColumnaSql = 'int' | 'decimal' | 'date' | 'datetime' | 'time' | 'string';

/** Código de tipo de MySQL (FieldPacket.type) → TipoColumnaSql. */
export function tipoDeCampo(codigo: number | undefined): TipoColumnaSql {
  switch (codigo) {
    case 1: // TINY
    case 2: // SHORT
    case 3: // LONG
    case 8: // LONGLONG
    case 9: // INT24
    case 13: // YEAR
      return 'int';
    case 0: // DECIMAL
    case 4: // FLOAT
    case 5: // DOUBLE
    case 246: // NEWDECIMAL
      return 'decimal';
    case 10: // DATE
    case 14: // NEWDATE
      return 'date';
    case 7: // TIMESTAMP
    case 12: // DATETIME
      return 'datetime';
    case 11: // TIME
      return 'time';
    default:
      return 'string';
  }
}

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
/** Sesión de ConsultasPdoLegado.sesion (una conexión, transacción manual). */
export interface SesionLegado {
  filas(sql: string, valores?: unknown[]): Promise<Array<Record<string, unknown>>>;
  ejecutar(sql: string, valores?: unknown[]): Promise<{ insertId: number; filasAfectadas: number }>;
  /** CALL con `entradas` y `salidas` parámetros OUT; devuelve los OUT en orden. */
  llamar(procedimiento: string, entradas: unknown[], salidas?: number): Promise<unknown[]>;
  iniciar(): Promise<void>;
  confirmar(): Promise<void>;
  deshacer(): Promise<void>;
  bloquear(nombre: string, esperaSegundos?: number): Promise<void>;
  soltar(nombre: string): Promise<void>;
}

@Injectable()
export class ConsultasPdoLegado {
  private static readonly logger = new Logger('ConsultasPdoLegado');

  constructor(@Inject(LEGACY_DB_POOL) private readonly pool: Pool) {}

  async filas(sql: string, valores: unknown[] = []): Promise<Array<Record<string, unknown>>> {
    const [filas] = await this.pool.query({ sql, values: valores, typeCast: typeCastComoPdo });
    return filas as Array<Record<string, unknown>>;
  }

  /**
   * Una conexión propia en READ COMMITTED para orquestar procedimientos desde
   * TypeScript (venta POS): transacción manual, candados con nombre y CALL con
   * parámetros OUT. Al terminar se deshace lo que haya quedado abierto, se
   * sueltan los candados y se limpian las variables de usuario usadas.
   */
  async sesion<T>(trabajo: (s: SesionLegado) => Promise<T>): Promise<T> {
    const conexion = await this.pool.getConnection();
    const candados = new Set<string>();
    let sana = true;
    try {
      await conexion.query("SET SESSION transaction_isolation = 'READ-COMMITTED'");
      const sesion: SesionLegado = {
        filas: async (sql, valores = []) => {
          const [filas] = await conexion.query({ sql, values: valores, typeCast: typeCastComoPdo });
          return filas as Array<Record<string, unknown>>;
        },
        ejecutar: async (sql, valores = []) => {
          const [r] = await conexion.query({ sql, values: valores });
          const res = r as { insertId?: number; affectedRows?: number };
          return { insertId: res.insertId ?? 0, filasAfectadas: res.affectedRows ?? 0 };
        },
        llamar: async (procedimiento, entradas, salidas = 0) => {
          if (!/^[a-z0-9_]+$/i.test(procedimiento)) {
            throw new Error(`Nombre de procedimiento inválido: ${procedimiento}`);
          }
          const vars = Array.from({ length: salidas }, (_, i) => `@__erp_o${i}`);
          const lista = [...entradas.map(() => '?'), ...vars].join(', ');
          if (salidas > 0) await conexion.query(`SET ${vars.map((v) => `${v} = NULL`).join(', ')}`);
          await conexion.query({
            sql: `CALL ${procedimiento}(${lista})`,
            values: entradas.map((v) => (typeof v === 'boolean' ? Number(v) : v)),
          });
          if (salidas === 0) return [];
          const [filas] = await conexion.query({
            sql: `SELECT ${vars.map((v, i) => `${v} AS o${i}`).join(', ')}`,
            typeCast: typeCastComoPdo,
          });
          const fila = (filas as Array<Record<string, unknown>>)[0] ?? {};
          return vars.map((_, i) => fila[`o${i}`] ?? null);
        },
        iniciar: async () => {
          await conexion.query('START TRANSACTION');
        },
        confirmar: async () => {
          await conexion.query('COMMIT');
        },
        deshacer: async () => {
          await conexion.query('ROLLBACK');
        },
        bloquear: async (nombre, esperaSegundos = 15) => {
          const inicio = performance.now();
          const [r] = await conexion.query(
            "SELECT GET_LOCK(SHA2(CONCAT(DATABASE(), ':', ?), 256), ?) AS ok",
            [nombre, esperaSegundos],
          );
          if (Number((r as Array<{ ok: unknown }>)[0]?.ok) !== 1) {
            throw new ServiceUnavailableException('Operación en curso, intente de nuevo.');
          }
          // Diagnóstico de concurrencia: cuánto esperó cada candado (sin datos de la petición).
          const esperaMs = Math.round(performance.now() - inicio);
          if (esperaMs >= 20) {
            ConsultasPdoLegado.logger.debug(
              { candado: nombre.split(':')[0], esperaMs },
              'Espera por candado',
            );
          }
          candados.add(nombre);
        },
        soltar: async (nombre) => {
          if (!candados.delete(nombre)) return;
          await conexion.query("SELECT RELEASE_LOCK(SHA2(CONCAT(DATABASE(), ':', ?), 256))", [
            nombre,
          ]);
        },
      };
      return await trabajo(sesion);
    } catch (error) {
      try {
        await conexion.query('ROLLBACK');
      } catch {
        sana = false;
      }
      throw error;
    } finally {
      try {
        for (const nombre of candados) {
          await conexion.query("SELECT RELEASE_LOCK(SHA2(CONCAT(DATABASE(), ':', ?), 256))", [
            nombre,
          ]);
        }
      } catch {
        sana = false;
      }
      if (sana) conexion.release();
      else conexion.destroy();
    }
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
      filasYColumnas: (sql: string) => Promise<{
        filas: Array<Record<string, unknown>>;
        columnas: string[];
        /** Tipo de cada columna, paralelo a `columnas` (ver tipoDeCampo). */
        tipos: TipoColumnaSql[];
      }>;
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
              tipos: (campos ?? []).map((c) => tipoDeCampo(c.type)),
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
