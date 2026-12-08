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
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { formatoPesos } from '../terceros/formato-tercero';
import {
  FacturasApi,
  type LineaNotaCredito,
  type NotaCreditoRegistrada,
  type OpcionesNotaCredito,
} from './facturas-api';

const CANTIDAD = /^\d{1,10}([.,]\d{1,4})?$/;
const num = (v: string) => Number(v.trim().replace(',', '.'));

/** Línea en la grilla: números para ordenar y filtrar. */
interface Fila extends LineaNotaCredito {
  indice: number;
  producto: string;
  quedanN: number;
  precioN: number;
}

/**
 * Nota crédito de la factura de venta (integros: «Crear nota crédito» con las líneas de la factura
 * y su validación). Se abre en su propia pestaña junto al título de la ficha y ocupa todo el
 * espacio, con fondo ámbar. Se elige cuánto devolver de cada línea: Agregar todos (O), Quitar todos
 * (Q), el botón de cada fila o + / − en la cantidad; la fila agregada se resalta en verde y la que
 * tiene el foco, en azul. Luego la bodega a la que vuelve la mercancía (B) y el motivo (M); G o
 * Ctrl+S la crean y validan: consecutivo, asiento, cruce con lo pendiente de la factura y envío a
 * la DIAN. En las cantidades, ↑/↓ y Enter recorren la columna.
 */
@Component({
  selector: 'erp-nota-credito-factura',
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
    MatSelectModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="nota" aria-label="Nota crédito" (keydown.control.s)="atajoCrear($event)">
      <header class="encabezado">
        <div class="titulo">
          <mat-icon>undo</mat-icon>
          <div>
            <span class="tipo">Nota crédito</span>
            <strong>Sobre la factura {{ refFactura() }}</strong>
          </div>
        </div>
        @if (op(); as o) {
          <div class="totales">
            <span>Factura <strong class="moneda">{{ pesos(o.total) }}</strong></span>
            <span>Pendiente <strong class="moneda">{{ pesos(o.pendiente) }}</strong></span>
            <span>Líneas <strong>{{ agregadas() }} de {{ o.lineas.length }}</strong></span>
            <span class="nota-total"
              >Nota (aprox.) <strong class="moneda">{{ pesos(estimado() + '') }}</strong></span
            >
          </div>
        }
      </header>
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      @if (op(); as o) {
        @if (o.bloqueo) {
          <p class="aviso"><mat-icon>info</mat-icon> {{ o.bloqueo }}</p>
          <div>
            <button mat-stroked-button (click)="cancelar.emit()">Cerrar</button>
          </div>
        } @else {
          <div class="herramientas">
            <button
              mat-stroked-button
              erpAtajo="O"
              erpAtajoEtiqueta="Agregar todos los productos (todo lo que queda)"
              (click)="todo()"
              [disabled]="ocupado()"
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
            <span class="ayuda"
              >En Devolver: ↑/↓ y Enter recorren la columna; + agrega la línea completa y − la
              quita.</span
            >
          </div>
          <div class="grilla">
            <ejs-grid
              erpVistaGrilla="factura-nota-credito"
              #vista="vistaGrilla"
              [dataSource]="filas()"
              locale="es"
              height="100%"
              [allowPaging]="o.lineas.length > 100"
              [pageSettings]="{ pageSize: 100, pageSizes: [50, 100, 500] }"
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
                  [ocupado]="ocupado()"
                  (recargar)="cargar()"
                  (quitarFiltros)="filtros.limpiar()"
                />
              </ng-template>
              <e-columns>
                <e-column field="producto" headerText="Producto" minWidth="180" [clipMode]="'EllipsisWithTooltip'">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="producto" tipo="texto" [filtros]="filtros" />
                  </ng-template>
                </e-column>
                <e-column
                  field="precioN"
                  headerText="Precio"
                  width="120"
                  textAlign="Right"
                  type="number"
                >
                  <ng-template #template let-x>{{ pesos(x.subprecio) }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="precioN" tipo="numero" [filtros]="filtros" />
                  </ng-template>
                </e-column>
                <e-column field="descuento" headerText="Desc. %" width="90" textAlign="Right">
                  <ng-template #template let-x>{{
                    +x.descuento ? numero(x.descuento) : ''
                  }}</ng-template>
                </e-column>
                <e-column field="cantidad" headerText="Facturado" width="95" textAlign="Right">
                  <ng-template #template let-x>{{ numero(x.cantidad) }}</ng-template>
                </e-column>
                <e-column
                  field="quedanN"
                  headerText="Quedan"
                  width="90"
                  textAlign="Right"
                  type="number"
                >
                  <ng-template #template let-x>{{ numero(x.quedanN + '') }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="quedanN" tipo="numero" [filtros]="filtros" />
                  </ng-template>
                </e-column>
                <e-column
                  field="devolver"
                  headerText="Devolver"
                  width="120"
                  textAlign="Right"
                  [allowFiltering]="false"
                  [allowSorting]="false"
                >
                  <ng-template #template let-x>
                    @if (x.conLote) {
                      <span class="pista">Con lote: en integros</span>
                    } @else {
                      <input
                        class="cantidad"
                        [class.mal]="!valida(x)"
                        [class.agregada]="agregada(x.indice)"
                        inputmode="decimal"
                        placeholder="0"
                        [disabled]="x.quedanN <= 0"
                        [ngModel]="cantidades()[x.indice]"
                        (ngModelChange)="cambiar(x.indice, $event)"
                        (keydown)="teclaCelda($event, x)"
                        (click)="$event.stopPropagation()"
                        [attr.aria-label]="'Cantidad a devolver de ' + x.producto"
                      />
                    }
                  </ng-template>
                </e-column>
                <e-column
                  field="accion"
                  headerText=""
                  width="105"
                  [allowFiltering]="false"
                  [allowSorting]="false"
                >
                  <ng-template #template let-x>
                    @if (!x.conLote && x.quedanN > 0) {
                      @if (agregada(x.indice)) {
                        <button
                          type="button"
                          class="accion quitar"
                          (click)="quitar(x.indice); $event.stopPropagation()"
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
            @if (o.devuelveInventario) {
              <mat-form-field class="bodega" subscriptSizing="dynamic">
                <mat-label>Bodega que recibe la mercancía</mat-label>
                <mat-select
                  erpAtajo="B"
                  erpAtajoEtiqueta="Bodega"
                  [ngModel]="bodega()"
                  (ngModelChange)="bodega.set($event)"
                >
                  @for (b of o.bodegas; track b.id) {
                    <mat-option [value]="b.id">{{ b.nombre }}</mat-option>
                  }
                </mat-select>
              </mat-form-field>
            }
            <mat-form-field class="motivo" subscriptSizing="dynamic">
              <mat-label>Motivo</mat-label>
              <input
                matInput
                erpAtajo="M"
                erpAtajoEtiqueta="Motivo"
                [ngModel]="motivo()"
                (ngModelChange)="motivo.set($event)"
                maxlength="255"
                placeholder="Devolución, error en el precio…"
              />
            </mat-form-field>
            <div class="acciones">
              <button mat-stroked-button (click)="cancelar.emit()" [disabled]="ocupado()">
                Cancelar
              </button>
              <button
                mat-flat-button
                erpAtajo="G"
                erpAtajoEtiqueta="Crear la nota crédito"
                (click)="crear()"
                [disabled]="ocupado() || !lista()"
              >
                <mat-icon>undo</mat-icon> Crear nota crédito
              </button>
            </div>
          </footer>
        }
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
      color: var(--erp-nota);
    }
    .herramientas {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 0.75rem;
    }
    .ayuda {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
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
    .bodega {
      width: 20rem;
    }
    .motivo {
      flex: 1;
      min-width: 16rem;
    }
    .acciones {
      display: flex;
      gap: 0.75rem;
      margin-left: auto;
    }
    .error,
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
    }
    .error {
      color: var(--mat-sys-error);
    }
    .aviso {
      color: var(--erp-nota);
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
export class NotaCreditoFactura implements OnInit {
  private readonly api = inject(FacturasApi);
  readonly idFactura = input.required<number>();
  /** Número de la factura, para el encabezado. */
  readonly refFactura = input('');
  readonly creada = output<NotaCreditoRegistrada>();
  readonly cancelar = output<void>();

  protected readonly pesos = formatoPesos;
  protected readonly filtros = new FiltrosGrilla();
  protected readonly op = signal<OpcionesNotaCredito | null>(null);
  protected readonly cantidades = signal<string[]>([]);
  protected readonly bodega = signal<number>(0);
  protected readonly motivo = signal('');
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly filas = computed<Fila[]>(() =>
    (this.op()?.lineas ?? [])
      .map((l, indice) => ({
        ...l,
        indice,
        producto: [l.ref, l.etiqueta ?? l.descripcion].filter(Boolean).join(' '),
        quedanN: Math.max(0, num(l.cantidad) - num(l.devuelta)),
        precioN: num(l.subprecio),
      }))
      .filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );

  /** Total aproximado (el definitivo lo calcula el servidor con el redondeo de Dolibarr). */
  protected readonly estimado = computed(() => {
    const ls = this.op()?.lineas ?? [];
    const c = this.cantidades();
    let total = 0;
    ls.forEach((l, i) => {
      const q = num(c[i] ?? '');
      if (!(q > 0)) return;
      total +=
        q === num(l.cantidad)
          ? num(l.totalConIva)
          : Math.round(num(l.subprecio) * q * (1 - num(l.descuento) / 100) * (1 + num(l.iva) / 100) * 100) /
            100;
    });
    return -total;
  });

  /** Líneas con cantidad a devolver. */
  protected readonly agregadas = computed(
    () => this.cantidades().filter((c) => num(c ?? '') > 0).length,
  );

  protected readonly lista = computed(() => {
    const ls = this.op()?.lineas ?? [];
    const c = this.cantidades();
    const alguna = ls.some((_, i) => num(c[i] ?? '') > 0);
    const validas = this.filas().every((f) => this.valida(f));
    const bodegaOk = !this.op()?.devuelveInventario || this.bodega() > 0;
    return alguna && validas && bodegaOk && this.motivo().trim().length >= 3;
  });

  constructor() {
    inject(Syncfusion).preparar();
  }

  ngOnInit(): void {
    void this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.error.set(null);
    try {
      const o = await this.api.opcionesNotaCredito(this.idFactura());
      this.op.set(o);
      this.cantidades.set(o.lineas.map(() => ''));
      this.bodega.set(o.bodega ?? o.bodegas[0]?.id ?? 0);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected numero(t: string): string {
    const n = Number(t);
    return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 4 }) : t;
  }

  protected valida(f: Fila): boolean {
    const v = (this.cantidades()[f.indice] ?? '').trim();
    if (v === '') return true;
    return CANTIDAD.test(v) && num(v) <= f.quedanN + 1e-9;
  }

  protected cambiar(indice: number, v: string): void {
    this.cantidades.update((c) => c.map((x, i) => (i === indice ? v : x)));
  }

  protected todo(): void {
    const ls = this.op()?.lineas ?? [];
    this.cantidades.set(
      ls.map((l) => {
        const q = Math.max(0, num(l.cantidad) - num(l.devuelta));
        return l.conLote || q <= 0 ? '' : String(q);
      }),
    );
  }

  protected agregada(indice: number): boolean {
    return num(this.cantidades()[indice] ?? '') > 0;
  }

  /** Agrega la línea completa (todo lo que queda por devolver). */
  protected agregar(f: Fila): void {
    if (f.conLote || f.quedanN <= 0) return;
    this.cambiar(f.indice, String(f.quedanN));
  }

  protected quitar(indice: number): void {
    this.cambiar(indice, '');
  }

  protected quitarTodos(): void {
    this.cantidades.update((c) => c.map(() => ''));
  }

  protected teclaCelda(e: KeyboardEvent, f?: Fila): void {
    e.stopPropagation();
    // + agrega la línea completa y − la quita (la cantidad solo admite dígitos y coma).
    if (f && !e.ctrlKey && !e.altKey && !e.metaKey && (e.key === '+' || e.key === '-')) {
      e.preventDefault();
      if (e.key === '+') this.agregar(f);
      else this.quitar(f.indice);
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
    const o = this.op();
    if (!o || !this.lista()) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const c = this.cantidades();
      const r = await this.api.crearNotaCredito(this.idFactura(), {
        lineas: o.lineas
          .map((l, i) => ({ idLinea: l.id, cantidad: (c[i] ?? '').trim().replace(',', '.') }))
          .filter((l) => num(l.cantidad) > 0),
        bodega: o.devuelveInventario ? this.bodega() : 0,
        motivo: this.motivo().trim(),
      });
      this.creada.emit(r);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
