import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';

export interface DatosGuardarConsulta {
  nombre: string;
  descripcion: string;
  /** Ya está guardada: se puede actualizar o guardar como una nueva. */
  existente: boolean;
}

export interface RespuestaGuardarConsulta {
  nombre: string;
  descripcion: string;
  comoNueva: boolean;
}

/** Nombre y descripción de la consulta antes de guardarla. */
@Component({
  selector: 'erp-guardar-consulta',
  imports: [
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './guardar-consulta.html',
  styleUrl: './guardar-consulta.scss',
})
export class GuardarConsulta {
  protected readonly d = inject<DatosGuardarConsulta>(MAT_DIALOG_DATA);
  private readonly ref =
    inject<MatDialogRef<GuardarConsulta, RespuestaGuardarConsulta>>(MatDialogRef);

  protected nombre = this.d.nombre;
  protected descripcion = this.d.descripcion;
  protected comoNueva = false;

  protected guardar(): void {
    const nombre = this.nombre.trim();
    if (!nombre) return;
    this.ref.close({ nombre, descripcion: this.descripcion.trim(), comoNueva: this.comoNueva });
  }
}
