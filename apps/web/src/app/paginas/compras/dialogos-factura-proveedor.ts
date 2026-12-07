import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import {
  MAT_DIALOG_DATA,
  type MatDialog,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import {
  FilterService,
  GridComponent,
  GridModule,
  type RowDataBoundEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import {
  type CabeceraFacturaProveedor,
  type CambiosLineaFactura,
  ComprasApi,
  type FacturaDesdeOrden,
  type FacturaSinOrden,
  type LineaNuevaFactura,
  type LineaProveedor,
  type NotaCreditoNueva,
  type OrigenNota,
  type PropuestaFacturaSinOrden,
  type PropuestaNotaCredito,
  type ProveedorCompra,
  type OpcionesPagoFactura,
  type PropuestaFacturaOrden,
} from './compras-api';
import { Atajo } from '../../nucleo/atajos/atajo';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { aDecimal, decimalCorto, decimalValido } from './numeros-compra';

const hoy = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Pesos de un valor (solo para mostrar). */
const pesosNota = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

const ESTILOS = `
  .ayuda {
    margin-top: 0;
    color: var(--mat-sys-on-surface-variant);
  }
  .rejilla {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(13rem, 1fr));
    gap: 0.75rem 1rem;
    min-width: min(40rem, 80vw);
  }
  .ancho {
    width: 100%;
  }
`;

/** Módulos y servicios de las grillas de los diálogos. */
const GRILLA = [BarraGrilla, FiltroColumnaComponente, GridModule, VistaGrilla] as const;
const SERVICIOS_GRILLA = [SortService, FilterService, ToolbarService];

/**
 * Pinta `elegida` en las filas de una grilla cuya cantidad (por el índice `i` de la fila) es mayor
 * que cero. Las filas no se repintan al escribir: se marca a mano al cambiar las cantidades.
 */
function resaltarFilas(grilla: GridComponent | undefined, elegida: (i: number) => boolean): void {
  if (!grilla) return;
  for (const tr of grilla.getRows()) {
    const celda = tr.querySelector('td.e-rowcell');
    const fila = celda
      ? (grilla.getRowInfo(celda).rowData as { i?: number } | undefined)
      : undefined;
    if (fila?.i !== undefined) tr.classList.toggle('elegida', elegida(fila.i));
  }
}

// ── Crear la factura desde la orden ──

/**
 * Factura de proveedor desde la orden: cabecera y, por línea, la cantidad a facturar (propone lo
 * recibido aún sin facturar). Devuelve lo que se envía al servidor, o nada si se cancela.
 *
 * Las líneas van en una grilla (clave `compras-factura-desde-orden-lineas`) con filtros, exportar
 * y vista; dentro de la casilla las teclas son de la casilla (no mueven la grilla).
 */
@Component({
  selector: 'erp-dialogo-factura-desde-orden',
  imports: [
    ...GRILLA,
    FormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
  ],
  providers: SERVICIOS_GRILLA,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>Factura de proveedor desde {{ p.ref }}</h2>
    <mat-dialog-content>
      <p class="ayuda">
        {{ p.proveedor }}. La factura queda en borrador.
        {{
          p.sinRecepciones
            ? 'La orden no tiene recepciones: se propone lo pedido aún sin facturar.'
            : 'Se propone lo recibido aún sin facturar.'
        }}
      </p>
      <div class="rejilla">
        <mat-form-field>
          <mat-label>Ref. del proveedor</mat-label>
          <input
            matInput
            required
            maxlength="255"
            cdkFocusInitial
            [ngModel]="refProveedor()"
            (ngModelChange)="refProveedor.set($event)"
          />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Fecha de la factura</mat-label>
          <input
            matInput
            type="date"
            required
            [max]="maximo"
            [ngModel]="fecha()"
            (ngModelChange)="fecha.set($event)"
          />
          @if (fecha() > maximo) {
            <mat-error>No puede ser futura</mat-error>
          }
        </mat-form-field>
        <mat-form-field>
          <mat-label>Condición de pago</mat-label>
          <mat-select [(ngModel)]="condicionPago">
            <mat-option [value]="null">—</mat-option>
            @for (c of p.condiciones; track c.id) {
              <mat-option [value]="c.id">{{ c.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Vencimiento</mat-label>
          <input matInput type="date" [(ngModel)]="vencimiento" />
          <mat-hint>Vacío: por la condición</mat-hint>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Forma de pago</mat-label>
          <mat-select [(ngModel)]="modoPago">
            <mat-option [value]="null">—</mat-option>
            @for (m of p.modos; track m.id) {
              <mat-option [value]="m.id">{{ m.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Cuenta bancaria</mat-label>
          <mat-select [(ngModel)]="cuenta">
            <mat-option [value]="null">—</mat-option>
            @for (c of p.cuentas; track c.id) {
              <mat-option [value]="c.id">{{ c.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        @if (p.ciius.length > 1) {
          <mat-form-field>
            <mat-label>CIIU aplicado</mat-label>
            <mat-select [(ngModel)]="ciiu">
              @for (c of p.ciius; track c) {
                <mat-option [value]="c">{{ c }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        }
        <mat-form-field>
          <mat-label>Etiqueta</mat-label>
          <input matInput maxlength="255" [(ngModel)]="etiqueta" />
        </mat-form-field>
      </div>

      <ejs-grid
        erpVistaGrilla="compras-factura-desde-orden-lineas"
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
        class="lineas"
        (dataBound)="resaltar()"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="filtros.filtros().size"
            [exportable]="true"
            [ocupado]="false"
            (excel)="exportar(vista, 'excel')"
            (csv)="exportar(vista, 'csv')"
            (recargar)="filtros.limpiar()"
            (quitarFiltros)="filtros.limpiar()"
          />
        </ng-template>
        <e-columns>
          <e-column field="productoTexto" headerText="Producto" width="280">
            <ng-template #template let-f>
              @if (f.ref) {
                <strong>{{ f.ref }}</strong>
              }
              {{ f.producto }}
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="productoTexto" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="pedidoN" headerText="Pedido" width="100" textAlign="Right" type="number">
            <ng-template #template let-f>{{ corto(f.pedido) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="pedidoN" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="recibidoN"
            headerText="Recibido"
            width="100"
            textAlign="Right"
            type="number"
          >
            <ng-template #template let-f>{{ corto(f.recibido) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="recibidoN" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="facturadoN"
            headerText="Facturado"
            width="100"
            textAlign="Right"
            type="number"
          >
            <ng-template #template let-f>{{ corto(f.facturado) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="facturadoN" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="cantidad"
            headerText="A facturar"
            width="130"
            textAlign="Right"
            [allowFiltering]="false"
            [allowSorting]="false"
          >
            <ng-template #template let-f>
              <input
                class="cantidad"
                inputmode="decimal"
                [attr.aria-label]="'A facturar de ' + f.producto"
                [class.invalida]="!cantidadValida(cantidades()[f.i])"
                [ngModel]="cantidades()[f.i]"
                (ngModelChange)="cambiar(f.i, $event)"
                (keydown)="$event.stopPropagation()"
                (click)="$event.stopPropagation()"
              />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
      @if (elegidas().length === 0) {
        <p class="ayuda">Escriba la cantidad a facturar de al menos una línea.</p>
      }

      <mat-form-field class="ancho">
        <mat-label>Nota pública</mat-label>
        <textarea matInput rows="2" [(ngModel)]="notaPublica"></textarea>
      </mat-form-field>
      <mat-form-field class="ancho">
        <mat-label>Nota privada</mat-label>
        <textarea matInput rows="2" [(ngModel)]="notaPrivada"></textarea>
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button mat-flat-button (click)="aceptar()" [disabled]="!listo()">Crear factura</button>
    </mat-dialog-actions>
  `,
  styles:
    ESTILOS +
    `
    .lineas {
      margin: 0.5rem 0 1rem;
    }
    .lineas ::ng-deep tr.elegida td.e-rowcell {
      background: color-mix(in srgb, var(--erp-exito) 15%, var(--mat-sys-surface));
    }
    .cantidad {
      width: 6rem;
      padding: 0.3rem 0.4rem;
      text-align: right;
      font: inherit;
      color: inherit;
      background: var(--mat-sys-surface);
      border: 1px solid var(--mat-sys-outline);
    }
    .cantidad.invalida {
      border-color: var(--mat-sys-error);
    }
  `,
})
export class DialogoFacturaDesdeOrden {
  protected readonly p = inject<PropuestaFacturaOrden>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<DialogoFacturaDesdeOrden, FacturaDesdeOrden>);
  protected readonly maximo = hoy();
  protected readonly aDecimal = aDecimal;
  protected readonly corto = decimalCorto;

  protected readonly refProveedor = signal(this.p.cabecera.refProveedor);
  protected readonly fecha = signal(this.p.cabecera.fecha);
  protected condicionPago = this.p.cabecera.condicionPago;
  protected modoPago = this.p.cabecera.modoPago;
  protected cuenta = this.p.cabecera.cuenta;
  protected vencimiento = '';
  protected etiqueta = '';
  protected notaPublica = '';
  protected notaPrivada = '';
  protected ciiu: string | null = this.p.ciius[0] ?? null;
  protected readonly cantidades = signal(
    this.p.lineas.map((l) => (Number(l.propuesta) > 0 ? decimalCorto(l.propuesta) : '')),
  );

  protected cantidadValida(t: string | undefined): boolean {
    return !t?.trim() || decimalValido(t);
  }

  protected cambiar(i: number, valor: string): void {
    this.cantidades.update((c) => c.map((v, j) => (j === i ? valor : v)));
  }

  protected readonly filtros = new FiltrosGrilla();
  private readonly grilla = viewChild(GridComponent);
  /** Filas de la grilla (fijas; la cantidad se lee de `cantidades` por el índice `i`). */
  protected readonly filasGrilla = computed(() =>
    this.p.lineas
      .map((l, i) => ({
        ...l,
        i,
        productoTexto: `${l.ref ?? ''} ${l.producto}`.trim(),
        pedidoN: Number(l.pedido),
        recibidoN: Number(l.recibido),
        facturadoN: Number(l.facturado),
      }))
      .filter((l) => this.filtros.cumple(l as unknown as Record<string, unknown>)),
  );

  constructor() {
    effect(() => {
      this.cantidades();
      untracked(() => this.resaltar());
    });
  }

  /** Fila resaltada si tiene cantidad a facturar. */
  protected resaltar(): void {
    resaltarFilas(this.grilla(), (i) => +aDecimal(this.cantidades()[i] || '0') > 0);
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filasGrilla().map((l) => ({ ...l, cantidad: this.cantidades()[l.i] ?? '' })),
      `factura-desde-${this.p.ref}`,
    );
  }

  protected readonly elegidas = computed(() =>
    this.p.lineas
      .map((l, i) => ({ idLinea: l.idLinea, cantidad: (this.cantidades()[i] ?? '').trim() }))
      .filter((l) => l.cantidad !== '' && decimalValido(l.cantidad, { positivo: true }))
      .map((l) => ({ ...l, cantidad: aDecimal(l.cantidad) })),
  );

  protected readonly listo = computed(
    () =>
      this.refProveedor().trim() !== '' &&
      !!this.fecha() &&
      this.fecha() <= this.maximo &&
      this.cantidades().every((c) => this.cantidadValida(c)) &&
      this.elegidas().length > 0,
  );

  protected aceptar(): void {
    if (!this.listo()) return;
    this.ref.close({
      refProveedor: this.refProveedor().trim(),
      etiqueta: this.etiqueta.trim(),
      fecha: this.fecha(),
      vencimiento: this.vencimiento || null,
      condicionPago: this.condicionPago,
      modoPago: this.modoPago,
      cuenta: this.cuenta,
      notaPublica: this.notaPublica,
      notaPrivada: this.notaPrivada,
      ciiu: this.ciiu,
      lineas: this.elegidas(),
    });
  }
}

// ── Crear sin orden ──

/**
 * Factura de proveedor sin orden (action=create de integros): el proveedor y la cabecera, con la
 * condición, el modo de pago y la cuenta del proveedor propuestos. Como en la orden de compra, el
 * proveedor se elige por su línea (categoría de proveedor, por nombre o código) o se busca
 * directamente. Los productos se agregan después en la grilla de la ficha (la misma de la orden).
 *
 * En la nota crédito, las facturas que puede corregir van en una grilla (clave
 * `compras-nota-credito-origenes`): clic o Enter en una fila (o su botón) elige sus productos.
 * Teclas: L línea, P proveedor, E elegir los productos de la primera factura (era F, que ahora es
 * "Filtrar" de la grilla), C crear.
 */
@Component({
  selector: 'erp-dialogo-factura-sin-orden',
  imports: [
    ...GRILLA,
    ClicFila,
    Atajo,
    FormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
  ],
  providers: SERVICIOS_GRILLA,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>
      {{ nota ? 'Nueva nota crédito de proveedor' : 'Nueva factura de proveedor' }}
    </h2>
    <mat-dialog-content>
      @if (nota) {
        <p class="ayuda">
          Elija el proveedor y la factura que corrige para seleccionar sus productos (nota completa
          o parcial). Sin factura de origen la nota queda vacía y los productos se agregan en su
          ficha.
        </p>
      } @else {
        <p class="ayuda">
          Sin orden de compra. La factura queda en borrador; los productos se agregan después en la
          grilla de la ficha.
        </p>
      }
      @if (!nota) {
        <mat-form-field class="ancho">
          <mat-label>Línea (categoría de proveedor)</mat-label>
          <mat-icon matIconPrefix>category</mat-icon>
          <input
            matInput
            cdkFocusInitial
            erpAtajo="L"
            erpAtajoEtiqueta="Línea"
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
            (optionSelected)="elegirLinea($event.option.value)"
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
          <mat-hint>Opcional: con línea, la grilla de la ficha lista sus productos</mat-hint>
        </mat-form-field>
      }
      @if (linea(); as l) {
        <mat-form-field class="ancho">
          <mat-label>Proveedor de {{ l.nombre }}</mat-label>
          <mat-icon matIconPrefix>store</mat-icon>
          <mat-select
            required
            erpAtajo="P"
            erpAtajoEtiqueta="Proveedor de la línea"
            [ngModel]="idElegido()"
            (ngModelChange)="elegirDeLinea($event)"
          >
            @for (x of proveedoresLinea(); track x.id) {
              <mat-option [value]="x.id">
                {{ x.nombre }}{{ x.alias ? ' (' + x.alias + ')' : ''
                }}{{ x.documento ? ' · NIT ' + x.documento : '' }}
              </mat-option>
            }
          </mat-select>
          @if (error(); as e) {
            <mat-hint class="mal">{{ e }}</mat-hint>
          } @else if (proveedoresLinea().length === 0) {
            <mat-hint>La línea no tiene proveedores activos</mat-hint>
          }
        </mat-form-field>
      } @else {
        <mat-form-field class="ancho">
          <mat-label>Proveedor</mat-label>
          <mat-icon matIconPrefix>store</mat-icon>
          <input
            matInput
            required
            erpAtajo="P"
            erpAtajoEtiqueta="Proveedor"
            [ngModel]="buscar()"
            (ngModelChange)="buscarProveedor($event)"
            [matAutocomplete]="autoProveedor"
            placeholder="Nombre, NIT o código"
            autocomplete="off"
          />
          <mat-autocomplete
            #autoProveedor="matAutocomplete"
            [displayWith]="nombreProveedor"
            (optionSelected)="elegir($event.option.value)"
          >
            @for (x of candidatos(); track x.id) {
              <mat-option [value]="x">
                {{ x.nombre }}{{ x.documento ? ' · ' + x.documento : '' }}
              </mat-option>
            } @empty {
              @if (buscar().trim().length >= 2) {
                <mat-option disabled>Sin proveedores activos con ese texto</mat-option>
              }
            }
          </mat-autocomplete>
          @if (error(); as e) {
            <mat-hint class="mal">{{ e }}</mat-hint>
          }
        </mat-form-field>
      }
      @if (nota && p()) {
        <h3 class="seccion">Factura que corrige</h3>
        @if (origenes(); as lista) {
          @if (lista.length === 0) {
            <p class="ayuda">
              El proveedor no tiene facturas validadas: la nota se crea sin origen.
            </p>
          } @else {
            <ejs-grid
              erpVistaGrilla="compras-nota-credito-origenes"
              #vistaO="vistaGrilla"
              [dataSource]="filasOrigenes()"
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
              class="origenes"
              [urlFila]="sinVentana"
              (clicFila)="elegirOrigen($any($event.rowData).original)"
              (dataBound)="alPintarOrigenes()"
            >
              <ng-template #toolbarTemplate>
                <erp-barra-grilla
                  [vista]="vistaO"
                  [filtrosActivos]="filtrosO.filtros().size"
                  [exportable]="true"
                  [ocupado]="origenes() === null"
                  (excel)="exportarOrigenes(vistaO, 'excel')"
                  (csv)="exportarOrigenes(vistaO, 'csv')"
                  (recargar)="recargarOrigenes()"
                  (quitarFiltros)="filtrosO.limpiar()"
                />
              </ng-template>
              <e-columns>
                <e-column field="factura" headerText="Factura" width="200">
                  <ng-template #template let-f>
                    {{ f.ref }}
                    @if (f.soporte) {
                      <span class="pista">documento soporte</span>
                    }
                  </ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="factura" tipo="texto" [filtros]="filtrosO" />
                  </ng-template>
                </e-column>
                <e-column field="refProveedor" headerText="Ref. del proveedor" width="160">
                  <ng-template #template let-f>{{ f.refProveedor ?? '—' }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="refProveedor" tipo="texto" [filtros]="filtrosO" />
                  </ng-template>
                </e-column>
                <e-column field="fecha" headerText="Fecha" width="120">
                  <ng-template #template let-f>{{ f.fecha ?? '—' }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="filtrosO" />
                  </ng-template>
                </e-column>
                <e-column
                  field="totalN"
                  headerText="Total"
                  width="140"
                  textAlign="Right"
                  type="number"
                >
                  <ng-template #template let-f>{{ pesos(f.total) }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="totalN" tipo="numero" [filtros]="filtrosO" />
                  </ng-template>
                </e-column>
                <e-column
                  field="elegir"
                  headerText="Elegir"
                  width="170"
                  textAlign="Center"
                  [allowFiltering]="false"
                  [allowSorting]="false"
                >
                  <ng-template #template let-f>
                    <button
                      mat-stroked-button
                      data-origen
                      [erpAtajo]="f.primero ? 'E' : ''"
                      erpAtajoEtiqueta="Elegir productos de la factura"
                      (click)="$event.stopPropagation(); elegirOrigen(f.original)"
                      (keydown)="$event.stopPropagation()"
                    >
                      Elegir productos
                    </button>
                  </ng-template>
                </e-column>
              </e-columns>
            </ejs-grid>
          }
        } @else {
          <p class="ayuda">Buscando las facturas del proveedor…</p>
        }
        <h3 class="seccion">O sin factura de origen (nota vacía)</h3>
      }
      @if (p(); as p) {
        <div class="rejilla">
          <mat-form-field>
            <mat-label>Ref. del proveedor</mat-label>
            <input
              matInput
              required
              maxlength="255"
              [ngModel]="refProveedor()"
              (ngModelChange)="refProveedor.set($event)"
            />
          </mat-form-field>
          <mat-form-field>
            <mat-label>{{ nota ? 'Fecha de la nota' : 'Fecha de la factura' }}</mat-label>
            <input
              matInput
              type="date"
              required
              [max]="maximo"
              [ngModel]="fecha()"
              (ngModelChange)="fecha.set($event)"
            />
            @if (fecha() > maximo) {
              <mat-error>No puede ser futura</mat-error>
            }
          </mat-form-field>
          <mat-form-field>
            <mat-label>Condición de pago</mat-label>
            <mat-select [(ngModel)]="condicionPago">
              <mat-option [value]="null">—</mat-option>
              @for (c of p.condiciones; track c.id) {
                <mat-option [value]="c.id">{{ c.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          @if (!nota) {
            <mat-form-field>
              <mat-label>Vencimiento</mat-label>
              <input matInput type="date" [(ngModel)]="vencimiento" />
              <mat-hint>Vacío: por la condición</mat-hint>
            </mat-form-field>
          }
          <mat-form-field>
            <mat-label>Forma de pago</mat-label>
            <mat-select [(ngModel)]="modoPago">
              <mat-option [value]="null">—</mat-option>
              @for (m of p.modos; track m.id) {
                <mat-option [value]="m.id">{{ m.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Cuenta bancaria</mat-label>
            <mat-select [(ngModel)]="cuenta">
              <mat-option [value]="null">—</mat-option>
              @for (c of p.cuentas; track c.id) {
                <mat-option [value]="c.id">{{ c.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          @if (p.ciius.length > 1) {
            <mat-form-field>
              <mat-label>CIIU aplicado</mat-label>
              <mat-select [(ngModel)]="ciiu">
                @for (c of p.ciius; track c) {
                  <mat-option [value]="c">{{ c }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          }
          <mat-form-field>
            <mat-label>Etiqueta</mat-label>
            <input matInput maxlength="255" [(ngModel)]="etiqueta" />
          </mat-form-field>
        </div>
        <mat-form-field class="ancho">
          <mat-label>Nota pública</mat-label>
          <textarea matInput rows="2" [(ngModel)]="notaPublica"></textarea>
        </mat-form-field>
        <mat-form-field class="ancho">
          <mat-label>Nota privada</mat-label>
          <textarea matInput rows="2" [(ngModel)]="notaPrivada"></textarea>
        </mat-form-field>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button mat-flat-button erpAtajo="C" (click)="aceptar()" [disabled]="!listo()">
        {{ nota ? 'Crear nota crédito' : 'Crear factura' }}
      </button>
    </mat-dialog-actions>
  `,
  styles:
    ESTILOS +
    `
    .mal {
      color: var(--mat-sys-error);
    }
    .seccion {
      margin: 0.75rem 0 0.4rem;
      font: var(--mat-sys-title-small);
    }
    .origenes {
      margin-bottom: 0.5rem;
    }
    .origenes ::ng-deep .e-row {
      cursor: pointer;
    }
    .pista {
      margin-left: 0.4rem;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .opcion {
      display: flex;
      flex-direction: column;
      line-height: 1.2;
    }
    .opcion small {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class DialogoFacturaSinOrden {
  private readonly api = inject(ComprasApi);
  private readonly elemento = inject<ElementRef<HTMLElement>>(ElementRef);
  /** Nota crédito sin factura de origen (sin línea ni vencimiento). */
  protected readonly nota =
    inject<{ notaCredito?: boolean } | null>(MAT_DIALOG_DATA, { optional: true })?.notaCredito ??
    false;
  private readonly ref = inject(
    MatDialogRef<DialogoFacturaSinOrden, FacturaSinOrden | { idOrigen: number }>,
  );
  /** Nota crédito: facturas del proveedor que puede corregir (null: buscando). */
  protected readonly origenes = signal<OrigenNota[] | null>(null);
  protected readonly filtrosO = new FiltrosGrilla();
  /** Las facturas de origen no se abren en otra ventana: doble clic también las elige. */
  protected readonly sinVentana = (): string | null => null;
  protected readonly filasOrigenes = computed(() =>
    (this.origenes() ?? [])
      .map((o) => ({
        ...o,
        factura: o.soporte ? `${o.ref} documento soporte` : o.ref,
        totalN: Number(o.total),
        original: o,
      }))
      .filter((o) => this.filtrosO.cumple(o as unknown as Record<string, unknown>))
      .map((o, i) => ({ ...o, primero: i === 0 })),
  );
  /** Al llegar las facturas de origen, el foco va a la primera (cuando la grilla las pinta). */
  private enfocarOrigen = false;
  protected pesos(v: string): string {
    const n = Number(v);
    return Number.isFinite(n) ? pesosNota.format(n) : v;
  }
  protected readonly maximo = hoy();
  protected readonly buscar = signal('');
  protected readonly candidatos = signal<ProveedorCompra[]>([]);
  protected readonly error = signal<string | null>(null);
  protected readonly p = signal<PropuestaFacturaSinOrden | null>(null);
  protected readonly refProveedor = signal('');
  protected readonly fecha = signal(hoy());
  protected condicionPago: number | null = null;
  protected modoPago: number | null = null;
  protected cuenta: number | null = null;
  protected vencimiento = '';
  protected etiqueta = '';
  protected notaPublica = '';
  protected notaPrivada = '';
  protected ciiu: string | null = null;
  protected readonly linea = signal<LineaProveedor | null>(null);
  protected readonly textoLinea = signal('');
  protected readonly lineasEncontradas = signal<LineaProveedor[]>([]);
  protected readonly proveedoresLinea = signal<ProveedorCompra[]>([]);
  protected readonly idElegido = computed(() => this.p()?.idProveedor ?? null);
  private espera: ReturnType<typeof setTimeout> | undefined;
  private esperaLinea: ReturnType<typeof setTimeout> | undefined;
  private peticion = 0;
  private peticionLinea = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.espera);
      clearTimeout(this.esperaLinea);
    });
  }

  protected readonly nombreProveedor = (x: ProveedorCompra | string | null): string =>
    typeof x === 'string' ? x : (x?.nombre ?? '');
  protected readonly nombreLinea = (l: LineaProveedor | string | null): string =>
    typeof l === 'string' ? l : l ? (l.codigo ? `${l.codigo} · ${l.nombre}` : l.nombre) : '';

  protected buscarLinea(texto: string | LineaProveedor): void {
    if (typeof texto !== 'string') return;
    this.textoLinea.set(texto);
    clearTimeout(this.esperaLinea);
    this.esperaLinea = setTimeout(() => void this.pedirLineas(texto.trim()), 250);
  }

  private async pedirLineas(texto: string): Promise<void> {
    const n = ++this.peticionLinea;
    if (!texto) {
      this.lineasEncontradas.set([]);
      return;
    }
    try {
      const r = await this.api.lineasProveedor(texto);
      if (n === this.peticionLinea) this.lineasEncontradas.set(r);
    } catch (e) {
      if (n === this.peticionLinea) this.error.set(mensajeDeError(e));
    }
  }

  /** Con línea, el proveedor sale de la lista de la línea (con uno solo, ese). */
  protected async elegirLinea(l: LineaProveedor): Promise<void> {
    this.linea.set(l);
    this.textoLinea.set(this.nombreLinea(l));
    this.proveedoresLinea.set([]);
    this.error.set(null);
    try {
      const lista = await this.api.proveedoresDeLinea(l.id);
      this.proveedoresLinea.set(lista);
      const actual = this.p();
      if (actual && !lista.some((x) => x.id === actual.idProveedor)) this.p.set(null);
      if (!this.p() && lista.length === 1) await this.elegir(lista[0]);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected quitarLinea(): void {
    this.linea.set(null);
    this.textoLinea.set('');
    this.lineasEncontradas.set([]);
    this.proveedoresLinea.set([]);
    this.buscar.set(this.p()?.proveedor ?? '');
  }

  protected async elegirDeLinea(id: number | null): Promise<void> {
    const x = this.proveedoresLinea().find((p) => p.id === id);
    if (x) await this.elegir(x);
  }

  protected buscarProveedor(texto: string | ProveedorCompra): void {
    if (typeof texto !== 'string') return;
    this.buscar.set(texto);
    // Cambiar el texto descarta el proveedor elegido.
    this.p.set(null);
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.pedir(texto.trim()), 250);
  }

  private async pedir(texto: string): Promise<void> {
    const n = ++this.peticion;
    if (texto.length < 2) {
      this.candidatos.set([]);
      return;
    }
    try {
      const r = await this.api.proveedores(texto);
      if (n === this.peticion) this.candidatos.set(r);
    } catch (e) {
      if (n === this.peticion) this.error.set(mensajeDeError(e));
    }
  }

  protected async elegir(x: ProveedorCompra): Promise<void> {
    this.error.set(null);
    const n = ++this.peticion;
    try {
      const p = await this.api.nueva(x.id);
      if (n !== this.peticion) return;
      this.condicionPago = p.cabecera.condicionPago;
      this.modoPago = p.cabecera.modoPago;
      this.cuenta = p.cabecera.cuenta;
      this.ciiu = p.ciius[0] ?? null;
      this.fecha.set(p.cabecera.fecha);
      this.p.set(p);
      if (this.nota) {
        this.origenes.set(null);
        const lista = await this.api.origenesNota(x.id);
        if (n !== this.peticion) return;
        // Con facturas, el foco va a la primera para elegir sus productos (alPintarOrigenes).
        this.enfocarOrigen = true;
        this.origenes.set(lista);
      }
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected readonly listo = computed(
    () =>
      this.p() !== null &&
      this.refProveedor().trim() !== '' &&
      !!this.fecha() &&
      this.fecha() <= this.maximo,
  );

  /** Corregir esa factura: se cierra y se abre el panel de sus productos. */
  protected elegirOrigen(o: OrigenNota): void {
    this.ref.close({ idOrigen: o.id });
  }

  protected alPintarOrigenes(): void {
    if (!this.enfocarOrigen) return;
    this.enfocarOrigen = false;
    // Después de la grilla (que al pintar deja el foco en su primera fila).
    setTimeout(() =>
      this.elemento.nativeElement.querySelector<HTMLElement>('[data-origen]')?.focus(),
    );
  }

  /** Botón Recargar de la grilla de orígenes. */
  protected async recargarOrigenes(): Promise<void> {
    const p = this.p();
    if (!p) return;
    const n = this.peticion;
    try {
      const lista = await this.api.origenesNota(p.idProveedor);
      if (n === this.peticion) this.origenes.set(lista);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected exportarOrigenes(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filasOrigenes().map(({ original: _o, primero: _p, ...o }) => o),
      'facturas-a-corregir',
    );
  }

  protected aceptar(): void {
    const p = this.p();
    if (!p || !this.listo()) return;
    this.ref.close({
      idProveedor: p.idProveedor,
      idLinea: this.linea()?.id ?? null,
      refProveedor: this.refProveedor().trim(),
      etiqueta: this.etiqueta.trim(),
      fecha: this.fecha(),
      vencimiento: this.vencimiento || null,
      condicionPago: this.condicionPago,
      modoPago: this.modoPago,
      cuenta: this.cuenta,
      notaPublica: this.notaPublica,
      notaPrivada: this.notaPrivada,
      ciiu: this.ciiu,
    });
  }
}

// ── Anular una nota crédito (y abandonar una factura: el mismo diálogo de motivo) ──

export interface DatosMotivoCierre {
  ref: string;
  titulo?: string;
  ayuda?: string;
  boton?: string;
}

/**
 * Anular la nota crédito (diálogo "canceled" de integros): el motivo (mal proveedor u otro) y un
 * comentario. Teclas: C confirma (también Ctrl+S).
 */
@Component({
  selector: 'erp-dialogo-anular-nota',
  imports: [
    Atajo,
    FormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown)': 'teclado($event)' },
  template: `
    <h2 mat-dialog-title>{{ d.titulo ?? 'Anular la nota crédito ' + d.ref }}</h2>
    <mat-dialog-content>
      <p class="ayuda">
        {{
          d.ayuda ??
            'Se registra el asiento contrario con fecha de hoy (la nota y su asiento quedan) y la nota queda anulada; no se puede si algún comprobante de egreso la aplica.'
        }}
      </p>
      <mat-form-field class="ancho">
        <mat-label>Motivo</mat-label>
        <mat-select cdkFocusInitial [(ngModel)]="motivo">
          <mat-option value="badsupplier">Mal proveedor (no se le pagará)</mat-option>
          <mat-option value="abandon">Otro motivo</mat-option>
        </mat-select>
      </mat-form-field>
      <mat-form-field class="ancho">
        <mat-label>Comentario</mat-label>
        <input matInput maxlength="2000" [(ngModel)]="comentario" />
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button
        mat-flat-button
        erpAtajo="C"
        [erpAtajoEtiqueta]="d.boton ?? 'Anular la nota crédito'"
        (click)="aceptar()"
        [disabled]="!motivo"
      >
        {{ d.boton ?? 'Anular' }}
      </button>
    </mat-dialog-actions>
  `,
  styles: ESTILOS,
})
export class DialogoAnularNota {
  protected readonly d = inject<DatosMotivoCierre>(MAT_DIALOG_DATA);
  private readonly ref = inject(
    MatDialogRef<DialogoAnularNota, { motivo: 'badsupplier' | 'abandon'; comentario: string }>,
  );
  protected motivo: 'badsupplier' | 'abandon' | null = null;
  protected comentario = '';

  protected teclado(e: KeyboardEvent): void {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      this.aceptar();
    }
  }

  protected aceptar(): void {
    if (!this.motivo) return;
    this.ref.close({ motivo: this.motivo, comentario: this.comentario.trim() });
  }
}

// ── Nota crédito de una factura ──

/**
 * Nota crédito de una factura de proveedor (integros: "Crear nota crédito" con las líneas de la
 * factura): la cabecera y los productos que se acreditan. Por producto, la casilla lo acredita
 * completo (lo que queda: la factura menos sus otras notas) y la cantidad se puede bajar para una
 * devolución parcial. Abajo, el valor que se acredita y si la nota es completa o parcial. Sin
 * productos la nota queda vacía y las líneas se agregan en la ficha.
 *
 * Teclas: T toda la factura, L limpiar, P al primer producto, C crear (también Ctrl+S); en las
 * cantidades, flechas arriba/abajo cambian de producto y Enter pasa al siguiente; en una casilla,
 * Espacio la marca y salta a su cantidad.
 *
 * Los productos van en una grilla (clave `compras-nota-credito-lineas`) con filtros, exportar y
 * vista; las flechas siguen el orden en pantalla. T y C de la barra de la grilla ceden ante las del
 * diálogo; F (filtrar) y G (ir a las filas) son de la grilla. Los totales van bajo la grilla.
 */
@Component({
  selector: 'erp-dialogo-nota-credito',
  imports: [
    ...GRILLA,
    Atajo,
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: SERVICIOS_GRILLA,
  host: { '(keydown)': 'teclado($event)' },
  template: `
    <h2 mat-dialog-title>{{ p.soporte ? 'Nota de ajuste' : 'Nota crédito' }} de {{ p.ref }}</h2>
    <mat-dialog-content>
      <p class="ayuda">
        {{ p.proveedor }} · factura del proveedor {{ p.refProveedor }}.
        @if (p.soporte) {
          Es la nota de ajuste del documento soporte ante la DIAN: al validarla se numera con la
          resolución de notas de ajuste.
        }
        Marque los productos que devuelve: la casilla acredita todo lo que queda del producto y
        puede bajar la cantidad para una devolución parcial.
      </p>
      <div class="rejilla">
        <mat-form-field>
          <mat-label>Ref. de la nota del proveedor</mat-label>
          <input
            matInput
            required
            maxlength="255"
            cdkFocusInitial
            erpAtajo="R"
            erpAtajoEtiqueta="Ref. de la nota del proveedor"
            [ngModel]="refProveedor()"
            (ngModelChange)="refProveedor.set($event)"
          />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Fecha de la nota</mat-label>
          <input
            matInput
            type="date"
            required
            erpAtajo="F"
            erpAtajoEtiqueta="Fecha de la nota"
            [max]="maximo"
            [ngModel]="fecha()"
            (ngModelChange)="fecha.set($event)"
          />
          @if (fecha() > maximo) {
            <mat-error>No puede ser futura</mat-error>
          }
        </mat-form-field>
        <mat-form-field>
          <mat-label>Etiqueta</mat-label>
          <input matInput maxlength="255" erpAtajo="E" [(ngModel)]="etiqueta" />
        </mat-form-field>
      </div>

      <div class="botones-lineas">
        <button
          mat-stroked-button
          erpAtajo="T"
          erpAtajoEtiqueta="Toda la factura (todo lo que queda)"
          (click)="todo()"
        >
          Toda la factura
        </button>
        <button
          mat-stroked-button
          erpAtajo="L"
          erpAtajoEtiqueta="Limpiar (ningún producto)"
          (click)="vacia()"
        >
          Ninguno
        </button>
        <span class="alcance" [class]="'alcance ' + alcance().clase">{{ alcance().texto }}</span>
      </div>
      <ejs-grid
        erpVistaGrilla="compras-nota-credito-lineas"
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
        class="lineas"
        (rowDataBound)="marcarAgotada($event)"
        (dataBound)="resaltar()"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="filtros.filtros().size"
            [exportable]="true"
            [ocupado]="false"
            (excel)="exportar(vista, 'excel')"
            (csv)="exportar(vista, 'csv')"
            (recargar)="filtros.limpiar()"
            (quitarFiltros)="filtros.limpiar()"
          />
        </ng-template>
        <e-columns>
          <e-column
            field="marca"
            headerText="Acreditar"
            width="70"
            textAlign="Center"
            [allowFiltering]="false"
            [allowSorting]="false"
            [showInColumnChooser]="false"
          >
            <ng-template #headerTemplate>
              <mat-checkbox
                [checked]="alcance().clase === 'completa'"
                [indeterminate]="alcance().clase === 'parcial'"
                [disabled]="!hayRestante"
                (change)="$event.checked ? todo() : vacia()"
                (keydown)="tecladoCelda($event)"
                aria-label="Todos los productos"
              />
            </ng-template>
            <ng-template #template let-f>
              <mat-checkbox
                data-marca
                [attr.data-fila]="f.i"
                [checked]="elegida(f.i)"
                [disabled]="f.agotada"
                (change)="marcar(f.i, $event.checked)"
                (keydown)="tecladoCelda($event)"
                (click)="$event.stopPropagation()"
                [attr.aria-label]="'Acreditar ' + f.producto"
              />
            </ng-template>
          </e-column>
          <e-column field="productoTexto" headerText="Producto" width="260">
            <ng-template #template let-f>
              @if (f.ref) {
                <strong>{{ f.ref }}</strong>
              }
              {{ f.producto }}
              @if (f.agotada) {
                <span class="pista">ya acreditado</span>
              }
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="productoTexto" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="cantidadN"
            headerText="Facturado"
            width="100"
            textAlign="Right"
            type="number"
          >
            <ng-template #template let-f>{{ corto(f.cantidad) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="cantidadN" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="restanteN"
            headerText="Queda"
            width="100"
            textAlign="Right"
            type="number"
          >
            <ng-template #template let-f>{{ corto(f.restante) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="restanteN" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="precioN" headerText="Precio" width="130" textAlign="Right" type="number">
            <ng-template #template let-f>{{ pesos(f.precio) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="precioN" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="aAcreditar"
            headerText="A acreditar"
            width="130"
            textAlign="Right"
            [allowFiltering]="false"
            [allowSorting]="false"
          >
            <ng-template #template let-f>
              <input
                class="cantidad"
                inputmode="decimal"
                data-cantidad
                [attr.data-fila]="f.i"
                [erpAtajo]="f.i === 0 ? 'P' : ''"
                erpAtajoEtiqueta="Cantidad del primer producto"
                [attr.aria-label]="'A acreditar de ' + f.producto"
                [class.invalida]="!cantidadValida(f.i)"
                [disabled]="f.agotada"
                [ngModel]="cantidades()[f.i]"
                (ngModelChange)="cambiar(f.i, $event)"
                (keydown)="tecladoCelda($event)"
                (click)="$event.stopPropagation()"
              />
            </ng-template>
          </e-column>
          <e-column
            field="valor"
            headerText="Valor"
            width="140"
            textAlign="Right"
            [allowFiltering]="false"
            [allowSorting]="false"
          >
            <ng-template #template let-f>{{
              valorLinea(f.i) > 0 ? pesos(valorLinea(f.i)) : ''
            }}</ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
      <dl class="totales">
        <dt>Subtotal sin IVA</dt>
        <dd>{{ pesos(totales().subtotal) }}</dd>
        <dt>IVA</dt>
        <dd>{{ pesos(totales().iva) }}</dd>
        <dt class="total">
          Total a acreditar
          <span class="pista">(antes de retenciones; se recalculan al crearla)</span>
        </dt>
        <dd class="total">{{ pesos(totales().total) }}</dd>
      </dl>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close erpAtajo="Q" erpAtajoEtiqueta="Cancelar">Cancelar</button>
      <button
        mat-flat-button
        erpAtajo="C"
        [erpAtajoEtiqueta]="p.soporte ? 'Crear la nota de ajuste' : 'Crear la nota crédito'"
        (click)="aceptar()"
        [disabled]="!listo()"
      >
        {{ p.soporte ? 'Crear nota de ajuste' : 'Crear nota crédito' }}
        @if (totales().total > 0) {
          por {{ pesos(totales().total) }}
        }
      </button>
    </mat-dialog-actions>
  `,
  styles:
    ESTILOS +
    `
    .botones-lineas {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0.25rem 0;
    }
    .alcance {
      margin-left: auto;
      padding: 0.15rem 0.6rem;
      font-weight: 600;
    }
    .alcance.completa {
      color: #1b5e20;
      background: #e8f5e9;
    }
    .alcance.parcial {
      color: #8a4b00;
      background: #fff3e0;
    }
    .alcance.vacia {
      color: var(--mat-sys-on-surface-variant);
      background: var(--mat-sys-surface-container);
    }
    .lineas {
      margin: 0.5rem 0 0.25rem;
    }
    .lineas ::ng-deep tr.elegida td.e-rowcell {
      background: color-mix(in srgb, var(--erp-exito) 15%, var(--mat-sys-surface));
    }
    .lineas ::ng-deep tr.agotada td.e-rowcell {
      color: var(--mat-sys-on-surface-variant);
    }
    /* Totales bajo la grilla, a la derecha. */
    .totales {
      display: grid;
      grid-template-columns: auto auto;
      justify-content: end;
      gap: 0.2rem 1.5rem;
      margin: 0 0 1rem;
      font-variant-numeric: tabular-nums;
    }
    .totales dt {
      text-align: right;
    }
    .totales dd {
      margin: 0;
      text-align: right;
      white-space: nowrap;
    }
    .totales .total {
      padding-top: 0.2rem;
      font-weight: 700;
      border-top: 1px solid var(--mat-sys-outline);
    }
    .pista {
      margin-left: 0.4rem;
      font-size: 0.8rem;
      font-weight: 400;
      color: var(--mat-sys-on-surface-variant);
    }
    .cantidad {
      width: 6rem;
      padding: 0.3rem 0.4rem;
      text-align: right;
      font: inherit;
      color: inherit;
      background: var(--mat-sys-surface);
      border: 1px solid var(--mat-sys-outline);
    }
    .cantidad.invalida {
      border-color: var(--mat-sys-error);
    }
  `,
})
export class DialogoNotaCredito {
  protected readonly p = inject<PropuestaNotaCredito>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<DialogoNotaCredito, NotaCreditoNueva>);
  private readonly elemento = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly maximo = hoy();
  protected readonly corto = decimalCorto;
  protected readonly refProveedor = signal('');
  protected readonly fecha = signal(this.p.cabecera.fecha);
  protected etiqueta = '';
  protected readonly cantidades = signal(this.p.lineas.map(() => ''));
  protected readonly hayRestante = this.p.lineas.some((l) => +l.restante > 0);
  protected readonly filtros = new FiltrosGrilla();
  private readonly grilla = viewChild(GridComponent);
  /** Filas de la grilla (fijas; la cantidad se lee de `cantidades` por el índice `i`). */
  protected readonly filasGrilla = computed(() =>
    this.p.lineas
      .map((l, i) => ({
        ...l,
        i,
        productoTexto: `${l.ref ?? ''} ${l.producto}`.trim(),
        cantidadN: Number(l.cantidad),
        restanteN: Number(l.restante),
        precioN: Number(l.precio),
        agotada: +l.restante <= 0,
      }))
      .filter((l) => this.filtros.cumple(l as unknown as Record<string, unknown>)),
  );

  constructor() {
    effect(() => {
      this.cantidades();
      untracked(() => this.resaltar());
    });
  }

  /** Fila resaltada si se acredita algo del producto. */
  protected resaltar(): void {
    resaltarFilas(this.grilla(), (i) => this.elegida(i));
  }

  /** Producto ya acreditado del todo: la fila en gris. */
  protected marcarAgotada(e: RowDataBoundEventArgs): void {
    if ((e.data as { agotada?: boolean } | undefined)?.agotada) e.row?.classList.add('agotada');
  }

  /** Teclas en una casilla de la grilla: no llegan a la grilla (se llevaría el foco). */
  protected tecladoCelda(e: KeyboardEvent): void {
    e.stopPropagation();
    this.teclado(e);
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filasGrilla().map((l) => ({
        ...l,
        aAcreditar: this.cantidades()[l.i] ?? '',
        valor: this.valorLinea(l.i) || '',
      })),
      `nota-credito-${this.p.ref}`,
    );
  }

  protected pesos(v: string | number): string {
    const n = Number(v);
    return Number.isFinite(n) ? pesosNota.format(n) : String(v);
  }

  /** Cantidad escrita como número (0 si vacía o inválida). */
  private cantidad(i: number): number {
    const t = (this.cantidades()[i] ?? '').trim();
    return t && decimalValido(t) ? Number(aDecimal(t)) : 0;
  }

  protected elegida(i: number): boolean {
    return this.cantidad(i) > 0;
  }

  protected cantidadValida(i: number): boolean {
    const t = (this.cantidades()[i] ?? '').trim();
    if (!t) return true;
    if (!decimalValido(t)) return false;
    return +aDecimal(t) <= +(this.p.lineas[i]?.restante ?? 0);
  }

  /** Valor sin IVA de lo que se acredita del producto (precio con su descuento). */
  protected valorLinea(i: number): number {
    const l = this.p.lineas[i];
    if (!l) return 0;
    return this.cantidad(i) * Number(l.precio) * (1 - Number(l.descuento) / 100);
  }

  protected readonly totales = computed(() => {
    this.cantidades();
    let subtotal = 0;
    let iva = 0;
    this.p.lineas.forEach((l, i) => {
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
    const conRestante = this.p.lineas.map((l, i) => ({ l, i })).filter(({ l }) => +l.restante > 0);
    const algo = conRestante.some(({ i }) => this.cantidad(i) > 0);
    const todo =
      conRestante.length > 0 &&
      conRestante.every(({ l, i }) => Math.abs(this.cantidad(i) - Number(l.restante)) < 1e-9);
    return !algo
      ? { clase: 'vacia', texto: 'Sin productos: la nota queda vacía' }
      : todo
        ? { clase: 'completa', texto: 'Nota completa: acredita todo lo que queda de la factura' }
        : { clase: 'parcial', texto: 'Nota parcial' };
  });

  protected cambiar(i: number, valor: string): void {
    this.cantidades.update((c) => c.map((v, j) => (j === i ? valor : v)));
  }

  /** La casilla acredita todo lo que queda del producto; desmarcarla lo quita. */
  protected marcar(i: number, si: boolean): void {
    const l = this.p.lineas[i];
    if (!l) return;
    this.cambiar(i, si && +l.restante > 0 ? decimalCorto(l.restante) : '');
    if (si) setTimeout(() => this.enfocarCantidad(i));
  }

  protected todo(): void {
    this.cantidades.set(
      this.p.lineas.map((l) => (+l.restante > 0 ? decimalCorto(l.restante) : '')),
    );
  }

  protected vacia(): void {
    this.cantidades.set(this.p.lineas.map(() => ''));
  }

  private enfocarCantidad(i: number): boolean {
    const el = this.elemento.nativeElement.querySelector<HTMLInputElement>(
      `input[data-cantidad][data-fila="${i}"]`,
    );
    if (!el || el.disabled) return false;
    el.focus();
    el.select();
    return true;
  }

  protected readonly elegidas = computed(() =>
    this.p.lineas
      .map((l, i) => ({ idLinea: l.idLinea, cantidad: (this.cantidades()[i] ?? '').trim() }))
      .filter((l) => l.cantidad !== '' && decimalValido(l.cantidad, { positivo: true }))
      .map((l) => ({ ...l, cantidad: aDecimal(l.cantidad) })),
  );

  protected readonly listo = computed(
    () =>
      this.refProveedor().trim() !== '' &&
      !!this.fecha() &&
      this.fecha() <= this.maximo &&
      this.p.lineas.every((_, i) => this.cantidadValida(i)),
  );

  /** Ctrl+S crea; Enter o flechas arriba/abajo en una cantidad pasan a otro producto. */
  protected teclado(e: KeyboardEvent): void {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      this.aceptar();
      return;
    }
    const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-fila]');
    if (!el || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const fila = Number(el.dataset['fila']);
    const paso =
      e.key === 'ArrowUp'
        ? -1
        : e.key === 'ArrowDown' || (e.key === 'Enter' && el.hasAttribute('data-cantidad'))
          ? 1
          : 0;
    if (paso !== 0) {
      e.preventDefault();
      // Las filas en el orden en pantalla (la grilla puede estar ordenada o filtrada).
      const orden = [
        ...this.elemento.nativeElement.querySelectorAll<HTMLElement>('input[data-cantidad]'),
      ].map((x) => Number(x.dataset['fila']));
      for (let f = orden.indexOf(fila) + paso; f >= 0 && f < orden.length; f += paso) {
        if (this.enfocarCantidad(orden[f] as number)) return;
      }
      return;
    }
    // Izquierda/derecha: entre la casilla y la cantidad del producto.
    if (e.key === 'ArrowLeft' && el.hasAttribute('data-cantidad')) {
      e.preventDefault();
      this.elemento.nativeElement
        .querySelector<HTMLInputElement>(`[data-marca][data-fila="${fila}"] input`)
        ?.focus();
    } else if (e.key === 'ArrowRight' && el.hasAttribute('data-marca')) {
      e.preventDefault();
      this.enfocarCantidad(fila);
    }
  }

  protected aceptar(): void {
    if (!this.listo()) return;
    this.ref.close({
      idOrigen: this.p.idOrigen,
      refProveedor: this.refProveedor().trim(),
      etiqueta: this.etiqueta.trim(),
      fecha: this.fecha(),
      condicionPago: this.p.cabecera.condicionPago,
      modoPago: this.p.cabecera.modoPago,
      cuenta: this.p.cabecera.cuenta,
      lineas: this.elegidas(),
    });
  }
}

/**
 * Nota crédito de una factura: pide lo que queda por acreditar, abre el panel para elegir los
 * productos y la crea. null: el usuario canceló. Los errores del servidor se lanzan.
 */
export async function crearNotaDeFactura(
  dialogo: MatDialog,
  api: ComprasApi,
  idFactura: number,
): Promise<{ id: number; ref: string; soporte: boolean } | null> {
  const propuesta = await api.propuestaNotaCredito(idFactura);
  const datos = await firstValueFrom(
    dialogo
      .open<DialogoNotaCredito, PropuestaNotaCredito, NotaCreditoNueva>(DialogoNotaCredito, {
        data: propuesta,
        width: '60rem',
      })
      .afterClosed(),
  );
  if (!datos) return null;
  const r = await api.crearNotaCredito(datos);
  return { ...r, soporte: propuesta.soporte };
}

// ── Cabecera del borrador ──

export interface DatosCabeceraFactura {
  ref: string;
  opciones: OpcionesPagoFactura;
  valores: CabeceraFacturaProveedor;
  /** CIIU del proveedor: con más de uno se elige el aplicado (recalcula las retenciones). */
  ciius: string[];
}

/** Cambiar la cabecera del borrador. Devuelve solo los campos que cambiaron. */
@Component({
  selector: 'erp-dialogo-cabecera-factura',
  imports: [
    FormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>Cabecera de {{ d.ref }}</h2>
    <mat-dialog-content>
      <p class="ayuda">
        Al cambiar la fecha o la condición de pago, el vencimiento se recalcula (salvo que lo cambie
        también).
        @if (d.ciius.length > 1) {
          Al cambiar el CIIU aplicado se recalculan las retenciones.
        }
      </p>
      <div class="rejilla">
        <mat-form-field>
          <mat-label>Ref. del proveedor</mat-label>
          <input
            matInput
            required
            maxlength="255"
            [ngModel]="refProveedor()"
            (ngModelChange)="refProveedor.set($event)"
          />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Fecha de la factura</mat-label>
          <input
            matInput
            type="date"
            required
            [max]="maximo"
            [ngModel]="fecha()"
            (ngModelChange)="fecha.set($event)"
          />
          @if (fecha() > maximo) {
            <mat-error>No puede ser futura</mat-error>
          }
        </mat-form-field>
        <mat-form-field>
          <mat-label>Condición de pago</mat-label>
          <mat-select [(ngModel)]="v.condicionPago">
            <mat-option [value]="null">—</mat-option>
            @for (c of d.opciones.condiciones; track c.id) {
              <mat-option [value]="c.id">{{ c.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Vencimiento</mat-label>
          <input matInput type="date" [(ngModel)]="v.vencimiento" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Forma de pago</mat-label>
          <mat-select [(ngModel)]="v.modoPago">
            <mat-option [value]="null">—</mat-option>
            @for (m of d.opciones.modos; track m.id) {
              <mat-option [value]="m.id">{{ m.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Cuenta bancaria</mat-label>
          <mat-select [(ngModel)]="v.cuenta">
            <mat-option [value]="null">—</mat-option>
            @for (c of d.opciones.cuentas; track c.id) {
              <mat-option [value]="c.id">{{ c.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        @if (d.ciius.length > 1) {
          <mat-form-field>
            <mat-label>CIIU aplicado</mat-label>
            <mat-select [(ngModel)]="v.ciiu">
              <mat-option value="">— (el principal)</mat-option>
              @for (c of d.ciius; track c) {
                <mat-option [value]="c">{{ c }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        }
      </div>
      <mat-form-field class="ancho">
        <mat-label>Etiqueta</mat-label>
        <input matInput maxlength="255" [(ngModel)]="v.etiqueta" />
      </mat-form-field>
      <mat-form-field class="ancho">
        <mat-label>Nota pública</mat-label>
        <textarea matInput rows="2" [(ngModel)]="v.notaPublica"></textarea>
      </mat-form-field>
      <mat-form-field class="ancho">
        <mat-label>Nota privada</mat-label>
        <textarea matInput rows="2" [(ngModel)]="v.notaPrivada"></textarea>
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button mat-flat-button (click)="aceptar()" [disabled]="!listo()">Guardar</button>
    </mat-dialog-actions>
  `,
  styles: ESTILOS,
})
export class DialogoCabeceraFactura {
  protected readonly d = inject<DatosCabeceraFactura>(MAT_DIALOG_DATA);
  private readonly ref = inject(
    MatDialogRef<DialogoCabeceraFactura, Partial<CabeceraFacturaProveedor>>,
  );
  protected readonly maximo = hoy();
  protected readonly v: CabeceraFacturaProveedor = { ...this.d.valores };
  protected readonly refProveedor = signal(this.d.valores.refProveedor);
  protected readonly fecha = signal(this.d.valores.fecha ?? '');
  protected readonly listo = computed(
    () => this.refProveedor().trim() !== '' && !!this.fecha() && this.fecha() <= this.maximo,
  );

  protected aceptar(): void {
    if (!this.listo()) return;
    const a = this.d.valores;
    const cambios: Partial<CabeceraFacturaProveedor> = {};
    const ref = this.refProveedor().trim();
    if (ref !== a.refProveedor) cambios.refProveedor = ref;
    if (this.fecha() !== (a.fecha ?? '')) cambios.fecha = this.fecha();
    for (const k of ['etiqueta', 'notaPublica', 'notaPrivada'] as const) {
      if (this.v[k].trim() !== a[k].trim()) cambios[k] = this.v[k].trim();
    }
    for (const k of ['condicionPago', 'modoPago', 'cuenta'] as const) {
      if (this.v[k] !== a[k]) cambios[k] = this.v[k];
    }
    if (this.v.ciiu !== a.ciiu) cambios.ciiu = this.v.ciiu;
    if ((this.v.vencimiento || null) !== (a.vencimiento || null) && this.v.vencimiento) {
      cambios.vencimiento = this.v.vencimiento;
    }
    this.ref.close(cambios);
  }
}

// ── Línea ──

export interface DatosLineaFactura {
  titulo: string;
  /** Línea nueva (todo se manda) o cambio de una existente (solo lo que cambió). */
  nueva: boolean;
  /** Sin producto: pide la descripción y si es producto o servicio. */
  libre: boolean;
  cantidad: string;
  precio: string;
  descuento: string;
  iva: string;
  descripcion: string;
  /** Precio de la lista del proveedor, como referencia. */
  precioLista?: string | null;
}

/** Cantidad, precio sin IVA, descuento, IVA y descripción de una línea de la factura. */
@Component({
  selector: 'erp-dialogo-linea-factura',
  imports: [
    FormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>{{ d.titulo }}</h2>
    <mat-dialog-content>
      <div class="rejilla">
        @if (d.libre && d.nueva) {
          <mat-form-field>
            <mat-label>Tipo</mat-label>
            <mat-select [ngModel]="tipo()" (ngModelChange)="tipo.set($event)">
              <mat-option [value]="0">Producto</mat-option>
              <mat-option [value]="1">Servicio</mat-option>
            </mat-select>
          </mat-form-field>
        }
        <mat-form-field>
          <mat-label>Cantidad</mat-label>
          <input
            matInput
            inputmode="decimal"
            required
            [ngModel]="cantidad()"
            (ngModelChange)="cantidad.set($event)"
            cdkFocusInitial
          />
          @if (!cantidadValida()) {
            <mat-hint class="mal">Escriba una cantidad mayor que cero</mat-hint>
          }
        </mat-form-field>
        <mat-form-field>
          <mat-label>Precio unitario sin IVA</mat-label>
          <input
            matInput
            inputmode="decimal"
            required
            [ngModel]="precio()"
            (ngModelChange)="precio.set($event)"
          />
          @if (!precioValido()) {
            <mat-hint class="mal">Precio no válido</mat-hint>
          } @else if (d.precioLista) {
            <mat-hint>Lista del proveedor: {{ d.precioLista }}</mat-hint>
          }
        </mat-form-field>
        <mat-form-field>
          <mat-label>Descuento %</mat-label>
          <input
            matInput
            inputmode="decimal"
            [ngModel]="descuento()"
            (ngModelChange)="descuento.set($event)"
          />
          @if (!descuentoValido()) {
            <mat-hint class="mal">Entre 0 y 100</mat-hint>
          }
        </mat-form-field>
        <mat-form-field>
          <mat-label>IVA %</mat-label>
          <input
            matInput
            inputmode="decimal"
            required
            [ngModel]="iva()"
            (ngModelChange)="iva.set($event)"
          />
          @if (!ivaValido()) {
            <mat-hint class="mal">Entre 0 y 100</mat-hint>
          }
        </mat-form-field>
      </div>
      <mat-form-field class="ancho">
        <mat-label>{{ d.libre ? 'Descripción' : 'Texto adicional' }}</mat-label>
        <textarea
          matInput
          rows="2"
          maxlength="2000"
          [required]="d.libre"
          [ngModel]="descripcion()"
          (ngModelChange)="descripcion.set($event)"
        ></textarea>
        @if (!d.libre && d.nueva) {
          <mat-hint>Se agrega debajo de la descripción del producto</mat-hint>
        }
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button mat-flat-button [disabled]="!valida()" (click)="aceptar()">Guardar</button>
    </mat-dialog-actions>
  `,
  styles: `
    ${ESTILOS}
    .rejilla {
      min-width: min(28rem, 80vw);
    }
    .mal {
      color: var(--mat-sys-error);
    }
  `,
})
export class DialogoLineaFactura {
  protected readonly d = inject<DatosLineaFactura>(MAT_DIALOG_DATA);
  private readonly ref = inject(
    MatDialogRef<DialogoLineaFactura, Omit<LineaNuevaFactura, 'idProducto'> | CambiosLineaFactura>,
  );
  protected readonly tipo = signal<0 | 1>(0);
  protected readonly cantidad = signal(this.d.cantidad);
  protected readonly precio = signal(this.d.precio);
  protected readonly descuento = signal(this.d.descuento);
  protected readonly iva = signal(this.d.iva);
  protected readonly descripcion = signal(this.d.descripcion);
  protected readonly cantidadValida = computed(() =>
    decimalValido(this.cantidad(), { positivo: true }),
  );
  protected readonly precioValido = computed(() => decimalValido(this.precio()));
  protected readonly descuentoValido = computed(
    () => !this.descuento().trim() || decimalValido(this.descuento(), { maximo: 100 }),
  );
  protected readonly ivaValido = computed(() => decimalValido(this.iva(), { maximo: 100 }));
  protected readonly valida = computed(
    () =>
      this.cantidadValida() &&
      this.precioValido() &&
      this.descuentoValido() &&
      this.ivaValido() &&
      (!this.d.libre || this.descripcion().trim() !== ''),
  );

  protected aceptar(): void {
    if (!this.valida()) return;
    const descuento = aDecimal(this.descuento().trim() || '0');
    if (this.d.nueva) {
      this.ref.close({
        ...(this.d.libre ? { tipo: this.tipo() } : {}),
        cantidad: aDecimal(this.cantidad()),
        precio: aDecimal(this.precio()),
        descuento,
        iva: aDecimal(this.iva()),
        descripcion: this.descripcion().trim(),
      });
      return;
    }
    // Solo lo que cambió: el precio guardado tiene más decimales de los que se muestran.
    const c: CambiosLineaFactura = {};
    const distinto = (a: string, b: string) => Number(aDecimal(a)) !== Number(aDecimal(b || '0'));
    if (distinto(this.cantidad(), this.d.cantidad)) c.cantidad = aDecimal(this.cantidad());
    if (distinto(this.precio(), this.d.precio)) c.precio = aDecimal(this.precio());
    if (distinto(descuento, this.d.descuento)) c.descuento = descuento;
    if (distinto(this.iva(), this.d.iva)) c.iva = aDecimal(this.iva());
    if (this.descripcion().trim() !== this.d.descripcion.trim()) {
      c.descripcion = this.descripcion().trim();
    }
    this.ref.close(c);
  }
}
