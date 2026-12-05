import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

/**
 * Pestaña de una ficha que todavía no se migra: se sigue usando en el ERP actual (Dolibarr).
 *
 *   <erp-pestana-en-migracion titulo="Perfil de Nómina" modulo="Nómina" ficha="del usuario" />
 */
@Component({
  selector: 'erp-pestana-en-migracion',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p class="aviso">
      <mat-icon>construction</mat-icon>
      <span>
        <strong>{{ titulo() }}</strong> se migra junto con el módulo {{ modulo() }}. Mientras tanto,
        siga usándola en la ficha {{ ficha() }} del ERP actual.
      </span>
    </p>
  `,
  styles: `
    .aviso {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      padding: 0.6rem 0.9rem;
      border-radius: 0;
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
    }
  `,
})
export class PestanaEnMigracion {
  readonly titulo = input.required<string>();
  readonly modulo = input.required<string>();
  /** "del usuario", "del tercero"… */
  readonly ficha = input('del usuario');
}
