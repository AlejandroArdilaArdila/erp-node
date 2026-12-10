import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { Atajo } from '../../nucleo/atajos/atajo';
import { InputMoneda } from '../../nucleo/moneda/input-moneda';
import type { OpcionesSolicitudViatico, SolicitudViatico } from './viaticos-api';

export interface DatosDialogoViatico {
  /** nuevo: la solicitud completa; editar: datos y montos; aprobar: monto y fecha de aprobación. */
  modo: 'nuevo' | 'editar' | 'aprobar';
  ref: string;
  opciones: OpcionesSolicitudViatico;
  /** Estado actual (al editar): desembolsado solo cambia la descripción y el solicitado. */
  estado: number;
  valores: {
    idSolicitante: number;
    montoSolicitado: string;
    montoAprobado: string;
    descripcion: string;
    fechaSolicitud: string;
    fechaAprobacion: string;
  };
}

const hoy = () => new Date().toLocaleDateString('sv-SE');
/** Pesos enteros: la caja de moneda puede dar "1500.00"; el servidor rechaza los decimales. */
const enteros = (v: string) => (v || '0').replace(/\.0+$/, '');

/**
 * Formulario de la solicitud de viático (viaticos_form.php). Nuevo: solicitante (con «a nombre de
 * otros»), monto, descripción, fecha y estado (borrador, solicitado o, con «Aprobar», aprobado).
 * Editar devuelve solo lo que cambió. Aprobar pide el monto aprobado y la fecha. G o Ctrl+S guarda.
 */
@Component({
  selector: 'erp-dialogo-viatico',
  imports: [
    Atajo,
    FormsModule,
    InputMoneda,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'guardar($event)' },
  template: `
    <h2 mat-dialog-title>{{ titulo }}</h2>
    <mat-dialog-content>
      @if (d.modo === 'aprobar') {
        <p class="ayuda">Solicitado: {{ pesos(d.valores.montoSolicitado) }}</p>
      } @else if (d.estado === 3) {
        <p class="ayuda">
          El viático ya fue desembolsado: el monto aprobado y el solicitante no cambian.
        </p>
      }
      <div class="rejilla">
        @if (d.modo !== 'aprobar') {
          <mat-form-field>
            <mat-label>Solicitante</mat-label>
            <mat-select
              [(ngModel)]="v.idSolicitante"
              [disabled]="!d.opciones.elegirSolicitante || d.estado === 3"
            >
              @for (u of solicitantes; track u.id) {
                <mat-option [value]="u.id">{{ u.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Monto solicitado</mat-label>
            <input matInput erpMoneda erpAtajo="O" [(ngModel)]="v.montoSolicitado" />
            <span matTextPrefix>$&nbsp;</span>
          </mat-form-field>
          @if (d.opciones.aprobar && d.modo === 'nuevo') {
            <mat-form-field>
              <mat-label>Fecha de solicitud</mat-label>
              <input matInput type="date" [(ngModel)]="v.fechaSolicitud" />
            </mat-form-field>
          }
          @if (d.modo === 'nuevo') {
            <mat-form-field>
              <mat-label>Estado</mat-label>
              <mat-select [(ngModel)]="v.estado">
                <mat-option [value]="0">Borrador</mat-option>
                <mat-option [value]="1">Solicitado</mat-option>
                @if (d.opciones.aprobar) {
                  <mat-option [value]="2">Aprobado</mat-option>
                }
              </mat-select>
            </mat-form-field>
          }
        }
        @if (d.modo === 'aprobar' || (v.estado === 2 && d.opciones.aprobar)) {
          <mat-form-field>
            <mat-label>Monto aprobado</mat-label>
            <input matInput erpMoneda erpAtajo="P" [(ngModel)]="v.montoAprobado" />
            <span matTextPrefix>$&nbsp;</span>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Fecha de aprobación</mat-label>
            <input matInput type="date" [(ngModel)]="v.fechaAprobacion" />
          </mat-form-field>
        }
      </div>
      @if (d.modo !== 'aprobar') {
        <mat-form-field class="ancho">
          <mat-label>Descripción</mat-label>
          <textarea matInput rows="3" erpAtajo="D" [(ngModel)]="v.descripcion"></textarea>
        </mat-form-field>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button mat-flat-button erpAtajo="G" (click)="aceptar()">
        {{ d.modo === 'aprobar' ? 'Aprobar' : 'Guardar' }}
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
export class DialogoViatico {
  protected readonly d = inject<DatosDialogoViatico>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<DialogoViatico, SolicitudViatico>);
  protected readonly pesos = (v: string) =>
    `$ ${Number(v || 0).toLocaleString('es-CO', { maximumFractionDigits: 0 })}`;
  protected readonly titulo =
    this.d.modo === 'nuevo'
      ? 'Nuevo viático'
      : this.d.modo === 'aprobar'
        ? `Aprobar ${this.d.ref}`
        : `Editar ${this.d.ref}`;
  protected readonly v = {
    ...this.d.valores,
    montoAprobado:
      this.d.modo === 'aprobar' && Number(this.d.valores.montoAprobado) === 0
        ? this.d.valores.montoSolicitado
        : this.d.valores.montoAprobado,
    fechaAprobacion: this.d.valores.fechaAprobacion || hoy(),
    estado: this.d.modo === 'nuevo' ? 1 : this.d.estado,
  };
  /** El solicitante actual aunque ya no esté en la lista (inactivo). */
  protected readonly solicitantes = this.d.opciones.solicitantes.some(
    (u) => u.id === this.d.valores.idSolicitante,
  )
    ? this.d.opciones.solicitantes
    : [
        { id: this.d.valores.idSolicitante, nombre: '(actual)' },
        ...this.d.opciones.solicitantes,
      ];

  protected guardar(e: Event): void {
    e.preventDefault();
    this.aceptar();
  }

  protected aceptar(): void {
    const o = this.d.valores;
    const v = this.v;
    if (this.d.modo === 'aprobar') {
      this.ref.close({ estado: 2, montoAprobado: enteros(v.montoAprobado), fechaAprobacion: v.fechaAprobacion });
      return;
    }
    if (this.d.modo === 'nuevo') {
      this.ref.close({
        idSolicitante: v.idSolicitante,
        montoSolicitado: enteros(v.montoSolicitado),
        descripcion: v.descripcion,
        estado: v.estado,
        ...(this.d.opciones.aprobar ? { fechaSolicitud: v.fechaSolicitud || null } : {}),
        ...(v.estado === 2
          ? { montoAprobado: enteros(v.montoAprobado), fechaAprobacion: v.fechaAprobacion }
          : {}),
      });
      return;
    }
    const c: SolicitudViatico = {};
    if (v.idSolicitante !== o.idSolicitante) c.idSolicitante = v.idSolicitante;
    if ((enteros(v.montoSolicitado)) !== o.montoSolicitado) c.montoSolicitado = enteros(v.montoSolicitado);
    if (v.descripcion.trim() !== o.descripcion.trim()) c.descripcion = v.descripcion;
    if (this.d.estado === 2 && this.d.opciones.aprobar) {
      if ((enteros(v.montoAprobado)) !== o.montoAprobado) c.montoAprobado = enteros(v.montoAprobado);
      if (v.fechaAprobacion !== o.fechaAprobacion) c.fechaAprobacion = v.fechaAprobacion;
    }
    this.ref.close(c);
  }
}
