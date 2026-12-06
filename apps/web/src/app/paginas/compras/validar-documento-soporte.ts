import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatRadioModule } from '@angular/material/radio';
import { Atajo } from '../../nucleo/atajos/atajo';
import type { ResolucionSoporte } from './compras-api';

export interface DatosValidarSoporte {
  /** "¿Validar DS-… de … por $…?" */
  mensaje: string;
  resoluciones: ResolucionSoporte[];
  /** Nota de ajuste del documento soporte (resoluciones de nota). */
  nota?: boolean;
}

/**
 * Validar un documento soporte (el diálogo de confirm_valid de integros con el selector
 * "resolucion_id"): elegir la resolución de la DIAN con que se numera; cada opción muestra la ref
 * que va a quedar. Devuelve el id de la resolución. Flechas para elegir; V valida.
 */
@Component({
  selector: 'erp-validar-documento-soporte',
  imports: [Atajo, FormsModule, MatButtonModule, MatDialogModule, MatIconModule, MatRadioModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>
      <mat-icon>check_circle</mat-icon> Validar
      {{ d.nota ? 'la nota de ajuste' : 'el documento soporte' }}
    </h2>
    <mat-dialog-content>
      <p>{{ d.mensaje }}</p>
      <p class="ayuda">
        Se numera con la resolución de la DIAN que elija, se registra el asiento contable y queda
        listo para enviarse a la DIAN.
      </p>
      <mat-radio-group class="opciones" [(ngModel)]="elegida" aria-label="Resolución de la DIAN">
        @for (r of d.resoluciones; track r.id) {
          <mat-radio-button [value]="r.id">
            <strong>{{ r.siguiente }}</strong>
            <span class="detalle"
              >{{ r.prefijo }} · resolución {{ r.resolucion }} · del {{ r.desde }} al {{ r.hasta }} ·
              vence el {{ r.fechaHasta }}</span
            >
          </mat-radio-button>
        }
      </mat-radio-group>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button
        mat-flat-button
        erpAtajo="V"
        erpAtajoEtiqueta="Validar con la resolución elegida"
        (click)="ref.close(elegida)"
      >
        Validar
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    h2 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .ayuda {
      color: var(--mat-sys-on-surface-variant);
    }
    .opciones {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
    }
    .detalle {
      display: block;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class ValidarDocumentoSoporte {
  protected readonly d = inject<DatosValidarSoporte>(MAT_DIALOG_DATA);
  protected readonly ref = inject(MatDialogRef<ValidarDocumentoSoporte, number>);
  protected elegida = this.d.resoluciones[0]?.id ?? 0;
}
