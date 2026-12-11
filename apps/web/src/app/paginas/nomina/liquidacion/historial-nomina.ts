import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  type OnInit,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTabsModule } from '@angular/material/tabs';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { aFecha, CargadorGrilla } from '../../../nucleo/grilla/cargador-grilla';
import { ClicFila } from '../../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../../nucleo/panel-lateral';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import { type AccionUsuario, type CambiosHistorial, type HistorialLiquidacion, NominaLiquidacionApi, ORDENABLES_CAMBIOS, ORDENABLES_HISTORIAL, ORDENABLES_LOG } from './liquidacion-api';
import { partirCambios } from './cambios-historial';

/** Tipos de acción del historial (TIPO_ACCION_BADGE de nomina_list.js). */
const ACCIONES: Record<string, string> = {
  crear: 'Creación',
  editar: 'Edición',
  eliminar: 'Eliminación',
  validar: 'Validación',
  pago: 'Pago',
  pantalla: 'Sin guardar',
  recargar: 'Recargó',
  excluir: 'Quitó empleado',
  incluir: 'Agregó empleado',
  plantilla_bajar: 'Bajó plantilla',
  correo: 'Envió desprendible',
  revertir: 'Revirtió contabilización',
  separar: 'Separó por centro de costo',
};

const fechaHora = (t: string | null) => aFecha(t);
const ESTADO_INICIAL = { skip: 0, take: 50, sorted: [{ name: 'tms', direction: 'descending' }] };

/** Grilla común de este archivo: filtros que vuelven a la primera página. */
function alFiltrar<F, G>(c: CargadorGrilla<F, G>, grilla: () => GridComponent | undefined): void {
  let primera = true;
  effect(() => {
    c.filtros.filtros();
    if (primera) {
      primera = false;
      return;
    }
    untracked(() => c.volverAPrimeraPagina(grilla()));
  });
}

/** Cambios campo a campo de una fila del historial (historial-campos). */
@Component({
  selector: 'erp-cambios-historial',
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
        erpVistaGrilla="nomina-historial-cambios"
        #vista="vistaGrilla"
        [dataSource]="c.datos()"
        locale="es"
        height="100%"
        [allowPaging]="true"
        [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 200, 500] }"
        [allowSorting]="true"
        [allowMultiSorting]="false"
        [allowFiltering]="true"
        [allowTextWrap]="true"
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
        <ng-template #emptyRecordTemplate>
          <span class="vacio">Sin cambios campo a campo registrados.</span>
        </ng-template>
        <e-columns>
          <e-column field="tms" headerText="Fecha" width="150" type="date" format="dd/MM/yyyy HH:mm">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="tms" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="fullname" headerText="Usuario" width="150">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fullname" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="empleado" headerText="Empleado" width="170">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="empleado" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="cambios" headerText="Qué cambió" width="420">
            <ng-template #template let-f>
              <ul class="cambios">
                @for (k of partir(f.cambios); track $index) {
                  <li>
                    <span class="campo">{{ k.campo }}</span>
                    <span class="antes">{{ k.antes || '(vacío)' }}</span> →
                    <strong>{{ k.despues || '(vacío)' }}</strong>
                  </li>
                }
              </ul>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="cambios" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>
  `,
  styles:
    ESTILOS_GRILLA +
    `
    .cambios {
      margin: 0;
      padding-left: 1rem;
      white-space: normal;
      overflow-wrap: anywhere;
    }
    .campo {
      font-weight: 600;
      margin-right: 0.4rem;
    }
    .antes {
      color: var(--mat-sys-on-surface-variant);
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class CambiosHistorialNomina implements OnInit {
  private readonly api = inject(NominaLiquidacionApi);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);

  readonly fila = input.required<HistorialLiquidacion>();
  protected readonly partir = partirCambios;
  protected readonly sinVentana = (): string | null => null;

  protected readonly c = new CargadorGrilla<
    CambiosHistorial,
    Omit<CambiosHistorial, 'tms'> & { tms: Date | null }
  >(
    (q) =>
      this.api.cambiosHistorial(
        { fk_historial: this.fila().rowid, fk_liquidacion: this.fila().fk_liquidacion ?? 0 },
        q,
      ),
    (f) => ({ ...f, tms: fechaHora(f.tms) }),
    ORDENABLES_CAMBIOS,
  );

  constructor() {
    inject(Syncfusion).preparar();
    alFiltrar(this.c, () => this.grilla());
  }

  ngOnInit(): void {
    void this.c.cargar(ESTADO_INICIAL);
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'nomina-historial-cambios', (f) => ({
      fecha: f.tms,
      usuario: f.fullname,
      empleado: f.empleado,
      cambios: f.cambios,
    }));
  }
}

type FilaHistorial = Omit<HistorialLiquidacion, 'tms'> & {
  tms: Date | null;
  accion: string;
  periodo: string;
  original: HistorialLiquidacion;
};

const dia = (t: string | null) => (t ? t.slice(0, 10) : '');

/**
 * Historial de nómina (reemplaza el historial de liquidaciones de liquidador_list.php y el log de
 * acciones de logs_list.php): quién creó, editó, validó o eliminó cada liquidación (clic: los
 * cambios campo a campo) y las acciones de los usuarios sobre la nómina de los empleados.
 */
@Component({
  selector: 'erp-historial-nomina',
  imports: [
    BarraGrilla,
    CambiosHistorialNomina,
    ClicFila,
    FiltroColumnaComponente,
    GridModule,
    MatIconModule,
    MatTabsModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mat-tab-group animationDuration="0ms" mat-stretch-tabs="false">
      <mat-tab label="Liquidaciones">
        @if (h.error(); as e) {
          <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
        }
        <div class="contenedor-grilla" [class.cargando]="h.cargando()">
          <ejs-grid
            #grillaH
            erpVistaGrilla="nomina-historial"
            #vistaH="vistaGrilla"
            [dataSource]="h.datos()"
            locale="es"
            height="100%"
            [allowPaging]="true"
            [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 200, 500] }"
            [allowSorting]="true"
            [allowMultiSorting]="false"
            [allowFiltering]="true"
            [allowTextWrap]="true"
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
            (dataStateChange)="h.cargar($event)"
            [urlFila]="sinVentana"
            (clicFila)="abrir($event)"
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vistaH"
                [filtrosActivos]="h.filtros.filtros().size"
                [ocupado]="h.exportando()"
                (excel)="exportarHistorial('excel')"
                (csv)="exportarHistorial('csv')"
                (recargar)="h.cargar()"
                (quitarFiltros)="h.filtros.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="tms" headerText="Fecha" width="150" type="date" format="dd/MM/yyyy HH:mm">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="tms" tipo="fecha" [filtros]="h.filtros" />
                </ng-template>
              </e-column>
              <e-column field="fullname" headerText="Usuario" width="160">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="fullname" tipo="texto" [filtros]="h.filtros" />
                </ng-template>
              </e-column>
              <e-column field="tipo_accion" headerText="Acción" width="140">
                <ng-template #template let-f>
                  <span
                    class="estado"
                    [class.activo]="f.tipo_accion === 'crear' || f.tipo_accion === 'validar'"
                    [class.peligro]="f.tipo_accion === 'eliminar' || f.tipo_accion === 'excluir'"
                    [class.alerta]="f.tipo_accion === 'editar'"
                    >{{ f.accion }}</span
                  >
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="tipo_accion" tipo="texto" [filtros]="h.filtros" />
                </ng-template>
              </e-column>
              <e-column field="referencia" headerText="Referencia" width="160">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="referencia" tipo="texto" [filtros]="h.filtros" />
                </ng-template>
              </e-column>
              <e-column
                field="periodo"
                headerText="Periodo"
                width="200"
                [allowSorting]="false"
                [allowFiltering]="false"
              />
              <e-column field="descripcion" headerText="Detalle" width="380">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="descripcion" tipo="texto" [filtros]="h.filtros" />
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
        </div>
      </mat-tab>
      <mat-tab label="Acciones de usuarios">
        <ng-template matTabContent>
          @if (l.error(); as e) {
            <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
          }
          <div class="contenedor-grilla" [class.cargando]="l.cargando()">
            <ejs-grid
              #grillaL
              erpVistaGrilla="nomina-acciones"
              #vistaL="vistaGrilla"
              [dataSource]="l.datos()"
              locale="es"
              height="100%"
              [allowPaging]="true"
              [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 200, 500] }"
              [allowSorting]="true"
              [allowMultiSorting]="false"
              [allowFiltering]="true"
              [allowTextWrap]="true"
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
              (dataStateChange)="l.cargar($event)"
              [urlFila]="sinVentana"
            >
              <ng-template #toolbarTemplate>
                <erp-barra-grilla
                  [vista]="vistaL"
                  [filtrosActivos]="l.filtros.filtros().size"
                  [ocupado]="l.exportando()"
                  (excel)="exportarAcciones('excel')"
                  (csv)="exportarAcciones('csv')"
                  (recargar)="l.cargar()"
                  (quitarFiltros)="l.filtros.limpiar()"
                />
              </ng-template>
              <e-columns>
                <e-column field="tms" headerText="Fecha" width="150" type="date" format="dd/MM/yyyy HH:mm">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="tms" tipo="fecha" [filtros]="l.filtros" />
                  </ng-template>
                </e-column>
                <e-column field="fullname" headerText="Usuario" width="170">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="fullname" tipo="texto" [filtros]="l.filtros" />
                  </ng-template>
                </e-column>
                <e-column field="empleado" headerText="Empleado" width="180">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="empleado" tipo="texto" [filtros]="l.filtros" />
                  </ng-template>
                </e-column>
                <e-column field="descripcion" headerText="Acción" width="480">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="descripcion" tipo="texto" [filtros]="l.filtros" />
                  </ng-template>
                </e-column>
              </e-columns>
            </ejs-grid>
          </div>
        </ng-template>
      </mat-tab>
    </mat-tab-group>
    @if (abierta(); as f) {
      <erp-panel-lateral
        [titulo]="(f.referencia || 'Liquidación') + ' · ' + accion(f.tipo_accion)"
        subtitulo="Cambios campo a campo"
        (cerrar)="abierta.set(null)"
      >
        @for (x of [f]; track x.rowid) {
          <erp-cambios-historial [fila]="x" />
        }
      </erp-panel-lateral>
    }
  `,
  styles:
    ESTILOS_GRILLA +
    `
    /* Las pestañas ocupan el alto disponible (no más): el desplazamiento lo lleva la grilla. */
    mat-tab-group {
      flex: 1;
      min-height: 0;
    }
    mat-tab-group ::ng-deep .mat-mdc-tab-body-wrapper {
      flex: 1;
      min-height: 0;
    }
    mat-tab-group ::ng-deep .mat-mdc-tab-body-content {
      box-sizing: border-box;
      height: 100%;
      overflow: hidden;
      padding-top: 0.75rem;
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }
  `,
})
export class HistorialNomina implements OnInit {
  private readonly api = inject(NominaLiquidacionApi);
  private readonly grillaH = viewChild<GridComponent>('grillaH');
  private readonly grillaL = viewChild<GridComponent>('grillaL');
  private readonly vistaH = viewChild<VistaGrilla>('vistaH');
  private readonly vistaL = viewChild<VistaGrilla>('vistaL');

  protected readonly abierta = signal<HistorialLiquidacion | null>(null);
  protected readonly sinVentana = (): string | null => null;
  protected readonly accion = (t: string | null) => (t ? (ACCIONES[t] ?? t) : '');

  protected readonly h = new CargadorGrilla<HistorialLiquidacion, FilaHistorial>(
    (q) => this.api.historial(q),
    (f) => ({
      ...f,
      tms: fechaHora(f.tms),
      accion: this.accion(f.tipo_accion),
      periodo:
        f.periodo_inicio || f.periodo_fin ? `${dia(f.periodo_inicio)} — ${dia(f.periodo_fin)}` : '',
      original: f,
    }),
    ORDENABLES_HISTORIAL,
  );
  protected readonly l = new CargadorGrilla<AccionUsuario, Omit<AccionUsuario, 'tms'> & { tms: Date | null }>(
    (q) => this.api.acciones(q),
    (f) => ({ ...f, tms: fechaHora(f.tms) }),
    ORDENABLES_LOG,
  );
  private primeraAcciones = true;

  constructor() {
    inject(Syncfusion).preparar();
    alFiltrar(this.h, () => this.grillaH());
    alFiltrar(this.l, () => this.grillaL());
    // La pestaña de acciones carga al abrirse (su grilla aparece entonces).
    effect(() => {
      if (this.grillaL() && this.primeraAcciones) {
        this.primeraAcciones = false;
        untracked(() => void this.l.cargar(ESTADO_INICIAL));
      }
    });
  }

  ngOnInit(): void {
    void this.h.cargar(ESTADO_INICIAL);
  }

  protected abrir(e: RecordClickEventArgs): void {
    const f = e.rowData as FilaHistorial | undefined;
    if (f) this.abierta.set(f.original);
  }

  protected exportarHistorial(formato: 'excel' | 'csv'): Promise<void> {
    return this.h.exportar(this.vistaH(), formato, 'nomina-historial', (f) => ({
      fecha: f.tms,
      usuario: f.fullname,
      accion: this.accion(f.tipo_accion),
      referencia: f.referencia,
      periodo_inicio: dia(f.periodo_inicio),
      periodo_fin: dia(f.periodo_fin),
      detalle: f.descripcion,
    }));
  }

  protected exportarAcciones(formato: 'excel' | 'csv'): Promise<void> {
    return this.l.exportar(this.vistaL(), formato, 'nomina-acciones', (f) => ({
      fecha: f.tms,
      usuario: f.fullname,
      empleado: f.empleado,
      accion: f.descripcion,
    }));
  }
}
