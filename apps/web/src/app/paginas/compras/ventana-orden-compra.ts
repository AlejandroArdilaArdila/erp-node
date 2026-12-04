import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { FichaOrdenCompraComponente } from './ficha-orden-compra';

/**
 * Ficha de orden de compra sola, sin menú (/v/ordenes-compra/:id): la que abre "Abrir en una
 * ventana nueva" del panel lateral. Exige sesión y fournisseur.commande.lire.
 */
@Component({
  selector: 'erp-ventana-orden-compra',
  imports: [MatIconModule, FichaOrdenCompraComponente],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header>
      <mat-icon>shopping_bag</mat-icon>
      <span>Orden de compra</span>
    </header>
    <main>
      @if (idNumero(); as n) {
        <erp-ficha-orden-compra [id]="n" />
      } @else {
        <p>Orden no válida.</p>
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
    main {
      flex: 1;
      min-height: 0;
      overflow: auto;
      padding: 1.5rem;
    }
  `,
})
export class VentanaOrdenCompra {
  /** :id de la ruta (withComponentInputBinding). */
  readonly id = input.required<string>();
  protected readonly idNumero = computed(() => {
    const n = Number(this.id());
    return Number.isInteger(n) && n > 0 ? n : null;
  });
}
