import { Injectable } from '@nestjs/common';
import { ConsultasPdoLegado, PREFIJO_LEGADO as P } from '@erp/database';

export interface TipoReporteIa {
  id: number;
  nombre: string;
  descripcion: string;
  icono: string;
  color: string;
  reglas: string;
  porDefecto: boolean;
  idAutor: number;
}

export interface ReporteGuardado {
  id: number;
  idConsulta: number | null;
  titulo: string;
  tipoNombre: string;
  fecha: string;
  idAutor: number;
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
 * «Reporte IA» del generador: los tipos de análisis (llx_informes_dashboard_reporte_tipo, los
 * mismos del Dashboard de Dolibarr) y el historial de reportes (llx_informes_cd_reporte_pdf).
 */
@Injectable()
export class ReporteIaRepositorio {
  constructor(private readonly consultas: ConsultasPdoLegado) {}

  async tipos(): Promise<TipoReporteIa[]> {
    const filas = await this.consultas.filas(
      `SELECT rowid, nombre, descripcion, icono, color, prompt_rules, es_default, fk_user_creat
         FROM ${P}informes_dashboard_reporte_tipo ORDER BY es_default DESC, rowid ASC`,
    );
    return filas.map((f) => ({
      id: entero(f.rowid),
      nombre: cadena(f.nombre),
      descripcion: cadena(f.descripcion),
      icono: cadena(f.icono),
      color: cadena(f.color) || '#16a34a',
      reglas: cadena(f.prompt_rules),
      porDefecto: entero(f.es_default) === 1,
      idAutor: entero(f.fk_user_creat),
    }));
  }

  async tipo(id: number): Promise<TipoReporteIa | null> {
    return (await this.tipos()).find((t) => t.id === id) ?? null;
  }

  async guardarTipo(
    id: number | null,
    d: { nombre: string; descripcion: string; reglas: string },
    idAutor: number,
  ): Promise<number> {
    if (id) {
      await this.ejecutar(
        `UPDATE ${P}informes_dashboard_reporte_tipo
            SET nombre = ?, descripcion = ?, prompt_rules = ? WHERE rowid = ?`,
        [d.nombre, d.descripcion, d.reglas, id],
      );
      return id;
    }
    const r = await this.ejecutar(
      `INSERT INTO ${P}informes_dashboard_reporte_tipo
         (nombre, descripcion, icono, color, prompt_rules, es_default, fk_user_creat)
       VALUES (?, ?, 'fa-brain', '#16a34a', ?, 0, ?)`,
      [d.nombre, d.descripcion, d.reglas, idAutor],
    );
    return r.insertId;
  }

  async eliminarTipo(id: number): Promise<void> {
    await this.ejecutar(
      `DELETE FROM ${P}informes_dashboard_reporte_tipo WHERE rowid = ? AND es_default = 0`,
      [id],
    );
  }

  /** Los últimos 30 de una consulta guardada, o los del usuario (sin consulta). */
  async historial(idConsulta: number | null, idAutor: number): Promise<ReporteGuardado[]> {
    const filas = await this.consultas.filas(
      `SELECT rowid, fk_consulta, titulo, tipo_nombre, fk_user_creat,
              DATE_FORMAT(date_creation, '%Y-%m-%d %H:%i:%s') AS fecha
         FROM ${P}informes_cd_reporte_pdf
        WHERE ${idConsulta ? 'fk_consulta = ?' : 'fk_user_creat = ?'}
        ORDER BY date_creation DESC, rowid DESC LIMIT 30`,
      [idConsulta ?? idAutor],
    );
    return filas.map((f) => this.guardado(f));
  }

  async reporte(id: number): Promise<(ReporteGuardado & { analisis: string }) | null> {
    const [f] = await this.consultas.filas(
      `SELECT rowid, fk_consulta, titulo, tipo_nombre, fk_user_creat, analisis_json,
              DATE_FORMAT(date_creation, '%Y-%m-%d %H:%i:%s') AS fecha
         FROM ${P}informes_cd_reporte_pdf WHERE rowid = ?`,
      [id],
    );
    return f ? { ...this.guardado(f), analisis: cadena(f.analisis_json) } : null;
  }

  async guardar(d: {
    idConsulta: number | null;
    titulo: string;
    tipoNombre: string;
    analisis: string;
    idAutor: number;
  }): Promise<number> {
    const r = await this.ejecutar(
      `INSERT INTO ${P}informes_cd_reporte_pdf
         (fk_consulta, titulo, tipo_nombre, analisis_json, fk_user_creat)
       VALUES (?, ?, ?, ?, ?)`,
      [d.idConsulta, d.titulo, d.tipoNombre, d.analisis, d.idAutor],
    );
    return r.insertId;
  }

  async eliminar(id: number): Promise<void> {
    await this.ejecutar(`DELETE FROM ${P}informes_cd_reporte_pdf WHERE rowid = ?`, [id]);
  }

  private guardado(f: Record<string, unknown>): ReporteGuardado {
    const consulta = entero(f.fk_consulta);
    return {
      id: entero(f.rowid),
      idConsulta: consulta > 0 ? consulta : null,
      titulo: cadena(f.titulo),
      tipoNombre: cadena(f.tipo_nombre),
      fecha: cadena(f.fecha),
      idAutor: entero(f.fk_user_creat),
    };
  }

  private ejecutar(
    sql: string,
    valores: unknown[] = [],
  ): Promise<{ insertId: number; filasAfectadas: number }> {
    return this.consultas.sesion((s) => s.ejecutar(sql, valores));
  }
}
