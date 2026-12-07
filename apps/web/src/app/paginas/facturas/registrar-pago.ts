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
import {
  FilterService,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { InputMoneda } from '../../nucleo/moneda/input-moneda';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { formatoPesos } from '../terceros/formato-tercero';
import { FacturasApi, type OpcionesPago, type PagoRegistrado } from './facturas-api';

const VALOR = /^\d{1,15}([.,]\d{1,2})?$/;

interface Linea {
  id: number;
  ref: string;
  pendiente: string;
  marcada: boolean;
  valor: string;
  descuento: string;
}

const VACIA: Linea = { id: 0, ref: '', pendiente: '0', marcada: false, valor: '', descuento: '' };

const num = (v: string) => Number(v.trim().replace(',', '.'));

/** Factura en la grilla (sin lo que se escribe, que vive en `lineas`): números para ordenar y filtrar. */
interface FilaFactura {
  /** Posición en `lineas`. */
  indice: number;
  id: number;
  ref: string;
  fechaIso: string | null;
  venceIso: string | null;
  total: string;
  totalN: number;
  pendiente: string;
  pendienteN: number;
}

/** Casillas editables de la grilla, en el orden de las columnas (para ← →). */
const CASILLAS = ['celda-pago', 'celda-descuento'] as const;

/**
 * Registrar un pago (custom/integros/facture/paiement.php, pago normal): facturas pendientes del
 * cliente con lo que se paga de cada una, cuenta donde entra el dinero, modo, fecha, número y nota.
 * Deja el pago, su recibo de caja y su asiento como integros. Descuento por pronto pago por factura
 * (si está configurada su cuenta): el valor a pagar se ajusta a lo pendiente menos el descuento.
 *
 * Las facturas van en una grilla (clave de vista `pago-facturas`) con filtros, exportar y las
 * casillas de valor y descuento. Teclado en las casillas: ↑ ↓ y Enter (Mayús+Enter sube) pasan a la
 * misma casilla de la fila vecina; ← → al inicio o al final del texto, a la otra casilla de la fila;
 * Ctrl+S registra. Letras fijas: E cuenta donde entra el dinero, M modo de pago, G registrar.
 */
@Component({
  selector: 'erp-registrar-pago',
  imports: [
    BarraGrilla,
    FiltroColumnaComponente,
    GridModule,
    VistaGrilla,
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    InputMoneda,
    Atajo,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="pago" aria-label="Registrar pago" (keydown.control.s)="atajoRegistrar($event)">
      <h3>Registrar pago</h3>
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      @if (op(); as o) {
        @if (!o.contabilidadActiva) {
          <p class="aviso"><mat-icon>info</mat-icon> {{ o.motivo }}</p>
        } @else {
          <ejs-grid
            erpVistaGrilla="pago-facturas"
            #vista="vistaGrilla"
            [dataSource]="filas()"
            locale="es"
            [allowPaging]="o.facturas.length > 50"
            [pageSettings]="{ pageSize: 50, pageSizes: [25, 50, 100, 500] }"
            [allowSorting]="true"
            [allowFiltering]="true"
            [filterSettings]="{
              type: 'FilterBar',
              showFilterBarOperator: false,
              showFilterBarStatus: false,
            }"
            [allowResizing]="true"
            [allowReordering]="true"
            [showColumnChooser]="true"
            gridLines="Both"
            [enableHover]="true"
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vista"
                [filtrosActivos]="filtros.filtros().size"
                [exportable]="true"
                [ocupado]="ocupado()"
                (excel)="exportar(vista, 'excel')"
                (csv)="exportar(vista, 'csv')"
                (recargar)="cargar()"
                (quitarFiltros)="filtros.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column
                field="id"
                [isPrimaryKey]="true"
                [visible]="false"
                [showInColumnChooser]="false"
              />
              <e-column
                field="marcada"
                headerText="Pagar"
                width="80"
                textAlign="Center"
                [allowFiltering]="false"
                [allowSorting]="false"
              >
                <ng-template #template let-x>
                  <mat-checkbox
                    [checked]="linea(x.indice).marcada"
                    (change)="marcar(x.indice, $event.checked)"
                    (keydown)="teclaCelda($event)"
                    (click)="$event.stopPropagation()"
                    [attr.aria-label]="'Pagar ' + x.ref"
                  />
                </ng-template>
              </e-column>
              <e-column field="ref" headerText="Factura" width="160">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="ref" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="fechaIso" headerText="Fecha" width="120">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="fechaIso" tipo="fecha" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="venceIso" headerText="Vence" width="120">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="venceIso" tipo="fecha" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column
                field="totalN"
                headerText="Total"
                width="140"
                textAlign="Right"
                type="number"
                [visible]="false"
              >
                <ng-template #template let-x>{{ pesos(x.total) }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="totalN" tipo="numero" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column
                field="pendienteN"
                headerText="Pendiente"
                width="140"
                textAlign="Right"
                type="number"
              >
                <ng-template #template let-x>{{ pesos(x.pendiente) }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="pendienteN" tipo="numero" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column
                field="valor"
                headerText="Valor a pagar"
                width="160"
                textAlign="Right"
                [allowFiltering]="false"
                [allowSorting]="false"
              >
                <ng-template #template let-x>
                  <input
                    class="valor celda-pago"
                    [class.mal]="linea(x.indice).marcada && !valida(linea(x.indice))"
                    erpMoneda
                    [disabled]="!linea(x.indice).marcada"
                    [ngModel]="linea(x.indice).valor"
                    (ngModelChange)="cambiarValor(x.indice, $event)"
                    (keydown)="teclaCelda($event)"
                    (click)="$event.stopPropagation()"
                    [attr.aria-label]="'Valor a pagar de ' + x.ref"
                  />
                </ng-template>
              </e-column>
              <e-column
                field="descuento"
                headerText="Descuento"
                width="160"
                textAlign="Right"
                [visible]="o.descuentoDisponible"
                [showInColumnChooser]="o.descuentoDisponible"
                [allowFiltering]="false"
                [allowSorting]="false"
              >
                <ng-template #template let-x>
                  @if (o.descuentoDisponible) {
                    <input
                      class="valor celda-descuento"
                      [class.mal]="linea(x.indice).marcada && !descuentoValido(linea(x.indice))"
                      erpMoneda
                      placeholder="0"
                      [disabled]="!linea(x.indice).marcada"
                      [ngModel]="linea(x.indice).descuento"
                      (ngModelChange)="cambiarDescuento(x.indice, $event)"
                      (keydown)="teclaCelda($event)"
                      (click)="$event.stopPropagation()"
                      [attr.aria-label]="'Descuento de ' + x.ref"
                    />
                  }
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
          <div class="totales">
            <span
              >Total a pagar <strong>{{ pesos(total()) }}</strong></span
            >
            @if (o.descuentoDisponible) {
              <span
                >Descuento <strong>{{ pesos(totalDescuento()) }}</strong></span
              >
            }
          </div>
          <div class="fila">
            <mat-form-field>
              <mat-label>Entra el dinero en</mat-label>
              <mat-select
                erpAtajo="E"
                erpAtajoEtiqueta="Cuenta donde entra el dinero"
                [ngModel]="idCuenta()"
                (ngModelChange)="idCuenta.set($event)"
              >
                @for (c of o.cuentas; track c.id) {
                  <mat-option [value]="c.id" [disabled]="!c.conCuentaContable">
                    {{ c.nombre }}{{ c.conCuentaContable ? '' : ' (sin cuenta contable)' }}
                  </mat-option>
                }
              </mat-select>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Modo de pago</mat-label>
              <mat-select
                erpAtajo="M"
                erpAtajoEtiqueta="Modo de pago"
                [ngModel]="modo()"
                (ngModelChange)="modo.set($event)"
              >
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
          @if (totalDescuento() !== '0.00') {
            <p class="aviso">
              <mat-icon>info</mat-icon> Con descuento, el pago más el descuento debe cubrir todo lo
              pendiente de la factura: queda pagada y el descuento va a la cuenta de descuentos.
            </p>
            <mat-form-field class="ancho">
              <mat-label>Concepto del descuento</mat-label>
              <input
                matInput
                [ngModel]="concepto()"
                (ngModelChange)="concepto.set($event)"
                maxlength="100"
                placeholder="Descuento sobre la factura"
              />
            </mat-form-field>
          }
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
            <button
              mat-flat-button
              erpAtajo="G"
              erpAtajoEtiqueta="Registrar el pago"
              (click)="registrar()"
              [disabled]="!listo() || ocupado()"
            >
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
    .totales {
      display: flex;
      justify-content: flex-end;
      gap: 1.5rem;
      padding: 0.5rem 0.6rem;
      margin-bottom: 0.75rem;
      background: var(--mat-sys-surface-container-high);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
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
  /** Factura desde la que se abre: queda marcada con su pendiente (null: desde Recibos, ninguna). */
  readonly idFactura = input<number | null>(null);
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
  protected readonly concepto = signal('');
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly filtros = new FiltrosGrilla();
  /**
   * Filas de la grilla: solo cambian al cargar o al filtrar (no al escribir: así la grilla no se
   * vuelve a pintar y la casilla no pierde el foco); lo escrito se lee de `lineas` por su índice.
   */
  protected readonly filas = computed<FilaFactura[]>(() =>
    (this.op()?.facturas ?? [])
      .map((f, indice) => ({
        indice,
        id: f.id,
        ref: f.ref,
        fechaIso: f.fecha ? f.fecha.slice(0, 10) : null,
        venceIso: f.vence ? f.vence.slice(0, 10) : null,
        total: f.total,
        totalN: Number(f.total),
        pendiente: f.pendiente,
        pendienteN: Number(f.pendiente),
      }))
      .filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly total = computed(() =>
    this.lineas()
      .filter((l) => l.marcada && this.valida(l))
      .reduce((s, l) => s + num(l.valor), 0)
      .toFixed(2),
  );
  protected readonly totalDescuento = computed(() =>
    this.lineas()
      .filter((l) => l.marcada && l.descuento.trim() !== '' && this.descuentoValido(l))
      .reduce((s, l) => s + num(l.descuento), 0)
      .toFixed(2),
  );
  protected readonly listo = computed(
    () =>
      this.idCuenta() !== null &&
      this.modo() !== null &&
      /^\d{4}-\d{2}-\d{2}$/.test(this.fecha()) &&
      this.lineas().some((l) => l.marcada) &&
      this.lineas().every((l) => !l.marcada || (this.valida(l) && this.descuentoValido(l))),
  );

  constructor() {
    inject(Syncfusion).preparar();
  }

  ngOnInit(): void {
    void this.cargar();
  }

  /** Carga las facturas pendientes; al recargar conserva lo escrito en las que siguen pendientes. */
  protected async cargar(): Promise<void> {
    this.error.set(null);
    try {
      const o = await this.api.opcionesPago(this.idTercero());
      const antes = new Map(this.lineas().map((l) => [l.id, l]));
      this.lineas.set(
        o.facturas.map((f) => {
          const previa = antes.get(f.id);
          if (previa) return { ...previa, ref: f.ref, pendiente: f.pendiente };
          return {
            id: f.id,
            ref: f.ref,
            pendiente: f.pendiente,
            marcada: f.id === this.idFactura(),
            valor: f.id === this.idFactura() ? f.pendiente : '',
            descuento: '',
          };
        }),
      );
      this.op.set(o);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  /** Lo escrito para la factura en la posición `i`. */
  protected linea(i: number): Linea {
    return this.lineas()[i] ?? VACIA;
  }

  /**
   * Teclas en las casillas de la grilla: Ctrl+S registra; ↑ ↓ Enter y ← → (al borde del texto)
   * mueven entre casillas. Las demás teclas son de la casilla: no llegan a la grilla de Syncfusion
   * (que se llevaría el foco a sus celdas).
   */
  protected teclaCelda(e: KeyboardEvent): void {
    e.stopPropagation();
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
      this.atajoRegistrar(e);
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const actual = e.target as HTMLElement;
    if (!(actual instanceof HTMLInputElement) || actual.type === 'checkbox') return;
    const clase = CASILLAS.find((c) => actual.classList.contains(c));
    if (!clase) return;
    const grilla = actual.closest('ejs-grid');
    if (!grilla) return;
    let destino: HTMLInputElement | null = null;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter') {
      const paso = e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey) ? -1 : 1;
      const todas = [...grilla.querySelectorAll<HTMLInputElement>(`input.${clase}`)].filter(
        (x) => !x.disabled,
      );
      destino = todas[todas.indexOf(actual) + paso] ?? null;
      if (e.key === 'Enter') e.preventDefault();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const izquierda = e.key === 'ArrowLeft';
      const borde = izquierda
        ? actual.selectionStart === 0 && actual.selectionEnd === 0
        : actual.selectionStart === actual.value.length;
      if (!borde) return;
      const fila = [
        ...(actual.closest('tr')?.querySelectorAll<HTMLInputElement>('input') ?? []),
      ].filter((x) => CASILLAS.some((c) => x.classList.contains(c)) && !x.disabled);
      destino = fila[fila.indexOf(actual) + (izquierda ? -1 : 1)] ?? null;
    }
    if (!destino) return;
    e.preventDefault();
    destino.focus();
    destino.select();
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filas().map((f) => {
        const l = this.linea(f.indice);
        return {
          ...f,
          marcada: l.marcada ? 'Sí' : 'No',
          valor: l.marcada ? l.valor : '',
          descuento: l.marcada ? l.descuento : '',
        };
      }),
      'pago-facturas',
    );
  }

  protected atajoRegistrar(ev: Event): void {
    ev.preventDefault();
    if (this.listo() && !this.ocupado()) void this.registrar();
  }

  protected valida(l: Linea): boolean {
    const v = l.valor.trim();
    return VALOR.test(v) && num(v) > 0 && num(v) <= Number(l.pendiente);
  }

  /** Sin descuento, o uno que con el valor a pagar cubre exactamente lo pendiente. */
  protected descuentoValido(l: Linea): boolean {
    const d = l.descuento.trim();
    if (d === '') return true;
    return (
      VALOR.test(d) && num(d) > 0 && Math.abs(num(l.valor) + num(d) - Number(l.pendiente)) < 0.005
    );
  }

  /** Al escribir el descuento, el valor a pagar pasa a ser lo pendiente menos el descuento. */
  protected cambiarDescuento(i: number, descuento: string): void {
    this.lineas.update((ls) =>
      ls.map((l, j) => {
        if (j !== i) return l;
        const d = descuento.trim();
        const valor =
          VALOR.test(d) && num(d) > 0 && num(d) < Number(l.pendiente)
            ? (Number(l.pendiente) - num(d)).toFixed(2).replace(/\.00$/, '')
            : d === ''
              ? l.pendiente
              : l.valor;
        return { ...l, descuento, valor };
      }),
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
          .map((l) => ({
            id: l.id,
            valor: l.valor.trim().replace(',', '.'),
            ...(l.descuento.trim() ? { descuento: l.descuento.trim().replace(',', '.') } : {}),
          })),
        idCuenta: cuenta,
        modo,
        fecha: this.fecha(),
        numero: this.numero().trim(),
        nota: this.nota().trim(),
        conceptoDescuento: this.concepto().trim(),
      });
      this.registrado.emit(r);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
