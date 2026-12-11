import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { SesionService } from '../../../nucleo/sesion.service';
import { EnMigracion } from '../../en-migracion/en-migracion';
import { PERMISO_APROBAR_VACACIONES } from './libro-vacaciones-api';
import { LibroVacacionesEmpleado } from './libro-vacaciones-empleado';

/**
 * «Mis vacaciones» (libro_vacaciones.php?vista=mias del ERP clásico, menú Inicio): cada usuario
 * ve su saldo y pide sus vacaciones; no necesita permisos de nómina. La aprobación está en
 * Nómina › Libro de vacaciones.
 */
@Component({
  selector: 'erp-mis-vacaciones',
  imports: [EnMigracion, LibroVacacionesEmpleado, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!encendida()) {
      <erp-en-migracion clave="nomina" />
    } @else {
      <header class="cabecera">
        <h1><mat-icon>beach_access</mat-icon> Mis vacaciones</h1>
      </header>
      <p class="ayuda">
        Pide tus fechas y sigue su estado. Recursos humanos las aprueba, te sugiere otra fecha o
        las rechaza; si te sugiere otra fecha puedes aceptarla o proponer otra.
      </p>
      <erp-libro-vacaciones-empleado [puedeAprobar]="puedeAprobar()" />
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      overflow: auto;
    }
    .cabecera h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.5rem;
    }
    .cabecera h1 mat-icon {
      color: var(--mat-sys-primary);
    }
    .ayuda {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class MisVacaciones {
  private readonly sesion = inject(SesionService);
  protected readonly encendida = computed(() => this.sesion.encendida('nomina'));
  protected readonly puedeAprobar = computed(() => this.sesion.tiene(PERMISO_APROBAR_VACACIONES));
}
