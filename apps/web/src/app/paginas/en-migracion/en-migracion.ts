import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MODULOS } from '../../nucleo/menu';

/** Módulo que todavía no tiene pantallas propias: se sigue usando en Dolibarr (ADR 0009). */
@Component({
  selector: 'erp-en-migracion',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (modulo(); as m) {
      <h1>
        <mat-icon>{{ m.icono }}</mat-icon> {{ m.titulo }}
      </h1>
      <p class="aviso">
        <mat-icon>info</mat-icon> Este módulo todavía se está migrando. Mientras tanto, siga
        usándolo en el ERP actual.
      </p>
    } @else {
      <h1>Módulo no encontrado</h1>
    }
  `,
  styles: `
    h1 {
      display: flex;
      gap: 0.6rem;
      align-items: center;
      font-size: 1.4rem;
      margin: 0 0 1rem;
    }
    .aviso {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      padding: 0.75rem 1rem;
      border-radius: var(--mat-sys-corner-medium);
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
    }
  `,
})
export class EnMigracion {
  /** :clave de la ruta /m/:clave (withComponentInputBinding). */
  readonly clave = input.required<string>();
  protected readonly modulo = computed(() => MODULOS.find((m) => m.clave === this.clave()) ?? null);
}
