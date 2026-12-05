import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { DetalleTomaComponente } from './detalle-toma';
import { DetalleTrasladoComponente } from './detalle-traslado';
import { FichaBodegaComponente } from './ficha-bodega';

export type TipoVentanaStock = 'bodega' | 'toma' | 'traslado';
const TITULOS: Record<TipoVentanaStock, { titulo: string; icono: string }> = {
  bodega: { titulo: 'Bodega', icono: 'warehouse' },
  toma: { titulo: 'Toma física', icono: 'fact_check' },
  traslado: { titulo: 'Traslado interno', icono: 'swap_horiz' },
};

/**
 * Bodega, toma física o traslado solo, sin menú (/v/bodegas/:id, /v/tomas/:id, /v/traslados/:id):
 * lo que abre el doble clic en las grillas de stock y "Abrir en una ventana nueva" del panel.
 */
@Component({
  selector: 'erp-ventana-stock',
  imports: [MatIconModule, DetalleTomaComponente, DetalleTrasladoComponente, FichaBodegaComponente],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header>
      <mat-icon>{{ cabecera().icono }}</mat-icon>
      <span>{{ cabecera().titulo }}</span>
    </header>
    <main>
      @if (idNumero(); as n) {
        @switch (tipo()) {
          @case ('bodega') {
            <erp-ficha-bodega [id]="n" />
          }
          @case ('toma') {
            <erp-detalle-toma [id]="n" />
          }
          @case ('traslado') {
            <erp-detalle-traslado [id]="n" />
          }
        }
      } @else {
        <p>Elemento no válido.</p>
      }
    </main>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      height: 100dvh;
      background: var(--mat-sys-surface);
    }
    header {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1.5rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      color: var(--mat-sys-primary);
      font: var(--mat-sys-title-medium);
    }
    /* Alto fijo: las fichas con pestañas dejan el resumen arriba y desplazan solo la pestaña. */
    main {
      flex: 1;
      min-height: 0;
      overflow: auto;
      padding: 1.5rem;
    }
  `,
})
export class VentanaStock {
  /** :id de la ruta y `tipo` de sus datos (withComponentInputBinding). */
  readonly id = input.required<string>();
  readonly tipo = input.required<TipoVentanaStock>();
  protected readonly cabecera = computed(() => TITULOS[this.tipo()]);
  protected readonly idNumero = computed(() => {
    const n = Number(this.id());
    return Number.isInteger(n) && n > 0 ? n : null;
  });
}
