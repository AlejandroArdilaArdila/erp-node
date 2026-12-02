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
import { ORDENABLES_TOMA, StockApi, type TomaFila } from './stock-api';

type Fila = Omit<TomaFila, 'fecha' | 'totalToma' | 'costoTotal' | 'perdida'> & {
  fecha: Date | null;
  totalToma: number;
  costoTotal: number;
  perdida: number;
};
const aFila = (f: TomaFila): Fila => ({
  ...f,
  fecha: aFecha(f.fecha),
  totalToma: Number(f.totalToma),
  costoTotal: Number(f.costoTotal),
  perdida: Number(f.perdida),
});

/** Historial de tomas físicas cerradas (reemplaza tomaFisicaHistorial.php de integros). */
@Component({
  selector: 'erp-grilla-tomas',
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
        erpVistaGrilla="stock-tomas"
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
          <e-column field="ref" headerText="Ref." width="140">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ref" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="fecha"
            headerText="Fecha"
            type="date"
            [format]="{ type: 'date', format: 'dd/MM/yyyy hh:mm a' }"
            width="170"
            textAlign="Right"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="almacen" headerText="Almacén" width="170">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="almacen" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="numeroToma" headerText="Toma" width="90" textAlign="Center">
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="numeroToma"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="opcionesNumero"
              />
            </ng-template>
          </e-column>
          <e-column field="concepto" headerText="Concepto" width="150">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="concepto" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="categorias" headerText="Categorías" width="200" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="categorias" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="productos"
            headerText="Productos"
            width="110"
            textAlign="Right"
            format="N0"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="productos" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="totalToma"
            headerText="Total contado"
            width="130"
            textAlign="Right"
            format="N2"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="totalToma" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="costoTotal"
            headerText="Costo total"
            width="150"
            textAlign="Right"
            format="N2"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="costoTotal" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="perdida" headerText="Pérdida" width="150" textAlign="Right" format="N2">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="perdida" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="usuario" headerText="Cerrada por" width="130">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="usuario" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="estado" headerText="Estado" width="120" textAlign="Center">
            <ng-template #template let-fila>
              <span
                class="estado"
                [class.activo]="fila.estado === 'cerrado'"
                [class.peligro]="fila.estado === 'anulado'"
                >{{ fila.estado === 'anulado' ? 'Anulada' : 'Cerrada' }}</span
              >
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
        </e-columns>
      </ejs-grid>
    </div>
  `,
  styles: ESTILOS_GRILLA,
})
export class GrillaTomas implements OnInit {
  private readonly api = inject(StockApi);
  private readonly sesion = inject(SesionService);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);
  readonly toma = output<{ id: number; ref: string }>();

  protected readonly opcionesNumero = [
    { valor: '1', texto: 'Toma 1' },
    { valor: '2', texto: 'Toma 2' },
  ];
  protected readonly opcionesEstado = [
    { valor: 'cerrado', texto: 'Cerrada' },
    { valor: 'anulado', texto: 'Anulada' },
  ];
  protected readonly puedeExportar = computed(() =>
    this.sesion.tiene('integros.tomafisica.excel_export'),
  );
  protected readonly c = new CargadorGrilla<TomaFila, Fila>(
    (q) => this.api.tomas(q),
    aFila,
    ORDENABLES_TOMA,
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

  recargar(): void {
    void this.c.cargar();
  }

  /** Doble clic: el elemento en una pestaña independiente. */
  protected readonly urlFila = (f: Fila): string | null => '/v/tomas/' + f.id;

  protected seleccionar(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    if (f) this.toma.emit({ id: f.id, ref: f.ref });
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'tomas-fisicas', (f) => ({
      ...aFila(f),
      estado: f.estado === 'anulado' ? 'Anulada' : 'Cerrada',
    }));
  }
}
