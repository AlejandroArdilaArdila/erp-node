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
import { ORDENABLES_TRASLADO, StockApi, type TrasladoFila } from './stock-api';

type Fila = Omit<TrasladoFila, 'fecha' | 'unidades'> & { fecha: Date | null; unidades: number };

/** Historial de traslados internos (reemplaza trasladoInternoHistorial.php de integros). */
@Component({
  selector: 'erp-grilla-traslados',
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
        erpVistaGrilla="stock-traslados"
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
          <e-column field="ref" headerText="Ref." width="150">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ref" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="fecha"
            headerText="Fecha"
            type="date"
            [format]="{ type: 'date', format: 'dd/MM/yyyy hh:mm a' }"
            width="175"
            textAlign="Right"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="origen" headerText="Origen" width="180">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="origen" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="destino" headerText="Destino" width="180">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="destino" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="productos"
            headerText="Productos"
            width="120"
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
            width="120"
            textAlign="Right"
            format="N2"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="unidades" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="nota" headerText="Nota" width="240">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="nota" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="usuario" headerText="Usuario" width="140">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="usuario" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="estado" headerText="Estado" width="130" textAlign="Center">
            <ng-template #template let-fila>
              <span
                class="estado"
                [class.activo]="fila.estado === 'realizado'"
                [class.peligro]="fila.estado === 'anulado'"
                >{{ fila.estado === 'anulado' ? 'Anulado' : 'Realizado' }}</span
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
export class GrillaTraslados implements OnInit {
  private readonly api = inject(StockApi);
  private readonly sesion = inject(SesionService);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);
  readonly traslado = output<{ id: number; ref: string }>();

  protected readonly opcionesEstado = [
    { valor: 'realizado', texto: 'Realizado' },
    { valor: 'anulado', texto: 'Anulado' },
  ];
  protected readonly puedeExportar = computed(() => this.sesion.tiene('stock.lire'));
  protected readonly c = new CargadorGrilla<TrasladoFila, Fila>(
    (q) => this.api.traslados(q),
    (f) => ({ ...f, fecha: aFecha(f.fecha), unidades: Number(f.unidades) }),
    ORDENABLES_TRASLADO,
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

  /** Se hizo un traslado: la grilla vuelve a pedir la página. */
  recargar(): void {
    void this.c.cargar();
  }

  /** Doble clic: el elemento en una pestaña independiente. */
  protected readonly urlFila = (f: Fila): string | null => '/v/traslados/' + f.id;

  protected seleccionar(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    if (f) this.traslado.emit({ id: f.id, ref: f.ref });
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'traslados', (f) => ({
      ...f,
      fecha: aFecha(f.fecha),
      unidades: Number(f.unidades),
      estado: f.estado === 'anulado' ? 'Anulado' : 'Realizado',
    }));
  }
}
