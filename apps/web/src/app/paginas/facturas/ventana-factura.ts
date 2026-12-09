import { ChangeDetectionStrategy, Component, computed, input, signal, viewChild } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { PestanasTitulo } from '../../nucleo/pestanas-titulo';
import { FichaFacturaComponente } from './ficha-factura';

/**
 * Ficha de factura sola, sin menú (/v/facturas/:id): la que abre "Abrir en una ventana nueva" del
 * panel lateral. Exige sesión y el permiso de ver facturas.
 */
@Component({
  selector: 'erp-ventana-factura',
  imports: [MatIconModule, FichaFacturaComponente, PestanasTitulo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header>
      <mat-icon>receipt</mat-icon>
      <span>Factura de venta</span>
      @if (ficha(); as fi) {
        @if (fi.pestanasTitulo().length > 0) {
          <erp-pestanas-titulo
            class="pestanas"
            [titulo]="nombre()"
            [pestanas]="fi.pestanasTitulo()"
            [activa]="fi.pestanaActiva()"
            (elegir)="fi.elegirPestana($event)"
            (cerrarPestana)="fi.cerrarPestana($event)"
          />
        }
      }
    </header>
    <main>
      @if (idNumero(); as n) {
        <erp-ficha-factura [id]="n" (cargada)="nombre.set($event)" />
      } @else {
        <p>Factura no válida.</p>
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
    .pestanas {
      margin-left: 1rem;
      color: var(--mat-sys-on-surface);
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
export class VentanaFactura {
  /** «ref · cliente» de la factura cargada (pestaña principal cuando hay nota crédito). */
  protected readonly nombre = signal('Factura');
  protected readonly ficha = viewChild(FichaFacturaComponente);
  /** :id de la ruta (withComponentInputBinding). */
  readonly id = input.required<string>();
  protected readonly idNumero = computed(() => {
    const n = Number(this.id());
    return Number.isInteger(n) && n > 0 ? n : null;
  });
}
