import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

/** Un indicador (KPI) de un listado. */
export interface Indicador {
  titulo: string;
  /** Ya con formato (moneda, cantidad). */
  valor: string;
  /** Línea pequeña bajo el valor (cuántos documentos, de qué…). */
  detalle?: string;
  icono: string;
  /** Color del acento: alerta (rojo), aviso (ámbar), éxito (verde), info (azul) o el principal. */
  tono?: 'alerta' | 'aviso' | 'exito' | 'info' | 'principal';
}

/**
 * Fila de indicadores (KPI) encima de un listado, calculados en el servidor con los mismos filtros
 * de la grilla. Se encienden o apagan por listado en Administración › Apariencia.
 */
@Component({
  selector: 'erp-indicadores-listado',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (k of indicadores(); track k.titulo) {
      <section class="kpi" [attr.data-tono]="k.tono ?? 'principal'" [attr.aria-busy]="cargando()">
        <mat-icon aria-hidden="true">{{ k.icono }}</mat-icon>
        <div class="texto">
          <span class="titulo">{{ k.titulo }}</span>
          <strong class="valor moneda">{{ k.valor }}</strong>
          @if (k.detalle) {
            <span class="detalle">{{ k.detalle }}</span>
          }
        </div>
      </section>
    }
    @if (error()) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ error() }}</p>
    }
  `,
  styles: `
    :host {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr));
      gap: 0.5rem;
    }
    .kpi {
      --acento: var(--mat-sys-primary);
      container-type: inline-size;
      display: flex;
      gap: 0.75rem;
      align-items: flex-start;
      padding: 0.6rem 0.8rem;
      background: var(--mat-sys-surface);
      border: 1px solid var(--mat-sys-outline-variant);
      border-top: 3px solid var(--acento);
      min-width: 0;
    }
    .kpi[data-tono='alerta'] {
      --acento: var(--erp-negativo, #dc2626);
    }
    .kpi[data-tono='aviso'] {
      --acento: var(--erp-margen-bajo, #b45309);
    }
    .kpi[data-tono='exito'] {
      --acento: var(--erp-exito, #1b7f3b);
    }
    .kpi[data-tono='info'] {
      --acento: var(--erp-info, #1565c0);
    }
    .kpi[aria-busy='true'] {
      opacity: 0.6;
    }
    .kpi > mat-icon {
      color: var(--acento);
      flex: none;
    }
    .texto {
      display: flex;
      flex-direction: column;
      gap: 0.1rem;
      min-width: 0;
      flex: 1;
    }
    .titulo {
      font: var(--mat-sys-label-medium);
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .valor {
      font: var(--mat-sys-title-large);
      font-weight: 700;
      /* Montos largos: se achica con el ancho de la tarjeta en vez de cortarse con "…". */
      font-size: clamp(0.95rem, 7.2cqi, var(--mat-sys-title-large-size, 1.375rem));
      white-space: nowrap;
      text-align: left;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .detalle {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .error {
      grid-column: 1 / -1;
      display: flex;
      gap: 0.4rem;
      align-items: center;
      margin: 0;
      color: var(--mat-sys-error);
    }
  `,
})
export class IndicadoresListado {
  readonly indicadores = input.required<readonly Indicador[]>();
  readonly cargando = input(false);
  readonly error = input<string | null>(null);
}
