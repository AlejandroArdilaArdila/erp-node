import { Injectable } from '@nestjs/common';
import { ConsultasPdoLegado, PREFIJO_LEGADO as P } from '@erp/database';

type Fila = Record<string, unknown>;

/** llx_informes_cd_consulta (consultas dinámicas del módulo informes) y el catálogo de la base. */
@Injectable()
export class ConsultasDinamicasRepositorio {
  private readonly identificadores = new Map<string, boolean>();

  constructor(private readonly consultas: ConsultasPdoLegado) {}

  todas(): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT rowid, nombre, descripcion, payload FROM ${P}informes_cd_consulta ORDER BY tms DESC, rowid ASC`,
    );
  }

  async una(rowid: number): Promise<Fila | null> {
    const [f] = await this.consultas.filas(
      `SELECT rowid, nombre, descripcion, payload FROM ${P}informes_cd_consulta WHERE rowid = ? LIMIT 1`,
      [rowid],
    );
    return f ?? null;
  }

  /** La tabla (y la columna) existen en la base actual (information_schema), con caché por proceso. */
  async existe(tabla: string, columna: string | null): Promise<boolean> {
    const clave = `${tabla}.${columna ?? ''}`;
    let valor = this.identificadores.get(clave);
    if (valor === undefined) {
      const filas =
        columna === null
          ? await this.consultas.filas(
              'SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
              [tabla],
            )
          : await this.consultas.filas(
              'SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
              [tabla, columna],
            );
      valor = filas.length > 0;
      if (this.identificadores.size > 5000) this.identificadores.clear();
      this.identificadores.set(clave, valor);
    }
    return valor;
  }

  /** Corre `trabajo` en una sesión de solo lectura (ver ConsultasPdoLegado.soloLectura). */
  soloLectura<T>(
    trabajo: Parameters<ConsultasPdoLegado['soloLectura']>[0] extends (
      c: infer C,
    ) => Promise<unknown>
      ? (c: C) => Promise<T>
      : never,
  ): Promise<T> {
    return this.consultas.soloLectura(trabajo);
  }
}
