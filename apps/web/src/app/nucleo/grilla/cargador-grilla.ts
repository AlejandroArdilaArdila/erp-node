import { signal } from '@angular/core';
import type { GridComponent } from '@syncfusion/ej2-angular-grids';
import { aConsultaServidor, type ConsultaServidor, type EstadoPagina } from './consulta-servidor';
import { FiltrosGrilla } from './filtros';
import type { VistaGrilla } from './vista-grilla';
import { mensajeDeError } from '../sesion.service';

/**
 * Lo común de una grilla con datos del servidor (enlace personalizado de Syncfusion): pide solo la
 * página, el orden y los filtros actuales; pinta solo la última respuesta (las anteriores pueden
 * llegar después) y exporta todas las filas filtradas por páginas de 500.
 */
export class CargadorGrilla<F, G> {
  readonly datos = signal<{ result: G[]; count: number }>({ result: [], count: 0 });
  readonly cargando = signal(false);
  readonly exportando = signal(false);
  readonly error = signal<string | null>(null);
  readonly filtros = new FiltrosGrilla();
  ultimoEstado: EstadoPagina = { skip: 0, take: 50 };
  private peticion = 0;

  constructor(
    private readonly pedir: (c: ConsultaServidor) => Promise<{ filas: F[]; total: number }>,
    private readonly aGrilla: (f: F) => G,
    private readonly ordenables: readonly string[],
  ) {}

  private consulta(estado: EstadoPagina): ConsultaServidor {
    return aConsultaServidor(estado, this.filtros.aApi(), this.ordenables);
  }

  async cargar(estado: EstadoPagina = this.ultimoEstado): Promise<void> {
    this.ultimoEstado = { skip: estado.skip, take: estado.take, sorted: estado.sorted };
    const numero = ++this.peticion;
    this.cargando.set(true);
    try {
      const r = await this.pedir(this.consulta(this.ultimoEstado));
      if (numero !== this.peticion) return;
      this.error.set(null);
      this.datos.set({ result: r.filas.map(this.aGrilla), count: r.total });
    } catch (e) {
      if (numero === this.peticion) this.error.set(mensajeDeError(e));
    } finally {
      if (numero === this.peticion) this.cargando.set(false);
    }
  }

  /** Los filtros y el orden actuales (sin página), p. ej. para recalcular todo en el servidor. */
  consultaActual(): ConsultaServidor {
    return this.consulta({ ...this.ultimoEstado, skip: 0, take: 500 });
  }

  /** Filtros cambiados: desde la primera página. */
  volverAPrimeraPagina(grilla: GridComponent | undefined): void {
    if (grilla && grilla.pageSettings.currentPage !== 1) grilla.goToPage(1);
    else void this.cargar({ ...this.ultimoEstado, skip: 0 });
  }

  async exportar(
    vista: VistaGrilla | undefined,
    formato: 'excel' | 'csv',
    nombre: string,
    aExportar: (f: F) => object,
  ): Promise<void> {
    if (!vista) return;
    this.exportando.set(true);
    this.error.set(null);
    try {
      const filas: F[] = [];
      for (let desde = 0; ; desde += 500) {
        const r = await this.pedir(this.consulta({ ...this.ultimoEstado, skip: desde, take: 500 }));
        filas.push(...r.filas);
        if (filas.length >= r.total || r.filas.length === 0 || filas.length >= 50_000) break;
      }
      await vista.exportar(formato, filas.map(aExportar), nombre);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.exportando.set(false);
    }
  }
}

export const aFecha = (t: string | null) => (t ? new Date(t.replace(' ', 'T')) : null);
export const aNumero = (t: string | null) => (t === null ? null : Number(t));
