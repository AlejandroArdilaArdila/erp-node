import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { Syncfusion } from '../../nucleo/syncfusion';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';
import {
  type CambioPaso5,
  type CampoProductoPromocion,
  type FichaPromocion,
  type ProductoBuscado,
  PromocionesApi,
  type ResultadoProductos,
} from './promociones-api';
import { CeldaProducto } from '../../nucleo/celda-producto';

type Linea = FichaPromocion['lineas'][number];
type LineaDescuento = FichaPromocion['lineasDescuento'][number];
/** Fila de la grilla: la línea con números para ordenar y filtrar (se muestran los textos). */
type FilaGrilla = (Linea | LineaDescuento) & { busqueda: string } & Record<string, unknown>;

const aNumero = (v: string | number | null | undefined) =>
  v === null || v === undefined || v === '' ? null : Number(v);

/** Casillas de la grilla entre las que se navega con el teclado (en orden de columna). */
const CELDAS = 'input.celda[data-col]:not(:disabled)';

/** Número de la base ("2.00000000") para un input: "2". */
const limpio = (v: string | number | null | undefined) => {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  return Number.isFinite(n) ? String(n).replace('.', ',') : String(v);
};

/**
 * Editor de los productos de una promoción que no está activa (pasos 4 y 5 del asistente de
 * integros): buscar y agregar, quitar, cantidades, descuento propio y regalos (paso 4) y los
 * productos con descuento de la "Compra X lleva Y con descuento" (paso 5). Cada cambio se guarda al
 * salir del campo; las reglas y los mensajes los pone la API.
 *
 * Los productos van en una grilla (claves `promocion-editor-paso4` y `promocion-editor-paso5`;
 * filtro por columna, ordenar, vista, exportar) con las casillas editables dentro. Teclado en las
 * casillas: ↓/Enter la de abajo en la misma columna, ↑/Mayús+Enter la de arriba, ←/→ la columna
 * vecina en la fila (cada salto guarda la casilla que se deja, como antes al salir del campo);
 * Ctrl+S guarda la casilla con el foco sin salir. Atajos: B buscar productos, Q quitar los
 * seleccionados (además de los de la grilla: F, G, C, T, E, V, R y L).
 */
@Component({
  selector: 'erp-editor-productos-promocion',
  imports: [
    CeldaProducto,
    Atajo,
    BarraGrilla,
    FiltroColumnaComponente,
    GridModule,
    MatButtonModule,
    MatCheckboxModule,
    MatIconModule,
    MatProgressBarModule,
    MatTooltipModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let p = promocion();
    <div class="buscador">
      <mat-icon>search</mat-icon>
      <input
        type="search"
        erpAtajo="B"
        erpAtajoEtiqueta="Buscar productos"
        [placeholder]="
          paso() === 5
            ? 'Buscar productos para darles descuento (referencia, código de barras o nombre)'
            : 'Buscar productos para agregar (referencia, código de barras o nombre)'
        "
        [value]="q()"
        (input)="buscar($any($event.target).value)"
        (keydown.escape)="buscar('')"
        aria-label="Buscar productos"
      />
      @if (q()) {
        <button mat-icon-button (click)="buscar('')" aria-label="Limpiar búsqueda">
          <mat-icon>close</mat-icon>
        </button>
      }
    </div>
    @if (buscando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (q().length >= 2 && !buscando()) {
      <div class="resultados">
        <div class="resultados-cabecera">
          <span
            >{{ resultados().length }} resultado(s){{
              resultados().length === 30 ? ' (los primeros 30)' : ''
            }}</span
          >
          @if (agregables().length > 1) {
            <button mat-button (click)="agregar(agregables())" [disabled]="ocupado()">
              <mat-icon>playlist_add</mat-icon> Agregar los {{ agregables().length }}
            </button>
          }
        </div>
        @for (r of resultados(); track r.idProducto) {
          <div class="resultado">
            <span class="nombre"
              ><strong>{{ r.ref }}</strong> {{ r.nombre }}</span
            >
            <span class="num">{{ pesos(r.precio) }}</span>
            @if (yaEsta(r)) {
              <span class="marca">Ya está</span>
            } @else if (enElOtro(r)) {
              <span
                class="marca aviso"
                [matTooltip]="
                  paso() === 5
                    ? 'Está en los productos que se compran (paso 4)'
                    : 'Está en los productos con descuento (paso 5)'
                "
              >
                {{ paso() === 5 ? 'En paso 4' : 'En paso 5' }}
              </span>
            } @else {
              <button mat-stroked-button (click)="agregar([r])" [disabled]="ocupado()">
                <mat-icon>add</mat-icon> Agregar
              </button>
            }
          </div>
        } @empty {
          <p class="vacio">
            Ningún producto coincide (con la regla de proveedores de la promoción).
          </p>
        }
      </div>
    }

    <div class="barra" [class.activa]="seleccion().size > 0">
      <span class="cuenta">
        @if (seleccion().size > 0) {
          {{ seleccion().size }} seleccionado(s)
        } @else {
          {{ filas().length }} producto(s)
        }
      </span>
      @if (paso() === 5 && seleccion().size > 0) {
        <label class="campo"
          >Descuento {{ unidad5() }}<input #d5 inputmode="decimal" placeholder="Sin cambio"
        /></label>
        <label class="campo"
          >Cant. mín.<input
            #mn5
            inputmode="decimal"
            placeholder="Sin cambio"
            title="0 = sin mínimo"
        /></label>
        <label class="campo"
          >Cant. máx.<input
            #mx5
            inputmode="decimal"
            placeholder="Sin cambio"
            title="0 = sin límite"
        /></label>
        <label class="campo"
          >Pack
          <select #pk5>
            <option value="">Sin cambio</option>
            <option value="1">Sí</option>
            <option value="0">No</option>
          </select>
        </label>
        <button
          mat-flat-button
          [disabled]="ocupado()"
          (click)="
            aplicarSeleccion(d5.value, mn5.value, mx5.value, pk5.value);
            d5.value = '';
            mn5.value = '';
            mx5.value = '';
            pk5.value = ''
          "
        >
          Aplicar
        </button>
        <button mat-button [disabled]="ocupado()" (click)="limpiarDescuento()">
          Limpiar descuento
        </button>
      }
      @if (seleccion().size > 0) {
        <span class="espacio"></span>
        <button mat-button (click)="seleccionarTodos(false)">Deseleccionar</button>
        <button
          mat-stroked-button
          class="peligro"
          erpAtajo="Q"
          [disabled]="ocupado()"
          (click)="quitar()"
        >
          <mat-icon>remove_circle_outline</mat-icon> Quitar
        </button>
      }
    </div>
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }

    <div class="contenedor-grilla">
      <ejs-grid
        #grilla
        [erpVistaGrilla]="paso() === 5 ? 'promocion-editor-paso5' : 'promocion-editor-paso4'"
        #vista="vistaGrilla"
        [dataSource]="visibles()"
        locale="es"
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
            (recargar)="cambiada.emit()"
            (quitarFiltros)="filtros.limpiar()"
          />
        </ng-template>
        <ng-template #emptyRecordTemplate>
          <span class="vacio">{{
            paso() === 5
              ? 'Sin productos con descuento. Búsquelos arriba para agregarlos.'
              : 'Sin productos. Búsquelos arriba para agregarlos.'
          }}</span>
        </ng-template>
        <e-columns>
          <e-column field="idProducto" [isPrimaryKey]="true" [visible]="false" />
          <e-column
            headerText=""
            width="56"
            textAlign="Center"
            [allowFiltering]="false"
            [allowSorting]="false"
            [allowReordering]="false"
            [showInColumnChooser]="false"
          >
            <ng-template #headerTemplate>
              <mat-checkbox
                [checked]="todos()"
                [indeterminate]="seleccion().size > 0 && !todos()"
                [disabled]="filas().length === 0"
                (change)="seleccionarTodos($event.checked)"
                (keydown)="soloDeLaCasilla($event)"
                aria-label="Seleccionar todos"
              />
            </ng-template>
            <ng-template #template let-x>
              <mat-checkbox
                class="marca-fila"
                [checked]="seleccion().has(x.idProducto)"
                (change)="alternar(x.idProducto)"
                (keydown)="soloDeLaCasilla($event)"
                [aria-label]="'Seleccionar ' + x.ref"
              />
            </ng-template>
          </e-column>
          <e-column field="busqueda" headerText="Producto" width="280">
            <ng-template #template let-x>
              <erp-celda-producto
                [nombre]="x.nombre"
                [ref]="x.ref"
                [idProducto]="x.idProducto"
              />
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="busqueda" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="precioN" headerText="Precio" width="120" textAlign="Right" type="number">
            <ng-template #template let-x>{{ pesos(x.precio) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="precioN" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          @if (paso() === 4) {
            @if (p.tipo === 3) {
              <e-column
                field="cantidadCompraN"
                headerText="Qty a comprar"
                width="120"
                textAlign="Right"
                type="number"
              >
                <ng-template #template let-x>
                  <input
                    class="celda"
                    data-col="cantidadCompra"
                    inputmode="numeric"
                    title="Unidades que se deben comprar"
                    [value]="limpio(x.cantidadCompra)"
                    [attr.aria-label]="'Qty a comprar de ' + x.ref"
                    (keydown)="teclaCelda($event)"
                    (click)="$event.stopPropagation()"
                    (change)="campo(x, 'cantidadCompra', $any($event.target))"
                  />
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="cantidadCompraN" tipo="numero" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column
                field="cantidadRegaloN"
                headerText="Qty de regalo"
                width="120"
                textAlign="Right"
                type="number"
              >
                <ng-template #template let-x>
                  <input
                    class="celda"
                    data-col="cantidadRegalo"
                    inputmode="numeric"
                    title="Unidades que se regalan"
                    [value]="limpio(x.cantidadRegalo)"
                    [attr.aria-label]="'Qty de regalo de ' + x.ref"
                    (keydown)="teclaCelda($event)"
                    (click)="$event.stopPropagation()"
                    (change)="campo(x, 'cantidadRegalo', $any($event.target))"
                  />
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="cantidadRegaloN" tipo="numero" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column
                field="cantidadMaximaRegaloN"
                headerText="Qty máx. a regalar"
                width="140"
                textAlign="Right"
                type="number"
              >
                <ng-template #template let-x>
                  <input
                    class="celda"
                    data-col="cantidadMaximaRegalo"
                    inputmode="numeric"
                    placeholder="Sin límite"
                    title="Vacío o 0 = sin límite"
                    [value]="limpio(x.cantidadMaximaRegalo)"
                    [attr.aria-label]="'Qty máx. a regalar de ' + x.ref"
                    (keydown)="teclaCelda($event)"
                    (click)="$event.stopPropagation()"
                    (change)="campo(x, 'cantidadMaximaRegalo', $any($event.target))"
                  />
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna
                    campo="cantidadMaximaRegaloN"
                    tipo="numero"
                    [filtros]="filtros"
                  />
                </ng-template>
              </e-column>
              <e-column
                field="regalosTexto"
                headerText="Regalos"
                width="300"
                [allowSorting]="false"
              >
                <ng-template #template let-x>
                  <div class="regalos">
                    @for (r of x.regalos; track r.idProducto) {
                      <div class="regalo">
                        <input
                          class="celda corta"
                          data-col="regalo"
                          inputmode="numeric"
                          [value]="r.cantidad"
                          (keydown)="teclaCelda($event)"
                          (click)="$event.stopPropagation()"
                          (change)="
                            cantidadRegalo(x, r.idProducto, r.cantidad, $any($event.target))
                          "
                          [attr.aria-label]="'Cantidad de ' + r.ref"
                        />
                        <span
                          >× <strong>{{ r.ref }}</strong> {{ r.nombre }}</span
                        >
                        <button
                          mat-icon-button
                          class="mini"
                          (click)="quitarRegalo(x, r.idProducto)"
                          [disabled]="ocupado()"
                          aria-label="Quitar regalo"
                        >
                          <mat-icon>close</mat-icon>
                        </button>
                      </div>
                    } @empty {
                      <span class="negativo">Sin regalo</span>
                    }
                    @if (regaloDe() === x.idProducto) {
                      <div class="regalo-buscar">
                        <input
                          class="celda larga"
                          type="search"
                          placeholder="Buscar el regalo…"
                          (input)="buscarRegalo($any($event.target).value)"
                          (keydown)="soloDeLaCasilla($event)"
                          (click)="$event.stopPropagation()"
                          (keydown.escape)="regaloDe.set(null)"
                          aria-label="Buscar regalo"
                        />
                        @for (r of regalos(); track r.idProducto) {
                          <button
                            class="opcion"
                            (click)="agregarRegalo(x, r)"
                            (keydown)="soloDeLaCasilla($event)"
                            [disabled]="ocupado()"
                          >
                            <strong>{{ r.ref }}</strong> {{ r.nombre }}
                          </button>
                        }
                      </div>
                    } @else {
                      <button mat-button class="mini-texto" (click)="abrirRegalo(x.idProducto)">
                        <mat-icon>add</mat-icon> Regalo
                      </button>
                    }
                  </div>
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="regalosTexto" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
            }
            @if (p.tipoDescuento === 4) {
              <e-column
                field="descuentoN"
                headerText="Descuento ($)"
                width="130"
                textAlign="Right"
                type="number"
              >
                <ng-template #template let-x>
                  <input
                    class="celda"
                    data-col="descuento"
                    inputmode="decimal"
                    placeholder="—"
                    [value]="limpio(x.descuento)"
                    [attr.aria-label]="'Descuento de ' + x.ref"
                    (keydown)="teclaCelda($event)"
                    (click)="$event.stopPropagation()"
                    (change)="campo(x, 'descuento', $any($event.target))"
                  />
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="descuentoN" tipo="numero" [filtros]="filtros" />
                </ng-template>
              </e-column>
            }
          } @else {
            <e-column
              field="descuentoN"
              [headerText]="'Descuento ' + unidad5()"
              width="130"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-x>
                <input
                  class="celda"
                  data-col="descuento"
                  inputmode="decimal"
                  placeholder="Sin descuento"
                  [class.falta]="!x.descuento"
                  [value]="limpio(x.descuento)"
                  [attr.aria-label]="'Descuento de ' + x.ref"
                  (keydown)="teclaCelda($event)"
                  (click)="$event.stopPropagation()"
                  (change)="descuento5(x, $any($event.target))"
                />
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="descuentoN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="cantidadMinimaN"
              headerText="Cant. mín."
              width="110"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-x>
                <input
                  class="celda"
                  data-col="cantidadMinima"
                  inputmode="decimal"
                  placeholder="—"
                  title="0 o vacío = sin mínimo"
                  [value]="limpio(x.cantidadMinima)"
                  [attr.aria-label]="'Cant. mín. de ' + x.ref"
                  (keydown)="teclaCelda($event)"
                  (click)="$event.stopPropagation()"
                  (change)="
                    fila5(
                      x,
                      { cantidadMinima: $any($event.target).value || '0' },
                      $any($event.target),
                      limpio(x.cantidadMinima)
                    )
                  "
                />
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="cantidadMinimaN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="cantidadMaximaN"
              headerText="Cant. máx."
              width="110"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-x>
                <input
                  class="celda"
                  data-col="cantidadMaxima"
                  inputmode="decimal"
                  placeholder="—"
                  title="0 o vacío = sin límite"
                  [value]="limpio(x.cantidadMaxima)"
                  [attr.aria-label]="'Cant. máx. de ' + x.ref"
                  (keydown)="teclaCelda($event)"
                  (click)="$event.stopPropagation()"
                  (change)="
                    fila5(
                      x,
                      { cantidadMaxima: $any($event.target).value || '0' },
                      $any($event.target),
                      limpio(x.cantidadMaxima)
                    )
                  "
                />
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="cantidadMaximaN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="pack" headerText="Pack" width="90" textAlign="Center">
              <ng-template #template let-x>
                <mat-checkbox
                  [checked]="x.aplicaPack"
                  (change)="fila5(x, { aplicaPack: $event.checked })"
                  (keydown)="soloDeLaCasilla($event)"
                  [aria-label]="'Aplica en pack ' + x.ref"
                />
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna
                  campo="pack"
                  tipo="lista"
                  [filtros]="filtros"
                  [opciones]="opcionesSiNo"
                />
              </ng-template>
            </e-column>
          }
        </e-columns>
      </ejs-grid>
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    .buscador {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0 0.25rem 0 0.75rem;
      border: 1px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface);
    }
    .buscador:focus-within {
      border-color: var(--mat-sys-primary);
      box-shadow: inset 0 0 0 1px var(--mat-sys-primary);
    }
    .buscador mat-icon {
      color: var(--mat-sys-on-surface-variant);
    }
    .buscador input {
      flex: 1;
      min-width: 0;
      height: 2.75rem;
      border: 0;
      outline: 0;
      background: transparent;
      font: inherit;
      color: inherit;
    }
    .resultados {
      max-height: 18rem;
      overflow-y: auto;
      border: 1px solid var(--mat-sys-outline-variant);
      border-top: 0;
      background: var(--mat-sys-surface-container-lowest);
    }
    .resultados-cabecera {
      position: sticky;
      top: 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0.25rem 0.75rem;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
      background: var(--mat-sys-surface-container);
    }
    .resultado {
      display: grid;
      grid-template-columns: 1fr auto auto;
      align-items: center;
      gap: 0.75rem;
      padding: 0.3rem 0.75rem;
      border-top: 1px solid var(--mat-sys-outline-variant);
      font-size: 0.875rem;
    }
    .marca {
      font-size: 0.78rem;
      color: var(--mat-sys-on-surface-variant);
      padding: 0 0.5rem;
    }
    .marca.aviso {
      color: #7a4a00;
    }
    .barra {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-end;
      gap: 0.5rem 0.75rem;
      min-height: 2.75rem;
      margin-top: 1rem;
      padding: 0.4rem 0.75rem;
      background: var(--mat-sys-surface-container-low);
      border-left: 3px solid transparent;
    }
    .barra.activa {
      background: var(--mat-sys-secondary-container);
      border-left-color: var(--mat-sys-primary);
    }
    .cuenta {
      align-self: center;
      font-weight: 600;
      font-size: 0.875rem;
    }
    .espacio {
      flex: 1;
    }
    .campo {
      display: flex;
      flex-direction: column;
      font-size: 0.72rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .campo input,
    .campo select {
      width: 7.5rem;
      height: 2rem;
      padding: 0 0.4rem;
      border: 1px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface);
      font: inherit;
      font-size: 0.875rem;
      color: var(--mat-sys-on-surface);
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    .contenedor-grilla {
      margin-top: 0.5rem;
    }
    /* Fila seleccionada (casilla marcada): resaltada. */
    ejs-grid ::ng-deep tr.e-row:has(.marca-fila.mat-mdc-checkbox-checked) td.e-rowcell {
      background: color-mix(in srgb, var(--mat-sys-primary) 8%, transparent);
    }
    .num {
      text-align: right !important;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .celda {
      width: 6.5rem;
      height: 1.9rem;
      padding: 0 0.4rem;
      border: 1px solid transparent;
      border-bottom-color: var(--mat-sys-outline-variant);
      background: transparent;
      font: inherit;
      text-align: right;
      color: inherit;
    }
    .celda:hover {
      border-color: var(--mat-sys-outline-variant);
    }
    .celda:focus {
      outline: 0;
      border-color: var(--mat-sys-primary);
      background: var(--mat-sys-surface);
    }
    .celda.falta::placeholder {
      color: var(--mat-sys-error);
    }
    .celda.corta {
      width: 3rem;
    }
    .celda.larga {
      width: 100%;
      text-align: left;
    }
    .regalos {
      white-space: normal;
    }
    .regalo {
      display: flex;
      align-items: center;
      gap: 0.35rem;
    }
    .mini {
      --mdc-icon-button-state-layer-size: 28px;
      width: 28px;
      height: 28px;
      padding: 2px;
    }
    .mini mat-icon {
      font-size: 18px;
      width: 18px;
      height: 18px;
    }
    .mini-texto {
      font-size: 0.8rem;
    }
    .regalo-buscar {
      display: flex;
      flex-direction: column;
      gap: 0.15rem;
      margin-top: 0.25rem;
    }
    .opcion {
      padding: 0.25rem 0.4rem;
      border: 0;
      background: var(--mat-sys-surface-container);
      text-align: left;
      font: inherit;
      font-size: 0.82rem;
      color: inherit;
      cursor: pointer;
    }
    .opcion:hover {
      background: var(--mat-sys-secondary-container);
    }
    .vacio {
      padding: 1rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .negativo {
      color: var(--mat-sys-error);
    }
  `,
})
export class EditorProductosPromocionComponente {
  private readonly api = inject(PromocionesApi);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  readonly promocion = input.required<FichaPromocion>();
  /** 4: productos que se compran / de la promoción; 5: productos con descuento (tipo 4). */
  readonly paso = input<4 | 5>(4);
  /** Algo cambió: la ficha se vuelve a pedir. */
  readonly cambiada = output<void>();

  protected readonly pesos = formatoPesos;
  protected readonly limpio = limpio;
  protected readonly q = signal('');
  protected readonly resultados = signal<ProductoBuscado[]>([]);
  protected readonly buscando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly seleccion = signal(new Set<number>());
  protected readonly regaloDe = signal<number | null>(null);
  protected readonly regalos = signal<ProductoBuscado[]>([]);
  private temporizador: ReturnType<typeof setTimeout> | undefined;
  private temporizadorRegalo: ReturnType<typeof setTimeout> | undefined;
  private turno = 0;

  protected readonly filas = computed<Array<Linea | LineaDescuento>>(() =>
    this.paso() === 5 ? this.promocion().lineasDescuento : this.promocion().lineas,
  );
  protected readonly todos = computed(
    () => this.filas().length > 0 && this.filas().every((f) => this.seleccion().has(f.idProducto)),
  );
  protected readonly agregables = computed(() =>
    this.resultados().filter((r) => !this.yaEsta(r) && !this.enElOtro(r)),
  );
  /** Paso 5: "($)" si la promoción es en monto, "(%)" si no. */
  protected readonly unidad5 = computed(() =>
    this.promocion().tipoDescuento === 3 ? '($)' : '(%)',
  );

  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected readonly filtros = new FiltrosGrilla();
  protected readonly opcionesSiNo: OpcionFiltro[] = [
    { valor: 'Sí', texto: 'Sí' },
    { valor: 'No', texto: 'No' },
  ];
  /** Filas de la grilla, siempre al día con la ficha. */
  private readonly filasGrilla = computed<FilaGrilla[]>(() =>
    this.filas().map((l) => {
      const x = l as Partial<Linea> & Partial<LineaDescuento> & (Linea | LineaDescuento);
      return {
        ...l,
        busqueda: `${l.ref ?? ''} ${l.nombre ?? ''}`.trim(),
        precioN: Number(l.precio),
        descuentoN: aNumero(x.descuento),
        cantidadCompraN: aNumero(x.cantidadCompra),
        cantidadRegaloN: aNumero(x.cantidadRegalo),
        cantidadMaximaRegaloN: aNumero(x.cantidadMaximaRegalo),
        regalosTexto: (x.regalos ?? []).map((r) => `${r.cantidad} × ${r.ref ?? ''}`).join(', '),
        cantidadMinimaN: aNumero(x.cantidadMinima),
        cantidadMaximaN: aNumero(x.cantidadMaxima),
        pack: x.aplicaPack ? 'Sí' : 'No',
      } as FilaGrilla;
    }),
  );
  /**
   * Qué productos hay (y en qué paso): solo si cambia, la grilla recibe otra lista. Guardar una
   * casilla vuelve a pedir la ficha, pero con los mismos productos la grilla no se redibuja entera
   * (perdería el foco y la página): las filas que cambiaron se repintan solas (ver repintar).
   */
  private readonly estructura = computed(
    () =>
      `${this.paso()}|${this.filas()
        .map((f) => f.idProducto)
        .join(',')}`,
  );
  protected readonly visibles = computed(() => {
    this.estructura();
    const conFiltros = this.filtros.filtros().size > 0;
    const filas = untracked(this.filasGrilla);
    return conFiltros
      ? filas.filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>))
      : [...filas];
  });

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      const filas = this.filasGrilla();
      untracked(() => this.repintar(filas));
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.temporizador);
      clearTimeout(this.temporizadorRegalo);
    });
  }

  /**
   * Cambia en la lista de la grilla las filas que llegaron distintas y repinta solo esas. Si el foco
   * estaba en una casilla de una fila repintada, vuelve a la casilla equivalente con lo escrito.
   */
  private repintar(nuevas: FilaGrilla[]): void {
    const lista = untracked(this.visibles);
    const g = this.grilla();
    for (const n of nuevas) {
      const i = lista.findIndex((f) => f.idProducto === n.idProducto);
      if (i < 0 || lista[i] === n) continue;
      const igual = JSON.stringify(lista[i]) === JSON.stringify(n);
      lista[i] = n;
      if (igual || !g) continue;
      const tr = g.getRowByIndex(g.getRowIndexByPrimaryKey(n.idProducto)) as
        HTMLElement | undefined;
      const activo = document.activeElement;
      const enFila =
        tr && activo instanceof HTMLInputElement && tr.contains(activo) ? activo : null;
      const casillas = enFila ? [...tr!.querySelectorAll<HTMLInputElement>(CELDAS)] : [];
      const indice = enFila ? casillas.indexOf(enFila) : -1;
      const escrito = enFila?.value ?? '';
      g.setRowData(n.idProducto, n);
      if (indice < 0) continue;
      // Syncfusion cambia las casillas de la fila (dos veces: la segunda en una microtarea).
      setTimeout(() => {
        const fila = g.getRowByIndex(g.getRowIndexByPrimaryKey(n.idProducto)) as
          HTMLElement | undefined;
        const casilla = fila?.querySelectorAll<HTMLInputElement>(CELDAS)[indice];
        if (!casilla || (document.activeElement && document.activeElement !== document.body))
          return;
        if (casilla.value !== escrito) {
          // Lo que se alcanzó a escribir se conserva y se guarda al salir, como antes.
          casilla.value = escrito;
          casilla.addEventListener('blur', () => casilla.dispatchEvent(new Event('change')), {
            once: true,
          });
        }
        casilla.focus();
        casilla.select();
      });
    }
  }

  /**
   * Teclado en las casillas: ↓/Enter y ↑/Mayús+Enter en la misma columna, ←/→ a la columna vecina
   * de la fila. Al salir de la casilla se guarda (su evento change). Ctrl+S guarda sin salir.
   */
  protected teclaCelda(e: KeyboardEvent): void {
    this.soloDeLaCasilla(e);
    const actual = e.target as HTMLInputElement;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      actual.dispatchEvent(new Event('change'));
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(e.key)) return;
    const destino = this.casillaDestino(actual, e);
    if (!destino && e.key !== 'Enter') return;
    e.preventDefault();
    if (!destino) {
      // Enter en la última: guarda sin moverse.
      actual.dispatchEvent(new Event('change'));
      return;
    }
    destino.focus();
    destino.select();
  }

  /**
   * La grilla de Syncfusion usa el teclado (Tab, Enter, flechas, espacio) para moverse entre sus
   * celdas y se llevaría el foco: dentro de un control de la fila las teclas son del control. Esc
   * sigue su curso (cierra el panel, como antes).
   */
  protected soloDeLaCasilla(e: KeyboardEvent): void {
    if (e.key !== 'Escape') e.stopPropagation();
  }

  private casillaDestino(actual: HTMLInputElement, e: KeyboardEvent): HTMLInputElement | null {
    const col = actual.dataset['col'];
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const fila = [...(actual.closest('tr')?.querySelectorAll<HTMLInputElement>(CELDAS) ?? [])];
      const i = fila.indexOf(actual);
      return fila[i + (e.key === 'ArrowRight' ? 1 : -1)] ?? null;
    }
    const columna = [
      ...this.host.querySelectorAll<HTMLInputElement>(
        `input.celda[data-col="${col}"]:not(:disabled)`,
      ),
    ];
    const i = columna.indexOf(actual);
    const arriba = e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey);
    return i < 0 ? null : (columna[i + (arriba ? -1 : 1)] ?? null);
  }

  /** Exporta lo filtrado con los valores tal como llegan de la ficha. */
  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    const v = (t: unknown) => (t === null || t === undefined ? '' : String(t));
    void vista.exportar(
      formato,
      this.visibles().map((f) => ({
        busqueda: f.busqueda,
        precioN: f.precio,
        cantidadCompraN: v(f['cantidadCompra']),
        cantidadRegaloN: v(f['cantidadRegalo']),
        cantidadMaximaRegaloN: v(f['cantidadMaximaRegalo']),
        regalosTexto: f['regalosTexto'],
        descuentoN: v(f['descuento']),
        cantidadMinimaN: v(f['cantidadMinima']),
        cantidadMaximaN: v(f['cantidadMaxima']),
        pack: f['pack'],
      })),
      `promocion-${this.promocion().codigo ?? this.promocion().id}-paso${this.paso()}`,
    );
  }

  protected yaEsta(r: ProductoBuscado): boolean {
    return this.paso() === 5 ? r.enPaso5 : r.enPaso4;
  }

  /** El producto está en el otro paso (un producto no puede estar en el 4 y el 5). */
  protected enElOtro(r: ProductoBuscado): boolean {
    return this.promocion().tipo === 4 && (this.paso() === 5 ? r.enPaso4 : r.enPaso5);
  }

  protected buscar(texto: string): void {
    this.q.set(texto);
    clearTimeout(this.temporizador);
    if (texto.trim().length < 2) {
      this.resultados.set([]);
      this.buscando.set(false);
      return;
    }
    this.buscando.set(true);
    this.temporizador = setTimeout(() => void this.pedir(texto.trim()), 300);
  }

  private async pedir(texto: string): Promise<void> {
    const turno = ++this.turno;
    try {
      const r = await this.api.buscarProductos(this.promocion().id, texto);
      if (turno === this.turno) this.resultados.set(r);
    } catch (e) {
      if (turno === this.turno) this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 5000 });
    } finally {
      if (turno === this.turno) this.buscando.set(false);
    }
  }

  protected alternar(id: number): void {
    this.seleccion.update((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  protected seleccionarTodos(si: boolean): void {
    this.seleccion.set(si ? new Set(this.filas().map((f) => f.idProducto)) : new Set());
  }

  protected async agregar(productos: ProductoBuscado[]): Promise<void> {
    const ids = productos.map((r) => r.idProducto);
    const hecho = await this.ejecutar(
      () =>
        this.paso() === 5
          ? this.api.paso5(this.promocion().id, { accion: 'seleccionar', ids })
          : this.api.agregarProductos(this.promocion().id, ids),
      (n) => `${n} producto(s) agregado(s).`,
    );
    if (hecho) {
      // Se marcan en los resultados para seguir agregando sin volver a buscar.
      const agregados = new Set(ids);
      this.resultados.update((l) =>
        l.map((r) =>
          agregados.has(r.idProducto)
            ? { ...r, [this.paso() === 5 ? 'enPaso5' : 'enPaso4']: true }
            : r,
        ),
      );
    }
  }

  protected async quitar(): Promise<void> {
    const ids = [...this.seleccion()];
    const ok = await confirmar(this.dialogo, {
      titulo: `Quitar ${ids.length} producto(s)`,
      mensaje:
        this.paso() === 5
          ? 'Se quitarán de los productos con descuento.'
          : 'Se quitarán de la promoción, con sus regalos.',
      aceptar: 'Quitar',
      icono: 'remove_circle_outline',
      peligro: true,
    });
    if (!ok) return;
    const hecho = await this.ejecutar(
      () =>
        this.paso() === 5
          ? this.api.paso5(this.promocion().id, { accion: 'quitar', ids })
          : this.api.quitarProductos(this.promocion().id, ids),
      (n) => `${n} producto(s) quitado(s).`,
    );
    if (hecho) this.seleccion.set(new Set());
  }

  protected campo(l: Linea, campo: CampoProductoPromocion, celda: HTMLInputElement): void {
    const antes = limpio(l[campo]);
    void this.ejecutar(
      () =>
        this.api.actualizarProducto(this.promocion().id, l.idProducto, campo, celda.value.trim()),
      null,
      () => (celda.value = antes),
    );
  }

  protected abrirRegalo(id: number): void {
    this.regalos.set([]);
    this.regaloDe.set(id);
  }

  protected buscarRegalo(texto: string): void {
    clearTimeout(this.temporizadorRegalo);
    if (texto.trim().length < 2) {
      this.regalos.set([]);
      return;
    }
    this.temporizadorRegalo = setTimeout(async () => {
      try {
        this.regalos.set(
          (await this.api.buscarProductos(this.promocion().id, texto.trim())).slice(0, 8),
        );
      } catch (e) {
        this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 5000 });
      }
    }, 300);
  }

  protected async agregarRegalo(l: Linea, r: ProductoBuscado): Promise<void> {
    const hecho = await this.ejecutar(
      () =>
        this.api.regalo(this.promocion().id, l.idProducto, {
          accion: 'agregar',
          idRegalo: r.idProducto,
          cantidad: 1,
        }),
      () => `Regalo agregado: ${r.ref}.`,
    );
    if (hecho) this.regaloDe.set(null);
  }

  protected cantidadRegalo(
    l: Linea,
    idRegalo: number,
    antes: number,
    celda: HTMLInputElement,
  ): void {
    const cantidad = Math.max(1, Number.parseInt(celda.value, 10) || 1);
    celda.value = String(cantidad);
    void this.ejecutar(
      () =>
        this.api.regalo(this.promocion().id, l.idProducto, {
          accion: 'cantidad',
          idRegalo,
          cantidad,
        }),
      null,
      () => (celda.value = String(antes)),
    );
  }

  protected quitarRegalo(l: Linea, idRegalo: number): void {
    void this.ejecutar(
      () => this.api.regalo(this.promocion().id, l.idProducto, { accion: 'quitar', idRegalo }),
      () => 'Regalo quitado.',
    );
  }

  /** Paso 5, una fila: vacío quita el descuento; si no, se aplica. */
  protected descuento5(l: LineaDescuento, celda: HTMLInputElement): void {
    const v = celda.value.trim();
    const antes = limpio(l.descuento);
    void this.ejecutar(
      () =>
        this.api.paso5(
          this.promocion().id,
          v === ''
            ? { accion: 'limpiarDescuento', ids: [l.idProducto] }
            : { accion: 'aplicar', ids: [l.idProducto], descuento: v },
        ),
      null,
      () => (celda.value = antes),
    );
  }

  protected fila5(
    l: LineaDescuento,
    cambio: Partial<CambioPaso5>,
    celda?: HTMLInputElement,
    antes = '',
  ): void {
    void this.ejecutar(
      () =>
        this.api.paso5(this.promocion().id, { accion: 'aplicar', ids: [l.idProducto], ...cambio }),
      null,
      () => {
        if (celda) celda.value = antes;
      },
    );
  }

  protected aplicarSeleccion(
    descuento: string,
    minima: string,
    maxima: string,
    pack: string,
  ): void {
    void this.ejecutar(
      () =>
        this.api.paso5(this.promocion().id, {
          accion: 'aplicar',
          ids: [...this.seleccion()],
          descuento: descuento.trim() || null,
          cantidadMinima: minima.trim() || null,
          cantidadMaxima: maxima.trim() || null,
          aplicaPack: pack === '' ? null : pack === '1',
        }),
      (n) => `Se actualizaron ${n} producto(s).`,
    );
  }

  protected limpiarDescuento(): void {
    void this.ejecutar(
      () =>
        this.api.paso5(this.promocion().id, {
          accion: 'limpiarDescuento',
          ids: [...this.seleccion()],
        }),
      (n) => `Se quitó el descuento a ${n} producto(s).`,
    );
  }

  /**
   * Hace el cambio, avisa y pide recargar la ficha. Los avisos de la API (lo que no se hizo) se
   * muestran en un diálogo; un error, en el aviso de abajo (y `alFallar` devuelve la celda a su
   * valor).
   */
  private async ejecutar(
    fn: () => Promise<ResultadoProductos>,
    exito: ((n: number) => string) | null,
    alFallar?: () => void,
  ): Promise<boolean> {
    this.ocupado.set(true);
    try {
      const r = await fn();
      if (r.avisos.length > 0) {
        void confirmar(this.dialogo, {
          titulo: r.cambios > 0 ? `Se cambiaron ${r.cambios} producto(s)` : 'No hubo cambios',
          mensaje: 'Algunos productos no se cambiaron:',
          detalles: r.avisos,
          icono: 'info',
          aceptar: 'Entendido',
          cancelar: null,
        });
      } else if (exito && r.cambios > 0) {
        this.aviso.open(exito(r.cambios), 'Cerrar', { duration: 2500 });
      } else if (!exito && r.cambios > 0) {
        this.aviso.open('Guardado.', undefined, { duration: 1200 });
      }
      this.cambiada.emit();
      return true;
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 6000 });
      alFallar?.();
      return false;
    } finally {
      this.ocupado.set(false);
    }
  }
}
