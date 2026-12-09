import { signal } from '@angular/core';
import type { ConsultaServidor } from './consulta-servidor';
import { mensajeDeError } from '../sesion.service';

/**
 * Indicadores (KPI) de un listado con datos del servidor: los pide con la consulta actual de la
 * grilla (mismos filtros), espera un momento a que terminen los cambios seguidos y pinta solo la
 * última respuesta.
 */
export class ResumenListado<R> {
  readonly datos = signal<R | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  private peticion = 0;
  private espera: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly pedir: (c: ConsultaServidor) => Promise<R>) {}

  /** Pide el resumen dentro de un momento (si llega otro pedido antes, cuenta solo el último). */
  pedirPronto(consulta: ConsultaServidor, ms = 250): void {
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.cargar(consulta), ms);
  }

  async cargar(consulta: ConsultaServidor): Promise<void> {
    const numero = ++this.peticion;
    this.cargando.set(true);
    try {
      const r = await this.pedir(consulta);
      if (numero !== this.peticion) return;
      this.error.set(null);
      this.datos.set(r);
    } catch (e) {
      if (numero === this.peticion) this.error.set(`Indicadores: ${mensajeDeError(e)}`);
    } finally {
      if (numero === this.peticion) this.cargando.set(false);
    }
  }

  detener(): void {
    clearTimeout(this.espera);
    this.peticion++;
  }
}
