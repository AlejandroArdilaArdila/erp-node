import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  type OnInit,
  untracked,
  viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { aFecha, CargadorGrilla } from '../../../nucleo/grilla/cargador-grilla';
import { ClicFila } from '../../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import { type LiquidacionPerfil, NominaPerfilApi, ORDENABLES_LIQUIDACIONES } from './perfil-api';

interface Fila {
  rowid: number;
  ref: string | null;
  fecha: Date | null;
  periodo_inicio: Date | null;
  periodo_fin: Date | null;
  fecha_liquidacion: Date | null;
  total_devengado: number | null;
}

const aFila = (l: LiquidacionPerfil): Fila => ({
  rowid: l.rowid,
  ref: l.ref,
  fecha: aFecha(l.fecha),
  periodo_inicio: aFecha(l.periodo_inicio),
  periodo_fin: aFecha(l.periodo_fin),
  fecha_liquidacion: aFecha(l.fecha_liquidacion),
  total_devengado: l.total_devengado === null ? null : Number(l.total_devengado),
});

/**
 * Liquidaciones de nómina del empleado (sub-pestaña "Listado de Liquidaciones" del perfil). Solo
 * consulta: el detalle y la colilla siguen en Dolibarr hasta la etapa N2.
 */
@Component({
  selector: 'erp-liquidaciones-perfil',
  imports: [BarraGrilla, ClicFila, FiltroColumnaComponente, GridModule, MatIconModule, VistaGrilla],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (c.error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="contenedor-grilla" [class.cargando]="c.cargando()">
      <ejs-grid
        #grilla
        erpVistaGrilla="nomina-liquidaciones-empleado"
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
        [urlFila]="sinVentana"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="c.filtros.filtros().size"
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
          <e-column field="fecha" headerText="Fecha" width="130" type="date" format="dd/MM/yyyy">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="periodo_inicio" headerText="Desde" width="130" type="date" format="dd/MM/yyyy">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="periodo_inicio" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="periodo_fin" headerText="Hasta" width="130" type="date" format="dd/MM/yyyy">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="periodo_fin" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="fecha_liquidacion" headerText="Liquidada" width="130" type="date" format="dd/MM/yyyy" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fecha_liquidacion" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="total_devengado" headerText="Total devengado" width="170" textAlign="Right" format="N2" type="number">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="total_devengado" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>
  `,
  styles: ESTILOS_GRILLA,
})
export class LiquidacionesPerfil implements OnInit {
  private readonly api = inject(NominaPerfilApi);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);

  readonly idUsuario = input.required<number>();

  protected readonly c = new CargadorGrilla<LiquidacionPerfil, Fila>(
    (q) => this.api.liquidaciones(this.idUsuario(), q),
    aFila,
    ORDENABLES_LIQUIDACIONES,
  );
  protected readonly sinVentana = (): string | null => null;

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
    void this.c.cargar({ skip: 0, take: 50, sorted: [{ name: 'periodo_fin', direction: 'descending' }] });
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'nomina-liquidaciones', (l) => ({
      ...aFila(l),
    }));
  }
}
