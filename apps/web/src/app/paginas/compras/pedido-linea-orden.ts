import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  type OnInit,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  type MatAutocompleteSelectedEvent,
  MatAutocompleteModule,
} from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  ResizeService,
  type RowDataBoundEventArgs,
  SortService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { formatoPesos } from '../terceros/formato-tercero';
import {
  ComprasApi,
  type FilaProductoOrden,
  type LineaPedidoOrden,
  OrdenesCompraApi,
  type ProductoCompra,
  type ProductosOrdenLinea,
  type ResultadoPedidoLinea,
} from './compras-api';
import { TENDENCIAS_COMPRA, URGENCIAS_COMPRA } from './compras-sugeridas-api';
import { celdaDestino, esTeclaDeNavegacion } from './navegacion-celdas';
import { decimalCorto, decimalValido } from './numeros-compra';
import {
  cambiosPedido,
  type FilaPedido,
  filaPedido,
  numero,
  recalcular,
  totalConIva,
} from './pedido-linea-logica';

/** Lo que cambia entre la orden de compra y la factura de proveedor (la grilla es la misma). */
interface Documento {
  pedidoLinea(id: number): Promise<ProductosOrdenLinea>;
  productoPedidoLinea(id: number, idProducto: number): Promise<FilaProductoOrden>;
  guardarPedidoLinea(id: number, lineas: LineaPedidoOrden[]): Promise<ResultadoPedidoLinea>;
  productos(id: number, idProveedor: number, texto: string): Promise<ProductoCompra[]>;
  textos: {
    documento: string;
    sinLinea: string;
    precio: string;
    cantidad: string;
    cantidadDe: string;
    guardar: string;
    actualizado: string;
    nuevo: string;
    nuevoBusqueda: string;
  };
}

/**
 * Grilla para pedir los productos de una orden de compra en borrador (o para facturarlos en una
 * factura de proveedor en borrador, con la misma interfaz): los de su línea (categoría de
 * proveedor) y los que el proveedor tiene en su lista o ya están en el documento, con rotación,
 * stock, margen, precio de compra (con los de los otros proveedores en el tooltip), precio
 * negociado (en la factura, el precio de la factura del proveedor), cantidad sugerida (la de
 * compras sugeridas) y cantidad. Guarda solo lo que cambió. En la orden, un producto que el
 * proveedor no tenía queda en su lista con el precio más alto de los otros proveedores; en la
 * factura queda al validarla.
 *
 * Teclado: flechas y Enter entre las casillas de precio y cantidad (navegacion-celdas.ts); Ctrl+S
 * guarda; con un toque de Shift aparecen las letras fijas: A agregar producto, U usar sugeridas,
 * S solo lo pedido, D descartar y recargar, G guardar (las demás de la ficha son automáticas).
 */
@Component({
  selector: 'erp-pedido-linea-orden',
  imports: [
    Atajo,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatTooltipModule,
  ],
  providers: [PageService, SortService, FilterService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown)': 'atajoGuardar($event)' },
  template: `
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (datos(); as d) {
      <div class="barra">
        <span class="linea">
          @if (d.linea; as l) {
            <mat-icon>category</mat-icon>
            Línea <strong>{{ l.codigo ? l.codigo + ' · ' : '' }}{{ l.nombre }}</strong>
          } @else {
            <mat-icon>store</mat-icon> {{ textos().sinLinea }}
          }
          <small>· Margen {{ d.tipoMargen === 'rentabilidad' ? 'sobre la venta' : 'sobre el costo' }}</small>
        </span>
        @if (d.editable) {
          <mat-form-field class="agregar" subscriptSizing="dynamic">
            <mat-label>Agregar otro producto</mat-label>
            <mat-icon matIconPrefix>add</mat-icon>
            <input
              matInput
              erpAtajo="A"
              erpAtajoEtiqueta="Agregar otro producto"
              [ngModel]="buscar()"
              (ngModelChange)="buscarProductos($event)"
              [matAutocomplete]="autoProducto"
              [disabled]="ocupado()"
              placeholder="Referencia, nombre o código de barras"
              autocomplete="off"
            />
            <mat-autocomplete
              #autoProducto="matAutocomplete"
              [displayWith]="sinTexto"
              (optionSelected)="agregar($event)"
            >
              @for (p of candidatos(); track p.id) {
                <mat-option [value]="p" [disabled]="enGrilla().has(p.id)">
                  <span class="opcion">
                    <span>{{ p.ref }} · {{ p.nombre }}</span>
                    <small>{{
                      enGrilla().has(p.id)
                        ? 'Ya está en la grilla'
                        : p.tarifa
                          ? 'Lista del proveedor: ' + pesos(p.tarifa.precio)
                          : textos().nuevoBusqueda
                    }}</small>
                  </span>
                </mat-option>
              } @empty {
                @if (buscar().trim().length >= 2) {
                  <mat-option disabled>Sin productos para comprar con ese texto</mat-option>
                }
              }
            </mat-autocomplete>
          </mat-form-field>
          <button
            mat-stroked-button
            erpAtajo="U"
            (click)="usarSugeridas()"
            [disabled]="ocupado()"
            matTooltip="Pone la cantidad sugerida donde no hay cantidad escrita"
          >
            <mat-icon>auto_fix_high</mat-icon> Usar sugeridas
          </button>
        }
        <mat-checkbox
          erpAtajo="S"
          [ngModel]="soloPedidos()"
          (ngModelChange)="soloPedidos.set($event)"
        >
          Solo lo pedido
        </mat-checkbox>
        @if (filtros.filtros().size > 0) {
          <button mat-button (click)="filtros.limpiar()">
            <mat-icon>filter_alt_off</mat-icon> Quitar filtros ({{ filtros.filtros().size }})
          </button>
        }
      </div>
      @if (d.truncado) {
        <p class="aviso">
          <mat-icon>info</mat-icon> La línea tiene más productos de los que caben: se muestran los
          primeros {{ d.filas.length }}. Use "Agregar otro producto" para los demás.
        </p>
      }

      <div class="contenedor-grilla">
        <ejs-grid
          #grilla
          [dataSource]="visibles()"
          (rowDataBound)="marcarFila($event)"
          (dataBound)="alPintar()"
          locale="es"
          height="100%"
          [allowPaging]="true"
          [pageSettings]="{ pageSize: 100, pageSizes: [50, 100, 200, 500] }"
          [allowSorting]="true"
          [allowFiltering]="true"
          [filterSettings]="{
            type: 'FilterBar',
            showFilterBarOperator: false,
            showFilterBarStatus: false,
          }"
          [allowResizing]="true"
          gridLines="Both"
          [enableHover]="true"
          rowHeight="46"
        >
          <e-columns>
            <e-column field="id" [isPrimaryKey]="true" [visible]="false" />
            <e-column field="busqueda" headerText="Producto" width="300">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="busqueda" tipo="texto" [filtros]="filtros" />
              </ng-template>
              <ng-template #template let-f>
                <div class="producto">
                  <span class="nombre">{{ f.nombre }}</span>
                  <small>
                    {{ f.ref }}{{ f.codigosBarras.length ? ' · ' + f.codigosBarras.join(', ') : '' }}
                    @if (!f.delProveedor) {
                      <span
                        class="etiqueta nuevo"
                        [matTooltip]="textos().nuevo"
                        >Nuevo para el proveedor</span
                      >
                    }
                    @if (!f.enLinea && d.linea) {
                      <span class="etiqueta">Fuera de la línea</span>
                    }
                  </small>
                </div>
              </ng-template>
            </e-column>
            <e-column
              field="rotacionN"
              headerText="Rotación / mes"
              width="120"
              textAlign="Right"
              type="number"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="rotacionN" tipo="numero" [filtros]="filtros" />
              </ng-template>
              <ng-template #template let-f>
                <span [matTooltip]="detalleRotacion(f)">
                  @if (f.tendencia === 'alza') {
                    <mat-icon class="tendencia alza">trending_up</mat-icon>
                  } @else if (f.tendencia === 'baja') {
                    <mat-icon class="tendencia baja">trending_down</mat-icon>
                  }
                  {{ cantidad(f.rotacionN) }}
                </span>
              </ng-template>
            </e-column>
            <e-column field="stockN" headerText="Stock" width="100" textAlign="Right" type="number">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="stockN" tipo="numero" [filtros]="filtros" />
              </ng-template>
              <ng-template #template let-f>
                <span
                  [class.negativo]="f.stockN <= 0"
                  [matTooltip]="+f.enCamino > 0 ? 'En camino: ' + cantidad(+f.enCamino) : ''"
                  >{{ cantidad(f.stockN) }}</span
                >
                @if (+f.enCamino > 0) {
                  <small class="camino">+{{ cantidad(+f.enCamino) }}</small>
                }
              </ng-template>
            </e-column>
            <e-column
              field="margenN"
              headerText="Margen %"
              width="100"
              textAlign="Right"
              type="number"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="margenN" tipo="numero" [filtros]="filtros" />
              </ng-template>
              <ng-template #template let-f>
                @if (f.margenN === null) {
                  <span class="vacio">—</span>
                } @else {
                  <span [class.negativo]="f.margenN < 0">{{ cantidad(f.margenN) }} %</span>
                }
              </ng-template>
            </e-column>
            <e-column
              field="precioN"
              headerText="Precio compra"
              width="140"
              textAlign="Right"
              type="number"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="precioN" tipo="numero" [filtros]="filtros" />
              </ng-template>
              <ng-template #template let-f>
                @if (f.precioCompra === null) {
                  <span class="vacio" [matTooltip]="'Ningún proveedor tiene precio: negócielo'"
                    >Sin precio</span
                  >
                } @else {
                  <span
                    class="precio"
                    matTooltipClass="tooltip-lineas"
                    [matTooltip]="detallePrecio(f)"
                  >
                    <span [class.tachado]="!!f.negociado.trim()">{{ pesos(f.precioCompra) }}</span>
                    <small>{{ fuente(f) }}</small>
                  </span>
                }
              </ng-template>
            </e-column>
            <e-column
              field="negociado"
              [headerText]="textos().precio"
              width="130"
              textAlign="Right"
              [allowFiltering]="false"
              [allowSorting]="false"
            >
              <ng-template #template let-f>
                <input
                  class="celda negociado"
                  inputmode="decimal"
                  placeholder="—"
                  [value]="f.negociado"
                  [disabled]="!d.editable || ocupado()"
                  (keydown)="navegar($event)"
                  (click)="$event.stopPropagation()"
                  (change)="cambiar(f, 'negociado', $event)"
                  [attr.aria-label]="textos().precio + ' de ' + f.ref"
                />
              </ng-template>
            </e-column>
            <e-column
              field="sugeridaN"
              headerText="Sugerida"
              width="100"
              textAlign="Right"
              type="number"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="sugeridaN" tipo="numero" [filtros]="filtros" />
              </ng-template>
              <ng-template #template let-f>
                <strong [class.vacio]="f.sugeridaN === 0">{{ cantidad(f.sugeridaN) }}</strong>
              </ng-template>
            </e-column>
            <e-column
              field="pedir"
              [headerText]="textos().cantidad"
              width="110"
              textAlign="Right"
              [allowFiltering]="false"
              [allowSorting]="false"
            >
              <ng-template #template let-f>
                <input
                  class="celda pedir"
                  inputmode="decimal"
                  placeholder="0"
                  [value]="f.pedir"
                  [class.con-valor]="!!f.pedir.trim() && f.pedir.trim() !== '0'"
                  [disabled]="!d.editable || ocupado()"
                  (keydown)="navegar($event)"
                  (click)="$event.stopPropagation()"
                  (change)="cambiar(f, 'pedir', $event)"
                  [attr.aria-label]="textos().cantidadDe + f.ref"
                />
              </ng-template>
            </e-column>
            <e-column
              field="subtotalN"
              headerText="Subtotal"
              width="130"
              textAlign="Right"
              type="number"
              [allowFiltering]="false"
            >
              <ng-template #template let-f>
                @if (f.subtotalN > 0) {
                  <span class="moneda">{{ pesos(f.subtotalN) }}</span>
                }
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      </div>

      <div class="pie">
        <span class="resumen">
          {{ pedidos() }} productos con cantidad · subtotal aprox. sin IVA
          <strong>{{ pesos(total()) }}</strong>
          @if (cambios().length > 0) {
            · <span class="pendiente">{{ cambios().length }} cambios sin guardar</span>
          }
        </span>
        @if (d.editable) {
          <button mat-stroked-button erpAtajo="D" (click)="cargar()" [disabled]="ocupado()">
            <mat-icon>refresh</mat-icon> Descartar y recargar
          </button>
          <button
            mat-flat-button
            erpAtajo="G"
            (click)="guardar()"
            [disabled]="ocupado() || cambios().length === 0"
          >
            <mat-icon>save</mat-icon> {{ textos().guardar }}
          </button>
        }
      </div>
    } @else if (!error()) {
      <p class="vacio">Cargando los productos…</p>
    }
  `,
  styles: `
    /* Ocupa el alto de la pestaña: solo se desplaza la grilla (no la pestaña). */
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: 100%;
      min-height: 0;
    }
    .error,
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.6rem 0.9rem;
      margin: 0;
    }
    .error {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .aviso {
      color: var(--mat-sys-on-surface-variant);
    }
    .barra {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1rem;
    }
    .linea {
      display: flex;
      align-items: center;
      gap: 0.35rem;
    }
    .linea small {
      color: var(--mat-sys-on-surface-variant);
    }
    .agregar {
      flex: 1;
      min-width: 18rem;
    }
    .opcion {
      display: flex;
      flex-direction: column;
      line-height: 1.2;
    }
    .opcion small {
      color: var(--mat-sys-on-surface-variant);
    }
    .contenedor-grilla {
      flex: 1;
      min-height: 16rem;
    }
    .producto {
      display: flex;
      flex-direction: column;
      line-height: 1.25;
      white-space: normal;
    }
    .producto small,
    .precio small,
    .camino {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.78rem;
    }
    .camino {
      margin-left: 0.3rem;
    }
    .precio {
      display: inline-flex;
      flex-direction: column;
      align-items: flex-end;
      line-height: 1.2;
    }
    .tachado {
      text-decoration: line-through;
      color: var(--mat-sys-on-surface-variant);
    }
    .etiqueta {
      margin-left: 0.4rem;
      padding: 0 0.4rem;
      background: var(--mat-sys-surface-variant);
      white-space: nowrap;
    }
    .etiqueta.nuevo {
      background: color-mix(in srgb, #9a5b00 14%, transparent);
      color: #9a5b00;
    }
    .tendencia {
      width: 1rem;
      height: 1rem;
      font-size: 1rem;
      vertical-align: -0.15rem;
    }
    .tendencia.alza {
      color: var(--erp-exito);
    }
    .tendencia.baja {
      color: var(--mat-sys-error);
    }
    .negativo {
      color: var(--mat-sys-error);
      font-weight: 600;
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
    .celda {
      width: 100%;
      box-sizing: border-box;
      padding: 0.3rem 0.4rem;
      border: 1px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface);
      color: inherit;
      font: inherit;
      text-align: right;
    }
    /* Fila con cantidad a pedir: ya gestionada. */
    .contenedor-grilla ::ng-deep .e-row.gestionada td.e-rowcell {
      background: color-mix(in srgb, var(--erp-exito) 20%, var(--mat-sys-surface));
    }
    /* La primera celda es la del id, oculta: la barra va en la del producto. */
    .contenedor-grilla ::ng-deep .e-row.gestionada td.e-hide + td.e-rowcell {
      box-shadow: inset 5px 0 0 var(--erp-exito);
    }
    .celda.con-valor {
      font-weight: 600;
      border-color: var(--mat-sys-primary);
    }
    .pie {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: flex-end;
      gap: 0.75rem;
      padding-top: 0.5rem;
      border-top: 1px solid var(--mat-sys-outline-variant);
    }
    .resumen {
      flex: 1;
      color: var(--mat-sys-on-surface-variant);
    }
    .pendiente {
      color: #9a5b00;
      font-weight: 600;
    }
  `,
})
export class PedidoLineaOrden implements OnInit {
  private readonly ordenes = inject(OrdenesCompraApi);
  private readonly facturas = inject(ComprasApi);
  private readonly aviso = inject(MatSnackBar);
  private readonly grilla = viewChild<GridComponent>('grilla');
  /** Id de la orden de compra o de la factura de proveedor. */
  readonly id = input.required<number>();
  readonly idProveedor = input.required<number>();
  readonly documento = input<'orden' | 'factura'>('orden');
  private readonly api = computed<Documento>(() =>
    this.documento() === 'factura'
      ? {
          pedidoLinea: (id) => this.facturas.pedidoLinea(id),
          productoPedidoLinea: (id, p) => this.facturas.productoPedidoLinea(id, p),
          guardarPedidoLinea: (id, l) => this.facturas.guardarPedidoLinea(id, l),
          productos: (id, _proveedor, texto) => this.facturas.productos(id, texto),
          textos: {
            documento: 'Factura',
            sinLinea: 'Productos del proveedor (la factura no tiene línea)',
            precio: 'Precio factura',
            cantidad: 'A facturar',
            cantidadDe: 'Cantidad a facturar de ',
            guardar: 'Guardar en la factura',
            actualizado: 'Factura actualizada',
            nuevo: 'El proveedor no lo tiene en su lista: al validar la factura queda con este precio',
            nuevoBusqueda: 'El proveedor no lo tiene: toma el precio más alto de los otros',
          },
        }
      : {
          pedidoLinea: (id) => this.ordenes.pedidoLinea(id),
          productoPedidoLinea: (id, p) => this.ordenes.productoPedidoLinea(id, p),
          guardarPedidoLinea: (id, l) => this.ordenes.guardarPedidoLinea(id, l),
          productos: (_id, proveedor, texto) => this.ordenes.productos(texto, proveedor),
          textos: {
            documento: 'Orden',
            sinLinea: 'Productos del proveedor (la orden no tiene línea)',
            precio: 'Precio negociado',
            cantidad: 'A pedir',
            cantidadDe: 'Cantidad a pedir de ',
            guardar: 'Guardar en la orden',
            actualizado: 'Orden actualizada',
            nuevo: 'El proveedor no lo tiene en su lista: al guardar se agrega con este precio',
            nuevoBusqueda: 'El proveedor no lo tiene: toma el precio más alto de los otros',
          },
        },
  );
  protected readonly textos = computed(() => this.api().textos);
  /** Se guardó en la orden (la ficha se recarga). */
  readonly guardado = output<void>();
  /** Total aproximado con IVA si se guarda lo escrito; null sin cambios. */
  readonly totalVirtual = output<number | null>();

  protected readonly pesos = (v: string | number) => formatoPesos(String(v));
  protected readonly sinTexto = () => '';
  protected readonly datos = signal<ProductosOrdenLinea | null>(null);
  protected readonly filas = signal<FilaPedido[]>([]);
  protected readonly soloPedidos = signal(false);
  /** Filtros de las columnas (los del listado principal), aplicados en el navegador. */
  protected readonly filtros = new FiltrosGrilla();
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** Al abrir la pestaña, el foco va a la primera cantidad (una sola vez). */
  private enfocarAlPintar = true;
  /**
   * Sube al cargar, agregar un producto o poner las sugeridas: solo entonces la grilla recibe otra
   * lista. Escribir en una casilla no cambia la lista (la grilla se redibujaría entera y el foco se
   * perdería): la fila se repinta sola con setRowData (ver actualizar).
   */
  private readonly estructura = signal(0);
  protected readonly visibles = computed(() => {
    this.estructura();
    const filas = untracked(this.filas);
    const solo = this.soloPedidos();
    const conFiltros = this.filtros.filtros().size > 0;
    if (!solo && !conFiltros) return filas;
    return filas.filter(
      (f) =>
        (!solo || (numero(f.pedir) ?? 0) > 0) &&
        (!conFiltros || this.filtros.cumple(f as unknown as Record<string, unknown>)),
    );
  });
  protected readonly enGrilla = computed(() => new Set(this.filas().map((f) => f.id)));
  protected readonly pedidos = computed(
    () => this.filas().filter((f) => (numero(f.pedir) ?? 0) > 0).length,
  );
  protected readonly total = computed(() =>
    this.filas().reduce((s, f) => s + f.subtotalN, 0),
  );
  protected readonly cambios = computed(() => cambiosPedido(this.filas()));
  protected readonly buscar = signal('');
  protected readonly candidatos = signal<ProductoCompra[]>([]);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  private espera: ReturnType<typeof setTimeout> | undefined;
  private peticion = 0;

  constructor() {
    inject(Syncfusion).preparar();
    inject(DestroyRef).onDestroy(() => clearTimeout(this.espera));
    effect(() => {
      const t = this.cambios().length > 0 ? totalConIva(this.filas()) : null;
      untracked(() => this.totalVirtual.emit(t));
    });
  }

  ngOnInit(): void {
    void this.cargar();
  }

  /** Hay cantidades o precios escritos sin guardar. */
  sucio(): boolean {
    return this.cambios().length > 0;
  }

  protected async cargar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const d = await this.api().pedidoLinea(this.id());
      this.datos.set(d);
      this.filas.set(d.filas.map((f) => filaPedido(f, d.tipoMargen)));
      this.estructura.update((n) => n + 1);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected cantidad(n: number): string {
    return n.toLocaleString('es-CO', { maximumFractionDigits: 2 });
  }

  protected fuente(f: FilaPedido): string {
    switch (f.fuentePrecio) {
      case 'factura':
        return `Última factura${f.fechaPrecio ? ' ' + f.fechaPrecio : ''}`;
      case 'tarifa':
        return f.cantidadMinima && Number(f.cantidadMinima) > 1
          ? `Tarifa desde ${this.cantidad(Number(f.cantidadMinima))}`
          : 'Tarifa';
      case 'otros':
        return 'Más alto de otros';
      default:
        return '';
    }
  }

  protected detallePrecio(f: FilaPedido): string {
    if (f.otrosProveedores.length === 0) return 'Ningún otro proveedor tiene precio';
    return [
      'Otros proveedores:',
      ...f.otrosProveedores.map(
        (p) =>
          `${p.proveedor}: ${formatoPesos(p.precio)} (${
            p.fuente === 'factura' ? `factura ${p.fecha ?? ''}`.trim() : 'tarifa'
          })`,
      ),
    ].join('\n');
  }

  protected detalleRotacion(f: FilaPedido): string {
    const partes = [`Ventas promedio al mes: ${this.cantidad(f.rotacionN)}`];
    if (f.tendencia) partes.push(`Tendencia: ${TENDENCIAS_COMPRA[f.tendencia]}`);
    if (f.diasStock !== null) partes.push(`Días de stock: ${f.diasStock}`);
    if (f.urgencia) partes.push(`Urgencia: ${URGENCIAS_COMPRA[f.urgencia]}`);
    return partes.join(' · ');
  }

  protected cambiar(f: FilaPedido, campo: 'pedir' | 'negociado', e: Event): void {
    const entrada = e.target as HTMLInputElement;
    const valor = entrada.value.trim();
    const valido =
      valor === '' ||
      (campo === 'pedir' ? decimalValido(valor) : decimalValido(valor, { positivo: true }));
    if (!valido) {
      this.error.set(
        `${f.ref}: ${campo === 'pedir' ? 'la cantidad debe ser un número mayor o igual a cero' : `el ${this.textos().precio.toLowerCase()} debe ser un número mayor que cero`}.`,
      );
      entrada.value = f[campo];
      return;
    }
    this.error.set(null);
    // Sin cambio no se repinta la fila (se llevaría la casilla con el foco).
    if (this.filas().find((x) => x.id === f.id)?.[campo] === valor) return;
    this.actualizar([f.id], (x) => ({ ...x, [campo]: valor }));
  }

  /** Cambia filas y vuelve a pintar solo esas (sin perder la página ni el foco). */
  private actualizar(ids: number[], cambio: (f: FilaPedido) => FilaPedido): void {
    const d = this.datos();
    if (!d) return;
    const elegidos = new Set(ids);
    const nuevas: FilaPedido[] = [];
    this.filas.update((filas) =>
      filas.map((f) => {
        if (!elegidos.has(f.id)) return f;
        const n = recalcular(cambio(f), d.tipoMargen);
        nuevas.push(n);
        return n;
      }),
    );
    // La lista de la grilla sigue siendo la anterior: se le cambian las filas en su sitio (para
    // ordenar, filtrar y paginar con los valores nuevos) y se repintan solo esas.
    const lista = this.visibles();
    for (const n of nuevas) {
      const i = lista.findIndex((f) => f.id === n.id);
      if (i >= 0) lista[i] = n;
      const g = this.grilla();
      if (!g) continue;
      g.setRowData(n.id, n);
      // Por si la grilla no vuelve a pasar la fila por rowDataBound al repintarla.
      g.getRowByIndex(g.getRowIndexByPrimaryKey(n.id))?.classList.toggle('gestionada', gestionada(n));
    }
  }

  /** La grilla ya pintó las filas: la primera vez, el foco a la primera cantidad. */
  protected alPintar(): void {
    if (!this.enfocarAlPintar || !this.datos()) return;
    this.enfocarAlPintar = false;
    // Después de la animación de la pestaña (150 ms): antes, la pestaña recupera el foco del clic.
    setTimeout(() => this.enfocarPrimera(), 250);
  }

  /**
   * Primera casilla «A pedir» habilitada; si no hay ninguna (orden sin productos), nada. Las
   * casillas de la plantilla aparecen un poco después de dataBound y mientras la pestaña se anima
   * el navegador no deja enfocar: se reintenta hasta ~1 s, sin quitarle el foco a otro campo
   * donde el usuario ya esté escribiendo.
   */
  private enfocarPrimera(intentos = 10): void {
    const casilla = this.host.nativeElement.querySelector<HTMLInputElement>(
      'input.celda.pedir:not(:disabled)',
    );
    const activo = document.activeElement;
    if (activo instanceof HTMLInputElement || activo instanceof HTMLTextAreaElement) return;
    casilla?.focus();
    casilla?.select();
    if (document.activeElement !== casilla && intentos > 0) {
      setTimeout(() => this.enfocarPrimera(intentos - 1), 100);
    }
  }

  /** Resalta las filas con cantidad a pedir (al pintarlas y al repintarlas con setRowData). */
  protected marcarFila(e: RowDataBoundEventArgs): void {
    e.row?.classList.toggle('gestionada', gestionada(e.data as FilaPedido));
  }

  protected usarSugeridas(): void {
    const ids = this.filas()
      .filter((f) => f.sugeridaN > 0 && (numero(f.pedir) ?? 0) === 0)
      .map((f) => f.id);
    if (ids.length === 0) {
      this.aviso.open('No hay sugeridas para poner (o ya tienen cantidad).', 'Cerrar', {
        duration: 4000,
      });
      return;
    }
    this.actualizar(ids, (f) => ({ ...f, pedir: decimalCorto(f.sugerida) }));
    this.estructura.update((n) => n + 1);
    this.aviso.open(`Cantidad sugerida puesta en ${ids.length} productos.`, 'Cerrar', {
      duration: 4000,
    });
  }

  /**
   * Flechas y Enter en «Precio negociado» y «A pedir» (ver navegacion-celdas.ts): guardan lo
   * escrito y pasan a la casilla de arriba, abajo o al lado. Si no es válido se queda con el aviso.
   * Ctrl+S (o Cmd+S) guarda lo escrito sin salir de la casilla.
   */
  protected navegar(e: KeyboardEvent): void {
    // La grilla de Syncfusion usa el teclado para moverse entre sus celdas y se llevaría el foco:
    // dentro de la casilla las teclas son solo de la casilla.
    e.stopPropagation();
    if (this.atajoGuardar(e)) return;
    if (!esTeclaDeNavegacion(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
    const actual = e.target as HTMLInputElement;
    const raiz = actual.closest('.contenedor-grilla');
    const destino = raiz ? celdaDestino(actual, e, raiz) : null;
    if (!destino && e.key !== 'Enter') return;
    e.preventDefault();
    if (!destino) {
      actual.dispatchEvent(new Event('change'));
      return;
    }
    // Guardar repinta la fila: Syncfusion cambia sus casillas por otras en la misma <tr>, y lo hace
    // dos veces (la segunda en una microtarea). Si el destino era de esa fila, se enfoca la casilla
    // nueva en su lugar cuando la fila ya quedó quieta.
    const tr = destino.closest('tr');
    const clase = destino.classList.contains('pedir') ? 'pedir' : 'negociado';
    const n = [...(tr?.querySelectorAll(`input.celda.${clase}`) ?? [])].indexOf(destino);
    actual.dispatchEvent(new Event('change'));
    if (this.error()) return;
    const enfocar = (e: HTMLInputElement | undefined) => {
      e?.focus();
      e?.select();
    };
    if (destino.isConnected) enfocar(destino);
    else setTimeout(() => enfocar(tr?.querySelectorAll<HTMLInputElement>(`input.celda.${clase}`)[n]));
  }

  /**
   * Ctrl+S (Cmd+S en Mac): guarda lo escrito, también lo de la casilla con el foco (sin el
   * "Guardar como" del navegador). true si era el atajo.
   */
  protected atajoGuardar(e: KeyboardEvent): boolean {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 's') {
      return false;
    }
    e.preventDefault();
    e.stopPropagation();
    const activo = document.activeElement;
    if (activo instanceof HTMLInputElement && activo.classList.contains('celda')) {
      activo.dispatchEvent(new Event('change'));
    }
    if (!this.error() && this.datos()?.editable && !this.ocupado()) void this.guardar();
    return true;
  }

  protected buscarProductos(texto: string | ProductoCompra): void {
    if (typeof texto !== 'string') return;
    this.buscar.set(texto);
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.pedirProductos(texto.trim()), 250);
  }

  private async pedirProductos(texto: string): Promise<void> {
    const n = ++this.peticion;
    if (texto.length < 2) {
      this.candidatos.set([]);
      return;
    }
    try {
      const r = await this.api().productos(this.id(), this.idProveedor(), texto);
      if (n === this.peticion) this.candidatos.set(r);
    } catch (e) {
      if (n === this.peticion) this.error.set(mensajeDeError(e));
    }
  }

  protected async agregar(e: MatAutocompleteSelectedEvent): Promise<void> {
    const p = e.option.value as ProductoCompra;
    const d = this.datos();
    this.buscar.set('');
    this.candidatos.set([]);
    if (!d || this.enGrilla().has(p.id)) return;
    this.ocupado.set(true);
    try {
      const f = await this.api().productoPedidoLinea(this.id(), p.id);
      const fila = filaPedido(f, d.tipoMargen);
      // Arriba, para escribir la cantidad enseguida.
      this.filas.update((filas) => [fila, ...filas]);
      this.soloPedidos.set(false);
      this.estructura.update((n) => n + 1);
      setTimeout(() => {
        const entrada = document.querySelector<HTMLInputElement>(
          `input.celda.pedir[aria-label="${this.textos().cantidadDe}${CSS.escape(fila.ref)}"]`,
        );
        entrada?.focus();
      });
    } catch (err) {
      this.error.set(mensajeDeError(err));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async guardar(): Promise<void> {
    const lineas = this.cambios();
    if (lineas.length === 0) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api().guardarPedidoLinea(this.id(), lineas);
      const partes = [
        r.agregadas ? `${r.agregadas} agregados` : '',
        r.cambiadas ? `${r.cambiadas} cambiados` : '',
        r.quitadas ? `${r.quitadas} quitados` : '',
        r.tarifasNuevas ? `${r.tarifasNuevas} nuevos en la lista del proveedor` : '',
      ].filter(Boolean);
      this.aviso.open(`${this.textos().actualizado}: ${partes.join(', ') || 'sin cambios'}.`, 'Cerrar', {
        duration: 6000,
      });
      this.guardado.emit();
      await this.cargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
      this.ocupado.set(false);
    }
  }
}

/** La fila tiene cantidad a pedir. */
const gestionada = (f: FilaPedido): boolean => (numero(f.pedir) ?? 0) > 0;
