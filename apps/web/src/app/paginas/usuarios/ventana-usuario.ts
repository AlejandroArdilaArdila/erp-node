import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { FichaUsuarioPestanas } from './ficha-usuario-pestanas';

/**
 * Ficha de usuario sola, sin menú (/v/usuarios/:id): la que abre "Abrir en una ventana nueva" del
 * panel lateral (y el enlace "Abrir RRHH y Banco" de la configuración de nómina, con
 * ?pestana=banco). Exige sesión y el permiso de ver usuarios, igual que el listado.
 */
@Component({
  selector: 'erp-ventana-usuario',
  imports: [MatIconModule, FichaUsuarioPestanas],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header>
      <mat-icon>manage_accounts</mat-icon>
      <span>Usuario</span>
    </header>
    <main>
      @if (idNumero(); as n) {
        <erp-ficha-usuario-pestanas
          [id]="n"
          [pestanaInicial]="pestana()"
          (eliminado)="cerrarVentana()"
        />
      } @else {
        <p>Usuario no válido.</p>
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
export class VentanaUsuario {
  /** :id de la ruta (withComponentInputBinding). */
  readonly id = input.required<string>();
  /** ?pestana= (p. ej. 'banco': RRHH y Banco, desde la configuración de nómina). */
  readonly pestana = input<string | undefined>(undefined);
  protected readonly idNumero = computed(() => {
    const n = Number(this.id());
    return Number.isInteger(n) && n > 0 ? n : null;
  });

  protected cerrarVentana(): void {
    window.close();
  }
}
