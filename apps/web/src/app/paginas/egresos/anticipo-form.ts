import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { Atajo } from '../../nucleo/atajos/atajo';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { centavos, textoCentavos } from '../compras/pago-egreso-logica';
import { formatoPesos } from '../terceros/formato-tercero';
import {
  type EgresoLibreRegistrado,
  EgresosApi,
  type OpcionesEgresoLibre,
  type TerceroEgreso,
} from './egresos-api';

interface Medio {
  idCuenta: number | null;
  valor: string;
}

/**
 * Nuevo anticipo a proveedor (integros egresos_form.php con "Anticipo"): el dinero sale de una o
 * varias cuentas bancarias y queda como anticipo del proveedor, para aplicarlo después al pagar sus
 * facturas. Queda validado con su consecutivo, su asiento y la salida de cada banco.
 *
 * Teclado: P va al proveedor, M otro medio de pago, G registra (también Ctrl+S), Esc cancela.
 */
@Component({
  selector: 'erp-anticipo-form',
  imports: [
    Atajo,
    FormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown)': 'teclado($event)' },
  template: `
    <section class="anticipo" aria-label="Nuevo anticipo a proveedor">
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      @if (op(); as o) {
        @if (o.motivo) {
          <p class="aviso"><mat-icon>info</mat-icon> {{ o.motivo }}</p>
        }
        <div class="fila">
          <mat-form-field class="ancho">
            <mat-label>Proveedor</mat-label>
            <mat-icon matIconPrefix>store</mat-icon>
            <input
              matInput
              erpAtajo="P"
              erpAtajoEtiqueta="Proveedor"
              [ngModel]="buscar()"
              (ngModelChange)="escribir($event)"
              [matAutocomplete]="auto"
              placeholder="Nombre, NIT o código"
              autocomplete="off"
            />
            <mat-autocomplete
              #auto="matAutocomplete"
              [displayWith]="nombre"
              (optionSelected)="proveedor.set($event.option.value)"
            >
              @for (x of candidatos(); track x.id) {
                <mat-option [value]="x">
                  {{ x.nombre }}{{ x.documento ? ' · ' + x.documento : '' }}
                </mat-option>
              }
            </mat-autocomplete>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Fecha</mat-label>
            <input matInput type="date" [ngModel]="fecha()" (ngModelChange)="fecha.set($event)" />
          </mat-form-field>
        </div>
        <mat-form-field class="completo">
          <mat-label>Observación</mat-label>
          <input
            matInput
            maxlength="2000"
            [ngModel]="observacion()"
            (ngModelChange)="observacion.set($event)"
          />
        </mat-form-field>

        <h4>Sale el dinero de</h4>
        @for (m of medios(); track $index; let i = $index) {
          <div class="medio">
            <mat-form-field>
              <mat-label>Cuenta</mat-label>
              <mat-select [ngModel]="m.idCuenta" (ngModelChange)="cambiar(i, { idCuenta: $event })">
                @for (c of o.cuentas; track c.id) {
                  <mat-option [value]="c.id" [disabled]="!c.conCuentaContable">
                    {{ c.nombre }}{{ c.conCuentaContable ? '' : ' (sin cuenta contable)' }}
                  </mat-option>
                }
              </mat-select>
            </mat-form-field>
            <input
              class="valor"
              inputmode="decimal"
              [class.mal]="(centavosDe(m.valor) ?? 0) <= 0"
              [ngModel]="m.valor"
              (ngModelChange)="cambiar(i, { valor: $event })"
              [attr.aria-label]="'Valor del medio de pago ' + (i + 1)"
            />
            @if (medios().length > 1) {
              <button mat-icon-button (click)="quitar(i)" [attr.aria-label]="'Quitar el medio ' + (i + 1)">
                <mat-icon>close</mat-icon>
              </button>
            }
          </div>
        }
        <div class="fila">
          <button mat-stroked-button erpAtajo="M" erpAtajoEtiqueta="Otro medio de pago" (click)="agregar()">
            <mat-icon>add</mat-icon> Medio de pago
          </button>
          <span class="total">Valor del anticipo: {{ pesos(texto(total())) }}</span>
        </div>

        <div class="botones">
          <button mat-button (click)="cancelar.emit()">Cancelar</button>
          <button
            mat-flat-button
            erpAtajo="G"
            erpAtajoEtiqueta="Registrar el anticipo"
            [disabled]="!listo() || ocupado() || !!o.motivo"
            (click)="registrar()"
          >
            <mat-icon>check</mat-icon> Registrar anticipo
          </button>
        </div>
      }
    </section>
  `,
  styles: `
    .anticipo {
      padding: 1rem;
    }
    .error {
      color: var(--mat-sys-error);
      display: flex;
      gap: 0.5rem;
    }
    .aviso {
      color: #7a4a00;
      display: flex;
      gap: 0.5rem;
    }
    .fila,
    .medio {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0 1rem;
    }
    .ancho {
      flex: 1;
      min-width: 18rem;
    }
    .completo {
      width: 100%;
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
    .mal {
      border-color: var(--mat-sys-error);
    }
    .total {
      font-weight: 600;
    }
    .botones {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
      margin-top: 1rem;
    }
  `,
})
export class AnticipoForm implements OnInit {
  private readonly api = inject(EgresosApi);
  readonly registrado = output<EgresoLibreRegistrado>();
  readonly cancelar = output<void>();

  protected readonly pesos = formatoPesos;
  protected readonly texto = textoCentavos;
  protected readonly centavosDe = centavos;
  protected readonly op = signal<OpcionesEgresoLibre | null>(null);
  protected readonly buscar = signal('');
  protected readonly candidatos = signal<TerceroEgreso[]>([]);
  protected readonly proveedor = signal<TerceroEgreso | null>(null);
  protected readonly fecha = signal(new Date().toLocaleDateString('sv-SE'));
  protected readonly observacion = signal('');
  protected readonly medios = signal<Medio[]>([]);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly total = computed(() =>
    this.medios().reduce((s, m) => s + (centavos(m.valor) ?? 0), 0),
  );
  protected readonly listo = computed(() => {
    const cuentas = this.medios().map((m) => m.idCuenta);
    return (
      this.proveedor() !== null &&
      /^\d{4}-\d{2}-\d{2}$/.test(this.fecha()) &&
      this.medios().length > 0 &&
      this.medios().every((m) => m.idCuenta !== null && (centavos(m.valor) ?? 0) > 0) &&
      new Set(cuentas).size === cuentas.length
    );
  });
  private espera: ReturnType<typeof setTimeout> | undefined;
  private peticion = 0;

  async ngOnInit(): Promise<void> {
    try {
      const o = await this.api.opciones();
      this.op.set(o);
      this.fecha.set(o.hoy);
      const primera = o.cuentas.find((c) => c.conCuentaContable);
      this.medios.set([{ idCuenta: primera?.id ?? null, valor: '' }]);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected readonly nombre = (x: TerceroEgreso | string | null): string =>
    typeof x === 'string' ? x : (x?.nombre ?? '');

  protected escribir(texto: string | TerceroEgreso): void {
    if (typeof texto !== 'string') return;
    this.buscar.set(texto);
    this.proveedor.set(null);
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.pedir(texto.trim()), 250);
  }

  private async pedir(q: string): Promise<void> {
    const n = ++this.peticion;
    if (q.length < 2) return this.candidatos.set([]);
    try {
      const r = await this.api.terceros('proveedor', q);
      if (n === this.peticion) this.candidatos.set(r);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected cambiar(i: number, c: Partial<Medio>): void {
    this.medios.update((ms) => ms.map((m, j) => (j === i ? { ...m, ...c } : m)));
  }

  protected agregar(): void {
    const usadas = new Set(this.medios().map((m) => m.idCuenta));
    const libre = this.op()?.cuentas.find((c) => c.conCuentaContable && !usadas.has(c.id));
    this.medios.update((ms) => [...ms, { idCuenta: libre?.id ?? null, valor: '' }]);
  }

  protected quitar(i: number): void {
    this.medios.update((ms) => ms.filter((_, j) => j !== i));
  }

  /** Ctrl+S registra, Esc cancela. */
  protected teclado(e: KeyboardEvent): void {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void this.registrar();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      this.cancelar.emit();
    }
  }

  protected async registrar(): Promise<void> {
    const p = this.proveedor();
    if (!this.listo() || this.ocupado() || !p) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.registrarAnticipo({
        idProveedor: p.id,
        fecha: this.fecha(),
        observacion: this.observacion().trim(),
        medios: this.medios().map((m) => ({
          idCuenta: m.idCuenta as number,
          valor: m.valor.trim().replace(',', '.'),
        })),
      });
      this.registrado.emit(r);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
