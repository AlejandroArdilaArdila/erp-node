import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { mensajeDeError } from '../../../../nucleo/sesion.service';
import { type ConsultaIa, GeneradorApi } from '../generador-api';

export interface DatosAyudaIaSql {
  /** Hay SQL en el editor: se ofrece insertarlo en el cursor además de reemplazarlo. */
  hayActual: boolean;
}

export interface RespuestaAyudaIaSql {
  sql: string;
  modo: 'reemplazar' | 'insertar';
}

/**
 * «Ayuda IA» del editor SQL (ia_generar_sql_libre de Dolibarr): describe lo que necesita y la IA
 * escribe el SELECT. Usa la misma Consulta Inteligente (reglas, relaciones, ejemplos y datos
 * protegidos), no un pedido aparte con menos controles.
 */
@Component({
  selector: 'erp-ayuda-ia-sql',
  imports: [
    FormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './ayuda-ia-sql.html',
  styleUrl: './ayuda-ia-sql.scss',
})
export class AyudaIaSql {
  protected readonly datos = inject<DatosAyudaIaSql>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<AyudaIaSql, RespuestaAyudaIaSql>>(MatDialogRef);
  private readonly api = inject(GeneradorApi);

  protected readonly pedido = signal('');
  protected readonly generando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly resultado = signal<ConsultaIa | null>(null);

  protected async generar(): Promise<void> {
    const texto = this.pedido().trim();
    if (!texto || this.generando()) return;
    this.generando.set(true);
    this.error.set(null);
    try {
      this.resultado.set(await this.api.generarIa(texto));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.generando.set(false);
    }
  }

  protected usar(modo: 'reemplazar' | 'insertar'): void {
    const r = this.resultado();
    if (r) this.ref.close({ sql: r.sql, modo });
  }
}
