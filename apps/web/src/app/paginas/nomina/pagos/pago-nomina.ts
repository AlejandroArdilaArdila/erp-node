import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Atajo } from '../../../nucleo/atajos/atajo';
import { InputMoneda } from '../../../nucleo/moneda/input-moneda';
import { mensajeDeError } from '../../../nucleo/sesion.service';
import { NominaEgresosApi } from '../egresos/egresos-api';
import { NominaPagosApi, type OrigenPagoNomina, type PagoNominaRegistrado } from './pagos-api';

interface Medio {
  idCuenta: number | null;
  valor: string;
}

const hoy = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
/** Pesos a centavos enteros (solo para comparar en pantalla; el servidor revisa exacto). */
const centavos = (v: string) => Math.round((Number.parseFloat(v || '0') || 0) * 100);

/**
 * Pagar con egreso un origen del orquestador de pagos de nómina (anticipo de vacaciones, cesantías
 * al fondo): fecha y uno o varios bancos cuyos valores deben sumar el neto. El servidor recalcula el
 * neto, genera la nota de causación (si aplica) y el egreso validado en una sola transacción.
 *
 * Atajos: F fecha, M otro banco, P pagar.
 */
@Component({
  selector: 'erp-pago-nomina',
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
    <section class="pago">
      <h4>{{ titulo() }}</h4>
      <p class="neto">
        Neto a pagar <strong>{{ pesos(neto()) }}</strong>
      </p>
      <mat-form-field>
        <mat-label>Fecha del egreso</mat-label>
        <input matInput type="date" erpAtajo="F" name="fecha" [(ngModel)]="fecha" />
      </mat-form-field>
      @for (m of medios(); track $index; let i = $index) {
        <div class="medio">
          <mat-form-field class="banco">
            <mat-label>Banco {{ medios().length > 1 ? i + 1 : '' }}</mat-label>
            <mat-select
              [name]="'banco' + i"
              [ngModel]="m.idCuenta"
              (ngModelChange)="cambiar(i, { idCuenta: $event })"
            >
              @for (b of bancos(); track b.id) {
                <mat-option [value]="b.id">{{ b.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field class="valor">
            <mat-label>Valor</mat-label>
            <input
              matInput
              erpMoneda
              [name]="'valor' + i"
              [ngModel]="m.valor"
              (ngModelChange)="cambiar(i, { valor: $event })"
            />
          </mat-form-field>
          @if (medios().length > 1) {
            <button mat-icon-button type="button" matTooltip="Quitar este banco" (click)="quitar(i)">
              <mat-icon>remove_circle_outline</mat-icon>
            </button>
          }
        </div>
      }
      <div class="fila">
        <button mat-button type="button" erpAtajo="M" (click)="agregar()">
          <mat-icon>add</mat-icon> Otro banco
        </button>
        @if (diferencia() !== 0) {
          <span class="aviso" role="status">
            <mat-icon>warning</mat-icon>
            Los bancos suman {{ pesos(suma()) }}; faltan {{ pesos(diferencia() / 100) }}.
          </span>
        }
      </div>
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      <button
        mat-flat-button
        type="button"
        erpAtajo="P"
        [disabled]="pagando() || !puedePagar()"
        (click)="pagar()"
      >
        <mat-icon>payments</mat-icon> Pagar y validar el egreso
      </button>
      @if (pagando()) {
        <mat-progress-bar mode="indeterminate" />
      }
    </section>
  `,
  styles: `
    .pago {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
      padding-top: 0.75rem;
      border-top: 1px solid var(--mat-sys-outline-variant);
    }
    h4 {
      margin: 0 0 0.25rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .neto {
      margin: 0 0 0.5rem;
      display: flex;
      justify-content: space-between;
    }
    .neto strong {
      font-variant-numeric: tabular-nums;
    }
    .medio {
      display: flex;
      gap: 0.5rem;
      align-items: center;
    }
    .banco {
      flex: 1.4;
    }
    .valor {
      flex: 1;
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem;
    }
    .aviso,
    .error {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0;
      font-size: 0.85rem;
    }
    .aviso {
      color: #7a4a00;
    }
    .error {
      color: var(--mat-sys-error);
    }
  `,
})
export class PagoNomina implements OnInit {
  private readonly api = inject(NominaEgresosApi);
  private readonly apiPagos = inject(NominaPagosApi);

  readonly origen = input.required<OrigenPagoNomina>();
  readonly id = input.required<number>();
  readonly titulo = input('Pagar con egreso');
  /** Neto calculado (texto decimal), el mismo que recalcula el servidor. */
  readonly neto = input.required<string>();
  /** Retención digitada (anticipo de vacaciones). */
  readonly retencion = input<string | null>(null);
  readonly pagado = output<PagoNominaRegistrado>();

  protected fecha = hoy();
  protected readonly bancos = signal<Array<{ id: number; nombre: string }>>([]);
  protected readonly medios = signal<Medio[]>([{ idCuenta: null, valor: '' }]);
  protected readonly pagando = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly suma = computed(
    () => this.medios().reduce((s, m) => s + centavos(m.valor), 0) / 100,
  );
  protected readonly diferencia = computed(
    () => centavos(this.neto()) - this.medios().reduce((s, m) => s + centavos(m.valor), 0),
  );
  protected readonly puedePagar = computed(
    () =>
      !!this.fecha &&
      this.diferencia() === 0 &&
      centavos(this.neto()) > 0 &&
      this.medios().every((m) => m.idCuenta !== null && centavos(m.valor) > 0),
  );
  protected readonly pesos = (v: string | number) =>
    '$ ' +
    Number(v || 0).toLocaleString('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

  async ngOnInit(): Promise<void> {
    this.medios.set([{ idCuenta: null, valor: this.neto() }]);
    try {
      const b = await this.api.bancosEgreso();
      this.bancos.set(b);
      if (b.length === 1) this.cambiar(0, { idCuenta: b[0]?.id ?? null });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected cambiar(i: number, c: Partial<Medio>): void {
    this.medios.update((ms) => ms.map((m, j) => (j === i ? { ...m, ...c } : m)));
  }

  protected agregar(): void {
    const falta = this.diferencia();
    this.medios.update((ms) => [
      ...ms,
      { idCuenta: null, valor: falta > 0 ? String(falta / 100) : '' },
    ]);
  }

  protected quitar(i: number): void {
    this.medios.update((ms) => ms.filter((_, j) => j !== i));
  }

  protected async pagar(): Promise<void> {
    if (!this.puedePagar() || this.pagando()) return;
    this.pagando.set(true);
    this.error.set(null);
    try {
      const r = await this.apiPagos.pagarNomina(this.origen(), this.id(), {
        fecha: this.fecha,
        medios: this.medios().map((m) => ({ idCuenta: m.idCuenta ?? 0, valor: m.valor })),
        ...(this.retencion() !== null ? { retencion: this.retencion() ?? '0' } : {}),
      });
      this.pagado.emit(r);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.pagando.set(false);
    }
  }
}
