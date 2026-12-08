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
import { OrdenesCompraApi, type PorRecibirOrden, type ResultadoOrdenCompra } from './compras-api';
import { ESTILOS_DOCUMENTO_TRABAJO } from './estilos-documento-trabajo';
import { aDecimal, decimalCorto, decimalValido } from './numeros-compra';

/** Línea por recibir en la grilla: números para ordenar y filtrar; `i` es su índice. */
interface Fila {
  i: number;
  idLinea: number;
  ref: string | null;
  pedido: string;
  pedidoN: number;
  pendiente: string;
  pendienteN: number;
}

/**
 * Recibir productos de la orden de compra. Se abre en su propia pestaña junto al título de la
 * ficha y ocupa todo el espacio, con fondo ámbar. Por línea, cuánto llegó y a qué bodega (vienen
 * con lo pendiente y la bodega de la orden): Recibir todo (O), Quitar todos (Q), el botón de
 * cada fila o + / − en la cantidad; la fila agregada se resalta en verde y la que tiene el foco,
 * en azul. B pone la misma bodega en todas. Abajo el comentario (M) y si se da por recibida al
 * llegar todo; G o Ctrl+S registran la recepción. En las cantidades, ↑/↓ y Enter recorren la
 * columna. Las cantidades guardan su valor aparte de las filas de la grilla (escribir no la
 * repinta y no se pierde el foco).
 */
@Component({
  selector: 'erp-recibir-orden',
  imports: [
    Atajo,
    BarraGrilla,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section
      class="doc"
      aria-label="Recibir productos"
      (keydown.control.s)="atajoRecibir($event)"
      (keydown.meta.s)="atajoRecibir($event)"
    >
      <header class="encabezado">
        <div class="titulo">
          <mat-icon>inventory</mat-icon>
          <div>
            <span class="tipo">Recepción</span>
            <strong>De la orden {{ refOrden() }}</strong>
          </div>
        </div>
        @if (d(); as d) {
          <div class="totales">
            <span
              >Líneas <strong>{{ agregadas() }} de {{ filas().length }}</strong></span
            >
            <span class="nota-total"
              >Unidades <strong>{{ unidades() }}</strong></span
            >
          </div>
        }
      </header>
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      @if (d(); as d) {
        <p class="ayuda">
          @if (d.mueveStock) {
            Lo recibido entra al inventario de la bodega elegida.
          } @else {
            Se registra lo recibido. El inventario no cambia aquí: entra con la factura del
            proveedor (o como esté configurada la empresa).
          }
        </p>
        @if (filas().length === 0) {
          <p class="ayuda">No queda nada por recibir.</p>
        } @else {
          <div class="herramientas">
            <button
              mat-stroked-button
              erpAtajo="O"
              erpAtajoEtiqueta="Recibir todo lo pendiente"
              (click)="todo()"
              [disabled]="ocupado()"
            >
              <mat-icon>playlist_add</mat-icon> Recibir todo
            </button>
            <button
              mat-stroked-button
              erpAtajo="Q"
              erpAtajoEtiqueta="Quitar todos (cantidades en 0)"
              (click)="quitarTodos()"
              [disabled]="ocupado() || agregadas() === 0"
            >
              <mat-icon>playlist_remove</mat-icon> Quitar todos
            </button>
            <label class="bodega-todas">
              Bodega de todas
              <select
                erpAtajo="B"
                erpAtajoEtiqueta="Bodega de todas las líneas"
                [ngModel]="null"
                (ngModelChange)="bodegaTodas($event)"
              >
                <option [ngValue]="null">Elegir…</option>
                @for (a of d.almacenes; track a.id) {
                  <option [ngValue]="a.id">{{ a.nombre }}</option>
                }
              </select>
            </label>
            <span class="ayuda"
              >En Recibe: ↑/↓ y Enter recorren la columna; + recibe lo pendiente y − lo quita.</span
            >
          </div>
          <div class="grilla">
            <ejs-grid
              erpVistaGrilla="compras-orden-recibir"
              #vista="vistaGrilla"
              [dataSource]="filasGrilla()"
              locale="es"
              height="100%"
              [allowPaging]="filas().length > 500"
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
                  field="ref"
                  headerText="Producto"
                  minWidth="180"
                  [clipMode]="'EllipsisWithTooltip'"
                >
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="ref" tipo="texto" [filtros]="filtros" />
                  </ng-template>
                </e-column>
                <e-column
                  field="pedidoN"
                  headerText="Pedido"
                  width="95"
                  textAlign="Right"
                  type="number"
                >
                  <ng-template #template let-x>{{ x.pedido }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="pedidoN" tipo="numero" [filtros]="filtros" />
                  </ng-template>
                </e-column>
                <e-column
                  field="pendienteN"
                  headerText="Pendiente"
                  width="100"
                  textAlign="Right"
                  type="number"
                >
                  <ng-template #template let-x>{{ x.pendiente }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="pendienteN" tipo="numero" [filtros]="filtros" />
                  </ng-template>
                </e-column>
                <e-column
                  field="cantidad"
                  headerText="Recibe"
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
                      [ngModel]="cantidades()[x.i]"
                      (ngModelChange)="cambiar(x.i, $event)"
                      (keydown)="teclaCelda($event, x)"
                      (click)="$event.stopPropagation()"
                      [attr.aria-label]="'Cantidad recibida de ' + x.ref"
                    />
                  </ng-template>
                </e-column>
                <e-column
                  field="idAlmacen"
                  headerText="Bodega"
                  width="200"
                  [allowFiltering]="false"
                  [allowSorting]="false"
                >
                  <ng-template #template let-x>
                    <select
                      class="bodega"
                      [class.mal]="agregada(x.i) && bodegas()[x.i] === null"
                      [ngModel]="bodegas()[x.i]"
                      (ngModelChange)="cambiarBodega(x.i, $event)"
                      (keydown)="$event.stopPropagation()"
                      (click)="$event.stopPropagation()"
                      [attr.aria-label]="'Bodega de ' + x.ref"
                    >
                      <option [ngValue]="null">Elegir…</option>
                      @for (a of d.almacenes; track a.id) {
                        <option [ngValue]="a.id">{{ a.nombre }}</option>
                      }
                    </select>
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
                    @if (agregada(x.i)) {
                      <button
                        type="button"
                        class="accion quitar"
                        (click)="quitar(x.i); $event.stopPropagation()"
                        [attr.aria-label]="'Quitar ' + x.ref"
                      >
                        <mat-icon>remove_circle_outline</mat-icon> Quitar
                      </button>
                    } @else if (x.pendienteN > 0) {
                      <button
                        type="button"
                        class="accion"
                        (click)="agregar(x); $event.stopPropagation()"
                        [attr.aria-label]="'Recibir lo pendiente de ' + x.ref"
                      >
                        <mat-icon>add_circle_outline</mat-icon> Agregar
                      </button>
                    }
                  </ng-template>
                </e-column>
              </e-columns>
            </ejs-grid>
          </div>
        }
        <footer class="pie">
          <mat-form-field class="comentario" subscriptSizing="dynamic">
            <mat-label>Comentario (remisión, quién recibió…)</mat-label>
            <input
              matInput
              maxlength="255"
              erpAtajo="M"
              erpAtajoEtiqueta="Comentario"
              [ngModel]="comentario()"
              (ngModelChange)="comentario.set($event)"
            />
          </mat-form-field>
          <mat-checkbox [ngModel]="cerrar()" (ngModelChange)="cerrar.set($event)">
            Si llegó todo, dar la orden por recibida
          </mat-checkbox>
          @if (problema(); as p) {
            <span class="aviso-pie">{{ p }}</span>
          }
          <div class="acciones">
            <button mat-stroked-button (click)="cancelar.emit()" [disabled]="ocupado()">
              Cancelar
            </button>
            <button
              mat-flat-button
              erpAtajo="G"
              erpAtajoEtiqueta="Registrar lo recibido"
              (click)="recibir()"
              [disabled]="ocupado() || !!problema()"
            >
              <mat-icon>inventory</mat-icon> Recibir
            </button>
          </div>
        </footer>
      }
    </section>
  `,
  styles: [
    ESTILOS_DOCUMENTO_TRABAJO,
    `
      .bodega-todas {
        display: flex;
        align-items: center;
        gap: 0.4rem;
        color: var(--mat-sys-on-surface-variant);
      }
      select {
        font: inherit;
        padding: 0.25rem;
        color: inherit;
        background: var(--mat-sys-surface);
        border: 1px solid var(--mat-sys-outline);
      }
      select.bodega {
        width: 100%;
      }
      select.mal {
        border-color: var(--mat-sys-error);
      }
      .comentario {
        flex: 1;
        min-width: 18rem;
      }
      .aviso-pie {
        color: var(--mat-sys-error);
        font-size: 0.85rem;
      }
    `,
  ],
})
export class RecibirOrden implements OnInit {
  private readonly api = inject(OrdenesCompraApi);
  readonly idOrden = input.required<number>();
  /** Número de la orden, para el encabezado. */
  readonly refOrden = input('');
  readonly recibido = output<ResultadoOrdenCompra>();
  readonly cancelar = output<void>();

  protected readonly filtros = new FiltrosGrilla();
  protected readonly d = signal<PorRecibirOrden | null>(null);
  /** Líneas que se pueden recibir (con algo pendiente, o todas si se acepta más de lo pedido). */
  protected readonly filas = computed<Fila[]>(() => {
    const d = this.d();
    if (!d) return [];
    return d.lineas
      .filter((l) => d.masDeLoPedido || Number(l.pendiente) > 0)
      .map((l, i) => ({
        i,
        idLinea: l.idLinea,
        ref: l.ref,
        pedido: decimalCorto(l.cantidad),
        pedidoN: Number(l.cantidad),
        pendiente: decimalCorto(l.pendiente),
        pendienteN: Math.max(0, Number(l.pendiente)),
      }));
  });
  protected readonly filasGrilla = computed(() =>
    this.filas().filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly cantidades = signal<string[]>([]);
  protected readonly bodegas = signal<Array<number | null>>([]);
  protected readonly comentario = signal('');
  protected readonly cerrar = signal(true);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly agregadas = computed(
    () => this.cantidades().filter((_, i) => this.cantidad(i) > 0).length,
  );
  protected readonly unidades = computed(() => {
    this.cantidades();
    return decimalCorto(
      String(this.filas().reduce((s, f) => s + this.cantidad(f.i), 0)),
    );
  });

  protected readonly problema = computed(() => {
    const filas = this.filas();
    if (filas.length === 0) return null;
    if (filas.some((f) => !this.valida(f.i))) {
      return 'Revise las cantidades: números positivos, sin pasar de lo pendiente.';
    }
    const recibe = filas.filter((f) => this.cantidad(f.i) > 0);
    if (recibe.length === 0) return 'Indique cuánto llegó de al menos un producto.';
    if (recibe.some((f) => this.bodegas()[f.i] === null)) return 'Elija la bodega de cada producto.';
    return null;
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
      const d = await this.api.porRecibir(this.idOrden());
      this.d.set(d);
      const filas = this.filas();
      this.cantidades.set(filas.map((f) => (f.pendienteN > 0 ? f.pendiente : '')));
      this.bodegas.set(
        filas.map((f) => d.lineas.find((l) => l.idLinea === f.idLinea)?.idAlmacen ?? null),
      );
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
    if (!t || t === '0') return true;
    if (!decimalValido(t)) return false;
    const f = this.filas()[i];
    return !!this.d()?.masDeLoPedido || Number(aDecimal(t)) <= (f?.pendienteN ?? 0);
  }

  protected cambiar(i: number, v: string): void {
    this.cantidades.update((c) => c.map((x, j) => (j === i ? v : x)));
  }

  protected cambiarBodega(i: number, id: number | null): void {
    this.bodegas.update((b) => b.map((x, j) => (j === i ? id : x)));
  }

  protected bodegaTodas(id: number | null): void {
    if (id !== null) this.bodegas.update((b) => b.map(() => id));
  }

  /** Recibe todo lo pendiente del producto. */
  protected agregar(f: Fila): void {
    if (f.pendienteN > 0) this.cambiar(f.i, f.pendiente);
  }

  protected quitar(i: number): void {
    this.cambiar(i, '');
  }

  protected todo(): void {
    this.cantidades.set(this.filas().map((f) => (f.pendienteN > 0 ? f.pendiente : '')));
  }

  protected quitarTodos(): void {
    this.cantidades.update((c) => c.map(() => ''));
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    const almacenes = this.d()?.almacenes ?? [];
    void vista.exportar(
      formato,
      this.filasGrilla().map((f) => ({
        ...f,
        cantidad: this.cantidades()[f.i] ?? '',
        idAlmacen: almacenes.find((a) => a.id === this.bodegas()[f.i])?.nombre ?? '',
      })),
      `recibir-${this.refOrden()}`,
    );
  }

  protected teclaCelda(e: KeyboardEvent, f: Fila): void {
    e.stopPropagation();
    // + recibe lo pendiente y − lo quita (la cantidad solo admite dígitos y coma).
    if (!e.ctrlKey && !e.altKey && !e.metaKey && (e.key === '+' || e.key === '-')) {
      e.preventDefault();
      if (e.key === '+') this.agregar(f);
      else this.quitar(f.i);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
      this.atajoRecibir(e);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key) || e.altKey || e.ctrlKey) return;
    const actual = e.target as HTMLInputElement;
    const grilla = actual.closest('ejs-grid');
    if (!grilla) return;
    // Las filas en el orden en pantalla (la grilla puede estar ordenada o filtrada).
    const todas = [...grilla.querySelectorAll<HTMLInputElement>('input.cantidad')];
    const paso = e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey) ? -1 : 1;
    const destino = todas[todas.indexOf(actual) + paso];
    if (e.key === 'Enter') e.preventDefault();
    if (destino) {
      e.preventDefault();
      destino.focus();
      destino.select();
    }
  }

  protected atajoRecibir(ev: Event): void {
    ev.preventDefault();
    if (!this.problema() && !this.ocupado()) void this.recibir();
  }

  protected async recibir(): Promise<void> {
    if (this.problema() || this.filas().length === 0) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const comentario = this.comentario().trim();
      const r = await this.api.recibir(this.idOrden(), {
        lineas: this.filas()
          .filter((f) => this.cantidad(f.i) > 0)
          .map((f) => ({
            idLinea: f.idLinea,
            cantidad: aDecimal((this.cantidades()[f.i] ?? '').trim()),
            idAlmacen: this.bodegas()[f.i] as number,
          })),
        cerrar: this.cerrar(),
        ...(comentario ? { comentario } : {}),
      });
      this.recibido.emit(r);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
