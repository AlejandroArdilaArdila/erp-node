import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { FichaPuestoTrabajo } from './ficha-puesto-trabajo';

/**
 * Ficha de puesto de trabajo sola, sin menú (/v/puestos-trabajo/:id): la que abre "Abrir en una
 * ventana nueva" del panel lateral y el enlace del puesto en las líneas de una lista de materiales.
 * Exige sesión y el permiso de ver puestos de trabajo.
 */
@Component({
  selector: 'erp-ventana-puesto-trabajo',
  imports: [MatIconModule, FichaPuestoTrabajo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header>
      <mat-icon>precision_manufacturing</mat-icon>
      <span>Puesto de trabajo</span>
    </header>
    <main>
      @if (idNumero(); as n) {
        <erp-ficha-puesto-trabajo [id]="n" (eliminado)="cerrarVentana()" />
      } @else {
        <p>Puesto de trabajo no válido.</p>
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
export class VentanaPuestoTrabajo {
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
