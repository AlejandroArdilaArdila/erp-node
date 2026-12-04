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
import { MatButtonModule } from '@angular/material/button';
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
import { map } from 'rxjs';
import { Atajo } from '../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { aFecha, CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { FichaProductoPestanas } from '../productos/ficha-producto-pestanas';
import {
  ComprasSugeridasApi,
  type FilaCompraSugerida,
  type OpcionesComprasSugeridas,
  ORDENABLES_COMPRA_SUGERIDA,
  type ParametrosComprasSugeridas,
  type PeriodoCompras,
  TENDENCIAS_COMPRA,
  URGENCIAS_COMPRA,
} from './compras-sugeridas-api';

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
 * Crear órdenes desde aquí, las fórmulas por proveedor, el historial y los informes por proveedor
 * siguen en integros.
 */
@Component({
  selector: 'erp-compras-sugeridas',
  imports: [
    GridModule,
    Atajo,
    ClicFila,
    FormsModule,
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
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>tips_and_updates</mat-icon> Compras sugeridas</h1>
      <span class="total">{{ c.datos().count }} productos</span>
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
            <e-column field="ref" headerText="Ref." width="130">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="ref" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="producto" headerText="Producto" width="260">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="producto" tipo="texto" [filtros]="c.filtros" />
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
  `,
})
export class ComprasSugeridas implements OnInit {
  private readonly api = inject(ComprasSugeridasApi);
  private readonly sesion = inject(SesionService);
  private readonly ruta = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);

  protected readonly opcionesUrgencia = opciones(URGENCIAS_COMPRA);
  protected readonly opcionesTendencia = opciones(TENDENCIAS_COMPRA);
  protected readonly cantidad = cantidad;
  protected readonly puedeExportar = computed(() =>
    this.sesion.tiene('fournisseur.commande.export'),
  );
  private readonly veProductos = computed(() => this.sesion.tiene('produit.lire'));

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

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'compras-sugeridas', (f) => ({
      ...aFila(f),
      precioCompra: Number(f.precioMostrado),
      urgencia: URGENCIAS_COMPRA[f.urgencia],
      tendencia: TENDENCIAS_COMPRA[f.tendencia],
    }));
  }
}
