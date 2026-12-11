import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { Atajo } from '../../nucleo/atajos/atajo';

export interface DatosOpcionesPdfNota {
  titulo: string;
  /** Las columnas Detalle y Cuenta (el diálogo de las notas; el del cierre no las trae). */
  columnas: boolean;
  /** La referencia de los documentos en la tabla (interna, externa o ambas): egresos. */
  referencia?: boolean;
}

/** Lo que va en la consulta de `GET …/:id/pdf`. */
export interface EleccionPdfNota {
  papel: 'LETTER' | 'LEGAL';
  copias: '1' | '2';
  detalle: '0' | '1';
  cuenta: '0' | '1';
  referencia?: 'interna' | 'externa' | 'ambas';
}

/** La URL del PDF con sus opciones. */
export const urlPdfNota = (base: string, o: EleccionPdfNota) =>
  `${base}?${new URLSearchParams({ ...o }).toString()}`;

/**
 * Opciones del PDF de una nota contable, del cierre fiscal, del recibo de caja o del egreso (el
 * diálogo «Descargar PDF» de integros): tipo de documento (carta u oficio), copias por página y, en las notas, la columna
 * Detalle (descripción de las líneas libres) y la columna Cuenta.
 *
 * Atajos: G (o Ctrl+S) abre el PDF.
 */
@Component({
  selector: 'erp-opciones-pdf-nota',
  imports: [
    Atajo,
    FormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'guardar($event)' },
  template: `
    <h2 mat-dialog-title><mat-icon>picture_as_pdf</mat-icon> {{ d.titulo }}</h2>
    <mat-dialog-content>
      <mat-form-field>
        <mat-label>Tipo de documento</mat-label>
        <mat-select cdkFocusInitial [ngModel]="papel()" (ngModelChange)="papel.set($event)">
          <mat-option value="LETTER">Carta</mat-option>
          <mat-option value="LEGAL">Oficio</mat-option>
        </mat-select>
      </mat-form-field>
      <mat-form-field>
        <mat-label>Copias por página</mat-label>
        <mat-select [ngModel]="copias()" (ngModelChange)="copias.set($event)">
          <mat-option value="1">1</mat-option>
          <mat-option value="2">2</mat-option>
        </mat-select>
      </mat-form-field>
      @if (d.columnas) {
        <mat-form-field>
          <mat-label>Detalle</mat-label>
          <mat-select [ngModel]="detalle()" (ngModelChange)="detalle.set($event)">
            <mat-option value="0">No</mat-option>
            <mat-option value="1">Sí, descripción de las líneas libres</mat-option>
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Columna cuenta</mat-label>
          <mat-select [ngModel]="cuenta()" (ngModelChange)="cuenta.set($event)">
            <mat-option value="1">Mostrar</mat-option>
            <mat-option value="0">Ocultar</mat-option>
          </mat-select>
        </mat-form-field>
      }
      @if (d.referencia) {
        <mat-form-field>
          <mat-label>Referencia de los documentos</mat-label>
          <mat-select [ngModel]="referencia()" (ngModelChange)="referencia.set($event)">
            <mat-option value="externa">Externa (la del proveedor)</mat-option>
            <mat-option value="interna">Interna (la del ERP)</mat-option>
            <mat-option value="ambas">Ambas</mat-option>
          </mat-select>
        </mat-form-field>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button mat-flat-button erpAtajo="G" erpAtajoEtiqueta="Abrir el PDF" (click)="abrir()">
        <mat-icon>picture_as_pdf</mat-icon> Abrir PDF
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
    }
  `,
})
export class OpcionesPdfNota {
  protected readonly d = inject<DatosOpcionesPdfNota>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<OpcionesPdfNota, EleccionPdfNota>);

  protected readonly papel = signal<'LETTER' | 'LEGAL'>('LETTER');
  protected readonly copias = signal<'1' | '2'>('1');
  protected readonly detalle = signal<'0' | '1'>('0');
  protected readonly cuenta = signal<'0' | '1'>('1');
  protected readonly referencia = signal<'interna' | 'externa' | 'ambas'>('externa');

  protected guardar(e: Event): void {
    e.preventDefault();
    this.abrir();
  }

  protected abrir(): void {
    this.ref.close({
      papel: this.papel(),
      copias: this.copias(),
      detalle: this.detalle(),
      cuenta: this.cuenta(),
      ...(this.d.referencia ? { referencia: this.referencia() } : {}),
    } satisfies EleccionPdfNota);
  }
}
