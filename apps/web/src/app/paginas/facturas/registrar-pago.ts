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
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';
import { FacturasApi, type OpcionesPago, type PagoRegistrado } from './facturas-api';

const VALOR = /^\d{1,15}([.,]\d{1,2})?$/;

interface Linea {
  id: number;
  ref: string;
  pendiente: string;
  marcada: boolean;
  valor: string;
}

/**
 * Registrar un pago (custom/integros/facture/paiement.php, pago normal): facturas pendientes del
 * cliente con lo que se paga de cada una, cuenta donde entra el dinero, modo, fecha, número y nota.
 * Deja el pago, su recibo de caja y su asiento como integros.
 */
@Component({
  selector: 'erp-registrar-pago',
  imports: [
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="pago" aria-label="Registrar pago">
      <h3>Registrar pago</h3>
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      @if (op(); as o) {
        @if (!o.contabilidadActiva) {
          <p class="aviso"><mat-icon>info</mat-icon> {{ o.motivo }}</p>
        } @else {
          <table class="tabla">
            <thead>
              <tr>
                <th></th>
                <th>Factura</th>
                <th class="num">Pendiente</th>
                <th class="num">Valor a pagar</th>
              </tr>
            </thead>
            <tbody>
              @for (l of lineas(); track l.id; let i = $index) {
                <tr>
                  <td>
                    <mat-checkbox
                      [checked]="l.marcada"
                      (change)="marcar(i, $event.checked)"
                      [attr.aria-label]="'Pagar ' + l.ref"
                    />
                  </td>
                  <td>{{ l.ref }}</td>
                  <td class="num">{{ pesos(l.pendiente) }}</td>
                  <td class="num">
                    <input
                      class="valor"
                      [class.mal]="l.marcada && !valida(l)"
                      inputmode="decimal"
                      [disabled]="!l.marcada"
                      [ngModel]="l.valor"
                      (ngModelChange)="cambiarValor(i, $event)"
                      [attr.aria-label]="'Valor a pagar de ' + l.ref"
                    />
                  </td>
                </tr>
              }
            </tbody>
            <tfoot>
              <tr>
                <td colspan="3">Total</td>
                <td class="num">{{ pesos(total()) }}</td>
              </tr>
            </tfoot>
          </table>
          <div class="fila">
            <mat-form-field>
              <mat-label>Entra el dinero en</mat-label>
              <mat-select [ngModel]="idCuenta()" (ngModelChange)="idCuenta.set($event)">
                @for (c of o.cuentas; track c.id) {
                  <mat-option [value]="c.id" [disabled]="!c.conCuentaContable">
                    {{ c.nombre }}{{ c.conCuentaContable ? '' : ' (sin cuenta contable)' }}
                  </mat-option>
                }
              </mat-select>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Modo de pago</mat-label>
              <mat-select [ngModel]="modo()" (ngModelChange)="modo.set($event)">
                @for (m of o.modos; track m.id) {
                  <mat-option [value]="m.codigo">{{ m.nombre }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Fecha</mat-label>
              <input matInput type="date" [ngModel]="fecha()" (ngModelChange)="fecha.set($event)" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Número (transferencia, cheque…)</mat-label>
              <input
                matInput
                [ngModel]="numero()"
                (ngModelChange)="numero.set($event)"
                maxlength="50"
              />
            </mat-form-field>
          </div>
          <mat-form-field class="ancho">
            <mat-label>Nota</mat-label>
            <input
              matInput
              [ngModel]="nota()"
              (ngModelChange)="nota.set($event)"
              maxlength="2000"
            />
          </mat-form-field>
          <div class="botones">
            <button mat-button (click)="cancelar.emit()">Cancelar</button>
            <button mat-flat-button (click)="registrar()" [disabled]="!listo() || ocupado()">
              <mat-icon>payments</mat-icon> Registrar pago de {{ pesos(total()) }}
            </button>
          </div>
        }
      }
    </section>
  `,
  styles: `
    .pago {
      margin-top: 1rem;
      padding: 0.75rem 1rem;
      border: 1px solid var(--mat-sys-primary);
    }
    h3 {
      margin: 0 0 0.5rem;
    }
    .error,
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .error {
      color: var(--mat-sys-error);
    }
    .aviso {
      color: #7a4a00;
    }
    .tabla {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
      margin-bottom: 0.75rem;
    }
    .tabla th,
    .tabla td {
      padding: 0.3rem 0.6rem;
      border: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
    }
    .tabla thead th,
    .tabla tfoot td {
      background: var(--mat-sys-surface-container-high);
      font-weight: 600;
    }
    .num {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .valor {
      width: 9rem;
      padding: 0.25rem 0.4rem;
      border: 1px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface);
      color: inherit;
      font: inherit;
      text-align: right;
    }
    .valor.mal {
      border-color: var(--mat-sys-error);
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 11rem;
    }
    .ancho {
      width: 100%;
    }
    .botones {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
    }
  `,
})
export class RegistrarPago implements OnInit {
  private readonly api = inject(FacturasApi);
  readonly idTercero = input.required<number>();
  /** Factura desde la que se abre: queda marcada con su pendiente. */
  readonly idFactura = input.required<number>();
  readonly registrado = output<PagoRegistrado>();
  readonly cancelar = output<void>();

  protected readonly pesos = formatoPesos;
  protected readonly op = signal<OpcionesPago | null>(null);
  protected readonly lineas = signal<Linea[]>([]);
  protected readonly idCuenta = signal<number | null>(null);
  protected readonly modo = signal<string | null>(null);
  protected readonly fecha = signal(new Date().toLocaleDateString('sv-SE'));
  protected readonly numero = signal('');
  protected readonly nota = signal('');
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly total = computed(() =>
    this.lineas()
      .filter((l) => l.marcada && this.valida(l))
      .reduce((s, l) => s + Number(l.valor.replace(',', '.')), 0)
      .toFixed(2),
  );
  protected readonly listo = computed(
    () =>
      this.idCuenta() !== null &&
      this.modo() !== null &&
      /^\d{4}-\d{2}-\d{2}$/.test(this.fecha()) &&
      this.lineas().some((l) => l.marcada) &&
      this.lineas().every((l) => !l.marcada || this.valida(l)),
  );

  async ngOnInit(): Promise<void> {
    try {
      const o = await this.api.opcionesPago(this.idTercero());
      this.op.set(o);
      this.lineas.set(
        o.facturas.map((f) => ({
          id: f.id,
          ref: f.ref,
          pendiente: f.pendiente,
          marcada: f.id === this.idFactura(),
          valor: f.id === this.idFactura() ? f.pendiente : '',
        })),
      );
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected valida(l: Linea): boolean {
    const v = l.valor.trim();
    return (
      VALOR.test(v) &&
      Number(v.replace(',', '.')) > 0 &&
      Number(v.replace(',', '.')) <= Number(l.pendiente)
    );
  }

  protected marcar(i: number, si: boolean): void {
    this.lineas.update((ls) =>
      ls.map((l, j) =>
        j === i ? { ...l, marcada: si, valor: si && !l.valor ? l.pendiente : l.valor } : l,
      ),
    );
  }

  protected cambiarValor(i: number, valor: string): void {
    this.lineas.update((ls) => ls.map((l, j) => (j === i ? { ...l, valor } : l)));
  }

  protected async registrar(): Promise<void> {
    const cuenta = this.idCuenta();
    const modo = this.modo();
    if (!this.listo() || cuenta === null || modo === null) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.registrarPago({
        facturas: this.lineas()
          .filter((l) => l.marcada)
          .map((l) => ({ id: l.id, valor: l.valor.trim().replace(',', '.') })),
        idCuenta: cuenta,
        modo,
        fecha: this.fecha(),
        numero: this.numero().trim(),
        nota: this.nota().trim(),
      });
      this.registrado.emit(r);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
