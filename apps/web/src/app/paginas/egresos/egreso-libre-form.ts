import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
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
import { GridModule, ToolbarService } from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { textoCentavos } from '../compras/pago-egreso-logica';
import { formatoPesos } from '../terceros/formato-tercero';
import {
  type CuentaContable,
  type EgresoLibreRegistrado,
  EgresosApi,
  type FacturaParaCruzar,
  type OpcionesEgresoLibre,
  type TerceroEgreso,
  type TipoTerceroEgreso,
} from './egresos-api';
import {
  diferencia,
  egresoListo,
  type MedioLibre,
  totalCreditos,
  totalDebitos,
  valorLineaValido,
} from './egreso-libre-logica';

interface Linea {
  cuenta: string;
  nombreCuenta: string;
  detalle: string;
  descripcion: string;
  debito: string;
  credito: string;
  base: string;
  idCuentaBancaria: number | null;
  idFactura: number | null;
}

const lineaVacia = (): Linea => ({
  cuenta: '',
  nombreCuenta: '',
  detalle: '',
  descripcion: '',
  debito: '',
  credito: '',
  base: '',
  idCuentaBancaria: null,
  idFactura: null,
});

/**
 * Nuevo comprobante de egreso libre (integros egresos_form.php con "Libre"): a un proveedor,
 * cliente o empleado; el dinero sale de una o varias cuentas bancarias (o de ninguna) y las líneas
 * contables dicen a dónde va. Queda validado con su consecutivo, su asiento y el movimiento de cada
 * banco. Una línea en la cuenta contable de un banco mueve ese banco (traslado); una línea al débito
 * de la cuenta por pagar de una factura del proveedor la cruza.
 *
 * Las líneas contables van en una grilla editable (clave de vista `egreso-libre-lineas`, con
 * columnas configurables y exportar; sin filtros ni orden porque son las líneas que se escriben).
 *
 * Teclado: T va al tercero, L agrega una línea, M otro medio de pago, G registra (también Ctrl+S),
 * Esc cancela; Enter en un campo pasa al siguiente; en las casillas de las líneas (salvo la cuenta,
 * cuyas flechas son del autocompletado) ↑ ↓ van a la misma casilla de la línea vecina (toque de
 * Shift muestra las letras).
 */
@Component({
  selector: 'erp-egreso-libre-form',
  imports: [
    Atajo,
    BarraGrilla,
    FormsModule,
    GridModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    VistaGrilla,
  ],
  providers: [ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown)': 'teclado($event)' },
  template: `
    <section class="egreso" aria-label="Nuevo egreso libre">
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      @if (op(); as o) {
        @if (o.motivo) {
          <p class="aviso"><mat-icon>info</mat-icon> {{ o.motivo }}</p>
        }
        <div class="fila">
          <mat-form-field>
            <mat-label>Tipo de tercero</mat-label>
            <mat-select [ngModel]="tipo()" (ngModelChange)="cambiarTipo($event)">
              <mat-option value="proveedor">Proveedor</mat-option>
              <mat-option value="cliente">Cliente</mat-option>
              <mat-option value="empleado">Empleado</mat-option>
            </mat-select>
          </mat-form-field>
          <mat-form-field class="ancho">
            <mat-label>Tercero</mat-label>
            <input
              matInput
              data-campo
              erpAtajo="T"
              erpAtajoEtiqueta="Tercero"
              [ngModel]="buscarTercero()"
              (ngModelChange)="escribirTercero($event)"
              [matAutocomplete]="autoTercero"
              placeholder="Nombre, documento o código"
              autocomplete="off"
            />
            <mat-autocomplete
              #autoTercero="matAutocomplete"
              [displayWith]="nombreTercero"
              (optionSelected)="elegirTercero($event.option.value)"
            >
              @for (x of terceros(); track x.id) {
                <mat-option [value]="x">
                  {{ x.nombre }}{{ x.documento ? ' · ' + x.documento : '' }}
                </mat-option>
              }
            </mat-autocomplete>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Fecha</mat-label>
            <input
              matInput
              data-campo
              type="date"
              [ngModel]="fecha()"
              (ngModelChange)="fecha.set($event)"
            />
          </mat-form-field>
        </div>
        <mat-form-field class="completo">
          <mat-label>Observación</mat-label>
          <input
            matInput
            data-campo
            maxlength="2000"
            [ngModel]="observacion()"
            (ngModelChange)="observacion.set($event)"
          />
        </mat-form-field>

        <h4>Líneas contables</h4>
        <ejs-grid
          erpVistaGrilla="egreso-libre-lineas"
          #vista="vistaGrilla"
          [dataSource]="filas()"
          locale="es"
          [allowSorting]="false"
          [allowFiltering]="false"
          [allowResizing]="true"
          [allowReordering]="true"
          [showColumnChooser]="true"
          gridLines="Both"
          [enableHover]="true"
          (dataBound)="alPintar()"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vista"
              [filtrosActivos]="0"
              [exportable]="true"
              [ocupado]="ocupado()"
              (excel)="exportar(vista, 'excel')"
              (csv)="exportar(vista, 'csv')"
              (recargar)="recargarOpciones()"
            />
          </ng-template>
          <e-columns>
            <e-column field="cuenta" headerText="Cuenta" width="200">
              <ng-template #template let-x>
                @if (linea(x.indice); as l) {
                  <input
                    class="campo cuenta"
                    data-campo
                    [class.mal]="!l.cuenta"
                    [ngModel]="l.cuenta"
                    (ngModelChange)="escribirCuenta(x.indice, $event)"
                    [matAutocomplete]="autoCuenta"
                    (keydown)="teclaCelda($event)"
                    [attr.aria-label]="'Cuenta de la línea ' + (x.indice + 1)"
                    autocomplete="off"
                  />
                  <mat-autocomplete
                    #autoCuenta="matAutocomplete"
                    (optionSelected)="elegirCuenta(x.indice, $event.option.value)"
                  >
                    @for (c of cuentasBuscadas(); track c.codigo) {
                      <mat-option [value]="c">{{ c.codigo }} {{ c.nombre }}</mat-option>
                    }
                  </mat-autocomplete>
                  @if (l.nombreCuenta) {
                    <span class="pista">{{ l.nombreCuenta }}</span>
                  }
                }
              </ng-template>
            </e-column>
            <e-column field="detalle" headerText="Detalle" width="180">
              <ng-template #template let-x>
                @if (linea(x.indice); as l) {
                  <input
                    class="campo detalle"
                    data-campo
                    maxlength="128"
                    [class.mal]="!l.detalle.trim()"
                    [ngModel]="l.detalle"
                    (ngModelChange)="cambiar(x.indice, { detalle: $event })"
                    (keydown)="teclaCelda($event)"
                    [attr.aria-label]="'Detalle de la línea ' + (x.indice + 1)"
                  />
                }
              </ng-template>
            </e-column>
            <e-column field="descripcion" headerText="Descripción" width="180">
              <ng-template #template let-x>
                @if (linea(x.indice); as l) {
                  <input
                    class="campo descripcion"
                    data-campo
                    maxlength="128"
                    [class.mal]="!l.descripcion.trim()"
                    [ngModel]="l.descripcion"
                    (ngModelChange)="cambiar(x.indice, { descripcion: $event })"
                    (keydown)="teclaCelda($event)"
                    [attr.aria-label]="'Descripción de la línea ' + (x.indice + 1)"
                  />
                }
              </ng-template>
            </e-column>
            <e-column field="debito" headerText="Débito" width="150" textAlign="Right">
              <ng-template #template let-x>
                @if (linea(x.indice); as l) {
                  <input
                    class="campo valor debito"
                    data-campo
                    inputmode="decimal"
                    [class.mal]="!valida(l)"
                    [ngModel]="l.debito"
                    (ngModelChange)="cambiar(x.indice, { debito: $event })"
                    (keydown)="teclaCelda($event)"
                    [attr.aria-label]="'Débito de la línea ' + (x.indice + 1)"
                  />
                }
              </ng-template>
            </e-column>
            <e-column field="credito" headerText="Crédito" width="150" textAlign="Right">
              <ng-template #template let-x>
                @if (linea(x.indice); as l) {
                  <input
                    class="campo valor credito"
                    data-campo
                    inputmode="decimal"
                    [class.mal]="!valida(l)"
                    [disabled]="l.idFactura !== null"
                    [ngModel]="l.credito"
                    (ngModelChange)="cambiar(x.indice, { credito: $event })"
                    (keydown)="teclaCelda($event)"
                    [attr.aria-label]="'Crédito de la línea ' + (x.indice + 1)"
                  />
                }
              </ng-template>
            </e-column>
            <e-column field="base" headerText="Base" width="150" textAlign="Right">
              <ng-template #template let-x>
                @if (linea(x.indice); as l) {
                  <input
                    class="campo valor base"
                    data-campo
                    inputmode="decimal"
                    [ngModel]="l.base"
                    (ngModelChange)="cambiar(x.indice, { base: $event })"
                    (keydown)="teclaCelda($event)"
                    [attr.aria-label]="'Base de la línea ' + (x.indice + 1)"
                  />
                }
              </ng-template>
            </e-column>
            <e-column field="banco" headerText="Banco / factura" width="200">
              <ng-template #template let-x>
                @if (linea(x.indice); as l) {
                  @if (bancos(l.cuenta).length > 1) {
                    <select
                      class="campo"
                      [class.mal]="l.idCuentaBancaria === null"
                      [ngModel]="l.idCuentaBancaria"
                      (ngModelChange)="cambiar(x.indice, { idCuentaBancaria: $event })"
                      (keydown)="teclaCelda($event)"
                      [attr.aria-label]="'Banco de la línea ' + (x.indice + 1)"
                    >
                      <option [ngValue]="null">¿Qué banco?</option>
                      @for (b of bancos(l.cuenta); track b.id) {
                        <option [ngValue]="b.id">{{ b.nombre }}</option>
                      }
                    </select>
                  } @else if (bancos(l.cuenta).length === 1) {
                    <span class="pista">Mueve {{ bancos(l.cuenta)[0]?.nombre }}</span>
                  } @else if (tipo() === 'proveedor' && facturas().length > 0) {
                    <select
                      class="campo"
                      [ngModel]="l.idFactura"
                      (ngModelChange)="elegirFactura(x.indice, $event)"
                      (keydown)="teclaCelda($event)"
                      [attr.aria-label]="'Factura que cruza la línea ' + (x.indice + 1)"
                    >
                      <option [ngValue]="null">Sin factura</option>
                      @for (f of facturas(); track f.id) {
                        <option [ngValue]="f.id">{{ f.ref }} ({{ pesos(f.pendiente) }})</option>
                      }
                    </select>
                  }
                }
              </ng-template>
            </e-column>
            <e-column
              headerText=""
              width="64"
              textAlign="Center"
              [allowReordering]="false"
              [showInColumnChooser]="false"
            >
              <ng-template #template let-x>
                @if (lineas().length > 1) {
                  <button
                    mat-icon-button
                    (click)="quitarLinea(x.indice)"
                    (keydown)="teclaCelda($event)"
                    [attr.aria-label]="'Quitar la línea ' + (x.indice + 1)"
                  >
                    <mat-icon>close</mat-icon>
                  </button>
                }
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
        <div class="totales">
          <span>
            Débitos {{ pesos(texto(debitos())) }} · créditos (con los bancos)
            {{ pesos(texto(creditos())) }}
          </span>
          <strong [class.mal-texto]="dif() !== 0">
            {{ dif() === 0 ? 'Cuadra' : 'Diferencia ' + pesos(texto(dif())) }}
          </strong>
        </div>
        <button
          mat-stroked-button
          erpAtajo="L"
          erpAtajoEtiqueta="Otra línea"
          (click)="agregarLinea()"
        >
          <mat-icon>add</mat-icon> Línea
        </button>

        <h4>Sale el dinero de</h4>
        @for (m of medios(); track $index; let i = $index) {
          <div class="medio">
            <mat-form-field>
              <mat-label>Cuenta</mat-label>
              <mat-select
                [ngModel]="m.idCuenta"
                (ngModelChange)="cambiarMedio(i, { idCuenta: $event })"
              >
                @for (c of o.cuentas; track c.id) {
                  <mat-option [value]="c.id" [disabled]="!c.conCuentaContable">
                    {{ c.nombre }}{{ c.conCuentaContable ? '' : ' (sin cuenta contable)' }}
                  </mat-option>
                }
              </mat-select>
            </mat-form-field>
            <input
              class="campo valor"
              data-campo
              inputmode="decimal"
              [ngModel]="m.valor"
              (ngModelChange)="cambiarMedio(i, { valor: $event })"
              [attr.aria-label]="'Valor del medio de pago ' + (i + 1)"
            />
            <button
              mat-icon-button
              (click)="quitarMedio(i)"
              [attr.aria-label]="'Quitar el medio ' + (i + 1)"
            >
              <mat-icon>close</mat-icon>
            </button>
          </div>
        } @empty {
          <p class="pista">Sin salida de dinero (solo líneas contables).</p>
        }
        <button
          mat-stroked-button
          erpAtajo="M"
          erpAtajoEtiqueta="Otro medio de pago"
          (click)="agregarMedio()"
        >
          <mat-icon>add</mat-icon> Medio de pago
        </button>

        <div class="botones">
          <button mat-button (click)="cancelar.emit()">Cancelar</button>
          <button
            mat-flat-button
            erpAtajo="G"
            erpAtajoEtiqueta="Registrar el egreso"
            [disabled]="!listo() || ocupado() || !!o.motivo"
            (click)="registrar()"
          >
            <mat-icon>check</mat-icon> Registrar egreso
          </button>
        </div>
      }
    </section>
  `,
  styles: `
    .egreso {
      padding: 1rem;
    }
    .error,
    .mal-texto {
      color: var(--mat-sys-error);
    }
    .error,
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .aviso {
      color: #7a4a00;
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
    .totales {
      display: flex;
      justify-content: flex-end;
      flex-wrap: wrap;
      gap: 0.4rem 1.5rem;
      padding: 0.5rem 0.6rem;
      margin-bottom: 0.5rem;
      background: var(--mat-sys-surface-container-high);
      font-variant-numeric: tabular-nums;
    }
    ejs-grid ::ng-deep td.e-rowcell {
      vertical-align: top;
    }
    .campo {
      width: 100%;
      box-sizing: border-box;
      padding: 0.25rem 0.4rem;
      border: 1px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface);
      color: inherit;
      font: inherit;
    }
    .cuenta {
      min-width: 8rem;
    }
    .valor {
      width: 8rem;
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .mal {
      border-color: var(--mat-sys-error);
    }
    .pista {
      display: block;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.75rem;
    }
    h4 {
      margin: 1rem 0 0.5rem;
    }
    .botones {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
      margin-top: 1rem;
    }
  `,
})
export class EgresoLibreForm implements OnInit {
  private readonly api = inject(EgresosApi);
  private readonly elemento = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly registrado = output<EgresoLibreRegistrado>();
  readonly cancelar = output<void>();

  protected readonly pesos = formatoPesos;
  protected readonly texto = textoCentavos;
  protected readonly op = signal<OpcionesEgresoLibre | null>(null);
  protected readonly tipo = signal<TipoTerceroEgreso>('proveedor');
  protected readonly tercero = signal<TerceroEgreso | null>(null);
  protected readonly buscarTercero = signal('');
  protected readonly terceros = signal<TerceroEgreso[]>([]);
  protected readonly facturas = signal<FacturaParaCruzar[]>([]);
  protected readonly cuentasBuscadas = signal<CuentaContable[]>([]);
  protected readonly fecha = signal(new Date().toLocaleDateString('sv-SE'));
  protected readonly observacion = signal('');
  protected readonly lineas = signal<Linea[]>([lineaVacia()]);
  protected readonly medios = signal<MedioLibre[]>([]);
  /** Cuántas líneas hay: la grilla solo se vuelve a pintar al agregar o quitar (no al escribir). */
  private readonly cantidad = computed(() => this.lineas().length);
  /** Filas de la grilla: solo la posición; lo escrito se lee de `lineas`. */
  protected readonly filas = computed(() =>
    Array.from({ length: this.cantidad() }, (_, indice) => ({ indice })),
  );
  private enfocarAlPintar = false;
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly debitos = computed(() => totalDebitos(this.lineas()));
  protected readonly creditos = computed(() => totalCreditos(this.lineas(), this.medios()));
  protected readonly dif = computed(() => diferencia(this.lineas(), this.medios()));
  protected readonly listo = computed(
    () =>
      egresoListo(this.tercero()?.id ?? null, this.fecha(), this.lineas(), this.medios()) &&
      // Una cuenta de varios bancos necesita el banco.
      this.lineas().every((l) => this.bancos(l.cuenta).length <= 1 || l.idCuentaBancaria !== null),
  );
  private espera: ReturnType<typeof setTimeout> | undefined;
  private peticion = 0;

  constructor() {
    inject(Syncfusion).preparar();
  }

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

  /** Vuelve a pedir las cuentas y bancos (sin tocar lo escrito). */
  protected async recargarOpciones(): Promise<void> {
    try {
      this.op.set(await this.api.opciones());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected linea(i: number): Linea | undefined {
    return this.lineas()[i];
  }

  protected readonly nombreTercero = (x: TerceroEgreso | string | null): string =>
    typeof x === 'string' ? x : (x?.nombre ?? '');

  protected valida(l: Linea): boolean {
    return valorLineaValido(l);
  }

  protected bancos(cuenta: string): Array<{ id: number; nombre: string }> {
    return this.op()?.bancosPorCuenta[cuenta.trim()] ?? [];
  }

  protected cambiarTipo(t: TipoTerceroEgreso): void {
    this.tipo.set(t);
    this.tercero.set(null);
    this.buscarTercero.set('');
    this.terceros.set([]);
    this.facturas.set([]);
    this.lineas.update((ls) => ls.map((l) => ({ ...l, idFactura: null })));
  }

  protected escribirTercero(texto: string | TerceroEgreso): void {
    if (typeof texto !== 'string') return;
    this.buscarTercero.set(texto);
    this.tercero.set(null);
    this.facturas.set([]);
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.pedirTerceros(texto.trim()), 250);
  }

  private async pedirTerceros(q: string): Promise<void> {
    const n = ++this.peticion;
    if (q.length < 2) return this.terceros.set([]);
    try {
      const r = await this.api.terceros(this.tipo(), q);
      if (n === this.peticion) this.terceros.set(r);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected async elegirTercero(x: TerceroEgreso): Promise<void> {
    this.tercero.set(x);
    this.facturas.set([]);
    if (this.tipo() !== 'proveedor') return;
    try {
      this.facturas.set(await this.api.facturasPendientes(x.id));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected escribirCuenta(i: number, texto: string | CuentaContable): void {
    if (typeof texto !== 'string') return;
    this.cambiar(i, { cuenta: texto, nombreCuenta: '', idCuentaBancaria: null });
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.pedirCuentas(texto.trim()), 250);
  }

  private async pedirCuentas(q: string): Promise<void> {
    const n = ++this.peticion;
    if (q.length < 2) return this.cuentasBuscadas.set([]);
    try {
      const r = await this.api.cuentas(q);
      if (n === this.peticion) this.cuentasBuscadas.set(r);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected elegirCuenta(i: number, c: CuentaContable): void {
    this.cambiar(i, { cuenta: c.codigo, nombreCuenta: c.nombre, idCuentaBancaria: null });
  }

  /** Cruzar una factura: el detalle es su ref y el valor, su saldo (al débito). */
  protected elegirFactura(i: number, id: number | null): void {
    const f = this.facturas().find((x) => x.id === id);
    this.cambiar(
      i,
      f
        ? {
            idFactura: f.id,
            detalle: f.ref,
            debito: this.lineas()[i]?.debito || f.pendiente,
            credito: '',
          }
        : { idFactura: null },
    );
  }

  protected cambiar(i: number, c: Partial<Linea>): void {
    this.lineas.update((ls) => ls.map((l, j) => (j === i ? { ...l, ...c } : l)));
  }

  protected agregarLinea(): void {
    // La nueva línea propone lo que falta para cuadrar.
    const d = this.dif();
    const nueva = { ...lineaVacia(), descripcion: this.lineas().at(-1)?.descripcion ?? '' };
    if (d < 0) nueva.debito = textoCentavos(-d);
    if (d > 0) nueva.credito = textoCentavos(d);
    this.enfocarAlPintar = true;
    this.lineas.update((ls) => [...ls, nueva]);
  }

  /** Al pintar la grilla tras agregar una línea, el foco va a la cuenta de la nueva. */
  protected alPintar(): void {
    if (!this.enfocarAlPintar) return;
    this.enfocarAlPintar = false;
    this.enfocarUltimo('input.cuenta');
  }

  protected quitarLinea(i: number): void {
    this.lineas.update((ls) => ls.filter((_, j) => j !== i));
  }

  protected cambiarMedio(i: number, c: Partial<MedioLibre>): void {
    this.medios.update((ms) => ms.map((m, j) => (j === i ? { ...m, ...c } : m)));
  }

  protected agregarMedio(): void {
    const usadas = new Set(this.medios().map((m) => m.idCuenta));
    const libre = this.op()?.cuentas.find((c) => c.conCuentaContable && !usadas.has(c.id));
    const d = this.dif();
    this.medios.update((ms) => [
      ...ms,
      { idCuenta: libre?.id ?? null, valor: d > 0 ? textoCentavos(d) : '' },
    ]);
  }

  protected quitarMedio(i: number): void {
    this.medios.update((ms) => ms.filter((_, j) => j !== i));
  }

  private enfocarUltimo(selector: string): void {
    setTimeout(() => {
      const xs = this.elemento.nativeElement.querySelectorAll<HTMLInputElement>(selector);
      xs[xs.length - 1]?.focus();
    });
  }

  /** Ctrl+S registra, Esc cancela, Enter pasa al siguiente campo. */
  protected teclado(e: KeyboardEvent): void {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void this.registrar();
      return;
    }
    if (e.key === 'Escape' && !(e.target as HTMLElement | null)?.closest('mat-autocomplete')) {
      e.preventDefault();
      this.cancelar.emit();
      return;
    }
    const origen = e.target as HTMLElement | null;
    // Enter en el autocompletado elige la opción; en los demás campos, pasa al siguiente.
    if (
      e.key === 'Enter' &&
      origen?.hasAttribute('data-campo') &&
      !origen.getAttribute('aria-activedescendant')
    ) {
      e.preventDefault();
      const campos = [
        ...this.elemento.nativeElement.querySelectorAll<HTMLInputElement>('[data-campo]'),
      ].filter((x) => !x.disabled);
      campos[campos.indexOf(origen as HTMLInputElement) + 1]?.focus();
    }
  }

  /**
   * Teclas en las casillas de la grilla: las del formulario (Ctrl+S, Esc, Enter) y ↑ ↓ entre
   * líneas. No llegan a la grilla de Syncfusion, que se llevaría el foco a sus celdas.
   */
  protected teclaCelda(e: KeyboardEvent): void {
    e.stopPropagation();
    // Ya la atendió el autocompletado (elegir con Enter, cerrar con Esc, moverse por las opciones).
    if (e.defaultPrevented) return;
    this.teclado(e);
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const actual = e.target as HTMLElement;
    if (!(actual instanceof HTMLInputElement) || actual.classList.contains('cuenta')) return;
    const clase = ['detalle', 'descripcion', 'debito', 'credito', 'base'].find((c) =>
      actual.classList.contains(c),
    );
    const grilla = actual.closest('ejs-grid');
    if (!clase || !grilla) return;
    const todas = [...grilla.querySelectorAll<HTMLInputElement>(`input.campo.${clase}`)].filter(
      (x) => !x.disabled,
    );
    const destino = todas[todas.indexOf(actual) + (e.key === 'ArrowDown' ? 1 : -1)];
    if (!destino) return;
    e.preventDefault();
    destino.focus();
    destino.select();
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    const facturas = new Map(this.facturas().map((f) => [f.id, f.ref]));
    void vista.exportar(
      formato,
      this.lineas().map((l) => ({
        cuenta: l.nombreCuenta ? `${l.cuenta} ${l.nombreCuenta}` : l.cuenta,
        detalle: l.detalle,
        descripcion: l.descripcion,
        debito: l.debito,
        credito: l.credito,
        base: l.base,
        banco:
          (l.idCuentaBancaria !== null
            ? this.bancos(l.cuenta).find((b) => b.id === l.idCuentaBancaria)?.nombre
            : l.idFactura !== null
              ? facturas.get(l.idFactura)
              : this.bancos(l.cuenta)[0]?.nombre) ?? '',
      })),
      'egreso-libre-lineas',
    );
  }

  protected async registrar(): Promise<void> {
    const t = this.tercero();
    if (!this.listo() || this.ocupado() || !t) return;
    this.ocupado.set(true);
    this.error.set(null);
    const num = (v: string) => v.trim().replace(',', '.');
    try {
      const r = await this.api.registrar({
        tipoTercero: this.tipo(),
        idTercero: t.id,
        fecha: this.fecha(),
        observacion: this.observacion().trim(),
        medios: this.medios().map((m) => ({ idCuenta: m.idCuenta as number, valor: num(m.valor) })),
        lineas: this.lineas().map((l) => ({
          cuenta: l.cuenta.trim(),
          detalle: l.detalle.trim(),
          descripcion: l.descripcion.trim(),
          ...(num(l.debito) ? { debito: num(l.debito) } : {}),
          ...(num(l.credito) ? { credito: num(l.credito) } : {}),
          ...(num(l.base) ? { base: num(l.base) } : {}),
          ...(l.idCuentaBancaria !== null ? { idCuentaBancaria: l.idCuentaBancaria } : {}),
          ...(l.idFactura !== null ? { idFactura: l.idFactura } : {}),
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
