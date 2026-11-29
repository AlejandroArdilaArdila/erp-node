import { Injectable } from '@nestjs/common';
import { ConsultasPdoLegado, PREFIJO_LEGADO as P } from '@erp/database';

export type Fila = Record<string, unknown>;

/** Configuración y cobros de Bold (llx_integrospos_bold_config / _transacciones). */
@Injectable()
export class BoldRepositorio {
  constructor(private readonly consultas: ConsultasPdoLegado) {}

  /** SUCURSALES = 1 (la entidad 1 gana sobre la 0). */
  async conSucursales(): Promise<boolean> {
    const [f] = await this.consultas.filas(
      `SELECT value FROM ${P}const WHERE name = 'SUCURSALES' AND entity IN (0, 1) ORDER BY entity DESC LIMIT 1`,
    );
    return Math.trunc(Number(f?.value ?? 0)) === 1;
  }

  async configuracion(idSucursal: number): Promise<Fila | null> {
    const [f] = await this.consultas.filas(
      `SELECT * FROM ${P}integrospos_bold_config WHERE entity = 1 AND fk_sucursal = ? ORDER BY rowid LIMIT 1`,
      [idSucursal],
    );
    return f ?? null;
  }

  todasLasConfiguraciones(): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT * FROM ${P}integrospos_bold_config WHERE entity = 1 ORDER BY rowid`,
    );
  }

  async transaccion(
    columna: 'referencia' | 'payment_link' | 'rowid',
    valor: unknown,
  ): Promise<Fila | null> {
    const [f] = await this.consultas.filas(
      `SELECT * FROM ${P}integrospos_bold_transacciones WHERE ${columna} = ? ORDER BY rowid LIMIT 1`,
      [valor],
    );
    return f ?? null;
  }

  async crearTransaccion(datos: Record<string, unknown>): Promise<void> {
    const columnas = Object.keys(datos);
    await this.consultas.filas(
      `INSERT INTO ${P}integrospos_bold_transacciones (${columnas.join(', ')})
       VALUES (${columnas.map(() => '?').join(', ')})`,
      Object.values(datos),
    );
  }

  async actualizarTransaccion(rowid: unknown, cambios: Record<string, unknown>): Promise<void> {
    const columnas = Object.keys(cambios);
    await this.consultas.filas(
      `UPDATE ${P}integrospos_bold_transacciones SET ${columnas.map((c) => `${c} = ?`).join(', ')} WHERE rowid = ?`,
      [...Object.values(cambios), rowid],
    );
  }

  /** INTEGROSPOS_WSS_API_KEY (la entidad 1 gana sobre la 0), tal como está guardada. */
  async claveReceptorWss(): Promise<string | null> {
    const [f] = await this.consultas.filas(
      `SELECT value FROM ${P}const WHERE name = 'INTEGROSPOS_WSS_API_KEY' AND entity IN (0, 1) ORDER BY entity DESC LIMIT 1`,
    );
    return typeof f?.value === 'string' ? f.value : null;
  }

  /** api_key del usuario tal como está guardada (para emitir el aviso WSS a su nombre). */
  async apiKeyDeUsuario(idUsuario: number): Promise<string | null> {
    const [f] = await this.consultas.filas(`SELECT api_key FROM ${P}user WHERE rowid = ? LIMIT 1`, [
      idUsuario,
    ]);
    return typeof f?.api_key === 'string' ? f.api_key : null;
  }
}
