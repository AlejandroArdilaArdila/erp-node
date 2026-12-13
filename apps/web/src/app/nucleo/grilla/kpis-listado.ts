import { computed, DestroyRef, effect, inject, type Signal, untracked } from '@angular/core';
import { AparienciaService } from '../apariencia/apariencia.service';
import type { ConsultaServidor } from './consulta-servidor';
import { ResumenListado } from './resumen-listado';
import type { VistaGrilla } from './vista-grilla';

export interface KpisListado<R> {
  /** El administrador no los apagó (Administración › Apariencia): hay botón Indicadores. */
  permitidos: Signal<boolean>;
  /** Permitidos y el usuario quiere verlos (botón Indicadores, guardado en su vista). */
  activos: Signal<boolean>;
  /** El resumen del servidor (datos, cargando, error). */
  resumen: ResumenListado<R>;
}

/**
 * Lo común de los indicadores (KPI) de un listado: si se ofrecen y si el usuario los quiere ver, y
 * pedir el resumen al servidor cada vez que la grilla recarga (filtros, guardados…), con la misma
 * consulta. Se llama en un inicializador de campo del componente (contexto de inyección):
 *
 *   protected readonly kpis = kpisListado({
 *     clave: 'pedidos', vista: this.vista, datos: () => this.c.datos(),
 *     consulta: () => this.c.consultaActual(), pedir: (q) => this.api.resumen(q),
 *   });
 *
 * Plantilla: `@if (kpis.activos()) { <erp-indicadores-listado …> }` y
 * `<erp-barra-grilla [indicadores]="kpis.permitidos()" …>`.
 */
export function kpisListado<R>(opciones: {
  clave: string;
  vista: () => VistaGrilla | undefined;
  /** Lo que cambia cuando la grilla recarga (normalmente `c.datos()`). */
  datos: () => unknown;
  consulta: () => ConsultaServidor;
  pedir: (c: ConsultaServidor) => Promise<R>;
}): KpisListado<R> {
  const apariencia = inject(AparienciaService);
  const permitidos = computed(() => apariencia.kpiActivo(opciones.clave));
  const activos = computed(() => permitidos() && (opciones.vista()?.indicadores() ?? true));
  const resumen = new ResumenListado<R>(opciones.pedir);
  effect(() => {
    opciones.datos();
    if (!activos()) return;
    untracked(() => resumen.pedirPronto(opciones.consulta()));
  });
  inject(DestroyRef).onDestroy(() => resumen.detener());
  return { permitidos, activos, resumen };
}
