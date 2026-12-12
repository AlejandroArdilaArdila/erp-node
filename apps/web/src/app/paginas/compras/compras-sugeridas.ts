import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  type OnInit,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import {
  type MatAutocompleteSelectedEvent,
  MatAutocompleteModule,
} from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, Router } from '@angular/router';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { firstValueFrom, map } from 'rxjs';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { aFecha, CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { FichaProductoPestanas } from '../productos/ficha-producto-pestanas';
import { ExcelComprasSugeridas } from './excel-compras-sugeridas';
import { FormulasComprasSugeridas } from './formulas-compras-sugeridas';
import { HistorialComprasSugeridas, NotasAnalisis } from './historial-compras-sugeridas';
import { OrdenesCreadasSugeridas } from './ordenes-creadas-sugeridas';
import {
  type ConfiguracionGrilla,
  ConfiguracionComprasSugeridas,
} from './configuracion-compras-sugeridas';
import {
  ComprasSugeridasApi,
  type FilaCompraSugerida,
  type OpcionesComprasSugeridas,
  ORDENABLES_COMPRA_SUGERIDA,
  type ParametrosComprasSugeridas,
  type PeriodoCompras,
  TENDENCIAS_COMPRA,
  type ResultadoOrdenSugerida,
  URGENCIAS_COMPRA,
} from './compras-sugeridas-api';
import { OrdenesCompraApi, type ProveedorCompra } from './compras-api';
import { decimalValido } from './numeros-compra';
import {
  cantidadInicial,
  claveLinea,
  type LineaElegida,
  ordenesDelPedido,
  proveedorComun,
  proveedoresDistintos,
} from './pedido-sugeridas';
import { celdaDestino, esTeclaDeNavegacion } from './navegacion-celdas';
import { CeldaProducto } from '../../nucleo/celda-producto';
import { Conteo } from '../../nucleo/conteo';

const NUMEROS = [
  'precioMostrado',
  'iva',
  'precioVenta',
  'stock',
  'ventasTotales',
  'promedioPeriodo',
  'promedioMensual',
  'stockSugerido',
  'stockDeseado',
  'enCamino',
  'sugerencia',
  'ultimoPrecio',
] as const;
type Numericos = (typeof NUMEROS)[number];
type Fila = Omit<FilaCompraSugerida, Numericos | 'margen' | 'ultimaVenta'> &
  Record<Numericos, number> & {
    margen: number | null;
    ultimaVenta: Date | null;
    /** Clave única de la fila (producto y almacén). */
    clave: string;
  };

const aFila = (f: FilaCompraSugerida): Fila => {
  const numeros = Object.fromEntries(NUMEROS.map((k) => [k, Number(f[k])])) as Record<
    Numericos,
    number
  >;
  return {
    ...f,
    ...numeros,
    margen: f.margen === null ? null : Number(f.margen),
    ultimaVenta: aFecha(f.ultimaVenta),
    clave: `${f.id}-${f.idAlmacen}`,
  };
};
const opciones = (m: Record<string, string>) =>
  Object.entries(m).map(([valor, texto]) => ({ valor, texto }));
const cantidad = (n: number | null | undefined) =>
  n === null || n === undefined || !Number.isFinite(n)
    ? ''
    : n.toLocaleString('es-CO', { maximumFractionDigits: 2 });

/**
 * Compras sugeridas (reemplaza integros src/commande/comprasSugeridas.php): por producto, el
 * consumo del período, la tendencia, el stock sugerido, los días de stock, la urgencia y cuánto
 * pedir (descontando lo que ya está en camino en órdenes abiertas). Clic: la ficha del producto.
 * Con permiso de crear órdenes: la cantidad a pedir de cada producto (por sede cuando la fila suma
 * varias) y su precio negociado; lo elegido se conserva al cambiar de página o de filtros y se
 * crea como órdenes en borrador del proveedor elegido, una por almacén
 * (crearOrdenDesdeComprasPendientes). Las fórmulas por proveedor, el historial y los informes por
 * proveedor siguen en integros.
 */
@Component({
  selector: 'erp-compras-sugeridas',
  imports: [
    Conteo,
    CeldaProducto,
    GridModule,
    Atajo,
    ClicFila,
    FormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatTooltipModule,
    BarraGrilla,
    FiltroColumnaComponente,
    VistaGrilla,
    PanelLateral,
    FichaProductoPestanas,
      FormulasComprasSugeridas,
      HistorialComprasSugeridas,
      OrdenesCreadasSugeridas,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>tips_and_updates</mat-icon> Compras sugeridas</h1>
      <span class="total">{{ c.datos().count | conteo: 'producto' : 'productos' }}</span>
      <span class="espacio"></span>
      @if (op(); as o) {
        <span
          class="fuente"
          [matTooltip]="
            'Precio de compra: ' +
            o.fuente.etiqueta +
            (o.fuente.conIva ? ', con IVA' : '') +
            '. Margen: ' +
            (o.tipoMargen === 'rentabilidad' ? 'sobre la venta' : 'sobre el costo') +
            '.'
          "
        >
          <mat-icon>sell</mat-icon> {{ o.fuente.etiqueta }}
        </span>
        <button
          mat-stroked-button
          erpAtajo="N"
          erpAtajoEtiqueta="Guardar análisis en el historial"
          matTooltip="Guarda lo que muestra la grilla (con sus filtros) en el historial"
          (click)="guardarAnalisis()"
          [disabled]="guardandoAnalisis() || !c.datos().count"
        >
          <mat-icon>save</mat-icon> Guardar análisis
        </button>
        <button
          mat-stroked-button
          erpAtajo="L"
          erpAtajoEtiqueta="Excel por proveedor"
          matTooltip="Un libro con una hoja por proveedor (hasta 20), con los filtros actuales"
          (click)="excelPorProveedor()"
        >
          <mat-icon>table_view</mat-icon> Excel por proveedor
        </button>
        <button
          mat-stroked-button
          erpAtajo="I"
          erpAtajoEtiqueta="Historial de análisis"
          (click)="historialAbierto.set(true)"
        >
          <mat-icon>history</mat-icon> Historial
        </button>
        <button
          mat-stroked-button
          erpAtajo="O"
          erpAtajoEtiqueta="Órdenes creadas desde aquí"
          matTooltip="Las órdenes de compra que se crearon desde esta grilla, con su estado actual"
          (click)="ordenesCreadasAbiertas.set(true)"
        >
          <mat-icon>receipt_long</mat-icon> Órdenes creadas
        </button>
        <button
          mat-stroked-button
          erpAtajo="F"
          erpAtajoEtiqueta="Fórmulas de pedido por proveedor"
          (click)="formulasAbiertas.set(true)"
        >
          <mat-icon>functions</mat-icon> Fórmulas
        </button>
        @if (o.puedeConfigurar) {
          <button
            mat-icon-button
            erpAtajo="G"
            erpAtajoEtiqueta="Configuración (precio de compra y negociado)"
            matTooltip="Configuración: precio de compra a usar y precio negociado con IVA"
            (click)="configurar()"
          >
            <mat-icon>settings</mat-icon>
          </button>
        }
      }
    </header>

    <section class="filtros" aria-label="Filtros del cálculo">
      <mat-form-field subscriptSizing="dynamic" class="corto">
        <mat-label>Período</mat-label>
        <mat-select
          erpAtajo="P"
          erpAtajoEtiqueta="Período"
          [ngModel]="periodo()" (ngModelChange)="periodo.set($event); aplicar()">
          @for (p of op()?.periodos ?? []; track p.codigo) {
            <mat-option [value]="p.codigo">{{ p.etiqueta }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field subscriptSizing="dynamic" class="fecha">
        <mat-label>Desde</mat-label>
        <input
          matInput
          type="date"
          erpAtajo="D"
          erpAtajoEtiqueta="Desde"
          [ngModel]="fechaInicio()"
          (ngModelChange)="fechaInicio.set($event || null); aplicarFechas()"
        />
      </mat-form-field>
      <mat-form-field subscriptSizing="dynamic" class="fecha">
        <mat-label>Hasta</mat-label>
        <input
          matInput
          type="date"
          erpAtajo="H"
          erpAtajoEtiqueta="Hasta"
          [ngModel]="fechaFin()"
          (ngModelChange)="fechaFin.set($event || null); aplicarFechas()"
        />
      </mat-form-field>
      @if (fechaInicio() || fechaFin()) {
        <button
          mat-icon-button
          type="button"
          erpAtajo="Q"
          aria-label="Quitar el rango de fechas"
          matTooltip="Quitar el rango: usar el período"
          (click)="quitarFechas()"
        >
          <mat-icon>event_busy</mat-icon>
        </button>
      }
      @if (op()?.almacenes; as a) {
        @if (a.modo === 'elegir') {
          <mat-form-field subscriptSizing="dynamic" class="largo">
            <mat-label>Almacenes{{ a.obligatorio ? ' *' : '' }}</mat-label>
            <mat-select
              multiple
              erpAtajo="A"
              erpAtajoEtiqueta="Almacenes"
              [ngModel]="almacenes()"
              (ngModelChange)="almacenes.set($event); aplicar()"
            >
              @for (s of a.opciones; track s.id) {
                <mat-option [value]="s.id">{{ s.nombre }}</mat-option>
                @for (h of s.hijos; track h.id) {
                  <mat-option [value]="h.id" class="hijo">{{ s.nombre }} / {{ h.nombre }}</mat-option>
                }
              }
            </mat-select>
          </mat-form-field>
        } @else if (a.modo === 'fijo') {
          <span class="fijo"><mat-icon>warehouse</mat-icon> {{ a.fijo }}</span>
        }
      }
      <mat-form-field subscriptSizing="dynamic" class="largo">
        <mat-label>Categorías de producto</mat-label>
        <mat-select
          multiple
          erpAtajo="K"
          erpAtajoEtiqueta="Categorías de producto"
          [ngModel]="categoriasProducto()"
          (ngModelChange)="categoriasProducto.set($event); aplicar()"
        >
          @for (k of op()?.categoriasProducto ?? []; track k.id) {
            <mat-option [value]="k.id">{{ k.nombre }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field subscriptSizing="dynamic" class="largo">
        <mat-label>Categorías de proveedor</mat-label>
        <mat-select
          multiple
          erpAtajo="M"
          erpAtajoEtiqueta="Categorías de proveedor"
          [ngModel]="categoriasProveedor()"
          (ngModelChange)="categoriasProveedor.set($event); aplicar()"
        >
          @for (k of op()?.categoriasProveedor ?? []; track k.id) {
            <mat-option [value]="k.id">{{ k.nombre }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-slide-toggle
        erpAtajo="S"
        erpAtajoEtiqueta="Solo pendientes"
        [ngModel]="soloPendientes()"
        (ngModelChange)="soloPendientes.set($event); aplicar()"
        matTooltip="Solo quiebre, crítico y alerta"
        >Solo pendientes</mat-slide-toggle
      >
    </section>

    @if (c.error() ?? errorOpciones(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (almacenRequerido()) {
      <div class="aviso" role="status">
        <mat-icon>warehouse</mat-icon> Seleccione al menos un almacén: cada uno se surte con su
        propia orden de compra.
      </div>
    }

    @if (puedeCrear()) {
      <section class="pedido" aria-label="Crear órdenes de compra">
        <span class="resumen">
          <mat-icon>shopping_cart</mat-icon>
          @if (elegidos().length) {
            <strong>{{ elegidos().length }}</strong>
            {{ elegidos().length === 1 ? 'cantidad elegida' : 'cantidades elegidas' }}
            @if (almacenesElegidos() > 1) {
              en {{ almacenesElegidos() }} almacenes
            }
          } @else {
            Escriba la cantidad a pedir en la columna «Pedir» (flechas y Enter para moverse; 0 la retira)
          }
        </span>
        <button
          mat-stroked-button
          type="button"
          [disabled]="creando() || c.cargando()"
          matTooltip="Llena «Pedir» con la sugerencia de los productos de esta página que aún no tienen cantidad"
          (click)="pedirSugeridoPagina()"
        >
          <mat-icon>playlist_add</mat-icon> Pedir lo sugerido de esta página
        </button>
        @if (elegidos().length) {
          <mat-form-field subscriptSizing="dynamic" class="proveedor">
            <mat-label>Proveedor de las órdenes</mat-label>
            <mat-icon matIconPrefix>store</mat-icon>
            <input
              matInput
              [ngModel]="textoProveedor() ?? proveedorOrden()?.nombre ?? ''"
              (ngModelChange)="buscarProveedor($event)"
              (blur)="salirProveedor()"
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
                  {{ p.nombre }}{{ p.alias ? ' (' + p.alias + ')' : '' }}
                  @if (p.documento) {
                    <small class="vacio"> · NIT {{ p.documento }}</small>
                  }
                </mat-option>
              } @empty {
                @if ((textoProveedor() ?? '').trim().length >= 2) {
                  <mat-option disabled>Sin proveedores activos con ese nombre</mat-option>
                }
              }
            </mat-autocomplete>
          </mat-form-field>
          <button
            mat-flat-button
            type="button"
            [disabled]="!proveedorOrden() || textoProveedor() !== null || creando()"
            (click)="crearOrdenes()"
          >
            <mat-icon>add_shopping_cart</mat-icon>
            {{
              creando()
                ? 'Creando…'
                : almacenesElegidos() > 1
                  ? 'Crear ' + almacenesElegidos() + ' órdenes'
                  : 'Crear la orden'
            }}
          </button>
          <button mat-button type="button" [disabled]="creando()" (click)="vaciar()">
            <mat-icon>remove_shopping_cart</mat-icon> Vaciar
          </button>
        }
      </section>
      @if (elegidos().length && distintos() > 1 && proveedorOrden(); as p) {
        <div class="aviso" role="status">
          <mat-icon>info</mat-icon> Los productos elegidos son de {{ distintos() }} proveedores
          distintos: todos irán a la orden de {{ p.nombre }}. Para separarlos, filtre por proveedor
          y cree las órdenes de cada uno.
        </div>
      }
      @if (errorPedido(); as e) {
        <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
      }
      @if (resultado(); as r) {
        <section class="resultado" role="status" aria-label="Órdenes creadas">
          <div class="titulo-resultado">
            <strong>Órdenes de compra</strong>
            <span class="espacio"></span>
            <button
              mat-icon-button
              type="button"
              aria-label="Cerrar el resultado"
              (click)="resultado.set(null)"
            >
              <mat-icon>close</mat-icon>
            </button>
          </div>
          <ul>
            @for (o of r; track $index) {
              <li>
                @if (o.id) {
                  <mat-icon class="ok">check_circle</mat-icon>
                  <a [href]="'/v/ordenes-compra/' + o.id" target="_blank" rel="noopener">{{
                    o.ref
                  }}</a>
                  <span>
                    en borrador{{ o.almacen ? ' · ' + o.almacen : '' }} · {{ o.productos }}
                    {{ o.productos === 1 ? 'producto' : 'productos' }}
                  </span>
                  @if (o.sinPrecio) {
                    <span class="advertencia">
                      {{ o.sinPrecio }} sin precio de compra: escríbalo en la orden antes de
                      validarla
                    </span>
                  }
                } @else {
                  <mat-icon class="negativo">error</mat-icon>
                  <span class="negativo">{{ o.almacen ?? 'Orden' }}: {{ o.error }}</span>
                }
              </li>
            }
          </ul>
        </section>
      }
    }

    <div class="contenedor-grilla" [class.cargando]="c.cargando()">
      @if (op()) {
        <ejs-grid
          #grilla
          erpVistaGrilla="compras-sugeridas"
          #vista="vistaGrilla"
          [dataSource]="c.datos()"
          locale="es"
          height="100%"
          [allowPaging]="true"
          [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 200, 500] }"
          [allowSorting]="true"
          [allowMultiSorting]="false"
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
          (dataStateChange)="c.cargar($event)"
          [urlFila]="urlFila"
          (clicFila)="seleccionar($event)"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vista"
              [filtrosActivos]="c.filtros.filtros().size"
              [exportable]="puedeExportar()"
              [ocupado]="c.exportando()"
              (excel)="exportar('excel')"
              (csv)="exportar('csv')"
              (recargar)="c.cargar()"
              (quitarFiltros)="c.filtros.limpiar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="urgencia" headerText="Urgencia" width="130" textAlign="Center">
              <ng-template #template let-fila>
                <span class="urgencia" [attr.data-urgencia]="fila.urgencia">{{
                  nombreUrgencia(fila.urgencia)
                }}</span>
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna
                  campo="urgencia"
                  tipo="lista"
                  [filtros]="c.filtros"
                  [opciones]="opcionesUrgencia"
                />
              </ng-template>
            </e-column>
            <e-column field="ref" headerText="Ref." width="130" [visible]="false">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="ref" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="producto" headerText="Producto" width="260">
              <ng-template #template let-p>
                <erp-celda-producto
                  [nombre]="p.producto"
                  [ref]="p.ref"
                  [idProducto]="p.id"
                  [codigoBarras]="p.codigoBarras"
                />
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="producto" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="codigoBarras"
              headerText="Código de barras"
              width="160"
              [visible]="false"
              [allowSorting]="false"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="codigoBarras" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="proveedor" headerText="Proveedor" width="200">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="proveedor" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="refProveedor"
              headerText="Ref. proveedor"
              width="140"
              [visible]="false"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="refProveedor" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="almacen"
              headerText="Almacén"
              width="180"
              [visible]="op()?.almacenes?.modo !== 'global'"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="almacen" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="diasStock" headerText="Días de stock" width="120" textAlign="Right">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="diasStock" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="precioCompra"
              [headerText]="op()?.fuente?.conIva ? 'Precio compra (con IVA)' : 'Precio compra'"
              width="150"
              textAlign="Right"
            >
              <ng-template #template let-fila>
                @if (fila.precioMostrado > 0) {
                  <span class="moneda" [matTooltip]="detallePrecio(fila)">{{
                    moneda(fila.precioMostrado)
                  }}</span>
                } @else {
                  <span class="vacio">—</span>
                }
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="precioCompra" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="iva" headerText="IVA %" width="90" textAlign="Right" [visible]="false">
              <ng-template #template let-fila>{{ cantidad(fila.iva) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="iva" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="precioVenta" headerText="Precio venta" width="140" textAlign="Right">
              <ng-template #template let-fila>
                <span class="moneda">{{ moneda(fila.precioVenta) }}</span>
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="precioVenta" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="margen" headerText="Margen %" width="110" textAlign="Right">
              <ng-template #template let-fila>
                @if (fila.margen === null) {
                  <span class="vacio">—</span>
                } @else {
                  <span [class.negativo]="fila.margen < 0">{{ cantidad(fila.margen) }} %</span>
                }
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="margen" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="ventasTotales"
              headerText="Ventas totales"
              width="120"
              textAlign="Right"
            >
              <ng-template #template let-fila>{{ cantidad(fila.ventasTotales) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="ventasTotales" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="promedioPeriodo"
              headerText="Promedio por período"
              width="130"
              textAlign="Right"
              [visible]="false"
            >
              <ng-template #template let-fila>{{ cantidad(fila.promedioPeriodo) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="promedioPeriodo" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="promedioMensual"
              headerText="Promedio mensual"
              width="130"
              textAlign="Right"
              [visible]="false"
            >
              <ng-template #template let-fila>{{ cantidad(fila.promedioMensual) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="promedioMensual" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="stock" headerText="Stock actual" width="120" textAlign="Right">
              <ng-template #template let-fila>
                <span [class.negativo]="fila.stock < 0">{{ cantidad(fila.stock) }}</span>
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="stock" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="stockSugerido"
              headerText="Stock sugerido"
              width="120"
              textAlign="Right"
            >
              <ng-template #template let-fila>{{ cantidad(fila.stockSugerido) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="stockSugerido" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="stockDeseado"
              headerText="Stock deseado"
              width="120"
              textAlign="Right"
            >
              <ng-template #template let-fila>{{ cantidad(fila.stockDeseado) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="stockDeseado" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="enCamino" headerText="En camino" width="110" textAlign="Right">
              <ng-template #template let-fila>
                <span
                  [class.vacio]="fila.enCamino === 0"
                  matTooltip="Pedido en órdenes validadas, aprobadas o pedidas que aún no llega"
                  >{{ cantidad(fila.enCamino) }}</span
                >
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="enCamino" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="sugerencia" headerText="Sugerencia" width="120" textAlign="Right">
              <ng-template #template let-fila>
                <strong [class.vacio]="fila.sugerencia === 0">{{
                  cantidad(fila.sugerencia)
                }}</strong>
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="sugerencia" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="pedir"
              headerText="Pedir"
              width="170"
              textAlign="Right"
              [visible]="puedeCrear()"
              [showInColumnChooser]="puedeCrear()"
              [allowFiltering]="false"
              [allowSorting]="false"
            >
              <ng-template #template let-fila>
                @if (fila.reparto && fila.reparto.length > 1) {
                  <div class="reparto">
                    @for (r of fila.reparto; track r.idAlmacen) {
                      <label class="sede">
                        <span [matTooltip]="nombreAlmacen(r.idAlmacen)">{{
                          nombreAlmacen(r.idAlmacen)
                        }}</span>
                        <input
                          class="celda pedir"
                          inputmode="decimal"
                          [placeholder]="sugerido(r.sugerencia)"
                          [value]="cantidadElegida(fila.id, r.idAlmacen)"
                          [class.con-valor]="!!cantidadElegida(fila.id, r.idAlmacen)"
                          [disabled]="creando()"
                          (keydown)="navegar($event)"
                          (click)="$event.stopPropagation()"
                          (change)="cambiarCantidad(fila, r.idAlmacen, $event)"
                          [attr.aria-label]="
                            'Cantidad a pedir de ' + fila.ref + ' para ' + nombreAlmacen(r.idAlmacen)
                          "
                        />
                      </label>
                    }
                  </div>
                } @else {
                  <input
                    class="celda pedir"
                    inputmode="decimal"
                    [placeholder]="sugerido(fila.sugerencia)"
                    [value]="cantidadElegida(fila.id, fila.idAlmacen)"
                    [class.con-valor]="!!cantidadElegida(fila.id, fila.idAlmacen)"
                    [disabled]="creando()"
                    (keydown)="navegar($event)"
                    (click)="$event.stopPropagation()"
                    (change)="cambiarCantidad(fila, fila.idAlmacen, $event)"
                    [attr.aria-label]="'Cantidad a pedir de ' + fila.ref"
                  />
                }
              </ng-template>
            </e-column>
            <e-column
              field="negociado"
              headerText="Precio negociado"
              width="140"
              textAlign="Right"
              [visible]="puedeCrear()"
              [showInColumnChooser]="puedeCrear()"
              [allowFiltering]="false"
              [allowSorting]="false"
            >
              <ng-template #template let-fila>
                <input
                  class="celda negociado"
                  inputmode="decimal"
                  placeholder="—"
                  [value]="negociados().get(fila.id) ?? ''"
                  [class.con-valor]="negociados().has(fila.id)"
                  [disabled]="creando()"
                  [matTooltip]="
                    negociadoConIva()
                      ? 'Precio unitario acordado, con IVA'
                      : 'Precio unitario acordado, sin IVA'
                  "
                  (keydown)="navegar($event)"
                  (click)="$event.stopPropagation()"
                  (change)="cambiarNegociado(fila, $event)"
                  [attr.aria-label]="'Precio negociado de ' + fila.ref"
                />
              </ng-template>
            </e-column>
            <e-column
              field="clave"
              [isPrimaryKey]="true"
              [visible]="false"
              [showInColumnChooser]="false"
            />
            <e-column field="tendencia" headerText="Tendencia" width="120" textAlign="Center">
              <ng-template #template let-fila>
                <span class="tendencia" [attr.data-tendencia]="fila.tendencia">
                  <mat-icon>{{
                    fila.tendencia === 'alza'
                      ? 'trending_up'
                      : fila.tendencia === 'baja'
                        ? 'trending_down'
                        : 'trending_flat'
                  }}</mat-icon>
                  {{ nombreTendencia(fila.tendencia) }}
                </span>
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna
                  campo="tendencia"
                  tipo="lista"
                  [filtros]="c.filtros"
                  [opciones]="opcionesTendencia"
                />
              </ng-template>
            </e-column>
            <e-column field="formula" headerText="Fórmula" width="110" [visible]="false">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="formula" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="ultimaVenta"
              headerText="Última venta"
              width="150"
              type="date"
              [format]="{ type: 'date', format: 'dd/MM/yyyy' }"
              textAlign="Right"
              [visible]="false"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="ultimaVenta" tipo="fecha" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="diasSinVenta"
              headerText="Días sin venta"
              width="120"
              textAlign="Right"
              [visible]="false"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="diasSinVenta" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="ultimoPrecio"
              headerText="Último precio proveedor"
              width="150"
              textAlign="Right"
              [visible]="false"
            >
              <ng-template #template let-fila>
                <span class="moneda">{{ moneda(fila.ultimoPrecio) }}</span>
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="ultimoPrecio" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="ultimoProveedor"
              headerText="Último proveedor"
              width="180"
              [visible]="false"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="ultimoProveedor" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      }
    </div>

    @if (ficha(); as f) {
      <erp-panel-lateral
        [titulo]="titulo()"
        subtitulo="Producto"
        [urlVentana]="'/v/productos/' + f"
        (cerrar)="cerrar()"
      >
        <erp-ficha-producto-pestanas [id]="f" (cambiado)="c.cargar()" />
      </erp-panel-lateral>
    }
    @if (ordenesCreadasAbiertas()) {
      <erp-panel-lateral
        titulo="Órdenes creadas"
        subtitulo="Compras sugeridas"
        (cerrar)="ordenesCreadasAbiertas.set(false)"
      >
        <erp-ordenes-creadas-sugeridas />
      </erp-panel-lateral>
    }
    @if (historialAbierto()) {
      <erp-panel-lateral
        titulo="Historial de análisis"
        subtitulo="Compras sugeridas"
        (cerrar)="historialAbierto.set(false)"
      >
        <erp-historial-compras-sugeridas />
      </erp-panel-lateral>
    }
    @if (formulasAbiertas()) {
      <erp-panel-lateral
        titulo="Fórmulas de pedido"
        subtitulo="Por proveedor"
        (cerrar)="formulasAbiertas.set(false)"
      >
        <erp-formulas-compras-sugeridas
          [puedeEditar]="op()?.puedeConfigurar ?? false"
          (cambiado)="c.cargar()"
        />
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
      min-height: 26rem;
    }
    .cabecera {
      display: flex;
      align-items: center;
      gap: 1rem;
    }
    h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.5rem;
    }
    h1 mat-icon {
      color: var(--mat-sys-primary);
    }
    .total {
      color: var(--mat-sys-on-surface-variant);
    }
    .espacio {
      flex: 1;
    }
    .fuente,
    .fijo {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .filtros {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem;
    }
    .filtros .corto {
      width: 9rem;
    }
    .filtros .fecha {
      width: 10.5rem;
    }
    .filtros .largo {
      width: 16rem;
    }
    .hijo {
      padding-left: 2rem;
    }
    .error,
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
    }
    .error {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .aviso {
      background: color-mix(in srgb, #9a5b00 14%, transparent);
      color: #7a4a00;
    }
    .contenedor-grilla {
      flex: 1;
      min-height: 0;
      transition: opacity 0.15s;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
    .contenedor-grilla ::ng-deep .e-row {
      cursor: pointer;
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
    .negativo {
      color: var(--mat-sys-error);
    }
    .urgencia {
      padding: 0.1rem 0.6rem;
      font-size: 0.8rem;
      white-space: nowrap;
      background: var(--mat-sys-surface-variant);
      color: var(--mat-sys-on-surface-variant);
    }
    .urgencia[data-urgencia='quiebre'] {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .urgencia[data-urgencia='critico'] {
      background: color-mix(in srgb, #c2410c 16%, transparent);
      color: #9a3412;
    }
    .urgencia[data-urgencia='alerta'] {
      background: color-mix(in srgb, #9a5b00 14%, transparent);
      color: #7a4a00;
    }
    .urgencia[data-urgencia='ok'] {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .tendencia {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
    }
    .tendencia mat-icon {
      font-size: 1.1rem;
      width: 1.1rem;
      height: 1.1rem;
    }
    .tendencia[data-tendencia='alza'] {
      color: var(--erp-exito);
    }
    .tendencia[data-tendencia='baja'] {
      color: var(--mat-sys-error);
    }
    .pedido {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem;
      padding: 0.5rem 0.75rem;
      background: var(--mat-sys-surface-container);
    }
    .pedido .resumen {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      margin-right: auto;
    }
    .pedido .proveedor {
      width: 22rem;
    }
    .resultado {
      padding: 0.5rem 0.75rem;
      border: 1px solid var(--mat-sys-outline-variant);
    }
    .resultado .titulo-resultado {
      display: flex;
      align-items: center;
    }
    .resultado ul {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .resultado li {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem;
      padding: 0.2rem 0;
    }
    .resultado .ok {
      color: var(--erp-exito);
    }
    .resultado .advertencia {
      color: #7a4a00;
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
    .celda.con-valor {
      font-weight: 600;
      border-color: var(--mat-sys-primary);
    }
    .reparto {
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
    }
    .sede {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 4.5rem;
      align-items: center;
      gap: 0.3rem;
      font-size: 0.8rem;
    }
    .sede span {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      text-align: left;
    }
  `,
})
export class ComprasSugeridas implements OnInit {
  private readonly api = inject(ComprasSugeridasApi);
  private readonly sesion = inject(SesionService);
  private readonly ruta = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly ordenesApi = inject(OrdenesCompraApi);
  private readonly dialogo = inject(MatDialog);
  private readonly avisoAnalisis = inject(MatSnackBar);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);

  protected readonly opcionesUrgencia = opciones(URGENCIAS_COMPRA);
  protected readonly opcionesTendencia = opciones(TENDENCIAS_COMPRA);
  protected readonly cantidad = cantidad;
  protected readonly puedeExportar = computed(() =>
    this.sesion.tiene('fournisseur.commande.export'),
  );
  private readonly veProductos = computed(() => this.sesion.tiene('produit.lire'));
  protected readonly puedeCrear = computed(() => this.sesion.tiene('fournisseur.commande.creer'));

  // Pedido: lo elegido se conserva entre páginas y filtros.
  /** Cantidad por producto y almacén (clave `idProducto-idAlmacen`). */
  private readonly pedido = signal<ReadonlyMap<string, LineaElegida>>(new Map());
  /** Precio negociado por producto (para todos sus almacenes). */
  protected readonly negociados = signal<ReadonlyMap<number, string>>(new Map());
  protected readonly elegidos = computed(() => [...this.pedido().values()]);
  protected readonly almacenesElegidos = computed(
    () => new Set(this.elegidos().map((l) => l.idAlmacen)).size,
  );
  protected readonly distintos = computed(() => proveedoresDistintos(this.elegidos()));
  /** Proveedor elegido; si no, el que comparten todos los productos elegidos. */
  private readonly proveedorElegido = signal<{ id: number; nombre: string } | null>(null);
  protected readonly proveedorOrden = computed(
    () => this.proveedorElegido() ?? proveedorComun(this.elegidos()),
  );
  /** Texto escrito en el buscador de proveedor (null: no se está buscando). */
  protected readonly textoProveedor = signal<string | null>(null);
  protected readonly proveedores = signal<ProveedorCompra[]>([]);
  private esperaProveedor: ReturnType<typeof setTimeout> | undefined;
  protected readonly creando = signal(false);
  protected readonly errorPedido = signal<string | null>(null);
  protected readonly resultado = signal<ResultadoOrdenSugerida[] | null>(null);
  protected readonly negociadoConIva = computed(() => !!this.op()?.negociadoConIva);

  protected readonly op = signal<OpcionesComprasSugeridas | null>(null);
  protected readonly errorOpciones = signal<string | null>(null);
  protected readonly almacenRequerido = signal(false);

  // Filtros del cálculo.
  protected readonly periodo = signal<PeriodoCompras>('week');
  protected readonly fechaInicio = signal<string | null>(null);
  protected readonly fechaFin = signal<string | null>(null);
  protected readonly almacenes = signal<number[]>([]);
  protected readonly categoriasProducto = signal<number[]>([]);
  protected readonly categoriasProveedor = signal<number[]>([]);
  protected readonly soloPendientes = signal(false);
  /** Rango aplicado (solo cuando están las dos fechas). */
  private readonly rango = signal<{ inicio: string; fin: string } | null>(null);

  private parametros(): ParametrosComprasSugeridas {
    const r = this.rango();
    return {
      periodo: this.periodo(),
      fechaInicio: r?.inicio ?? null,
      fechaFin: r?.fin ?? null,
      almacenes: this.almacenes(),
      categoriasProducto: this.categoriasProducto(),
      categoriasProveedor: this.categoriasProveedor(),
      soloPendientes: this.soloPendientes(),
    };
  }

  protected readonly c = new CargadorGrilla<FilaCompraSugerida, Fila>(
    async (q) => {
      const r = await this.api.consultar(q, this.parametros());
      this.almacenRequerido.set(r.almacenRequerido);
      return r;
    },
    aFila,
    ORDENABLES_COMPRA_SUGERIDA,
  );

  /** Producto abierto en el panel (de ?ficha=). */
  protected readonly ficha = toSignal(
    this.ruta.queryParamMap.pipe(
      map((p) => {
        const n = Number(p.get('ficha'));
        return Number.isInteger(n) && n > 0 ? n : null;
      }),
    ),
    { initialValue: null },
  );
  protected readonly titulo = computed(() => {
    const id = this.ficha();
    const fila = this.c.datos().result.find((f) => f.id === id);
    return fila ? `${fila.ref} · ${fila.producto ?? ''}` : 'Producto';
  });

  constructor() {
    inject(Syncfusion).preparar();
    let primera = true;
    effect(() => {
      this.c.filtros.filtros();
      if (primera) {
        primera = false;
        return;
      }
      untracked(() => this.c.volverAPrimeraPagina(this.grilla()));
    });
  }

  async ngOnInit(): Promise<void> {
    try {
      this.op.set(await this.api.opciones());
    } catch (e) {
      this.errorOpciones.set(mensajeDeError(e));
      return;
    }
    void this.c.cargar();
  }

  protected aplicar(): void {
    this.c.volverAPrimeraPagina(this.grilla());
  }

  /** Panel de fórmulas de pedido por proveedor. */
  protected readonly formulasAbiertas = signal(false);
  /** Excel por proveedor con los parámetros actuales de la grilla. */
  protected excelPorProveedor(): void {
    this.dialogo.open(ExcelComprasSugeridas, {
      data: this.parametros(),
      width: '34rem',
      maxWidth: '95vw',
    });
  }

  /** Panel de las órdenes creadas desde la grilla (pestaña "Historial de órdenes" de integros). */
  protected readonly ordenesCreadasAbiertas = signal(false);
  /** Panel del historial de análisis. */
  protected readonly historialAbierto = signal(false);
  protected readonly guardandoAnalisis = signal(false);
  private readonly historial = viewChild(HistorialComprasSugeridas);

  /** "Guardar análisis": recalcula en el servidor con los filtros actuales y lo deja en el historial. */
  protected async guardarAnalisis(): Promise<void> {
    const notas = await firstValueFrom(
      this.dialogo
        .open<NotasAnalisis, void, string>(NotasAnalisis, { width: '32rem', maxWidth: '95vw' })
        .afterClosed(),
    );
    if (notas === undefined) return;
    this.guardandoAnalisis.set(true);
    try {
      const r = await this.api.guardarAnalisis(notas, this.c.consultaActual(), this.parametros());
      this.avisoAnalisis.open(`Análisis guardado en el historial (${r.total} productos).`, 'Cerrar', {
        duration: 5000,
      });
      this.historial()?.recargar();
    } catch (e) {
      this.c.error.set(mensajeDeError(e));
    } finally {
      this.guardandoAnalisis.set(false);
    }
  }

  /**
   * Configuración de la grilla para todos: la fuente del precio de compra recalcula la grilla; si
   * cambia el IVA del negociado se borran los precios ya escritos (como integros).
   */
  protected async configurar(): Promise<void> {
    const o = this.op();
    if (!o) return;
    const cambios = await firstValueFrom(
      this.dialogo
        .open<
          ConfiguracionComprasSugeridas,
          Pick<OpcionesComprasSugeridas, 'fuentes' | 'negociadoConIva'> & { fuente: string },
          Partial<ConfiguracionGrilla>
        >(ConfiguracionComprasSugeridas, {
          data: { fuentes: o.fuentes, negociadoConIva: o.negociadoConIva, fuente: o.fuente.codigo },
          width: '40rem',
          maxWidth: '95vw',
        })
        .afterClosed(),
    );
    if (!cambios || Object.keys(cambios).length === 0) return;
    try {
      await this.api.guardarConfiguracion(cambios);
      if (cambios.negociadoConIva !== undefined) this.negociados.set(new Map());
      this.op.set(await this.api.opciones());
      void this.c.cargar();
    } catch (e) {
      this.errorOpciones.set(mensajeDeError(e));
    }
  }

  /** El rango se aplica con las dos fechas, o se quita cuando las dos están vacías. */
  protected aplicarFechas(): void {
    const i = this.fechaInicio();
    const f = this.fechaFin();
    if (i && f) {
      if (f < i) return;
      this.rango.set({ inicio: i, fin: f });
      this.aplicar();
    } else if (!i && !f && this.rango()) {
      this.rango.set(null);
      this.aplicar();
    }
  }

  protected quitarFechas(): void {
    this.fechaInicio.set(null);
    this.fechaFin.set(null);
    this.aplicarFechas();
  }

  protected nombreUrgencia(u: Fila['urgencia']): string {
    return URGENCIAS_COMPRA[u] ?? u;
  }

  protected nombreTendencia(t: Fila['tendencia']): string {
    return TENDENCIAS_COMPRA[t] ?? t;
  }

  protected moneda(n: number): string {
    return n.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  /** "base − descuento % = neto (+ IVA) + impuestos especiales". */
  protected detallePrecio(f: Fila): string {
    const partes: string[] = [];
    const base = Number(f.precioBase);
    const descuento = Number(f.descuento);
    partes.push(
      descuento > 0
        ? `${this.moneda(base)} − ${cantidad(descuento)} % = ${this.moneda(Number(f.precioCompra))}`
        : `Neto sin IVA ${this.moneda(Number(f.precioCompra))}`,
    );
    if (this.op()?.fuente.conIva) partes.push(`+ IVA ${cantidad(f.iva)} %`);
    if (Number(f.especiales) > 0) {
      partes.push(`+ impuestos especiales ${this.moneda(Number(f.especiales))}`);
    }
    return partes.join(' ');
  }

  /** Doble clic: el producto en una pestaña independiente. */
  protected readonly urlFila = (f: Fila): string | null =>
    this.veProductos() ? '/v/productos/' + f.id : null;

  protected seleccionar(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    if (!f || !this.veProductos()) return;
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: f.id } });
  }

  protected cerrar(): void {
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: null } });
  }

  /** Nombre de un almacén del reparto ("Sede / Almacén"). */
  protected nombreAlmacen(id: number): string {
    for (const s of this.op()?.almacenes.opciones ?? []) {
      if (s.id === id) return s.nombre;
      const h = s.hijos.find((x) => x.id === id);
      if (h) return `${s.nombre} / ${h.nombre}`;
    }
    return `Almacén ${id}`;
  }

  protected sugerido(n: number | string): string {
    return cantidadInicial(Number(n)) || '0';
  }

  protected cantidadElegida(idProducto: number, idAlmacen: number): string {
    return this.pedido().get(claveLinea(idProducto, idAlmacen))?.cantidad ?? '';
  }

  protected cambiarCantidad(f: Fila, idAlmacen: number, e: Event): void {
    const entrada = e.target as HTMLInputElement;
    const valor = entrada.value.trim();
    if (valor !== '' && !decimalValido(valor)) {
      this.errorPedido.set(`${f.ref}: la cantidad debe ser un número mayor o igual a cero.`);
      entrada.value = this.cantidadElegida(f.id, idAlmacen);
      return;
    }
    this.errorPedido.set(null);
    const clave = claveLinea(f.id, idAlmacen);
    const pedido = new Map(this.pedido());
    if (valor === '' || !decimalValido(valor, { positivo: true })) {
      pedido.delete(clave);
      entrada.value = '';
    } else {
      pedido.set(clave, this.linea(f, idAlmacen, valor));
    }
    // La celda no se vuelve a pintar sola: se marca aquí.
    entrada.classList.toggle('con-valor', pedido.has(clave));
    this.pedido.set(pedido);
  }

  protected cambiarNegociado(f: Fila, e: Event): void {
    const entrada = e.target as HTMLInputElement;
    const valor = entrada.value.trim();
    if (valor !== '' && !decimalValido(valor, { positivo: true })) {
      this.errorPedido.set(`${f.ref}: el precio negociado debe ser un número mayor que cero.`);
      entrada.value = this.negociados().get(f.id) ?? '';
      return;
    }
    this.errorPedido.set(null);
    const negociados = new Map(this.negociados());
    if (valor === '') negociados.delete(f.id);
    else negociados.set(f.id, valor);
    entrada.classList.toggle('con-valor', valor !== '');
    this.negociados.set(negociados);
  }

  private linea(f: Fila, idAlmacen: number, cantidad: string): LineaElegida {
    return {
      idProducto: f.id,
      idAlmacen,
      ref: f.ref,
      producto: f.producto,
      idProveedor: f.idProveedor,
      proveedor: f.proveedor,
      cantidad,
    };
  }

  /**
   * Flechas y Enter en «Pedir» y «Precio negociado» (ver navegacion-celdas.ts): guardan lo escrito
   * (0 o vacío retira el producto de la orden) y pasan a la casilla de arriba, abajo o al lado.
   * Si lo escrito no es válido se queda en la casilla con el aviso.
   */
  protected navegar(e: KeyboardEvent): void {
    // La grilla de Syncfusion usa el teclado para moverse entre sus celdas (flechas, Enter, Tab,
    // Inicio/Fin…) y se llevaría el foco: dentro de la casilla las teclas son solo de la casilla.
    e.stopPropagation();
    if (!esTeclaDeNavegacion(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
    const actual = e.target as HTMLInputElement;
    const raiz = this.grilla()?.element;
    const destino = raiz ? celdaDestino(actual, e, raiz) : null;
    if (!destino && e.key !== 'Enter') return;
    e.preventDefault();
    actual.dispatchEvent(new Event('change'));
    if (this.errorPedido() || !destino) return;
    destino.focus();
    destino.select();
  }

  /** «Pedir» = sugerencia en los productos de la página que aún no tienen cantidad. */
  protected pedirSugeridoPagina(): void {
    const pedido = new Map(this.pedido());
    for (const f of this.c.datos().result) {
      const partes =
        f.reparto && f.reparto.length > 1
          ? f.reparto.map((r) => ({ idAlmacen: r.idAlmacen, sugerencia: Number(r.sugerencia) }))
          : [{ idAlmacen: f.idAlmacen, sugerencia: f.sugerencia }];
      for (const p of partes) {
        const clave = claveLinea(f.id, p.idAlmacen);
        const cantidad = cantidadInicial(p.sugerencia);
        if (cantidad && !pedido.has(clave)) pedido.set(clave, this.linea(f, p.idAlmacen, cantidad));
      }
    }
    this.pedido.set(pedido);
    this.repintarPagina();
  }

  protected vaciar(): void {
    this.pedido.set(new Map());
    this.negociados.set(new Map());
    this.proveedorElegido.set(null);
    this.errorPedido.set(null);
    this.repintarPagina();
  }

  /** Vuelve a pintar las filas de la página (los campos toman lo elegido). */
  private repintarPagina(): void {
    const g = this.grilla();
    if (!g) return;
    for (const f of this.c.datos().result) g.setRowData(f.clave, f);
  }

  protected readonly nombreProveedor = (p: ProveedorCompra | string | null): string =>
    typeof p === 'string' ? p : (p?.nombre ?? '');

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
      this.proveedores.set(await this.ordenesApi.proveedores(texto));
    } catch (e) {
      this.errorPedido.set(mensajeDeError(e));
    }
  }

  protected elegirProveedor(e: MatAutocompleteSelectedEvent): void {
    const p = e.option.value as ProveedorCompra;
    this.proveedorElegido.set({ id: p.id, nombre: p.nombre });
    this.textoProveedor.set(null);
  }

  /** Al salir sin elegir de la lista vuelve a mostrar el proveedor que tenía. */
  protected salirProveedor(): void {
    // Con espera: el clic en una opción llega después del blur.
    setTimeout(() => this.textoProveedor.set(null), 200);
  }

  protected async crearOrdenes(): Promise<void> {
    const p = this.proveedorOrden();
    if (!p || this.creando()) return;
    const entrada = ordenesDelPedido(p.id, this.periodo(), this.elegidos(), this.negociados());
    const n = entrada.ordenes.length;
    if (n === 0) return;
    const ok = await confirmar(this.dialogo, {
      titulo: n === 1 ? 'Crear la orden de compra' : `Crear ${n} órdenes de compra`,
      mensaje:
        `Para ${p.nombre}` +
        (n > 1 ? ', una orden por almacén' : '') +
        '. Quedan en borrador para revisarlas antes de validarlas.',
      aceptar: 'Crear',
      cancelar: 'Seguir eligiendo',
    });
    if (!ok) return;
    this.creando.set(true);
    this.errorPedido.set(null);
    try {
      const r = await this.api.crearOrdenes(entrada);
      // Lo de cada orden creada sale del pedido (la respuesta va en el orden de lo enviado).
      const creados = new Set(
        entrada.ordenes.flatMap((o, i) => (r.ordenes[i]?.id ? [o.idAlmacen ?? 0] : [])),
      );
      this.pedido.set(new Map([...this.pedido()].filter(([, l]) => !creados.has(l.idAlmacen))));
      if (this.pedido().size === 0) {
        this.negociados.set(new Map());
        this.proveedorElegido.set(null);
      }
      this.resultado.set(r.ordenes);
      this.repintarPagina();
    } catch (e) {
      this.errorPedido.set(mensajeDeError(e));
    } finally {
      this.creando.set(false);
    }
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'compras-sugeridas', (f) => ({
      ...aFila(f),
      precioCompra: Number(f.precioMostrado),
      urgencia: URGENCIAS_COMPRA[f.urgencia],
      tendencia: TENDENCIAS_COMPRA[f.tendencia],
    }));
  }
}
