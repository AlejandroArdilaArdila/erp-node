import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Atajo } from '../../nucleo/atajos/atajo';
import { InputMoneda } from '../../nucleo/moneda/input-moneda';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { type BancoViatico, type PagoViaticoHecho, ViaticosApi } from './viaticos-api';

export interface DatosDialogoPagoViatico {
  /**
   * desembolso: el monto aprobado; exceso: lo que el empleado gastó de más; reintegro: el saldo
   * que el empleado devuelve; resto: lo que falta del saldo que se está cobrando por nómina.
   */
  tipo: TipoPagoViatico;
  id: number;
  ref: string;
  solicitante: string;
  /** Pesos enteros que deben sumar los bancos. */
  monto: string;
  /** Fecha mínima (aprobación o desembolso), YYYY-MM-DD. */
  desde: string | null;
}

export type TipoPagoViatico = 'desembolso' | 'exceso' | 'reintegro' | 'resto';

/** Textos de cada tipo de pago. */
const TEXTOS: Record<
  TipoPagoViatico,
  { titulo: string; monto: string; fecha: string; boton: string; ayuda: string }
> = {
  desembolso: {
    titulo: 'Desembolsar',
    monto: 'Monto aprobado',
    fecha: 'Fecha del egreso',
    boton: 'Desembolsar y validar el egreso',
    ayuda:
      'Se genera y valida un egreso a nombre de {s} (débito a anticipos de viáticos) y el viático queda Desembolsado.',
  },
  exceso: {
    titulo: 'Pagar el exceso de',
    monto: 'Gastó de más',
    fecha: 'Fecha del egreso',
    boton: 'Pagar y validar el egreso',
    ayuda:
      'Se genera y valida un egreso a nombre de {s} por lo que gastó de más (débito a la cuenta por pagar al empleado).',
  },
  reintegro: {
    titulo: 'Reintegro de',
    monto: 'Saldo que devuelve',
    fecha: 'Fecha del recibo',
    boton: 'Registrar y validar el recibo',
    ayuda:
      'Se genera y valida un recibo de caja a nombre de {s} por el saldo que devuelve: el dinero entra a los bancos elegidos (crédito a la cuenta por cobrar al empleado, o a anticipos de viáticos si se legalizó sin nota contable).',
  },
  resto: {
    titulo: 'Pago del resto de',
    monto: 'Falta por cobrar',
    fecha: 'Fecha del recibo',
    boton: 'Registrar y validar el recibo',
    ayuda:
      'El saldo se está cobrando por nómina y {s} paga lo que falta: se genera y valida un recibo de caja por ese valor y se quitan de nómina las cuotas que no se han descontado.',
  },
};

interface Medio {
  idCuenta: number | null;
  valor: string;
}

const hoy = () => new Date().toLocaleDateString('sv-SE');
/** Pesos enteros: la caja de moneda puede dar "1500.00"; el servidor rechaza los decimales. */
const enteros = (v: string) => (v || '0').replace(/\.0+$/, '');
const pesosN = (v: string) => Number.parseInt(enteros(v), 10) || 0;

/**
 * Desembolsar un viático aprobado, pagar lo que el empleado gastó de más o registrar el saldo que
 * devuelve (reintegro): fecha y uno o varios bancos cuyos valores suman el monto exacto. El
 * servidor genera y valida el egreso (o el recibo de caja, en el reintegro) a nombre del
 * solicitante y lo amarra al viático en una sola transacción.
 *
 * Atajos: F fecha, M otro banco, P (o Ctrl+S) pagar.
 */
@Component({
  selector: 'erp-dialogo-pago-viatico',
  imports: [
    Atajo,
    FormsModule,
    InputMoneda,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'atajoGuardar($event)' },
  template: `
    <h2 mat-dialog-title>{{ titulo }}</h2>
    <mat-dialog-content>
      <p class="ayuda">{{ ayuda }}</p>
      <p class="monto">
        {{ textos.monto }}
        <strong class="moneda">{{ pesos(d.monto) }}</strong>
      </p>
      <mat-form-field class="fecha">
        <mat-label>{{ textos.fecha }}</mat-label>
        <input
          matInput
          type="date"
          erpAtajo="F"
          name="fecha"
          [min]="d.desde ?? ''"
          [max]="maximo"
          [(ngModel)]="fecha"
        />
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
                <mat-option [value]="b.id">{{ b.nombre }} · {{ b.cuenta }}</mat-option>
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
            <span matTextPrefix>$&nbsp;</span>
          </mat-form-field>
          @if (medios().length > 1) {
            <button
              mat-icon-button
              type="button"
              matTooltip="Quitar este banco"
              (click)="quitar(i)"
            >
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
            Los bancos suman {{ pesos(suma()) }};
            {{ diferencia() > 0 ? 'faltan' : 'sobran' }} {{ pesos(abs(diferencia())) }}.
          </span>
        }
      </div>
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      @if (pagando()) {
        <mat-progress-bar mode="indeterminate" />
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close [disabled]="pagando()">Cancelar</button>
      <button
        mat-flat-button
        erpAtajo="P"
        [disabled]="pagando() || !puedePagar()"
        (click)="pagar()"
      >
        <mat-icon>payments</mat-icon> {{ boton }}
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .ayuda {
      margin-top: 0;
      color: var(--mat-sys-on-surface-variant);
      max-width: 34rem;
    }
    .monto {
      display: flex;
      justify-content: space-between;
      margin: 0 0 0.75rem;
    }
    .moneda {
      font-variant-numeric: tabular-nums;
    }
    .fecha {
      width: 12rem;
    }
    .medio {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      min-width: min(34rem, 80vw);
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
export class DialogoPagoViatico implements OnInit {
  protected readonly d = inject<DatosDialogoPagoViatico>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<DialogoPagoViatico, PagoViaticoHecho>);
  private readonly api = inject(ViaticosApi);

  protected readonly textos = TEXTOS[this.d.tipo];
  protected readonly titulo = `${this.textos.titulo} ${this.d.ref}`;
  protected readonly boton = this.textos.boton;
  protected readonly ayuda = this.textos.ayuda.replace('{s}', this.d.solicitante || 'el solicitante');
  protected readonly maximo = hoy();
  protected fecha = hoy();
  protected readonly bancos = signal<BancoViatico[]>([]);
  protected readonly medios = signal<Medio[]>([{ idCuenta: null, valor: this.d.monto }]);
  protected readonly pagando = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly suma = computed(() =>
    this.medios().reduce((s, m) => s + pesosN(m.valor), 0),
  );
  /** Lo que falta (positivo) o sobra (negativo) para llegar al monto. */
  protected readonly diferencia = computed(() => pesosN(this.d.monto) - this.suma());
  protected readonly puedePagar = computed(
    () =>
      !!this.fecha &&
      this.diferencia() === 0 &&
      this.medios().every((m) => m.idCuenta !== null && pesosN(m.valor) > 0),
  );
  protected readonly pesos = (v: string | number) =>
    `$ ${Number(v || 0).toLocaleString('es-CO', { maximumFractionDigits: 0 })}`;
  protected readonly abs = (v: number) => Math.abs(v);

  async ngOnInit(): Promise<void> {
    try {
      const b = await this.api.bancosPago();
      this.bancos.set(b);
      if (b.length === 1) this.cambiar(0, { idCuenta: b[0]?.id ?? null });
      if (b.length === 0) {
        this.error.set('No hay bancos abiertos con cuenta contable para pagar.');
      }
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected cambiar(i: number, c: Partial<Medio>): void {
    this.medios.update((ms) => ms.map((m, j) => (j === i ? { ...m, ...c } : m)));
  }

  protected agregar(): void {
    const falta = this.diferencia();
    this.medios.update((ms) => [...ms, { idCuenta: null, valor: falta > 0 ? String(falta) : '' }]);
  }

  protected quitar(i: number): void {
    this.medios.update((ms) => ms.filter((_, j) => j !== i));
  }

  protected atajoGuardar(e: Event): void {
    e.preventDefault();
    void this.pagar();
  }

  protected async pagar(): Promise<void> {
    if (!this.puedePagar() || this.pagando()) return;
    this.pagando.set(true);
    this.error.set(null);
    const cuerpo = {
      fecha: this.fecha,
      medios: this.medios().map((m) => ({ idCuenta: m.idCuenta ?? 0, valor: enteros(m.valor) })),
    };
    try {
      const r =
        this.d.tipo === 'desembolso'
          ? await this.api.desembolsar(this.d.id, cuerpo)
          : this.d.tipo === 'exceso'
            ? await this.api.pagarExceso(this.d.id, cuerpo)
            : await this.api.reintegro(this.d.id, cuerpo);
      this.ref.close(r);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.pagando.set(false);
    }
  }
}
