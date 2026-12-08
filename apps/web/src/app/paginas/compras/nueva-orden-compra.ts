import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  type OnInit,
  output,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  type MatAutocompleteSelectedEvent,
  MatAutocompleteModule,
} from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  FilterService,
  GridModule,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';
import {
  type LineaProveedor,
  type OpcionesOrdenCompra,
  OrdenesCompraApi,
  type ProductoCompra,
  type ProveedorCompra,
} from './compras-api';
import { aDecimal, decimalValido } from './numeros-compra';
import { CeldaProducto } from '../../nucleo/celda-producto';

interface Linea extends ProductoCompra {
  cantidad: string;
  /** Vacío: el de la lista del proveedor. */
  precio: string;
  descuento: string;
}

/**
 * Orden de compra nueva (custom/integros/fourn/commande/card.php?action=create): línea
 * (categoría de proveedor, por nombre o código) y uno de sus proveedores, o el proveedor buscado
 * directamente; condiciones (las del proveedor por defecto), entrega, almacén, descuento global
 * informativo (con observaciones obligatorias) y productos con la tarifa del proveedor. Queda en
 * borrador; con línea, los productos se piden desde la grilla de la ficha ("Pedir por línea").
 *
 * Los productos agregados van en una grilla (clave `compras-nueva-orden-lineas`) con filtros,
 * exportar y vista. Las casillas leen el valor de `lineas` por id: la grilla solo se repinta al
 * agregar o quitar productos o al filtrar, no al escribir (no se pierde el foco). Dentro de una
 * casilla las teclas son de la casilla (Tab pasa a la siguiente, como antes).
 */
@Component({
  selector: 'erp-nueva-orden-compra',
  imports: [
    CeldaProducto,
    BarraGrilla,
    FiltroColumnaComponente,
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
  providers: [SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    <mat-form-field class="ancho-total">
      <mat-label>Línea (categoría de proveedor)</mat-label>
      <mat-icon matIconPrefix>category</mat-icon>
      <input
        matInput
        [ngModel]="textoLinea()"
        (ngModelChange)="buscarLinea($event)"
        [matAutocomplete]="autoLinea"
        placeholder="Nombre o código rápido de la línea"
        autocomplete="off"
      />
      @if (linea()) {
        <button
          mat-icon-button
          matIconSuffix
          (click)="quitarLinea()"
          aria-label="Quitar la línea"
          type="button"
        >
          <mat-icon>close</mat-icon>
        </button>
      }
      <mat-autocomplete
        #autoLinea="matAutocomplete"
        [displayWith]="nombreLinea"
        (optionSelected)="elegirLinea($event)"
      >
        @for (l of lineasEncontradas(); track l.id) {
          <mat-option [value]="l">
            <span class="opcion">
              <span>{{ l.codigo ? l.codigo + ' · ' : '' }}{{ l.nombre }}</span>
              <small>{{ l.proveedores }} proveedores</small>
            </span>
          </mat-option>
        } @empty {
          @if (textoLinea().trim().length >= 1 && !linea()) {
            <mat-option disabled>Sin líneas con ese nombre o código</mat-option>
          }
        }
      </mat-autocomplete>
      <mat-hint>Opcional: con línea, la ficha lista sus productos para pedir</mat-hint>
    </mat-form-field>

    @if (linea(); as l) {
      <mat-form-field class="ancho-total">
        <mat-label>Proveedor de {{ l.nombre }}</mat-label>
        <mat-icon matIconPrefix>store</mat-icon>
        <mat-select
          required
          [ngModel]="proveedor()?.id ?? null"
          (ngModelChange)="elegirDeLinea($event)"
        >
          @for (p of proveedoresLinea(); track p.id) {
            <mat-option [value]="p.id">
              {{ p.nombre }}{{ p.alias ? ' (' + p.alias + ')' : ''
              }}{{ p.documento ? ' · NIT ' + p.documento : '' }}
            </mat-option>
          }
        </mat-select>
        @if (proveedoresLinea().length === 0) {
          <mat-hint>La línea no tiene proveedores activos</mat-hint>
        }
      </mat-form-field>
    } @else {
      <mat-form-field class="ancho-total">
        <mat-label>Proveedor</mat-label>
        <mat-icon matIconPrefix>store</mat-icon>
        <input
          matInput
          required
          [ngModel]="textoProveedor()"
          (ngModelChange)="buscarProveedor($event)"
          [matAutocomplete]="autoProveedor"
          placeholder="Nombre, alias o NIT"
          autocomplete="off"
        />
        <mat-autocomplete
          #autoProveedor="matAutocomplete"
          [displayWith]="nombreProveedor"
          (optionSelected)="elegirProveedor($event)"
        >
          @for (p of proveedores(); track p.id) {
            <mat-option [value]="p">
              <span class="opcion">
                <span>{{ p.nombre }}{{ p.alias ? ' (' + p.alias + ')' : '' }}</span>
                @if (p.documento) {
                  <small>NIT {{ p.documento }}</small>
                }
              </span>
            </mat-option>
          } @empty {
            @if (textoProveedor().trim().length >= 2) {
              <mat-option disabled>Sin proveedores activos con ese nombre</mat-option>
            }
          }
        </mat-autocomplete>
      </mat-form-field>
    }

    <div class="rejilla">
      <mat-form-field>
        <mat-label>Ref. del proveedor</mat-label>
        <input
          matInput
          maxlength="255"
          [ngModel]="refProveedor()"
          (ngModelChange)="refProveedor.set($event)"
          placeholder="Cotización o pedido"
        />
      </mat-form-field>
      <mat-form-field>
        <mat-label>Entrega prevista</mat-label>
        <input matInput type="date" [ngModel]="entrega()" (ngModelChange)="entrega.set($event)" />
      </mat-form-field>
      <mat-form-field>
        <mat-label>Condición de pago</mat-label>
        <mat-select [ngModel]="condicion()" (ngModelChange)="condicion.set($event)">
          <mat-option [value]="null">—</mat-option>
          @for (c of opciones()?.condiciones ?? []; track c.id) {
            <mat-option [value]="c.id">{{ c.nombre }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field>
        <mat-label>Modo de pago</mat-label>
        <mat-select [ngModel]="modo()" (ngModelChange)="modo.set($event)">
          <mat-option [value]="null">—</mat-option>
          @for (m of opciones()?.modos ?? []; track m.id) {
            <mat-option [value]="m.id">{{ m.nombre }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      @if ((opciones()?.almacenes ?? []).length > 0) {
        <mat-form-field>
          <mat-label>Almacén de compra</mat-label>
          <mat-select
            [ngModel]="almacen()"
            (ngModelChange)="almacen.set($event)"
            [required]="!!opciones()?.almacenObligatorio"
          >
            @if (!opciones()?.almacenObligatorio) {
              <mat-option [value]="null">—</mat-option>
            }
            @for (a of opciones()?.almacenes ?? []; track a.id) {
              <mat-option [value]="a.id">{{ a.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      }
      <mat-form-field>
        <mat-label>Descuento global %</mat-label>
        <input
          matInput
          inputmode="decimal"
          [ngModel]="descuento()"
          (ngModelChange)="descuento.set($event)"
          [class.mal]="!descuentoValido()"
          placeholder="0"
        />
        <mat-hint>Informativo: se aplica al hacer el egreso</mat-hint>
        @if (!descuentoValido()) {
          <mat-error>Entre 0 y 100</mat-error>
        }
      </mat-form-field>
    </div>

    <mat-form-field class="ancho-total">
      <mat-label>Agregar producto</mat-label>
      <mat-icon matIconPrefix>add</mat-icon>
      <input
        matInput
        [ngModel]="buscar()"
        (ngModelChange)="buscarProductos($event)"
        [matAutocomplete]="autoProducto"
        [disabled]="!proveedor()"
        placeholder="Referencia, nombre, código de barras o ref. del proveedor"
        autocomplete="off"
      />
      <mat-autocomplete
        #autoProducto="matAutocomplete"
        [displayWith]="sinTexto"
        (optionSelected)="agregar($event)"
      >
        @for (p of candidatos(); track p.id) {
          <mat-option [value]="p" [disabled]="enLista().has(p.id)">
            <span class="opcion">
              <span>{{ p.ref }} · {{ p.nombre }}</span>
              <small>
                @if (p.tarifa; as t) {
                  Lista del proveedor: {{ pesos(t.precio)
                  }}{{ +t.descuento ? ' − ' + numero(t.descuento) + ' %' : ''
                  }}{{ +t.cantidadMinima > 1 ? ' desde ' + numero(t.cantidadMinima) : '' }}
                } @else {
                  Sin precio del proveedor
                }
              </small>
            </span>
          </mat-option>
        } @empty {
          @if (buscar().trim().length >= 2) {
            <mat-option disabled>Sin productos para comprar con ese texto</mat-option>
          }
        }
      </mat-autocomplete>
      @if (!proveedor()) {
        <mat-hint>Elija primero el proveedor</mat-hint>
      }
    </mat-form-field>

    @if (lineas().length > 0) {
      <ejs-grid
        erpVistaGrilla="compras-nueva-orden-lineas"
        #vista="vistaGrilla"
        [dataSource]="filasGrilla()"
        locale="es"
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
        rowHeight="44"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="filtros.filtros().size"
            [exportable]="true"
            [ocupado]="ocupado()"
            (excel)="exportar(vista, 'excel')"
            (csv)="exportar(vista, 'csv')"
            (recargar)="filtros.limpiar()"
            (quitarFiltros)="filtros.limpiar()"
          />
        </ng-template>
        <e-columns>
          <e-column field="producto" headerText="Producto" width="280">
            <ng-template #template let-f>
              <erp-celda-producto
                [nombre]="f.nombre"
                [ref]="f.ref"
                [idProducto]="f.id"
              >
                @if (f.tarifa?.refProveedor) {
                  <small class="pista">Ref. proveedor {{ f.tarifa?.refProveedor }}</small>
                }
              </erp-celda-producto>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="producto" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="cantidad"
            headerText="Cantidad"
            width="130"
            textAlign="Right"
            [allowFiltering]="false"
            [allowSorting]="false"
          >
            <ng-template #template let-f>
              @let l = lineaDe(f);
              <input
                class="celda"
                [class.mal]="!decimalValido(l.cantidad, { positivo: true })"
                inputmode="decimal"
                [ngModel]="l.cantidad"
                (ngModelChange)="cambiar(f.id, { cantidad: $event })"
                (keydown)="$event.stopPropagation()"
                (click)="$event.stopPropagation()"
                [attr.aria-label]="'Cantidad de ' + l.ref"
              />
            </ng-template>
          </e-column>
          <e-column
            field="precio"
            headerText="Precio sin IVA"
            width="140"
            textAlign="Right"
            [allowFiltering]="false"
            [allowSorting]="false"
          >
            <ng-template #template let-f>
              @let l = lineaDe(f);
              <input
                class="celda"
                [class.mal]="l.precio.trim() ? !decimalValido(l.precio) : !conTarifa(l)"
                inputmode="decimal"
                [placeholder]="l.tarifa ? numero(l.tarifa.precio) : 'Precio'"
                [ngModel]="l.precio"
                (ngModelChange)="cambiar(f.id, { precio: $event })"
                (keydown)="$event.stopPropagation()"
                (click)="$event.stopPropagation()"
                [attr.aria-label]="'Precio de ' + l.ref"
              />
            </ng-template>
          </e-column>
          <e-column
            field="descuento"
            headerText="Desc. %"
            width="100"
            textAlign="Right"
            [allowFiltering]="false"
            [allowSorting]="false"
          >
            <ng-template #template let-f>
              @let l = lineaDe(f);
              <input
                class="celda corta"
                [class.mal]="!!l.descuento.trim() && !decimalValido(l.descuento, { maximo: 100 })"
                inputmode="decimal"
                [placeholder]="l.tarifa ? numero(l.tarifa.descuento) : '0'"
                [ngModel]="l.descuento"
                (ngModelChange)="cambiar(f.id, { descuento: $event })"
                (keydown)="$event.stopPropagation()"
                (click)="$event.stopPropagation()"
                [attr.aria-label]="'Descuento de ' + l.ref"
              />
            </ng-template>
          </e-column>
          <e-column field="ivaN" headerText="IVA %" width="90" textAlign="Right" type="number">
            <ng-template #template let-f>{{ numero(f.iva) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ivaN" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="subtotal"
            headerText="Subtotal aprox."
            width="140"
            textAlign="Right"
            [allowFiltering]="false"
            [allowSorting]="false"
          >
            <ng-template #template let-f>{{ subtotal(lineaDe(f)) }}</ng-template>
          </e-column>
          <e-column
            field="quitar"
            headerText="Quitar"
            width="70"
            textAlign="Center"
            [allowFiltering]="false"
            [allowSorting]="false"
          >
            <ng-template #template let-f>
              <button
                mat-icon-button
                (click)="$event.stopPropagation(); quitar(f.id)"
                (keydown)="$event.stopPropagation()"
                [attr.aria-label]="'Quitar ' + f.ref"
              >
                <mat-icon>close</mat-icon>
              </button>
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
      @if (sinPrecio().length > 0) {
        <p class="aviso">
          <mat-icon>info</mat-icon> El proveedor no tiene precio para esa cantidad de
          {{ sinPrecio().join(', ') }}: escriba el precio.
        </p>
      }
    }

    <div class="rejilla notas">
      <mat-form-field>
        <mat-label>Observaciones (nota pública)</mat-label>
        <textarea
          matInput
          rows="2"
          [required]="conDescuento()"
          [ngModel]="notaPublica()"
          (ngModelChange)="notaPublica.set($event)"
        ></textarea>
        @if (faltanObservaciones()) {
          <mat-hint class="falta">Con descuento global, explique el descuento</mat-hint>
        }
      </mat-form-field>
      <mat-form-field>
        <mat-label>Nota privada</mat-label>
        <textarea
          matInput
          rows="2"
          [ngModel]="notaPrivada()"
          (ngModelChange)="notaPrivada.set($event)"
        ></textarea>
      </mat-form-field>
    </div>

    <div class="pie">
      <span class="resumen">{{ lineas().length }} productos</span>
      <button mat-flat-button (click)="crear()" [disabled]="!listo() || ocupado()">
        <mat-icon>save</mat-icon> Crear borrador
      </button>
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    .error {
      display: flex;
      gap: 0.5rem;
      padding: 0.6rem 0.9rem;
      margin-bottom: 0.75rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .aviso {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-on-surface-variant);
    }
    .rejilla {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(13rem, 1fr));
      gap: 0 1rem;
    }
    .notas {
      margin-top: 1rem;
    }
    .ancho-total {
      width: 100%;
    }
    .opcion {
      display: flex;
      flex-direction: column;
      line-height: 1.2;
    }
    .opcion small,
    .pista {
      color: var(--mat-sys-on-surface-variant);
    }
    .pista {
      display: block;
    }
    .falta {
      color: var(--mat-sys-error);
    }
    .celda {
      width: 7rem;
      padding: 0.3rem 0.4rem;
      border: 1px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface);
      color: inherit;
      font: inherit;
      text-align: right;
    }
    .celda.corta {
      width: 4.5rem;
    }
    .celda.mal {
      border-color: var(--mat-sys-error);
    }
    .pie {
      position: sticky;
      bottom: -1.5rem;
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 1rem;
      padding: 0.75rem 0;
      background: var(--mat-sys-surface);
      border-top: 1px solid var(--mat-sys-outline-variant);
    }
    .resumen {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class NuevaOrdenCompra implements OnInit {
  private readonly api = inject(OrdenesCompraApi);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  readonly creada = output<number>();

  protected readonly pesos = formatoPesos;
  protected readonly decimalValido = decimalValido;
  protected readonly sinTexto = () => '';
  protected readonly nombreProveedor = (p: ProveedorCompra | string | null) =>
    typeof p === 'string' ? p : (p?.nombre ?? '');

  protected readonly nombreLinea = (l: LineaProveedor | string | null) =>
    typeof l === 'string' ? l : l ? (l.codigo ? `${l.codigo} · ${l.nombre}` : l.nombre) : '';

  protected readonly opciones = signal<OpcionesOrdenCompra | null>(null);
  protected readonly linea = signal<LineaProveedor | null>(null);
  protected readonly textoLinea = signal('');
  protected readonly lineasEncontradas = signal<LineaProveedor[]>([]);
  protected readonly proveedoresLinea = signal<ProveedorCompra[]>([]);
  protected readonly descuento = signal('');
  protected readonly descuentoValido = computed(
    () => !this.descuento().trim() || decimalValido(this.descuento(), { maximo: 100 }),
  );
  protected readonly conDescuento = computed(
    () => this.descuentoValido() && Number(aDecimal(this.descuento() || '0')) > 0,
  );
  protected readonly faltanObservaciones = computed(
    () => this.conDescuento() && !this.notaPublica().trim(),
  );
  protected readonly proveedor = signal<ProveedorCompra | null>(null);
  protected readonly textoProveedor = signal('');
  protected readonly proveedores = signal<ProveedorCompra[]>([]);
  protected readonly refProveedor = signal('');
  protected readonly entrega = signal('');
  protected readonly condicion = signal<number | null>(null);
  protected readonly modo = signal<number | null>(null);
  protected readonly almacen = signal<number | null>(null);
  protected readonly notaPublica = signal('');
  protected readonly notaPrivada = signal('');
  protected readonly buscar = signal('');
  protected readonly candidatos = signal<ProductoCompra[]>([]);
  protected readonly lineas = signal<Linea[]>([]);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly enLista = computed(() => new Set(this.lineas().map((l) => l.id)));
  protected readonly filtros = new FiltrosGrilla();
  /** Ids de los productos en orden: cambia solo al agregar o quitar (no al escribir). */
  private readonly ids = computed(() =>
    this.lineas()
      .map((l) => l.id)
      .join(','),
  );
  /** Filas de la grilla (lo editable se lee de `lineas` con `linea(id)`). */
  protected readonly filasGrilla = computed(() => {
    this.ids();
    return untracked(() => this.lineas())
      .map((l) => ({
        ...l,
        producto: `${l.ref} ${l.nombre} ${l.tarifa?.refProveedor ?? ''}`.trim(),
        ivaN: Number(l.iva),
      }))
      .filter((l) => this.filtros.cumple(l as unknown as Record<string, unknown>));
  });
  protected readonly sinPrecio = computed(() =>
    this.lineas()
      .filter((l) => !l.precio.trim() && !this.conTarifa(l))
      .map((l) => l.ref),
  );
  protected readonly listo = computed(
    () =>
      this.proveedor() !== null &&
      this.descuentoValido() &&
      !this.faltanObservaciones() &&
      (!this.opciones()?.almacenObligatorio ||
        (this.opciones()?.almacenes.length ?? 0) === 0 ||
        this.almacen() !== null) &&
      this.lineas().every(
        (l) =>
          decimalValido(l.cantidad, { positivo: true }) &&
          (l.precio.trim() ? decimalValido(l.precio) : this.conTarifa(l)) &&
          (!l.descuento.trim() || decimalValido(l.descuento, { maximo: 100 })),
      ),
  );
  private esperaProveedor: ReturnType<typeof setTimeout> | undefined;
  private esperaProducto: ReturnType<typeof setTimeout> | undefined;
  private esperaLinea: ReturnType<typeof setTimeout> | undefined;
  private peticion = 0;
  private peticionLinea = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.esperaProveedor);
      clearTimeout(this.esperaProducto);
      clearTimeout(this.esperaLinea);
    });
  }

  async ngOnInit(): Promise<void> {
    try {
      const o = await this.api.opciones();
      this.opciones.set(o);
      this.almacen.set(o.almacenPorDefecto);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  /** Hay algo escrito (para preguntar antes de cerrar el panel). */
  sucio(): boolean {
    return this.proveedor() !== null || this.linea() !== null || this.lineas().length > 0;
  }

  protected numero(t: string): string {
    const n = Number(t);
    return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 4 }) : t;
  }

  /** La tarifa del proveedor sirve para la cantidad escrita (si no, hay que escribir el precio). */
  protected conTarifa(l: Linea): boolean {
    if (!l.tarifa) return false;
    const cant = Number(aDecimal(l.cantidad));
    return !Number.isFinite(cant) || cant >= Number(l.tarifa.cantidadMinima);
  }

  /** Subtotal sin IVA aproximado (el exacto lo calcula el servidor). */
  protected subtotal(l: Linea): string {
    const precio = Number(aDecimal(l.precio || l.tarifa?.precio || '0'));
    const desc = Number(aDecimal(l.descuento || l.tarifa?.descuento || '0'));
    const cant = Number(aDecimal(l.cantidad));
    const v = cant * precio * (1 - desc / 100);
    return Number.isFinite(v) ? formatoPesos(String(Math.round(v * 100) / 100)) : '';
  }

  protected buscarLinea(texto: string | LineaProveedor): void {
    if (typeof texto !== 'string') return;
    this.textoLinea.set(texto);
    clearTimeout(this.esperaLinea);
    this.esperaLinea = setTimeout(() => void this.pedirLineas(texto.trim()), 250);
  }

  private async pedirLineas(texto: string): Promise<void> {
    const numero = ++this.peticionLinea;
    if (!texto) {
      this.lineasEncontradas.set([]);
      return;
    }
    try {
      const r = await this.api.lineasProveedor(texto);
      if (numero === this.peticionLinea) this.lineasEncontradas.set(r);
    } catch (e) {
      if (numero === this.peticionLinea) this.error.set(mensajeDeError(e));
    }
  }

  protected async elegirLinea(e: MatAutocompleteSelectedEvent): Promise<void> {
    const l = e.option.value as LineaProveedor;
    this.linea.set(l);
    this.textoLinea.set(this.nombreLinea(l));
    this.proveedoresLinea.set([]);
    try {
      const lista = await this.api.proveedoresDeLinea(l.id);
      this.proveedoresLinea.set(lista);
      const actual = this.proveedor();
      if (actual && !lista.some((p) => p.id === actual.id)) {
        if (!(await this.fijarProveedor(null))) return;
      }
      if (!this.proveedor() && lista.length === 1) await this.fijarProveedor(lista[0]);
    } catch (err) {
      this.error.set(mensajeDeError(err));
    }
  }

  protected quitarLinea(): void {
    this.linea.set(null);
    this.textoLinea.set('');
    this.lineasEncontradas.set([]);
    this.proveedoresLinea.set([]);
    this.textoProveedor.set(this.proveedor()?.nombre ?? '');
  }

  protected async elegirDeLinea(id: number | null): Promise<void> {
    await this.fijarProveedor(this.proveedoresLinea().find((p) => p.id === id) ?? null);
  }

  protected buscarProveedor(texto: string | ProveedorCompra): void {
    if (typeof texto !== 'string') return;
    this.textoProveedor.set(texto);
    clearTimeout(this.esperaProveedor);
    this.esperaProveedor = setTimeout(() => void this.pedirProveedores(texto.trim()), 250);
  }

  private async pedirProveedores(texto: string): Promise<void> {
    if (texto.length < 2) {
      this.proveedores.set([]);
      return;
    }
    try {
      this.proveedores.set(await this.api.proveedores(texto));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected async elegirProveedor(e: MatAutocompleteSelectedEvent): Promise<void> {
    await this.fijarProveedor(e.option.value as ProveedorCompra);
  }

  /** Cambia el proveedor; con productos agregados pregunta antes (false: se dejó el anterior). */
  private async fijarProveedor(p: ProveedorCompra | null): Promise<boolean> {
    const anterior = this.proveedor();
    if (anterior && anterior.id !== p?.id && this.lineas().length > 0) {
      const ok = await confirmar(this.dialogo, {
        titulo: 'Cambiar el proveedor',
        mensaje: 'Los precios son del proveedor anterior: se quitan los productos agregados.',
        aceptar: 'Cambiar',
        cancelar: 'Dejar como está',
      });
      if (!ok) {
        this.textoProveedor.set(anterior.nombre);
        // El select de la línea vuelve a mostrar el anterior (el modelo no cambió de valor).
        this.proveedor.set(null);
        setTimeout(() => this.proveedor.set(anterior));
        return false;
      }
      this.lineas.set([]);
    }
    this.proveedor.set(p);
    this.textoProveedor.set(p?.nombre ?? '');
    this.candidatos.set([]);
    if (p) {
      // Como Dolibarr: las condiciones del proveedor.
      this.condicion.set(p.condicionPago);
      this.modo.set(p.modoPago);
    }
    return true;
  }

  protected buscarProductos(texto: string | ProductoCompra): void {
    if (typeof texto !== 'string') return;
    this.buscar.set(texto);
    clearTimeout(this.esperaProducto);
    this.esperaProducto = setTimeout(() => void this.pedirProductos(texto.trim()), 250);
  }

  private async pedirProductos(texto: string): Promise<void> {
    const numero = ++this.peticion;
    const p = this.proveedor();
    if (texto.length < 2 || !p) {
      this.candidatos.set([]);
      return;
    }
    try {
      const r = await this.api.productos(texto, p.id);
      if (numero === this.peticion) this.candidatos.set(r);
    } catch (e) {
      if (numero === this.peticion) this.error.set(mensajeDeError(e));
    }
  }

  protected agregar(e: MatAutocompleteSelectedEvent): void {
    const p = e.option.value as ProductoCompra;
    if (!this.enLista().has(p.id)) {
      const minimo = Number(p.tarifa?.cantidadMinima ?? '1');
      this.lineas.update((l) => [
        ...l,
        {
          ...p,
          cantidad: minimo > 1 ? String(minimo) : '1',
          precio: '',
          descuento: '',
        },
      ]);
    }
    this.buscar.set('');
    this.candidatos.set([]);
  }

  /**
   * Línea con lo escrito (las casillas de la grilla). Si se acaba de quitar, la fila de la grilla
   * (la grilla la borra enseguida).
   */
  protected lineaDe(fila: Linea): Linea {
    return this.lineas().find((l) => l.id === fila.id) ?? fila;
  }

  protected cambiar(id: number, cambio: Partial<Linea>): void {
    this.lineas.update((l) => l.map((x) => (x.id === id ? { ...x, ...cambio } : x)));
  }

  protected quitar(id: number): void {
    this.lineas.update((l) => l.filter((x) => x.id !== id));
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    const visibles = new Set(this.filasGrilla().map((l) => l.id));
    void vista.exportar(
      formato,
      this.lineas()
        .filter((l) => visibles.has(l.id))
        .map((l) => ({
          producto: `${l.ref} ${l.nombre}`,
          cantidad: l.cantidad,
          precio: l.precio || l.tarifa?.precio || '',
          descuento: l.descuento || l.tarifa?.descuento || '',
          ivaN: Number(l.iva),
          subtotal: this.subtotal(l),
        })),
      'nueva-orden-compra',
    );
  }

  protected async crear(): Promise<void> {
    const p = this.proveedor();
    if (!this.listo() || !p) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.crear({
        idProveedor: p.id,
        idLinea: this.linea()?.id ?? null,
        descuentoGlobal: this.conDescuento() ? aDecimal(this.descuento()) : null,
        refProveedor: this.refProveedor().trim() || null,
        entrega: this.entrega() || null,
        condicionPago: this.condicion(),
        modoPago: this.modo(),
        idAlmacen: this.almacen(),
        notaPublica: this.notaPublica().trim() || null,
        notaPrivada: this.notaPrivada().trim() || null,
        lineas: this.lineas().map((l) => ({
          idProducto: l.id,
          cantidad: aDecimal(l.cantidad),
          precio: l.precio.trim() ? aDecimal(l.precio) : null,
          descuento: l.descuento.trim() ? aDecimal(l.descuento) : null,
        })),
      });
      this.lineas.set([]);
      this.proveedor.set(null);
      this.linea.set(null);
      this.aviso.open(`Orden ${r.ref} creada en borrador.`, 'Cerrar', { duration: 5000 });
      this.creada.emit(r.id);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
