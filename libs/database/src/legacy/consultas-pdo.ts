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
