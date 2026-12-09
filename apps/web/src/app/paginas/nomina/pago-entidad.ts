import { ChangeDetectionStrategy, Component, inject, input, type OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Atajo } from '../../nucleo/atajos/atajo';
import { InputMoneda } from '../../nucleo/moneda/input-moneda';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { NominaApi } from './nomina-api';

/** La entidad a pagar, como llega de pago-entidades. */
export interface EntidadAPagar {
  fk_soc: number;
  nombre: string;
  tipo_label: string;
  pendiente: number;
}

const hoy = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * Pagar a una entidad lo que le debe la nómina del mes (el diálogo del billete verde de
 * provisiones_pago_entidades.js): fecha, banco y valor (por defecto todo lo pendiente; uno menor es un
 * abono que se reparte entre sus cuentas). Genera y valida el comprobante de egreso.
 *
 * Atajos: F fecha, B banco, V valor, P pagar.
 */
@Component({
  selector: 'erp-pago-entidad',
  imports: [
    Atajo,
    FormsModule,
    InputMoneda,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="tarjeta">
      <div class="titulo">
        <h3>Pagar a {{ entidad().nombre }} · {{ entidad().tipo_label }} · {{ etiquetaMes() }}</h3>
        <button mat-icon-button type="button" matTooltip="Cerrar" (click)="cerrar.emit()">
          <mat-icon>close</mat-icon>
        </button>
      </div>
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      <div class="campos">
        <mat-form-field>
          <mat-label>Fecha del egreso</mat-label>
          <input matInput type="date" erpAtajo="F" name="fecha" [(ngModel)]="fecha" [min]="minimo()" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Banco</mat-label>
          <mat-select erpAtajo="B" name="banco" [(ngModel)]="banco">
            @for (b of bancos(); track b.id) {
              <mat-option [value]="b.id">{{ b.text }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Valor a pagar</mat-label>
          <input matInput erpMoneda erpAtajo="V" name="valor" [ngModel]="valor()" (ngModelChange)="valor.set($event)" />
          <mat-hint align="end">Pendiente: {{ pesos(entidad().pendiente) }}</mat-hint>
        </mat-form-field>
        <button
          mat-flat-button
          type="button"
          erpAtajo="P"
          [disabled]="pagando() || !banco || !fecha || !valor()"
          (click)="pagar()"
        >
          <mat-icon>payments</mat-icon> Pagar
        </button>
      </div>
      @if (pagando()) {
        <mat-progress-bar mode="indeterminate" />
      }
      <p class="ayuda">
        Genera y valida un comprobante de egreso a la entidad (débito a su cuenta por pagar, crédito al
        banco). Un valor menor que lo pendiente es un abono: se reparte entre sus cuentas.
      </p>
    </section>
  `,
  styles: `
    .tarjeta {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .titulo {
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    h3 {
      margin: 0;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
      margin: 0;
    }
    .campos {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0 1rem;
    }
    .campos button {
      white-space: nowrap;
    }
    .ayuda {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
      margin: 0;
    }
  `,
})
export class PagoEntidad implements OnInit {
  private readonly api = inject(NominaApi);

  readonly anio = input.required<number>();
  readonly mes = input.required<number>();
  readonly etiquetaMes = input.required<string>();
  readonly entidad = input.required<EntidadAPagar>();
  readonly bancos = input.required<Array<{ id: number; text: string }>>();
  /** Egreso generado (con su mensaje). */
  readonly pagado = output<string>();
  readonly cerrar = output<void>();

  protected fecha = hoy();
  protected banco: number | null = null;
  protected readonly valor = signal('');
  protected readonly pagando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly minimo = () => `${this.anio()}-${String(this.mes()).padStart(2, '0')}-01`;
  protected readonly pesos = (v: number) =>
    '$ ' + v.toLocaleString('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

  ngOnInit(): void {
    this.valor.set(String(Math.round(this.entidad().pendiente * 100) / 100));
    if (this.fecha < this.minimo()) this.fecha = this.minimo();
    if (this.bancos().length === 1) this.banco = this.bancos()[0]?.id ?? null;
  }

  protected async pagar(): Promise<void> {
    if (!this.banco || this.pagando()) return;
    this.pagando.set(true);
    this.error.set(null);
    const pendiente = String(Math.round(this.entidad().pendiente * 100) / 100);
    try {
      const r = await this.api.pagarEntidad({
        anio: this.anio(),
        mes: this.mes(),
        idTercero: this.entidad().fk_soc,
        // Todo lo pendiente va vacío: el servidor paga lo pendiente exacto de cada cuenta.
        valor: this.valor() === pendiente ? '' : this.valor(),
        fecha: this.fecha,
        metodosPago: [{ idCuenta: this.banco, valor: this.valor() }],
      });
      if (r.status === 1) this.pagado.emit(r.msg);
      else this.error.set(r.msg);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.pagando.set(false);
    }
  }
}
