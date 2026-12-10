import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { FichaListaMateriales } from './ficha-lista-materiales';

/**
 * Ficha de lista de materiales sola, sin menú (/v/listas-materiales/:id): la que abre "Abrir en una
 * ventana nueva" del panel lateral. Exige sesión y el permiso de ver listas de materiales.
 */
@Component({
  selector: 'erp-ventana-lista-materiales',
  imports: [MatIconModule, FichaListaMateriales],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header>
      <mat-icon>account_tree</mat-icon>
      <span>Lista de materiales</span>
    </header>
    <main>
      @if (idNumero(); as n) {
        <erp-ficha-lista-materiales
          [id]="n"
          (eliminado)="cerrarVentana()"
          (creado)="abrirCopia($event.id)"
        />
      } @else {
        <p>Lista de materiales no válida.</p>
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
export class VentanaListaMateriales {
  private readonly router = inject(Router);
  /** :id de la ruta (withComponentInputBinding). */
  readonly id = input.required<string>();
  protected readonly idNumero = computed(() => {
    const n = Number(this.id());
    return Number.isInteger(n) && n > 0 ? n : null;
  });

  protected cerrarVentana(): void {
    window.close();
  }

  /** Lista clonada: esta ventana pasa a su ficha. */
  protected abrirCopia(id: number): void {
    void this.router.navigate(['/v/listas-materiales', id]);
  }
}
