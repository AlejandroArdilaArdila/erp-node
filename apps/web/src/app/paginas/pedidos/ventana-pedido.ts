import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { FichaPedido } from './ficha-pedido';

/**
 * Ficha de un pedido de venta sola, sin menú (/v/pedidos/:id): la abre el doble clic o Ctrl+Enter
 * en el listado. Exige sesión y el permiso «Leer pedidos de clientes».
 */
@Component({
  selector: 'erp-ventana-pedido',
  imports: [MatIconModule, FichaPedido],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header>
      <mat-icon>inbox</mat-icon>
      <span>Pedido{{ referencia() ? ' ' + referencia() : '' }}</span>
    </header>
    <main>
      @if (idNumero(); as n) {
        <erp-ficha-pedido [id]="n" (cargada)="referencia.set($event.ref)" />
      } @else {
        <p>Pedido no válido.</p>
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
export class VentanaPedido {
  /** :id de la ruta (withComponentInputBinding). */
  readonly id = input.required<string>();
  protected readonly referencia = signal<string | null>(null);
  protected readonly idNumero = computed(() => {
    const n = Number(this.id());
    return Number.isInteger(n) && n > 0 ? n : null;
  });
}
