import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { Atajo } from '../../nucleo/atajos/atajo';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { ViaticosApi } from './viaticos-api';

export interface DatosDialogoCobroNomina {
  id: number;
  ref: string;
  solicitante: string;
  /** Saldo por cobrar al empleado (pesos). */
  saldo: string;
}

const hoy = () => new Date().toLocaleDateString('sv-SE');

/**
 * Cobrar por nómina el saldo de un viático legalizado: desde qué nómina, en cuántas cuotas (1 a
 * 24) y la confirmación de que el empleado autorizó el descuento por escrito. El servidor programa
 * las cuotas como deducción del empleado, una por período de nómina.
 *
 * Atajos: F desde, U cuotas, A autorización, C (o Ctrl+S) programar.
 */
@Component({
  selector: 'erp-dialogo-cobro-nomina-viatico',
  imports: [
    Atajo,
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'atajoGuardar($event)' },
  template: `
    <h2 mat-dialog-title>Cobrar por nómina {{ d.ref }}</h2>
    <mat-dialog-content>
      <p class="ayuda">
        El saldo se descuenta a {{ d.solicitante || 'el solicitante' }} en las nóminas de los
        períodos elegidos, en cuotas iguales (la última se lleva lo que no divide exacto).
      </p>
      <p class="monto">
        Saldo por cobrar <strong class="moneda">{{ pesos(d.saldo) }}</strong>
      </p>
      <div class="fila">
        <mat-form-field>
          <mat-label>Desde la nómina de</mat-label>
          <input matInput type="date" erpAtajo="F" name="desde" [(ngModel)]="desde" />
        </mat-form-field>
        <mat-form-field class="cuotas">
          <mat-label>Cuotas</mat-label>
          <input
            matInput
            type="number"
            min="1"
            max="24"
            step="1"
            erpAtajo="U"
            name="cuotas"
            [(ngModel)]="cuotas"
          />
          <mat-hint>{{ cuotaTexto() }}</mat-hint>
        </mat-form-field>
      </div>
      <mat-checkbox erpAtajo="A" name="autorizado" [(ngModel)]="autorizado">
        El empleado autorizó por escrito el descuento por nómina
      </mat-checkbox>
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      @if (enviando()) {
        <mat-progress-bar mode="indeterminate" />
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close [disabled]="enviando()">Cancelar</button>
      <button
        mat-flat-button
        erpAtajo="C"
        [disabled]="enviando() || !autorizado || !desde"
        (click)="programar()"
      >
        <mat-icon>event_repeat</mat-icon> Programar el cobro
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .ayuda {
      margin-top: 0;
      color: var(--mat-sys-on-surface-variant);
      max-width: 34rem;
    }
    .monto strong {
      margin-left: 0.5rem;
      font-size: 1.15rem;
    }
    .fila {
      display: flex;
      gap: 1rem;
      flex-wrap: wrap;
    }
    .cuotas {
      width: 9rem;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      color: var(--mat-sys-error);
    }
  `,
})
export class DialogoCobroNominaViatico {
  protected readonly d = inject<DatosDialogoCobroNomina>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<DialogoCobroNominaViatico, string>);
  private readonly api = inject(ViaticosApi);

  protected desde = hoy();
  protected cuotas = 1;
  protected autorizado = false;
  protected readonly enviando = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly pesos = (v: string | number) =>
    `$ ${Number(v || 0).toLocaleString('es-CO', { maximumFractionDigits: 0 })}`;

  /** Valor aproximado de cada cuota, para orientar. */
  protected cuotaTexto(): string {
    const k = Math.trunc(Number(this.cuotas));
    if (!(k >= 1 && k <= 24)) return 'Entre 1 y 24';
    return `${this.pesos(Math.floor(Number(this.d.saldo) / k))} c/u`;
  }

  protected atajoGuardar(e: Event): void {
    e.preventDefault();
    void this.programar();
  }

  protected async programar(): Promise<void> {
    if (this.enviando() || !this.autorizado || !this.desde) return;
    this.enviando.set(true);
    this.error.set(null);
    try {
      const r = await this.api.cobrarNomina(this.d.id, {
        desde: this.desde,
        cuotas: Math.trunc(Number(this.cuotas)),
        autorizado: this.autorizado,
      });
      this.ref.close(r.mensaje);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.enviando.set(false);
    }
  }
}
