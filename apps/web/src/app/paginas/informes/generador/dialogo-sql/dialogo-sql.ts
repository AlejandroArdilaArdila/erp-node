import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';

export interface DatosDialogoSql {
  titulo: string;
  /** El SQL a mostrar (Ver SQL) o vacío para pegar uno (Importar consulta). */
  sql: string;
  editable: boolean;
  nota?: string;
}

/** Ver el SQL de la consulta (con copiar) o pegar un SELECT para importarlo. Devuelve el texto. */
@Component({
  selector: 'erp-dialogo-sql',
  imports: [FormsModule, MatButtonModule, MatDialogModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './dialogo-sql.html',
  styleUrl: './dialogo-sql.scss',
})
export class DialogoSql {
  protected readonly d = inject<DatosDialogoSql>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<DialogoSql, string>>(MatDialogRef);
  protected readonly texto = signal(this.d.sql);
  protected readonly copiado = signal(false);

  protected async copiar(): Promise<void> {
    await navigator.clipboard.writeText(this.texto());
    this.copiado.set(true);
    setTimeout(() => this.copiado.set(false), 2000);
  }

  protected async pegar(): Promise<void> {
    try {
      this.texto.set(await navigator.clipboard.readText());
    } catch {
      // Sin permiso del navegador: el usuario pega con Ctrl+V.
    }
  }

  protected aceptar(): void {
    const t = this.texto().trim();
    if (t) this.ref.close(t);
  }
}
