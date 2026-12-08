import { ChangeDetectionStrategy, Component, inject, viewChild } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import {
  FilterService,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  ResizeService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { formatoPesos } from '../terceros/formato-tercero';
import { ESTADOS_ORDEN_COMPRA } from './compras-api';
import {
  aFilaOrdenCreada,
  ComprasSugeridasApi,
  type FilaOrdenCreada as FilaOrden,
  ORDENABLES_ORDENES_CREADAS,
  type OrdenSugeridaHistorial,
  PERIODOS_ORDENES,
} from './compras-sugeridas-api';

const opciones = (m: Record<string, string>): OpcionFiltro[] =>
  Object.entries(m).map(([valor, texto]) => ({ valor, texto }));

/**
 * Historial de órdenes creadas desde Compras sugeridas (pestaña "Historial de órdenes" de
 * integros): cada orden con el proveedor, el almacén, el período del cálculo y cuántos productos
 * llevó, y su referencia, estado y total actuales (las eliminadas no salen). Grilla del servidor
 * con filtros, orden, vista y exportar (clave `compras-sugeridas-ordenes`). Clic o Enter abre la
 * orden en otra pestaña.
 */
@Component({
  selector: 'erp-ordenes-creadas-sugeridas',
  imports: [BarraGrilla, ClicFila, FiltroColumnaComponente, GridModule, MatIconModule, VistaGrilla],
  providers: [PageService, SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (c.error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <p class="pista">
      Las órdenes que se crearon desde la grilla de Compras sugeridas. Clic o Enter abre la orden
      en otra pestaña.
    </p>
    <ejs-grid
      erpVistaGrilla="compras-sugeridas-ordenes"
      #vista="vistaGrilla"
      [dataSource]="c.datos()"
      locale="es"
      [allowPaging]="true"
      [pageSettings]="{ pageSize: 50, pageSizes: [25, 50, 100, 500] }"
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
      (clicFila)="abrir($event)"
    >
      <ng-template #toolbarTemplate>
        <erp-barra-grilla
          [vista]="vista"
          [filtrosActivos]="c.filtros.filtros().size"
          [exportable]="true"
          [ocupado]="c.exportando()"
          (excel)="exportar('excel')"
          (csv)="exportar('csv')"
          (recargar)="c.cargar()"
          (quitarFiltros)="c.filtros.limpiar()"
        />
      </ng-template>
      <e-columns>
        <e-column field="fecha" headerText="Creada" width="160">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="c.filtros" />
          </ng-template>
        </e-column>
        <e-column field="ref" headerText="Orden" width="140">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="ref" tipo="texto" [filtros]="c.filtros" />
          </ng-template>
        </e-column>
        <e-column field="proveedor" headerText="Proveedor" width="220">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="proveedor" tipo="texto" [filtros]="c.filtros" />
          </ng-template>
        </e-column>
        <e-column field="almacen" headerText="Almacén" width="160">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="almacen" tipo="texto" [filtros]="c.filtros" />
          </ng-template>
        </e-column>
        <e-column field="periodoTexto" headerText="Período" width="110">
          <ng-template #filterTemplate>
            <erp-filtro-columna
              campo="periodo"
              tipo="lista"
              [filtros]="c.filtros"
              [opciones]="periodosFiltro"
            />
          </ng-template>
        </e-column>
        <e-column field="productos" headerText="Productos" width="110" textAlign="Right">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="productos" tipo="numero" [filtros]="c.filtros" />
          </ng-template>
        </e-column>
        <e-column field="totalN" headerText="Total" width="140" textAlign="Right">
          <ng-template #template let-f>{{ pesos(f.total) }}</ng-template>
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="total" tipo="numero" [filtros]="c.filtros" />
          </ng-template>
        </e-column>
        <e-column field="estadoTexto" headerText="Estado" width="170">
          <ng-template #filterTemplate>
            <erp-filtro-columna
              campo="estado"
              tipo="lista"
              [filtros]="c.filtros"
              [opciones]="estadosFiltro"
            />
          </ng-template>
        </e-column>
        <e-column field="facturadaTexto" headerText="Facturada" width="110">
          <ng-template #filterTemplate>
            <erp-filtro-columna
              campo="facturada"
              tipo="lista"
              [filtros]="c.filtros"
              [opciones]="siNoFiltro"
            />
          </ng-template>
        </e-column>
        <e-column field="usuario" headerText="Usuario" width="130">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="usuario" tipo="texto" [filtros]="c.filtros" />
          </ng-template>
        </e-column>
      </e-columns>
    </ejs-grid>
  `,
  styles: `
    :host {
      display: block;
    }
    .pista {
      margin: 0 0 0.5rem;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .error {
      color: var(--mat-sys-error);
      display: flex;
      align-items: center;
      gap: 0.4rem;
    }
  `,
})
export class OrdenesCreadasSugeridas {
  private readonly api = inject(ComprasSugeridasApi);
  private readonly vista = viewChild(VistaGrilla);

  protected readonly pesos = formatoPesos;
  protected readonly periodosFiltro = opciones(PERIODOS_ORDENES);
  protected readonly estadosFiltro = opciones(ESTADOS_ORDEN_COMPRA);
  protected readonly siNoFiltro: OpcionFiltro[] = [
    { valor: '1', texto: 'Sí' },
    { valor: '0', texto: 'No' },
  ];

  protected readonly c = new CargadorGrilla<OrdenSugeridaHistorial, FilaOrden>(
    (q) => this.api.ordenesCreadas(q),
    aFilaOrdenCreada,
    ORDENABLES_ORDENES_CREADAS,
  );

  constructor() {
    void this.c.cargar();
  }

  protected readonly urlFila = (f: FilaOrden): string | null => `/v/ordenes-compra/${f.idOrden}`;

  protected abrir(e: RecordClickEventArgs): void {
    const f = e.rowData as FilaOrden | undefined;
    if (f) window.open(this.urlFila(f) ?? '', '_blank', 'noopener');
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'ordenes-compras-sugeridas', (o) => {
      const f = aFilaOrdenCreada(o);
      return {
      fecha: f.fecha,
      ref: f.ref,
      proveedor: f.proveedor,
      almacen: f.almacen,
      periodoTexto: f.periodoTexto,
      productos: f.productos,
      totalN: f.totalN,
      estadoTexto: f.estadoTexto,
      facturadaTexto: f.facturadaTexto,
      usuario: f.usuario,
      };
    });
  }
}
