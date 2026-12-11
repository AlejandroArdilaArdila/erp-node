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
import { MatAutocompleteModule } from '@angular/material/autocomplete';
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
import { type ConfigAjustesEntidades, type MesCorreccion, NominaProvisionesApi, type OpcionesPagoEntidad, type OpcionExcedente, type RespuestaPagoEntidad } from './provisiones/provisiones-api';

/** La entidad a pagar, como llega de pago-entidades. */
export interface EntidadAPagar {
  fk_soc: number;
  nombre: string;
  tipo_label: string;
  pendiente: number;
  /** Valor sugerido (p. ej. el de la planilla PILA); sin él, todo lo pendiente. */
  valor?: number;
}

const hoy = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * Pagar a una entidad lo que le debe la nómina del mes (el diálogo del billete verde de
 * provisiones_pago_entidades.js): fecha, banco y valor (por defecto todo lo pendiente; uno menor es un
 * abono que se reparte entre sus cuentas; uno mayor, porque la planilla PILA redondea a la centena,
 * lleva el excedente al ajuste al peso hasta el margen o al concepto que se elija). Antes de pagar con
 * excedente muestra el desglose. Genera y valida el comprobante de egreso. También cierra con una
 * nota contable un saldo que no se va a pagar.
 *
 * Atajos: F fecha, B banco, V valor, P pagar.
 */
@Component({
  selector: 'erp-pago-entidad',
  imports: [
    Atajo,
    FormsModule,
    InputMoneda,
    MatAutocompleteModule,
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
        <h3>
          {{ modo() === 'cerrar' ? 'Cerrar diferencia con' : 'Pagar a' }} {{ entidad().nombre }} ·
          {{ entidad().tipo_label }} · {{ etiquetaMes() }}
        </h3>
        <button mat-icon-button type="button" matTooltip="Cerrar" (click)="cerrar.emit()">
          <mat-icon>close</mat-icon>
        </button>
      </div>
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      @if (modo() === 'pagar') {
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
            <input
              matInput
              erpMoneda
              erpAtajo="V"
              name="valor"
              [ngModel]="valor()"
              (ngModelChange)="cambiarValor($event)"
            />
            <mat-hint align="end">Pendiente: {{ pesos(entidad().pendiente) }}</mat-hint>
          </mat-form-field>
          <button
            mat-flat-button
            type="button"
            erpAtajo="P"
            [disabled]="ocupado() || !banco || !fecha || !valor() || (requiereConcepto() && !concepto())"
            (click)="desglose() ? confirmarPago() : revisar()"
          >
            <mat-icon>payments</mat-icon> {{ desglose() ? 'Confirmar pago' : 'Pagar' }}
          </button>
          @if (puedeCerrar()) {
            <button
              mat-button
              type="button"
              matTooltip="Cerrar con una nota contable un saldo pendiente que no se va a pagar"
              (click)="modo.set('cerrar'); error.set(null)"
            >
              <mat-icon>rule</mat-icon> Cerrar diferencia
            </button>
          }
        </div>

        @if (requiereConcepto()) {
          <div class="campos">
            <mat-form-field class="ancho">
              <mat-label>¿A qué corresponde el excedente?</mat-label>
              <mat-select name="concepto" [ngModel]="concepto()" (ngModelChange)="elegirConcepto($event)">
                @for (o of opciones(); track o.id) {
                  <mat-option [value]="o.id" [disabled]="!o.disponible">
                    {{ o.label }}{{ o.disponible ? '' : ' — ' + o.motivo }}
                  </mat-option>
                }
              </mat-select>
            </mat-form-field>
            @if (concepto() === 'CORRECCION') {
              <mat-form-field class="ancho">
                <mat-label>Mes que se corrige</mat-label>
                <mat-select name="mesCorreccion" [ngModel]="mesCorreccion()" (ngModelChange)="cambiarMes($event)">
                  @for (m of meses(); track m.clave) {
                    <mat-option [value]="m.clave">{{ m.label }} (pendiente {{ pesos(+m.pendiente) }})</mat-option>
                  }
                </mat-select>
              </mat-form-field>
            }
          </div>
        }
        @if (conceptoCuenta(); as c) {
          <div class="campos">
            <mat-form-field class="ancho">
              <mat-label>Cuenta de {{ etiquetaConcepto(c) }}</mat-label>
              <input
                matInput
                name="cuenta"
                [ngModel]="cuentas()[c] ?? ''"
                (ngModelChange)="escribirCuenta(c, $event)"
                [matAutocomplete]="autoCuenta"
              />
              <mat-autocomplete #autoCuenta="matAutocomplete" (optionSelected)="escribirCuenta(c, $event.option.value)">
                @for (x of cuentasBuscadas(); track x.codigo) {
                  <mat-option [value]="x.codigo">{{ x.texto }}</mat-option>
                }
              </mat-autocomplete>
              <mat-hint>La última usada queda sugerida para el próximo pago.</mat-hint>
            </mat-form-field>
          </div>
        }
        @if (desglose(); as d) {
          <table class="desglose">
            <thead>
              <tr><th>Concepto</th><th>Cuenta</th><th>Mes</th><th class="num">Valor</th></tr>
            </thead>
            <tbody>
              @for (x of d; track $index) {
                <tr>
                  <td>{{ x.concepto_label }}</td>
                  <td>{{ x.cuenta }}</td>
                  <td>{{ x.mes_label }}</td>
                  <td class="num">{{ pesos(+x.valor) }}</td>
                </tr>
              }
            </tbody>
          </table>
        }
        <p class="ayuda">
          Genera y valida un comprobante de egreso a la entidad (débito a su cuenta por pagar, crédito al
          banco). Un valor menor que lo pendiente es un abono: se reparte entre sus cuentas. Si es mayor
          (la planilla PILA redondea a la centena), hasta {{ pesos(margen()) }} el excedente va a la cuenta de
          ajuste al peso; si pasa de ahí, se pide a qué corresponde.
        </p>
      } @else {
        <div class="campos">
          <mat-form-field>
            <mat-label>Fecha de la nota</mat-label>
            <input matInput type="date" name="fechaNota" [(ngModel)]="fecha" [min]="minimo()" />
          </mat-form-field>
          <mat-form-field class="ancho">
            <mat-label>Cuenta de recuperación (ingreso)</mat-label>
            <input
              matInput
              name="cuentaCierre"
              [ngModel]="cuentas()['CIERRE'] ?? ''"
              (ngModelChange)="escribirCuenta('CIERRE', $event)"
              [matAutocomplete]="autoCierre"
            />
            <mat-autocomplete #autoCierre="matAutocomplete" (optionSelected)="escribirCuenta('CIERRE', $event.option.value)">
              @for (x of cuentasBuscadas(); track x.codigo) {
                <mat-option [value]="x.codigo">{{ x.texto }}</mat-option>
              }
            </mat-autocomplete>
          </mat-form-field>
        </div>
        <mat-form-field class="motivo">
          <mat-label>¿Por qué se cierra la diferencia?</mat-label>
          <textarea matInput name="motivo" rows="2" maxlength="255" [(ngModel)]="motivo"></textarea>
        </mat-form-field>
        <div class="campos">
          <button
            mat-flat-button
            type="button"
            [disabled]="ocupado() || !fecha || !motivo.trim()"
            (click)="cerrarDiferencia()"
          >
            <mat-icon>rule</mat-icon> Cerrar {{ pesos(entidad().pendiente) }}
          </button>
          <button mat-button type="button" (click)="modo.set('pagar'); error.set(null)">Volver al pago</button>
        </div>
        <p class="ayuda">
          Genera y valida una nota contable: débito a la cuenta por pagar de la entidad por todo lo
          pendiente del mes y crédito a la cuenta de recuperación. Se anula desde los documentos del mes y
          el saldo vuelve a quedar pendiente.
        </p>
      }
      @if (ocupado()) {
        <mat-progress-bar mode="indeterminate" />
      }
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
    .ancho {
      min-width: 22rem;
    }
    .motivo {
      width: 100%;
      max-width: 48rem;
    }
    .desglose {
      border-collapse: collapse;
      font-size: 0.85rem;
      max-width: 48rem;
    }
    .desglose th,
    .desglose td {
      padding: 0.2rem 0.75rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
    }
    .desglose .num {
      text-align: right;
    }
    .ayuda {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
      margin: 0;
    }
  `,
})
export class PagoEntidad implements OnInit {
  private readonly api = inject(NominaProvisionesApi);

  readonly anio = input.required<number>();
  readonly mes = input.required<number>();
  readonly etiquetaMes = input.required<string>();
  readonly entidad = input.required<EntidadAPagar>();
  readonly bancos = input.required<Array<{ id: number; text: string }>>();
  readonly config = input<ConfigAjustesEntidades | undefined>(undefined);
  /** Egreso o nota generados (con su mensaje). */
  readonly pagado = output<string>();
  readonly cerrar = output<void>();

  protected readonly modo = signal<'pagar' | 'cerrar'>('pagar');
  protected fecha = hoy();
  protected banco: number | null = null;
  protected motivo = '';
  protected readonly valor = signal('');
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly concepto = signal('');
  protected readonly mesCorreccion = signal('');
  protected readonly cuentas = signal<Record<string, string>>({});
  protected readonly opciones = signal<OpcionExcedente[]>([]);
  protected readonly meses = signal<MesCorreccion[]>([]);
  protected readonly requiereConcepto = signal(false);
  /** Concepto cuya cuenta faltó o no existe (lo dice el servidor). */
  protected readonly faltaCuenta = signal<string | null>(null);
  protected readonly desglose = signal<RespuestaPagoEntidad['desglose'] | null>(null);
  protected readonly cuentasBuscadas = signal<Array<{ codigo: string; texto: string }>>([]);
  protected readonly margen = computed(() => Number(this.config()?.margen ?? 1000));
  protected readonly puedeCerrar = computed(
    () => (this.config()?.ajustes ?? 0) === 1 && this.entidad().pendiente > 0.005,
  );
  /** Mora y mayor valor siempre muestran su cuenta; las demás, solo si faltó. */
  protected readonly conceptoCuenta = computed(() => {
    const c = this.concepto();
    return c === 'MORA' || c === 'MAYOR_VALOR' ? c : this.faltaCuenta();
  });
  protected readonly minimo = () => `${this.anio()}-${String(this.mes()).padStart(2, '0')}-01`;
  protected readonly pesos = (v: number) =>
    '$ ' + v.toLocaleString('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  protected readonly etiquetaConcepto = (c: string) =>
    (this.config()?.cuentas[c]?.label ?? c).toLowerCase();

  ngOnInit(): void {
    const e = this.entidad();
    this.valor.set(String(Math.round((e.valor ?? e.pendiente) * 100) / 100));
    if (this.fecha < this.minimo()) this.fecha = this.minimo();
    if (this.bancos().length === 1) this.banco = this.bancos()[0]?.id ?? null;
    // Cuentas sugeridas (la última usada de cada concepto)
    const sugeridas: Record<string, string> = {};
    for (const [c, x] of Object.entries(this.config()?.cuentas ?? {})) {
      if (x.cuenta) sugeridas[c] = x.cuenta;
    }
    this.cuentas.set(sugeridas);
  }

  /** Cualquier cambio invalida el desglose ya mostrado. */
  private reiniciar(): void {
    this.desglose.set(null);
    this.error.set(null);
  }

  protected cambiarValor(v: string): void {
    this.valor.set(v);
    this.requiereConcepto.set(false);
    this.concepto.set('');
    this.faltaCuenta.set(null);
    this.reiniciar();
  }

  protected elegirConcepto(c: string): void {
    this.concepto.set(c);
    this.faltaCuenta.set(null);
    const o = this.opciones().find((x) => x.id === c);
    if (o?.cuenta && !this.cuentas()[c]) this.cuentas.update((x) => ({ ...x, [c]: o.cuenta as string }));
    this.reiniciar();
  }

  protected cambiarMes(m: string): void {
    this.mesCorreccion.set(m);
    this.reiniciar();
  }

  protected async escribirCuenta(concepto: string, v: string): Promise<void> {
    this.cuentas.update((c) => ({ ...c, [concepto]: v }));
    this.reiniciar();
    try {
      this.cuentasBuscadas.set(await this.api.cuentasPagoEntidades(v ?? ''));
    } catch {
      this.cuentasBuscadas.set([]);
    }
  }

  /** Todo lo pendiente va vacío: el servidor paga lo pendiente exacto de cada cuenta. */
  private valorPedido(): string {
    const pendiente = String(Math.round(this.entidad().pendiente * 100) / 100);
    return this.valor() === pendiente ? '' : this.valor();
  }

  private opcionesPago(): OpcionesPagoEntidad {
    return {
      concepto: this.concepto(),
      mesCorreccion: this.mesCorreccion(),
      cuentas: this.cuentas(),
    };
  }

  /** Aplica una respuesta que no pagó: pide el concepto o la cuenta que falta. */
  private pedirDatos(r: RespuestaPagoEntidad): void {
    if (r.status === 2) {
      this.requiereConcepto.set(true);
      this.opciones.set(r.opciones ?? []);
      this.meses.set(r.meses_correccion ?? []);
    }
    if (r.falta_cuenta) this.faltaCuenta.set(r.falta_cuenta);
    this.error.set(r.msg);
  }

  /** Revisa el pago en el servidor: sin excedente paga de una vez; con excedente muestra el desglose. */
  protected async revisar(): Promise<void> {
    if (!this.banco || this.ocupado()) return;
    this.ocupado.set(true);
    this.reiniciar();
    let pagarYa = false;
    try {
      const r = await this.api.simularPagoEntidad({
        anio: this.anio(),
        mes: this.mes(),
        idTercero: this.entidad().fk_soc,
        valor: this.valorPedido(),
        ...this.opcionesPago(),
      });
      if (r.status !== 1) this.pedirDatos(r);
      else if (Number(r.excedente ?? 0) > 0.005) this.desglose.set(r.desglose ?? []);
      else pagarYa = true;
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
    if (pagarYa) await this.confirmarPago();
  }

  protected async confirmarPago(): Promise<void> {
    if (!this.banco || this.ocupado()) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.pagarEntidad({
        anio: this.anio(),
        mes: this.mes(),
        idTercero: this.entidad().fk_soc,
        valor: this.valorPedido(),
        fecha: this.fecha,
        metodosPago: [{ idCuenta: this.banco, valor: this.valor() }],
        ...this.opcionesPago(),
      });
      if (r.status === 1) this.pagado.emit(r.msg);
      else {
        this.desglose.set(null);
        this.pedirDatos(r);
      }
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async cerrarDiferencia(): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.cerrarDiferenciaEntidad({
        anio: this.anio(),
        mes: this.mes(),
        idTercero: this.entidad().fk_soc,
        fecha: this.fecha,
        observacion: this.motivo,
        cuenta: this.cuentas()['CIERRE'] ?? '',
      });
      if (r.status === 1) this.pagado.emit(r.msg);
      else this.error.set(r.msg);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
