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
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { formatoPesos } from '../terceros/formato-tercero';
import { ComprasApi, type PropuestaNotaCredito } from './compras-api';
import { aDecimal, decimalCorto, decimalValido } from './numeros-compra';

const hoy = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

type LineaPropuesta = PropuestaNotaCredito['lineas'][number];
/** Línea en la grilla: números para ordenar y filtrar; `i` es su índice en la propuesta. */
interface Fila extends LineaPropuesta {
  i: number;
  productoTexto: string;
  cantidadN: number;
  restanteN: number;
  precioN: number;
  agotada: boolean;
}

/** La nota creada (en borrador): la ficha la abre en su pestaña. */
export interface NotaProveedorCreada {
  id: number;
  ref: string;
  soporte: boolean;
}

/**
 * Nota crédito (o nota de ajuste del documento soporte) de una factura de proveedor (integros:
 * «Crear nota crédito» con las líneas de la factura). Se abre en su propia pestaña junto al título
 * de la ficha y ocupa todo el espacio, con fondo ámbar. Arriba la ref. de la nota del proveedor (R),
 * su fecha (H) y la etiqueta (E); por producto, cuánto se acredita: Agregar todos (O), Quitar todos
 * (Q), el botón de cada fila o + / − en la cantidad; la fila agregada se resalta en verde y la que
 * tiene el foco, en azul. Sin productos la nota queda vacía y las líneas se agregan en su ficha.
 * G o Ctrl+S la crean en borrador: la pestaña pasa a mostrarla para revisarla y validarla.
 * En las cantidades, ↑/↓ y Enter recorren la columna.
 */
@Component({
  selector: 'erp-nota-credito-proveedor',
  imports: [
    Atajo,
    BarraGrilla,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section
      class="nota"
      [attr.aria-label]="nombre()"
      (keydown.control.s)="atajoCrear($event)"
      (keydown.meta.s)="atajoCrear($event)"
    >
      <header class="encabezado">
        <div class="titulo">
          <mat-icon>undo</mat-icon>
          <div>
            <span class="tipo">{{ nombre() }}</span>
            <strong>Sobre la factura {{ refFactura() }}</strong>
          </div>
        </div>
        @if (p(); as p) {
          <div class="totales">
            <span>Proveedor <strong>{{ p.proveedor }}</strong></span>
            <span
              >Líneas <strong>{{ agregadas() }} de {{ p.lineas.length }}</strong></span
            >
            <span class="nota-total"
              >A acreditar (aprox.)
              <strong class="moneda">{{ pesos(totales().total + '') }}</strong></span
            >
          </div>
        }
      </header>
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      @if (p(); as p) {
        <div class="cabecera">
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Ref. de la nota del proveedor</mat-label>
            <input
              matInput
              required
              maxlength="255"
              erpAtajo="R"
              erpAtajoEtiqueta="Ref. de la nota del proveedor"
              [ngModel]="refProveedor()"
              (ngModelChange)="refProveedor.set($event)"
            />
          </mat-form-field>
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Fecha de la nota</mat-label>
            <input
              matInput
              type="date"
              required
              erpAtajo="H"
              erpAtajoEtiqueta="Fecha de la nota"
              [max]="maximo"
              [ngModel]="fecha()"
              (ngModelChange)="fecha.set($event)"
            />
            @if (fecha() > maximo) {
              <mat-error>No puede ser futura</mat-error>
            }
          </mat-form-field>
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Etiqueta</mat-label>
            <input
              matInput
              maxlength="255"
              erpAtajo="E"
              erpAtajoEtiqueta="Etiqueta"
              [ngModel]="etiqueta()"
              (ngModelChange)="etiqueta.set($event)"
            />
          </mat-form-field>
          @if (p.soporte) {
            <p class="ayuda">
              Es la nota de ajuste del documento soporte ante la DIAN: al validarla se numera con la
              resolución de notas de ajuste.
            </p>
          }
        </div>
        <div class="herramientas">
          <button
            mat-stroked-button
            erpAtajo="O"
            erpAtajoEtiqueta="Agregar todos los productos (todo lo que queda)"
            (click)="todo()"
            [disabled]="ocupado() || !hayRestante()"
          >
            <mat-icon>playlist_add</mat-icon> Agregar todos
          </button>
          <button
            mat-stroked-button
            erpAtajo="Q"
            erpAtajoEtiqueta="Quitar todos los productos"
            (click)="quitarTodos()"
            [disabled]="ocupado() || agregadas() === 0"
          >
            <mat-icon>playlist_remove</mat-icon> Quitar todos
          </button>
          <span class="alcance" [class]="'alcance ' + alcance().clase">{{ alcance().texto }}</span>
          <span class="ayuda"
            >En A acreditar: ↑/↓ y Enter recorren la columna; + agrega lo que queda del producto y −
            lo quita.</span
          >
        </div>
        <div class="grilla">
          <ejs-grid
            erpVistaGrilla="compras-nota-credito-lineas"
            #vista="vistaGrilla"
            [dataSource]="filas()"
            locale="es"
            height="100%"
            [allowPaging]="p.lineas.length > 500"
            [pageSettings]="{ pageSize: 500, pageSizes: [100, 500, 1000] }"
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
                field="productoTexto"
                headerText="Producto"
                minWidth="180"
                [clipMode]="'EllipsisWithTooltip'"
              >
                <ng-template #template let-x>
                  @if (x.ref) {
                    <strong>{{ x.ref }}</strong>
                  }
                  {{ x.producto }}
                  @if (x.agotada) {
                    <span class="pista">ya acreditado</span>
                  }
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="productoTexto" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column
                field="precioN"
                headerText="Precio"
                width="120"
                textAlign="Right"
                type="number"
              >
                <ng-template #template let-x>{{ pesos(x.precio) }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="precioN" tipo="numero" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="descuento" headerText="Desc. %" width="85" textAlign="Right">
                <ng-template #template let-x>{{
                  +x.descuento ? corto(x.descuento) : ''
                }}</ng-template>
              </e-column>
              <e-column
                field="cantidadN"
                headerText="Facturado"
                width="95"
                textAlign="Right"
                type="number"
              >
                <ng-template #template let-x>{{ corto(x.cantidad) }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="cantidadN" tipo="numero" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column
                field="restanteN"
                headerText="Queda"
                width="90"
                textAlign="Right"
                type="number"
              >
                <ng-template #template let-x>{{ corto(x.restante) }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="restanteN" tipo="numero" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column
                field="aAcreditar"
                headerText="A acreditar"
                width="120"
                textAlign="Right"
                [allowFiltering]="false"
                [allowSorting]="false"
              >
                <ng-template #template let-x>
                  <input
                    class="cantidad"
                    [class.mal]="!valida(x.i)"
                    [class.agregada]="agregada(x.i)"
                    inputmode="decimal"
                    placeholder="0"
                    [disabled]="x.agotada"
                    [ngModel]="cantidades()[x.i]"
                    (ngModelChange)="cambiar(x.i, $event)"
                    (keydown)="teclaCelda($event, x)"
                    (click)="$event.stopPropagation()"
                    [attr.aria-label]="'A acreditar de ' + x.producto"
                  />
                </ng-template>
              </e-column>
              <e-column
                field="valor"
                headerText="Valor"
                width="120"
                textAlign="Right"
                [allowFiltering]="false"
                [allowSorting]="false"
              >
                <ng-template #template let-x>{{
                  valorLinea(x.i) > 0 ? pesos(valorLinea(x.i) + '') : ''
                }}</ng-template>
              </e-column>
              <e-column
                field="accion"
                headerText=""
                width="105"
                [allowFiltering]="false"
                [allowSorting]="false"
              >
                <ng-template #template let-x>
                  @if (!x.agotada) {
                    @if (agregada(x.i)) {
                      <button
                        type="button"
                        class="accion quitar"
                        (click)="quitar(x.i); $event.stopPropagation()"
                        [attr.aria-label]="'Quitar ' + x.producto"
                      >
                        <mat-icon>remove_circle_outline</mat-icon> Quitar
                      </button>
                    } @else {
                      <button
                        type="button"
                        class="accion"
                        (click)="agregar(x); $event.stopPropagation()"
                        [attr.aria-label]="'Agregar ' + x.producto"
                      >
                        <mat-icon>add_circle_outline</mat-icon> Agregar
                      </button>
                    }
                  }
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
        </div>
        <footer class="pie">
          <span class="desglose">
            Subtotal <strong>{{ pesos(totales().subtotal + '') }}</strong> · IVA
            <strong>{{ pesos(totales().iva + '') }}</strong>
            <span class="pista">(antes de retenciones; se recalculan al crearla)</span>
          </span>
          <div class="acciones">
            <button mat-stroked-button (click)="cancelar.emit()" [disabled]="ocupado()">
              Cancelar
            </button>
            <button
              mat-flat-button
              erpAtajo="G"
              [erpAtajoEtiqueta]="'Crear la ' + nombre().toLowerCase() + ' en borrador'"
              (click)="crear()"
              [disabled]="ocupado() || !lista()"
            >
              <mat-icon>undo</mat-icon> Crear {{ nombre().toLowerCase() }}
            </button>
          </div>
        </footer>
      }
    </section>
  `,
  styles: `
    /* Ocupa todo el espacio de la ficha, con fondo propio para no confundirla con la factura. */
    :host {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-height: 0;
      background: var(--erp-nota-fondo);
      border-top: 3px solid var(--erp-nota);
    }
    .nota {
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
      flex: 1;
      min-height: 0;
      padding: 0.75rem 1rem;
    }
    .nota > * {
      flex-shrink: 0;
    }
    .encabezado {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem 1.5rem;
    }
    .titulo {
      display: flex;
      align-items: center;
      gap: 0.6rem;
      color: var(--erp-nota);
    }
    .titulo div {
      display: flex;
      flex-direction: column;
    }
    .tipo {
      font-size: 0.75rem;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .totales {
      display: flex;
      flex-wrap: wrap;
      gap: 0.4rem 1.5rem;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .totales span {
      display: flex;
      align-items: baseline;
      gap: 0.4rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .totales strong {
      color: var(--mat-sys-on-surface);
    }
    .nota-total strong {
      font-size: 1.15rem;
      color: var(--erp-nota) !important;
    }
    .cabecera {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(18rem, 1fr));
      gap: 0.5rem 1rem;
      align-items: center;
    }
    .herramientas {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 0.75rem;
    }
    .ayuda {
      margin: 0;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .alcance {
      padding: 0.15rem 0.6rem;
      font-weight: 600;
    }
    .alcance.completa {
      color: var(--erp-exito);
      background: var(--erp-exito-fondo);
    }
    .alcance.parcial {
      color: var(--erp-nota);
      background: var(--mat-sys-surface);
    }
    .alcance.vacia {
      color: var(--mat-sys-on-surface-variant);
      background: var(--mat-sys-surface-container);
    }
    /* La grilla toma el alto que queda y se desplaza sola. */
    .nota > .grilla {
      flex: 1 1 0;
      min-height: 10rem;
    }
    .pie {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem;
      padding-top: 0.6rem;
      border-top: 1px solid var(--erp-nota-borde);
    }
    .desglose {
      font-variant-numeric: tabular-nums;
      color: var(--mat-sys-on-surface-variant);
    }
    .desglose strong {
      color: var(--mat-sys-on-surface);
    }
    .acciones {
      display: flex;
      gap: 0.75rem;
      margin-left: auto;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      color: var(--mat-sys-error);
    }
    .cantidad {
      width: 6rem;
      padding: 0.25rem 0.4rem;
      border: 1px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface);
      color: inherit;
      font: inherit;
      text-align: right;
    }
    .cantidad.agregada {
      border-color: var(--erp-exito);
      font-weight: 600;
    }
    .cantidad.mal {
      border-color: var(--mat-sys-error);
    }
    .pista {
      margin-left: 0.4rem;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .accion {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
      padding: 0.15rem 0.4rem;
      border: 0;
      background: transparent;
      color: var(--erp-exito);
      font: inherit;
      font-size: 0.85rem;
      cursor: pointer;
    }
    .accion.quitar {
      color: var(--mat-sys-error);
    }
    .accion mat-icon {
      font-size: 1.1rem;
      width: 1.1rem;
      height: 1.1rem;
    }
    /* Fila agregada a la nota: verde, con un destello al agregarla. Con !important para ganarle
       al hover de Syncfusion (selector con muchos :not). */
    :host ::ng-deep .e-grid .e-row:has(input.cantidad.agregada) td.e-rowcell {
      background: var(--erp-fila-agregada) !important;
      animation: erp-fila-destello 900ms ease-out;
    }
    /* Fila con el foco (en la cantidad, sus botones o la celda): azul y una marca a la izquierda. */
    :host ::ng-deep .e-grid .e-row:focus-within td.e-rowcell {
      background: var(--erp-fila-foco) !important;
    }
    :host ::ng-deep .e-grid .e-row:has(input.cantidad.agregada):focus-within td.e-rowcell {
      background: color-mix(in srgb, #1565c0 30%, var(--erp-fila-agregada)) !important;
    }
    :host ::ng-deep .e-grid .e-row:focus-within td.e-rowcell:first-child {
      box-shadow: inset 4px 0 0 #1565c0;
    }
    @keyframes erp-fila-destello {
      from {
        background: color-mix(in srgb, #1b7f3b 50%, var(--mat-sys-surface));
      }
    }
    @media (prefers-reduced-motion: reduce) {
      :host ::ng-deep .e-grid .e-row td.e-rowcell {
        animation: none !important;
      }
    }
  `,
})
export class NotaCreditoProveedor implements OnInit {
  private readonly api = inject(ComprasApi);
  readonly idFactura = input.required<number>();
  /** Número de la factura, para el encabezado. */
  readonly refFactura = input('');
  readonly creada = output<NotaProveedorCreada>();
  readonly cancelar = output<void>();

  protected readonly pesos = formatoPesos;
  protected readonly corto = decimalCorto;
  protected readonly maximo = hoy();
  protected readonly filtros = new FiltrosGrilla();
  protected readonly p = signal<PropuestaNotaCredito | null>(null);
  protected readonly cantidades = signal<string[]>([]);
  protected readonly refProveedor = signal('');
  protected readonly fecha = signal(hoy());
  protected readonly etiqueta = signal('');
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly nombre = computed(() => (this.p()?.soporte ? 'Nota de ajuste' : 'Nota crédito'));

  protected readonly filas = computed<Fila[]>(() =>
    (this.p()?.lineas ?? [])
      .map((l, i) => ({
        ...l,
        i,
        productoTexto: `${l.ref ?? ''} ${l.producto}`.trim(),
        cantidadN: Number(l.cantidad),
        restanteN: Number(l.restante),
        precioN: Number(l.precio),
        agotada: +l.restante <= 0,
      }))
      .filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );

  protected readonly hayRestante = computed(() =>
    (this.p()?.lineas ?? []).some((l) => +l.restante > 0),
  );

  /** Líneas con cantidad a acreditar. */
  protected readonly agregadas = computed(
    () => this.cantidades().filter((_, i) => this.cantidad(i) > 0).length,
  );

  /** Subtotal, IVA y total aproximados (el servidor recalcula con retenciones al crearla). */
  protected readonly totales = computed(() => {
    this.cantidades();
    let subtotal = 0;
    let iva = 0;
    (this.p()?.lineas ?? []).forEach((l, i) => {
      const v = this.valorLinea(i);
      subtotal += v;
      iva += (v * Number(l.iva)) / 100;
    });
    const r = (x: number) => Math.round(x * 100) / 100;
    return { subtotal: r(subtotal), iva: r(iva), total: r(subtotal + iva) };
  });

  /** Completa: todo lo que queda de cada producto; parcial: algo; vacía: nada. */
  protected readonly alcance = computed(() => {
    this.cantidades();
    const conRestante = (this.p()?.lineas ?? [])
      .map((l, i) => ({ l, i }))
      .filter(({ l }) => +l.restante > 0);
    const algo = conRestante.some(({ i }) => this.cantidad(i) > 0);
    const todo =
      conRestante.length > 0 &&
      conRestante.every(({ l, i }) => Math.abs(this.cantidad(i) - Number(l.restante)) < 1e-9);
    return !algo
      ? { clase: 'vacia', texto: 'Sin productos: la nota queda vacía' }
      : todo
        ? { clase: 'completa', texto: 'Completa: acredita todo lo que queda de la factura' }
        : { clase: 'parcial', texto: 'Parcial' };
  });

  protected readonly lista = computed(
    () =>
      !!this.p() &&
      this.refProveedor().trim() !== '' &&
      !!this.fecha() &&
      this.fecha() <= this.maximo &&
      (this.p()?.lineas ?? []).every((_, i) => this.valida(i)),
  );

  constructor() {
    inject(Syncfusion).preparar();
  }

  ngOnInit(): void {
    void this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.error.set(null);
    try {
      const p = await this.api.propuestaNotaCredito(this.idFactura());
      this.p.set(p);
      this.fecha.set(p.cabecera.fecha || hoy());
      this.cantidades.set(p.lineas.map(() => ''));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  /** Cantidad escrita como número (0 si vacía o inválida). */
  private cantidad(i: number): number {
    const t = (this.cantidades()[i] ?? '').trim();
    return t && decimalValido(t) ? Number(aDecimal(t)) : 0;
  }

  protected agregada(i: number): boolean {
    return this.cantidad(i) > 0;
  }

  protected valida(i: number): boolean {
    const t = (this.cantidades()[i] ?? '').trim();
    if (!t) return true;
    if (!decimalValido(t)) return false;
    return +aDecimal(t) <= +(this.p()?.lineas[i]?.restante ?? 0);
  }

  /** Valor sin IVA de lo que se acredita del producto (precio con su descuento). */
  protected valorLinea(i: number): number {
    const l = this.p()?.lineas[i];
    if (!l) return 0;
    return this.cantidad(i) * Number(l.precio) * (1 - Number(l.descuento) / 100);
  }

  protected cambiar(i: number, v: string): void {
    this.cantidades.update((c) => c.map((x, j) => (j === i ? v : x)));
  }

  /** Agrega todo lo que queda del producto. */
  protected agregar(f: Fila): void {
    if (f.agotada) return;
    this.cambiar(f.i, decimalCorto(f.restante));
  }

  protected quitar(i: number): void {
    this.cambiar(i, '');
  }

  protected todo(): void {
    this.cantidades.set(
      (this.p()?.lineas ?? []).map((l) => (+l.restante > 0 ? decimalCorto(l.restante) : '')),
    );
  }

  protected quitarTodos(): void {
    this.cantidades.update((c) => c.map(() => ''));
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filas().map((l) => ({
        ...l,
        aAcreditar: this.cantidades()[l.i] ?? '',
        valor: this.valorLinea(l.i) || '',
      })),
      `nota-credito-${this.refFactura()}`,
    );
  }

  protected teclaCelda(e: KeyboardEvent, f: Fila): void {
    e.stopPropagation();
    // + agrega lo que queda del producto y − lo quita (la cantidad solo admite dígitos y coma).
    if (!e.ctrlKey && !e.altKey && !e.metaKey && (e.key === '+' || e.key === '-')) {
      e.preventDefault();
      if (e.key === '+') this.agregar(f);
      else this.quitar(f.i);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
      this.atajoCrear(e);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key) || e.altKey || e.ctrlKey) return;
    const actual = e.target as HTMLInputElement;
    const grilla = actual.closest('ejs-grid');
    if (!grilla) return;
    // Las filas en el orden en pantalla (la grilla puede estar ordenada o filtrada).
    const todas = [...grilla.querySelectorAll<HTMLInputElement>('input.cantidad')].filter(
      (x) => !x.disabled,
    );
    const paso = e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey) ? -1 : 1;
    const destino = todas[todas.indexOf(actual) + paso];
    if (e.key === 'Enter') e.preventDefault();
    if (destino) {
      e.preventDefault();
      destino.focus();
      destino.select();
    }
  }

  protected atajoCrear(ev: Event): void {
    ev.preventDefault();
    if (this.lista() && !this.ocupado()) void this.crear();
  }

  protected async crear(): Promise<void> {
    const p = this.p();
    if (!p || !this.lista()) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.crearNotaCredito({
        idOrigen: p.idOrigen,
        refProveedor: this.refProveedor().trim(),
        etiqueta: this.etiqueta().trim(),
        fecha: this.fecha(),
        condicionPago: p.cabecera.condicionPago,
        modoPago: p.cabecera.modoPago,
        cuenta: p.cabecera.cuenta,
        lineas: p.lineas
          .map((l, i) => ({ idLinea: l.idLinea, cantidad: (this.cantidades()[i] ?? '').trim() }))
          .filter((l) => l.cantidad !== '' && decimalValido(l.cantidad, { positivo: true }))
          .map((l) => ({ ...l, cantidad: aDecimal(l.cantidad) })),
      });
      this.creada.emit({ ...r, soporte: p.soporte });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
