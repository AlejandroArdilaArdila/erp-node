import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatRadioModule } from '@angular/material/radio';
import type { Deteccion, TipoDetectado } from '../importar-sql';

export interface DatosElegirTipo {
  deteccion: Deteccion;
  /** «Según el SQL generado» (IA) o «Según el SQL» (importado). */
  origen: 'ia' | 'importado';
}

/**
 * «Detecté que es una consulta…» (consulta_dinamica.js, iaUsarEnConstructor): muestra si el SQL
 * se puede armar en el constructor o conviene dejarlo en SQL, y deja cambiarlo antes de cargar.
 * Sin «Procedimiento»: aquí no se usan.
 */
@Component({
  selector: 'erp-elegir-tipo',
  imports: [FormsModule, MatButtonModule, MatDialogModule, MatIconModule, MatRadioModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './elegir-tipo.html',
  styleUrl: './elegir-tipo.scss',
})
export class ElegirTipo {
  protected readonly datos = inject<DatosElegirTipo>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<ElegirTipo, TipoDetectado>>(MatDialogRef);
  protected tipo: TipoDetectado = this.datos.deteccion.tipo;

  protected cargar(): void {
    this.ref.close(this.tipo);
  }
}
