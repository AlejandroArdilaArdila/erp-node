import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { FichaCategoriaPestanas } from './ficha-categoria-pestanas';

/**
 * Ficha de categoría sola, sin menú (/v/categorias/:id): la que abre "Abrir en una ventana nueva"
 * del panel lateral. Exige sesión y el permiso de ver categorías.
 */
@Component({
  selector: 'erp-ventana-categoria',
  imports: [MatIconModule, FichaCategoriaPestanas],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header>
      <mat-icon>category</mat-icon>
      <span>Categoría</span>
    </header>
    <main>
      @if (idNumero(); as n) {
        <erp-ficha-categoria-pestanas [id]="n" (eliminado)="cerrarVentana()" />
      } @else {
        <p>Categoría no válida.</p>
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
export class VentanaCategoria {
  /** :id de la ruta (withComponentInputBinding). */
  readonly id = input.required<string>();
  protected readonly idNumero = computed(() => {
    const n = Number(this.id());
    return Number.isInteger(n) && n > 0 ? n : null;
  });

  protected cerrarVentana(): void {
    window.close();
  }
}
