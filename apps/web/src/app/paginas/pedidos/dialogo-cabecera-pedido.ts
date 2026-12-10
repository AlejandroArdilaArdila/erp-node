import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { Atajo } from '../../nucleo/atajos/atajo';
import type { CabeceraPedido, OpcionesPedido } from './pedidos-api';

export interface DatosCabeceraPedido {
  ref: string;
  /** La fecha solo se cambia en borrador (set_date). */
  borrador: boolean;
  /** Anulado: solo entrega, ref. del cliente y notas. */
  anulado: boolean;
  opciones: OpcionesPedido;
  valores: CabeceraPedido;
}

/** Los valores del diálogo: la entrega va en día y hora por separado. */
type Valores = Omit<CabeceraPedido, 'entrega'> & { entregaDia: string; entregaHora: string };

/**
 * Cambiar la cabecera del pedido (los lápices de la ficha de integros y la pestaña Notas).
 * Devuelve solo lo que cambió. G o Ctrl+S guarda.
 */
@Component({
  selector: 'erp-dialogo-cabecera-pedido',
  imports: [
    Atajo,
    FormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'guardar($event)' },
  template: `
    <h2 mat-dialog-title>Cabecera de {{ d.ref }}</h2>
    <mat-dialog-content>
      @if (d.anulado) {
        <p class="ayuda">
          El pedido está anulado: solo se cambian la entrega, la ref. del cliente y las notas.
        </p>
      } @else if (!d.borrador) {
        <p class="ayuda">La fecha del pedido solo se cambia en borrador.</p>
      }
      <div class="rejilla">
        <mat-form-field>
          <mat-label>Ref. del cliente</mat-label>
          <input matInput maxlength="255" [(ngModel)]="v.refCliente" cdkFocusInitial />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Fecha</mat-label>
          <input matInput type="date" required [(ngModel)]="v.fecha" [disabled]="!d.borrador" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Fecha de entrega</mat-label>
          <input matInput type="date" [(ngModel)]="v.entregaDia" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Hora de entrega</mat-label>
          <input matInput type="time" [(ngModel)]="v.entregaHora" [disabled]="!v.entregaDia" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Tiempo de entrega</mat-label>
          <mat-select [(ngModel)]="v.disponibilidad" [disabled]="d.anulado">
            <mat-option [value]="null">—</mat-option>
            @for (x of d.opciones.disponibilidad; track x.id) {
              <mat-option [value]="x.id">{{ x.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Origen</mat-label>
          <mat-select [(ngModel)]="v.origen" [disabled]="d.anulado">
            <mat-option [value]="null">—</mat-option>
            @for (x of d.opciones.origen; track x.id) {
              <mat-option [value]="x.id">{{ x.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Condición de pago</mat-label>
          <mat-select [(ngModel)]="v.condicionPago" [disabled]="d.anulado">
            <mat-option [value]="null">—</mat-option>
            @for (c of d.opciones.condicion; track c.id) {
              <mat-option [value]="c.id">{{ c.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Modo de pago</mat-label>
          <mat-select [(ngModel)]="v.modoPago" [disabled]="d.anulado">
            <mat-option [value]="null">—</mat-option>
            @for (m of d.opciones.modo; track m.id) {
              <mat-option [value]="m.id">{{ m.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      </div>
      <mat-form-field class="ancho">
        <mat-label>Nota pública</mat-label>
        <textarea matInput rows="2" [(ngModel)]="v.notaPublica"></textarea>
      </mat-form-field>
      <mat-form-field class="ancho">
        <mat-label>Nota privada</mat-label>
        <textarea matInput rows="2" [(ngModel)]="v.notaPrivada"></textarea>
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button mat-flat-button erpAtajo="G" (click)="aceptar()" [disabled]="!v.fecha">
        Guardar
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .ayuda {
      margin-top: 0;
      color: var(--mat-sys-on-surface-variant);
    }
    .rejilla {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(13rem, 1fr));
      gap: 0 1rem;
      min-width: min(34rem, 80vw);
    }
    .ancho {
      width: 100%;
    }
  `,
})
export class DialogoCabeceraPedido {
  protected readonly d = inject<DatosCabeceraPedido>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<DialogoCabeceraPedido, Partial<CabeceraPedido>>);
  protected readonly v: Valores = {
    ...this.d.valores,
    entregaDia: this.d.valores.entrega?.slice(0, 10) ?? '',
    entregaHora: this.d.valores.entrega?.slice(11, 16) ?? '',
  };

  protected guardar(e: Event): void {
    e.preventDefault();
    this.aceptar();
  }

  protected aceptar(): void {
    if (!this.v.fecha) return;
    const o = this.d.valores;
    const c: Partial<CabeceraPedido> = {};
    const limpio = (t: string | null) => (t ?? '').trim() || null;
    for (const k of ['refCliente', 'notaPublica', 'notaPrivada'] as const) {
      if (limpio(this.v[k]) !== limpio(o[k])) c[k] = limpio(this.v[k]);
    }
    if (this.d.borrador && this.v.fecha !== o.fecha) c.fecha = this.v.fecha;
    const entrega = this.v.entregaDia
      ? `${this.v.entregaDia} ${this.v.entregaHora || '00:00'}`
      : null;
    const antes = o.entrega ? (o.entrega.length > 10 ? o.entrega : `${o.entrega} 00:00`) : null;
    if (entrega !== antes) c.entrega = entrega;
    if (!this.d.anulado) {
      for (const k of ['disponibilidad', 'origen', 'condicionPago', 'modoPago'] as const) {
        if (this.v[k] !== o[k]) c[k] = this.v[k];
      }
    }
    this.ref.close(c);
  }
}
