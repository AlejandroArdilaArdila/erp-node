import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { ConceptosTurno } from './conceptos-turno';
import { CuadroTurnos } from './cuadro-turnos';
import { FichajeTurnos } from './fichaje-turnos';

type Vista = 'cuadro' | 'fichaje' | 'conceptos';

/**
 * Pestaña Turnos de Nómina: el cuadro del período (qué turno tiene cada empleado rotativo cada
 * día), el informe de fichaje (turno contra marcación real) y los conceptos de turno. Cada vista se crea al elegirla.
 */
@Component({
  selector: 'erp-turnos-nomina',
  imports: [ConceptosTurno, CuadroTurnos, FichajeTurnos, MatButtonToggleModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mat-button-toggle-group
      [value]="vista()"
      (change)="vista.set($event.value)"
      aria-label="Vista de turnos"
    >
      <mat-button-toggle value="cuadro">Cuadro</mat-button-toggle>
      <mat-button-toggle value="fichaje">Fichaje</mat-button-toggle>
      <mat-button-toggle value="conceptos">Conceptos</mat-button-toggle>
    </mat-button-toggle-group>
    <div class="vista">
      @if (vista() === 'cuadro') {
        <erp-cuadro-turnos />
      } @else if (vista() === 'fichaje') {
        <erp-fichaje-turnos />
      } @else {
        <erp-conceptos-turno />
      }
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 0.5rem;
      height: 100%;
      min-height: 0;
    }
    .vista {
      flex: 1;
      min-height: 0;
      align-self: stretch;
      display: flex;
      flex-direction: column;
    }
    .vista > * {
      flex: 1;
      min-height: 0;
    }
  `,
})
export class TurnosNomina {
  protected readonly vista = signal<Vista>('cuadro');
}
