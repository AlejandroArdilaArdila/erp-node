import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { Atajo } from '../../nucleo/atajos/atajo';

export interface DatosCorreoSoporte {
  /** "el documento soporte DS12" o "la nota de ajuste NAS3". */
  documento: string;
  para: string;
  asunto: string;
}

export interface CorreoSoporte {
  para: string;
  asunto: string;
  mensaje: string;
}

const CORREO = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/;

/**
 * Enviar por correo el documento soporte o su nota de ajuste (el "Enviar correo" de la ficha de
 * Dolibarr): destinatarios (separados por coma), asunto y mensaje; el PDF va adjunto. E envía.
 */
@Component({
  selector: 'erp-correo-documento-soporte',
  imports: [
    Atajo,
    FormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title><mat-icon>mail</mat-icon> Enviar por correo</h2>
    <mat-dialog-content>
      <p class="ayuda">Se envía {{ d.documento }} con su PDF adjunto.</p>
      <mat-form-field>
        <mat-label>Para</mat-label>
        <input
          matInput
          required
          [ngModel]="para()"
          (ngModelChange)="para.set($event)"
          cdkFocusInitial
        />
        @if (!paraValido()) {
          <mat-hint class="mal">Escriba uno o varios correos separados por coma</mat-hint>
        }
      </mat-form-field>
      <mat-form-field>
        <mat-label>Asunto</mat-label>
        <input matInput [ngModel]="asunto()" (ngModelChange)="asunto.set($event)" />
      </mat-form-field>
      <mat-form-field>
        <mat-label>Mensaje (opcional)</mat-label>
        <textarea
          matInput
          rows="4"
          [ngModel]="mensaje()"
          (ngModelChange)="mensaje.set($event)"
        ></textarea>
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button
        mat-flat-button
        erpAtajo="E"
        erpAtajoEtiqueta="Enviar el correo"
        (click)="enviar()"
        [disabled]="!paraValido()"
      >
        Enviar
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    h2 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    mat-dialog-content {
      display: flex;
      flex-direction: column;
      min-width: min(30rem, 80vw);
    }
    .ayuda {
      color: var(--mat-sys-on-surface-variant);
    }
    .mal {
      color: var(--mat-sys-error);
    }
  `,
})
export class CorreoDocumentoSoporte {
  protected readonly d = inject<DatosCorreoSoporte>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<CorreoDocumentoSoporte, CorreoSoporte>);
  protected readonly para = signal(this.d.para);
  protected readonly asunto = signal(this.d.asunto);
  protected readonly mensaje = signal('');
  protected readonly paraValido = computed(() => {
    const lista = this.para()
      .split(/[,;]/)
      .map((x) => x.trim())
      .filter((x) => x !== '');
    return lista.length > 0 && lista.every((x) => CORREO.test(x));
  });

  protected enviar(): void {
    if (!this.paraValido()) return;
    this.ref.close({ para: this.para(), asunto: this.asunto(), mensaje: this.mensaje() });
  }
}
