import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';

/** Datos de una tabla en el diccionario: los que se editan en esta ventana. */
export interface ValoresTabla {
  alias: string;
  descripcion: string;
  palabrasClaveIa: string;
  visible: boolean;
}

export interface DatosTablaEntrada extends ValoresTabla {
  tabla: string;
  editable: boolean;
}

/**
 * Datos de la tabla del diccionario (nombre para mostrar, descripción, palabras clave para la IA
 * y visibilidad). Devuelve los valores cambiados al aceptar; no guarda: lo hace «Guardar» del
 * diccionario, junto con las columnas.
 */
@Component({
  selector: 'erp-datos-tabla',
  imports: [
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './datos-tabla.html',
  styleUrl: './datos-tabla.scss',
})
export class DatosTabla {
  protected readonly datos = inject<DatosTablaEntrada>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<DatosTabla, ValoresTabla>>(MatDialogRef);

  protected alias = this.datos.alias;
  protected descripcion = this.datos.descripcion;
  protected palabrasClaveIa = this.datos.palabrasClaveIa;
  protected visible = this.datos.visible;

  protected aceptar(): void {
    this.ref.close({
      alias: this.alias,
      descripcion: this.descripcion,
      palabrasClaveIa: this.palabrasClaveIa,
      visible: this.visible,
    });
  }
}
