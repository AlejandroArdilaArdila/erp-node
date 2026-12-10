import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/mysql2';
import type { Pool } from 'mysql2/promise';
import { LEGACY_DB, LEGACY_DB_POOL, type LegacyDb, type LegacyTx } from '../legacy/legacy-db.js';
import * as esquemaLegado from '../legacy/schema/index.js';
import { conReintentoPorBloqueo } from './transaccion.js';

/**
 * Única forma aprobada de abrir una transacción sobre la base legado.
 *
 *   await this.transacciones.ejecutar(async (tx) => {
 *     await tx.update(...)...
 *   });
 *
 * - Nivel de aislamiento READ COMMITTED (menos gap locks que el
 *   REPEATABLE READ por defecto de InnoDB).
 * - Reintenta automáticamente ante deadlock / lock wait timeout.
 * - Reglas: transacción corta, sin llamadas externas adentro, bloquear filas
 *   ordenadas por id. Ver docs/adr/0004-concurrencia.md.
 */
@Injectable()
export class TransaccionesLegado {
  private readonly logger = new Logger(TransaccionesLegado.name);

  constructor(
    @Inject(LEGACY_DB) private readonly db: LegacyDb,
    @Inject(LEGACY_DB_POOL) private readonly pool: Pool,
  ) {}

  ejecutar<T>(trabajo: (tx: LegacyTx) => Promise<T>): Promise<T> {
    return this.transaccion(this.db, trabajo);
  }

  /**
   * Transacción serializada por un candado con nombre de MySQL (GET_LOCK), para
   * "comprobar que no existe y crear" cuando todavía no hay una fila que
   * bloquear (p. ej. la apertura de caja de un usuario o su sesión del POS).
   *
   * El candado se toma ANTES de abrir la transacción y se libera DESPUÉS del
   * commit, en la misma conexión: quien espere el candado ya ve lo que
   * confirmó el anterior. (Liberarlo dentro de la transacción deja una ventana
   * en la que el siguiente no ve la fila recién insertada.)
   *
   * El nombre se prefija con la base de datos porque los candados con nombre
   * son globales del servidor MySQL, y se envía como SHA-256 (MySQL admite
   * hasta 64 caracteres). Si no se obtiene en `esperaSegundos`:
   * 503 "Operación en curso, intente de nuevo.".
   */
  async ejecutarConBloqueo<T>(
    nombre: string,
    trabajo: (tx: LegacyTx) => Promise<T>,
    esperaSegundos = 5,
  ): Promise<T> {
    return this.conBloqueo(nombre, (db) => this.transaccion(db, trabajo), esperaSegundos);
  }

  /**
   * Como `ejecutarConBloqueo`, pero con varios candados en la misma conexión, tomados EN EL ORDEN
   * DADO (y liberados al revés) antes de abrir la transacción. Quien combine procesos que usan
   * candados propios (p. ej. el orquestador de pagos de nómina: egresos y notas contables) debe
   * pedirlos siempre en el mismo orden documentado para no bloquearse con otro proceso. Si alguno
   * no se obtiene a tiempo: 503 y se liberan los que ya tenía.
   */
  async ejecutarConBloqueos<T>(
    nombres: readonly string[],
    trabajo: (tx: LegacyTx) => Promise<T>,
    esperaSegundos = 5,
  ): Promise<T> {
    return this.conBloqueos(nombres, (db) => this.transaccion(db, trabajo), esperaSegundos);
  }

  /**
   * Igual que `ejecutarConBloqueo`, pero SIN abrir una transacción: para llamar
   * procedimientos almacenados que manejan la suya (un START TRANSACTION
   * dentro de otra transacción confirmaría la de afuera). `trabajo` recibe la
   * conexión que tiene el candado, en autocommit.
   */
  async conBloqueo<T>(
    nombre: string,
    trabajo: (db: LegacyDb) => Promise<T>,
    esperaSegundos = 5,
  ): Promise<T> {
    return this.conBloqueos([nombre], trabajo, esperaSegundos);
  }

  private async conBloqueos<T>(
    nombres: readonly string[],
    trabajo: (db: LegacyDb) => Promise<T>,
    esperaSegundos: number,
  ): Promise<T> {
    const conexion = await this.pool.getConnection();
    try {
      const db = drizzle({
        client: conexion,
        schema: esquemaLegado,
        mode: 'default',
      }) as unknown as LegacyDb;
      // MySQL admite nombres de hasta 64 caracteres: se usa el SHA-256 (64 hex) de base:nombre.
      const clave = (nombre: string) => sql`SHA2(CONCAT(DATABASE(), ':', ${nombre}), 256)`;
      const tomados: string[] = [];
      try {
        for (const nombre of nombres) {
          const [filas] = await db.execute<{ ok: number | string | null }>(
            sql`SELECT GET_LOCK(${clave(nombre)}, ${esperaSegundos}) AS ok`,
          );
          // GET_LOCK devuelve un BIGINT: con bigNumberStrings llega como texto ("1").
          if (Number((filas as unknown as Array<{ ok: number | string | null }>)[0]?.ok) !== 1) {
            throw new ServiceUnavailableException('Operación en curso, intente de nuevo.');
          }
          tomados.push(nombre);
        }
        return await trabajo(db);
      } finally {
        for (const nombre of tomados.reverse()) {
          await db.execute(sql`SELECT RELEASE_LOCK(${clave(nombre)})`);
        }
      }
    } finally {
      conexion.release();
    }
  }

  private transaccion<T>(db: LegacyDb, trabajo: (tx: LegacyTx) => Promise<T>): Promise<T> {
    return conReintentoPorBloqueo(
      () => db.transaction(trabajo, { isolationLevel: 'read committed' }),
      {
        alReintentar: ({ intento, motivo }) =>
          this.logger.warn(`Transacción reintentada (intento ${intento}) por ${motivo}`),
      },
    );
  }
}
