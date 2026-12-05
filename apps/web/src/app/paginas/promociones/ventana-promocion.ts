import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { FichaPromocionComponente } from './ficha-promocion';

/**
 * Ficha de promoción sola, sin menú (/v/promociones/:id): la que abre "Abrir en una ventana nueva" del
 * panel lateral. Exige sesión y el permiso de ver promociones.
 */
@Component({
  selector: 'erp-ventana-promocion',
  imports: [MatIconModule, FichaPromocionComponente],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header>
      <mat-icon>local_offer</mat-icon>
      <span>Promoción</span>
    </header>
    <main>
      @if (idNumero(); as n) {
        <erp-ficha-promocion [id]="n" [conTitulo]="true" (duplicada)="abrir($event)" />
      } @else {
        <p>Promoción no válida.</p>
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
export class VentanaPromocion {
  /** :id de la ruta (withComponentInputBinding). */
  readonly id = input.required<string>();
  private readonly router = inject(Router);

  /** Tras duplicar, la ventana pasa a la copia. */
  protected abrir(id: number): void {
    void this.router.navigate(['/v/promociones', id]);
  }
  protected readonly idNumero = computed(() => {
    const n = Number(this.id());
    return Number.isInteger(n) && n > 0 ? n : null;
  });
}
