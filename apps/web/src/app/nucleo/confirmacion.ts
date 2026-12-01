import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialog,
  MatDialogModule,
  type MatDialogConfig,
} from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { firstValueFrom } from 'rxjs';

export interface DatosConfirmacion {
  titulo: string;
  mensaje: string;
  /** Lista de detalles (p. ej. por qué no se puede eliminar). */
  detalles?: string[];
  aceptar?: string;
  cancelar?: string | null;
  /** Acción destructiva: botón en color de error. */
  peligro?: boolean;
  icono?: string;
}

/** Diálogo de confirmación (o de aviso, con `cancelar: null`). */
@Component({
  selector: 'erp-confirmacion',
  imports: [MatDialogModule, MatButtonModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>
      @if (d.icono) {
        <mat-icon [class.peligro]="d.peligro">{{ d.icono }}</mat-icon>
      }
      {{ d.titulo }}
    </h2>
    <mat-dialog-content>
      <p>{{ d.mensaje }}</p>
      @if (d.detalles?.length) {
        <ul>
          @for (x of d.detalles; track $index) {
            <li>{{ x }}</li>
          }
        </ul>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      @if (d.cancelar !== null) {
        <button mat-button [mat-dialog-close]="false">{{ d.cancelar ?? 'Cancelar' }}</button>
      }
      <button mat-flat-button [class.peligro]="d.peligro" [mat-dialog-close]="true" cdkFocusInitial>
        {{ d.aceptar ?? 'Aceptar' }}
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    h2 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    mat-icon.peligro {
      color: var(--mat-sys-error);
    }
    button.peligro {
      --mat-button-filled-container-color: var(--mat-sys-error);
      --mat-button-filled-label-text-color: var(--mat-sys-on-error);
    }
    ul {
      margin: 0;
      padding-left: 1.2rem;
    }
    li {
      margin: 0.25rem 0;
    }
  `,
})
export class Confirmacion {
  protected readonly d = inject<DatosConfirmacion>(MAT_DIALOG_DATA);
}

/** Abre la confirmación y devuelve si aceptó. */
export async function confirmar(
  dialogo: MatDialog,
  datos: DatosConfirmacion,
  config: MatDialogConfig = {},
): Promise<boolean> {
  const ref = dialogo.open<Confirmacion, DatosConfirmacion, boolean>(Confirmacion, {
    data: datos,
    width: '28rem',
    autoFocus: 'dialog',
    ...config,
  });
  return (await firstValueFrom(ref.afterClosed())) === true;
}
