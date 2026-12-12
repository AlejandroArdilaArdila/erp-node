import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import type { FiltrosGrilla } from './filtros';
import {
  filtroSegmento,
  type OpcionRapida,
  opcionActiva,
  SEGMENTOS_FECHA,
  type SegmentoFecha,
  segmentoActivo,
} from './filtros-rapidos';

/**
 * Barra de filtros rápidos encima de un listado: opciones (Todas, Notas crédito, Pendientes de
 * pago…) y segmentos de fecha sobre `campoFecha`. Pone los filtros de las columnas en la grilla
 * (los mismos que la barra de filtros), así que la pantalla recarga como con cualquier filtro.
 *
 *   <erp-barra-filtros-rapidos [filtros]="c.filtros" [opciones]="rapidas" campoFecha="fecha" />
 */
@Component({
  selector: 'erp-barra-filtros-rapidos',
  imports: [MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="grupo" role="group" aria-label="Filtros rápidos">
      @for (o of opciones(); track o.etiqueta) {
        <button
          type="button"
          class="opcion"
          [class.activa]="activa() === o"
          [attr.aria-pressed]="activa() === o"
          (click)="elegir(o)"
        >
          {{ o.etiqueta }}
        </button>
      }
    </div>
    @if (campoFecha()) {
      <div class="grupo fechas" role="group" aria-label="Fechas">
        <mat-icon aria-hidden="true">date_range</mat-icon>
        @for (s of segmentos; track s.id) {
          <button
            type="button"
            class="opcion"
            [class.activa]="segmento() === s.id"
            [attr.aria-pressed]="segmento() === s.id"
            (click)="elegirFecha(s.id)"
          >
            {{ s.etiqueta }}
          </button>
        }
        @if (segmento() === null) {
          <span class="propio" matTooltip="Rango puesto en el filtro de la columna">Rango propio</span>
        }
      </div>
    }
  `,
  styles: `
    /* Controles segmentados compactos: botones pegados, una sola fila cuando cabe. */
    :host {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.35rem 1rem;
    }
    .grupo {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
    }
    .fechas mat-icon {
      color: var(--mat-sys-on-surface-variant);
      font-size: 1.1rem;
      width: 1.1rem;
      height: 1.1rem;
      margin-right: 0.3rem;
    }
    .opcion {
      padding: 0.15rem 0.5rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface);
      color: var(--mat-sys-on-surface-variant);
      font: var(--mat-sys-label-medium);
      line-height: 1.5rem;
      white-space: nowrap;
      cursor: pointer;
    }
    .opcion + .opcion {
      margin-left: -1px;
    }
    .opcion:hover {
      background: var(--mat-sys-surface-container-high);
      color: var(--mat-sys-on-surface);
    }
    .opcion:focus-visible {
      position: relative;
      z-index: 2;
      outline: 2px solid var(--mat-sys-primary);
      outline-offset: 1px;
    }
    .opcion.activa {
      position: relative;
      z-index: 1;
      background: var(--mat-sys-secondary-container);
      border-color: var(--mat-sys-primary);
      color: var(--mat-sys-on-secondary-container);
      /* Negrita simulada: font-weight cambiaría el ancho y la barra saltaría de línea. */
      text-shadow: 0.4px 0 0 currentColor;
    }
    .propio {
      margin-left: 0.5rem;
      font-size: 0.8rem;
      font-style: italic;
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class BarraFiltrosRapidos {
  readonly filtros = input.required<FiltrosGrilla>();
  readonly opciones = input<readonly OpcionRapida[]>([]);
  /** Columna de fecha de los segmentos; vacía = sin segmentos. */
  readonly campoFecha = input('');

  protected readonly segmentos = SEGMENTOS_FECHA;
  protected readonly activa = computed(() =>
    opcionActiva(this.opciones(), this.filtros().filtros()),
  );
  protected readonly segmento = computed(() =>
    segmentoActivo(this.filtros().filtros().get(this.campoFecha()), new Date()),
  );

  protected elegir(o: OpcionRapida): void {
    for (const [campo, f] of Object.entries(o.filtros)) this.filtros().poner(campo, f);
  }

  protected elegirFecha(s: SegmentoFecha): void {
    this.filtros().poner(this.campoFecha(), filtroSegmento(s, new Date()));
  }
}
