import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  type OnInit,
  output,
  untracked,
  viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { aFecha, CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { ESTILOS_GRILLA } from './estilos-grilla';
import { type BodegaFila, ORDENABLES_BODEGA, StockApi } from './stock-api';

type Fila = Omit<BodegaFila, 'unidades' | 'valorCosto' | 'valorVenta' | 'creada'> & {
  unidades: number;
  valorCosto: number;
  valorVenta: number;
  creada: Date | null;
};

export const ESTADOS_BODEGA: Record<number, string> = {
  0: 'Cerrada',
  1: 'Abierta',
  2: 'Solo movimientos internos',
};

/** Bodegas con sus existencias y su valor (reemplaza product/stock/list.php y listAlmacenes). */
@Component({
  selector: 'erp-grilla-bodegas',
  imports: [GridModule, ClicFila, MatIconModule, BarraGrilla, FiltroColumnaComponente, VistaGrilla],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (c.error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="contenedor-grilla" [class.cargando]="c.cargando()">
      <ejs-grid
        #grilla
        erpVistaGrilla="stock-bodegas"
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
          <e-column field="id" headerText="ID" width="80" textAlign="Right" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="id" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="ref" headerText="Bodega" width="200">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ref" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="descripcion" headerText="Descripción" width="220">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="descripcion" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="lugar" headerText="Lugar" width="160" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="lugar" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="ciudad" headerText="Ciudad" width="150" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ciudad" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="padre" headerText="Bodega padre" width="170">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="padre" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="productos"
            headerText="Productos con existencias"
            width="190"
            textAlign="Right"
            format="N0"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="productos" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="unidades"
            headerText="Unidades"
            width="130"
            textAlign="Right"
            format="N2"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="unidades" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="valorCosto"
            headerText="Valor al costo"
            width="170"
            textAlign="Right"
            format="N2"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="valorCosto" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="valorVenta"
            headerText="Valor de venta"
            width="170"
            textAlign="Right"
            format="N2"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="valorVenta" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="estado" headerText="Estado" width="150" textAlign="Center">
            <ng-template #template let-fila>
              <span class="estado" [class.activo]="fila.estado === 1">{{
                estados[fila.estado]
              }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="estado"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="opcionesEstado"
              />
            </ng-template>
          </e-column>
          <e-column
            field="creada"
            headerText="Creada"
            type="date"
            [format]="{ type: 'date', format: 'dd/MM/yyyy' }"
            width="150"
            textAlign="Right"
            [visible]="false"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="creada" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>
  `,
  styles: ESTILOS_GRILLA,
})
export class GrillaBodegas implements OnInit {
  private readonly api = inject(StockApi);
  private readonly sesion = inject(SesionService);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);
  /** Clic en una bodega: su ficha. */
  readonly bodega = output<{ id: number; ref: string }>();

  protected readonly estados = ESTADOS_BODEGA;
  protected readonly opcionesEstado = [1, 2, 0].map((v) => ({
    valor: String(v),
    texto: ESTADOS_BODEGA[v] ?? '',
  }));
  protected readonly puedeExportar = computed(() => this.sesion.tiene('stock.lire'));
  protected readonly c = new CargadorGrilla<BodegaFila, Fila>(
    (q) => this.api.bodegas(q),
    (f) => ({
      ...f,
      unidades: Number(f.unidades),
      valorCosto: Number(f.valorCosto),
      valorVenta: Number(f.valorVenta),
      creada: aFecha(f.creada),
    }),
    ORDENABLES_BODEGA,
  );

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

  ngOnInit(): void {
    void this.c.cargar();
  }

  /** Se guardó una bodega: la grilla vuelve a pedir la página. */
  recargar(): void {
    void this.c.cargar();
  }

  /** Doble clic: el elemento en una pestaña independiente. */
  protected readonly urlFila = (f: Fila): string | null => '/v/bodegas/' + f.id;

  protected seleccionar(e: RecordClickEventArgs): void {
    const fila = e.rowData as Fila | undefined;
    if (fila) this.bodega.emit({ id: fila.id, ref: fila.ref });
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'bodegas', (f) => ({
      ...f,
      unidades: Number(f.unidades),
      valorCosto: Number(f.valorCosto),
      valorVenta: Number(f.valorVenta),
      estado: ESTADOS_BODEGA[f.estado] ?? f.estado,
      creada: aFecha(f.creada),
    }));
  }
}
