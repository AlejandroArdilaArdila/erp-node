import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { FichaTerceroPestanas } from './ficha-tercero-pestanas';

/**
 * Ficha de tercero sola, sin menú (/v/terceros/:id): la que abre "Abrir en una ventana nueva" del
 * panel lateral. Exige sesión y el permiso de ver terceros, igual que el listado.
 */
@Component({
  selector: 'erp-ventana-tercero',
  imports: [MatIconModule, FichaTerceroPestanas],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header>
      <mat-icon>badge</mat-icon>
      <span>Tercero</span>
    </header>
    <main>
      @if (idNumero(); as n) {
        <erp-ficha-tercero-pestanas [id]="n" (eliminado)="cerrarVentana()" />
      } @else {
        <p>Tercero no válido.</p>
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
export class VentanaTercero {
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
