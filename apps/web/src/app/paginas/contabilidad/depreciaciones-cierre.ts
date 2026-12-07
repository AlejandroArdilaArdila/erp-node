import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import {
  FilterService,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  type RowSelectEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import {
  type ActivoDepreciacion,
  type AnioDepreciacion,
  type CronogramaActivo,
  DepreciacionesApi,
  type EstadoDepreciacion,
  type PeriodoCronograma,
  type ResumenDepreciacion,
} from './cierre-fiscal-api';
import { pesosLibro } from './contabilidad-api';

type Vista = 'cuotas' | 'anios' | 'activos';

const ESTADOS: Record<EstadoDepreciacion, string> = {
  completo: 'Completo',
  parcial: 'Parcial',
  pendiente: 'Pendiente',
  omitido: 'Omitido',
};

type ActivoVista = Omit<ActivoDepreciacion, 'montoPendiente' | 'montoContabilizado'> & {
  montoPendiente: number;
  montoContabilizado: number;
  estadoTexto: string;
  original: ActivoDepreciacion;
};
type AnioVista = Omit<AnioDepreciacion, 'montoPendiente' | 'montoContabilizado'> & {
  montoPendiente: number;
  montoContabilizado: number;
  estadoTexto: string;
  original: AnioDepreciacion;
};
type CuotaVista = PeriodoCronograma & { estadoTexto: string; unidadesTexto: string };

const num = (v: string | null): number => (v === null ? 0 : Number(v));

/**
 * Pestaña Depreciaciones del cierre fiscal (cierreFiscal.js de integros, pestañas Depreciaciones e
 * Historial Dep.): cuotas por activo hasta el 31/12 del año, historial por año y por activo, y en
 * el panel lateral el cronograma del activo en el año, donde se contabiliza la primera cuota
 * pendiente (K), se revierte la última contabilizada (R) y, en los activos por producción, se
 * registran las unidades (U, Ctrl+S guarda). Los activos y sus cronogramas se crean en la pestaña Activos fijos.
 */
@Component({
  selector: 'erp-depreciaciones-cierre',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="barra">
      <mat-button-toggle-group
        [value]="vista()"
        (change)="cambiarVista($event.value)"
        aria-label="Vista"
      >
        <mat-button-toggle value="cuotas" erpAtajo="Q">Cuotas hasta el año</mat-button-toggle>
        <mat-button-toggle value="anios" erpAtajo="Y">Historial por año</mat-button-toggle>
        <mat-button-toggle value="activos" erpAtajo="V">Historial por activo</mat-button-toggle>
      </mat-button-toggle-group>
      @if (vista() !== 'anios') {
        <mat-form-field class="anio" subscriptSizing="dynamic">
          <mat-label>Año</mat-label>
          <input
            matInput
            type="number"
            min="2000"
            max="2100"
            erpAtajo="A"
            [ngModel]="anio()"
            (ngModelChange)="anio.set(+$event)"
            (keydown.enter)="cargar()"
          />
        </mat-form-field>
        <button mat-stroked-button erpAtajo="B" [disabled]="ocupado()" (click)="cargar()">
          <mat-icon>search</mat-icon> Buscar
        </button>
      }
    </div>

    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (aviso(); as a) {
      <div class="aviso" role="status"><mat-icon>check_circle</mat-icon> {{ a }}</div>
    }

    @if (vista() === 'anios') {
      @if (aniosVista().length === 0 && !ocupado() && filtrosA.filtros().size === 0) {
        <p class="tenue">No hay cronogramas de depreciación. Los activos fijos se crean en Contabilidad › Activos fijos.</p>
      } @else {
        <ejs-grid
          erpVistaGrilla="depreciaciones-anios"
          #vistaA="vistaGrilla"
          aria-label="Depreciación por año (Enter abre el año)"
          [dataSource]="aniosVista()"
          locale="es"
          [allowSorting]="true"
          [allowFiltering]="true"
          [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
          [allowResizing]="true"
          [allowReordering]="true"
          [showColumnChooser]="true"
          gridLines="Both"
          [enableHover]="true"
          [urlFila]="sinVentana"
          (clicFila)="abrirAnio($event)"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaA"
              [filtrosActivos]="filtrosA.filtros().size"
              [exportable]="true"
              [ocupado]="ocupado()"
              (excel)="exportarAnios(vistaA, 'excel')"
              (csv)="exportarAnios(vistaA, 'csv')"
              (recargar)="cargar()"
              (quitarFiltros)="filtrosA.limpiar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="anio" headerText="Año" width="90" [isPrimaryKey]="true">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="anio" tipo="numero" [filtros]="filtrosA" />
              </ng-template>
            </e-column>
            <e-column field="activos" headerText="Activos" width="100" textAlign="Right">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="activos" tipo="numero" [filtros]="filtrosA" />
              </ng-template>
            </e-column>
            <e-column field="periodos" headerText="Períodos" width="100" textAlign="Right">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="periodos" tipo="numero" [filtros]="filtrosA" />
              </ng-template>
            </e-column>
            <e-column field="contabilizados" headerText="Contabilizados" width="130" textAlign="Right">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="contabilizados" tipo="numero" [filtros]="filtrosA" />
              </ng-template>
            </e-column>
            <e-column field="pendientes" headerText="Omitidos / pend." width="140" textAlign="Right">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="pendientes" tipo="numero" [filtros]="filtrosA" />
              </ng-template>
            </e-column>
            <e-column field="montoContabilizado" headerText="Monto contabilizado" width="170" textAlign="Right">
              <ng-template #template let-a>{{ pesos(a.original.montoContabilizado) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="montoContabilizado" tipo="numero" [filtros]="filtrosA" />
              </ng-template>
            </e-column>
            <e-column field="montoPendiente" headerText="Omitido / pendiente" width="170" textAlign="Right">
              <ng-template #template let-a>
                <span [class.omitido]="a.anioYaPaso && a.pendientes > 0">{{
                  pesos(a.original.montoPendiente)
                }}</span>
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="montoPendiente" tipo="numero" [filtros]="filtrosA" />
              </ng-template>
            </e-column>
            <e-column field="estadoTexto" headerText="Estado" width="120">
              <ng-template #template let-a>
                <span class="chip" [class]="'chip ' + a.estado">{{ a.estadoTexto }}</span>
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="estadoTexto" tipo="lista" [filtros]="filtrosA" [opciones]="opcionesEstado" />
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      }
    } @else {
      @if (resumen(); as r) {
        <div class="resumen">
          <div><span>Activos</span><b>{{ r.activos }}</b></div>
          <div><span>Total</span><b class="num">{{ pesos(r.total) }}</b></div>
          <div><span>Contabilizado</span><b class="num">{{ pesos(r.contabilizado) }}</b></div>
          <div [class.alerta]="anioYaPaso() && vista() === 'activos'">
            <span>{{
              vista() === 'activos' && anioYaPaso() ? 'Omitido (sin contabilizar)' : 'Por contabilizar'
            }}</span>
            <b class="num">{{ pesos(r.pendiente) }}</b>
          </div>
        </div>
      }
      @if (activosVista().length === 0 && !ocupado() && filtrosV.filtros().size === 0) {
        <p class="tenue">
          {{
            vista() === 'cuotas'
              ? 'No hay cuotas de depreciación hasta el ' + anio() + '.'
              : 'No hay cuotas de depreciación en ' + anio() + '.'
          }}
          Los activos fijos y sus cronogramas se crean en Contabilidad › Activos fijos.
        </p>
      } @else {
        <!-- Una grilla (y una vista guardada) por modo: el @for la rehace al cambiar. -->
        @for (clave of [claveActivos()]; track clave) {
        <ejs-grid
          [erpVistaGrilla]="clave"
          #vistaV="vistaGrilla"
          aria-label="Activos (Enter abre el cronograma)"
          [dataSource]="activosVista()"
          locale="es"
          [allowPaging]="activosVista().length > 100"
          [pageSettings]="{ pageSize: 100, pageSizes: [50, 100, 200, 500] }"
          [allowSorting]="true"
          [allowFiltering]="true"
          [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
          [allowResizing]="true"
          [allowReordering]="true"
          [showColumnChooser]="true"
          gridLines="Both"
          [enableHover]="true"
          [urlFila]="sinVentana"
          (clicFila)="abrirActivo($event)"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaV"
              [filtrosActivos]="filtrosV.filtros().size"
              [exportable]="true"
              [ocupado]="ocupado()"
              (excel)="exportarActivos(vistaV, 'excel')"
              (csv)="exportarActivos(vistaV, 'csv')"
              (recargar)="cargar()"
              (quitarFiltros)="filtrosV.limpiar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="id" [isPrimaryKey]="true" [visible]="false" [showInColumnChooser]="false" />
            <e-column field="ref" headerText="Ref." width="130">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="ref" tipo="texto" [filtros]="filtrosV" />
              </ng-template>
            </e-column>
            <e-column field="label" headerText="Descripción" width="250">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="label" tipo="texto" [filtros]="filtrosV" />
              </ng-template>
            </e-column>
            <e-column field="metodoTexto" headerText="Método" width="150">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="metodoTexto" tipo="lista" [filtros]="filtrosV" [opciones]="opcionesMetodo" />
              </ng-template>
            </e-column>
            <e-column field="periodos" headerText="Períodos" width="100" textAlign="Right">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="periodos" tipo="numero" [filtros]="filtrosV" />
              </ng-template>
            </e-column>
            <e-column field="contabilizados" headerText="Contabilizados" width="130" textAlign="Right">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="contabilizados" tipo="numero" [filtros]="filtrosV" />
              </ng-template>
            </e-column>
            <e-column field="pendientes" headerText="Pendientes" width="120" textAlign="Right">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="pendientes" tipo="numero" [filtros]="filtrosV" />
              </ng-template>
            </e-column>
            <e-column field="montoContabilizado" headerText="Contabilizado" width="160" textAlign="Right">
              <ng-template #template let-a>{{ pesos(a.original.montoContabilizado) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="montoContabilizado" tipo="numero" [filtros]="filtrosV" />
              </ng-template>
            </e-column>
            <e-column field="montoPendiente" headerText="Pendiente" width="160" textAlign="Right">
              <ng-template #template let-a>{{ pesos(a.original.montoPendiente) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="montoPendiente" tipo="numero" [filtros]="filtrosV" />
              </ng-template>
            </e-column>
            <e-column field="estadoTexto" headerText="Estado" width="120">
              <ng-template #template let-a>
                <span class="chip" [class]="'chip ' + a.estado">{{ a.estadoTexto }}</span>
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="estadoTexto" tipo="lista" [filtros]="filtrosV" [opciones]="opcionesEstado" />
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
        }
      }
    }

    @if (crono(); as c) {
      <erp-panel-lateral
        [titulo]="c.activo.ref + ' · ' + c.activo.label"
        [subtitulo]="'Cronograma ' + anioPanel() + ' · ' + c.activo.metodoTexto"
        (cerrar)="cerrarPanel()"
      >
        @if (errorPanel(); as e) {
          <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
        }
        @if (porProduccion()) {
          <p class="tenue">
            Por producción · unidad: <b>{{ c.activo.unidadProduccion || 'uds.' }}</b>
            @if (c.activo.capacidad !== null) {
              · capacidad total: <b>{{ c.activo.capacidad }}</b>
            }
          </p>
        }
        @if (c.periodos.length === 0) {
          <p class="tenue">El activo no tiene cuotas que terminen en {{ anioPanel() }}.</p>
        } @else {
          <ejs-grid
            erpVistaGrilla="depreciaciones-cronograma"
            #vistaC="vistaGrilla"
            aria-label="Cuotas del año"
            [dataSource]="cuotasVista()"
            locale="es"
            [allowSorting]="true"
            [allowFiltering]="true"
            [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
            [allowResizing]="true"
            [allowReordering]="true"
            [showColumnChooser]="true"
            gridLines="Both"
            [enableHover]="true"
            (rowSelected)="alSeleccionarCuota($event)"
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vistaC"
                [filtrosActivos]="filtrosC.filtros().size"
                [exportable]="true"
                [ocupado]="ocupado()"
                (excel)="exportarCuotas(vistaC, 'excel')"
                (csv)="exportarCuotas(vistaC, 'csv')"
                (recargar)="recargarCronograma()"
                (quitarFiltros)="filtrosC.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="id" [isPrimaryKey]="true" [visible]="false" [showInColumnChooser]="false" />
              <e-column field="periodo" headerText="Per." width="65" textAlign="Right">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="periodo" tipo="numero" [filtros]="filtrosC" />
                </ng-template>
              </e-column>
              <e-column field="fechaFin" headerText="Fecha fin" width="105">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="fechaFin" tipo="fecha" [filtros]="filtrosC" />
                </ng-template>
              </e-column>
              @if (porProduccion()) {
                <e-column field="unidadesTexto" headerText="Unidades" width="100" textAlign="Right">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="unidadesTexto" tipo="texto" [filtros]="filtrosC" />
                  </ng-template>
                </e-column>
              }
              <e-column field="valorLibrosInicio" headerText="V. libros inicio" width="125" textAlign="Right">
                <ng-template #template let-p>{{ monto(p.valorLibrosInicio) }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="valorLibrosInicio" tipo="texto" [filtros]="filtrosC" />
                </ng-template>
              </e-column>
              <e-column field="depreciacionPeriodo" headerText="Dep. período" width="125" textAlign="Right">
                <ng-template #template let-p>{{ monto(p.depreciacionPeriodo) }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="depreciacionPeriodo" tipo="texto" [filtros]="filtrosC" />
                </ng-template>
              </e-column>
              <e-column field="depreciacionAcumulada" headerText="Dep. acumulada" width="125" textAlign="Right">
                <ng-template #template let-p>{{ monto(p.depreciacionAcumulada) }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="depreciacionAcumulada" tipo="texto" [filtros]="filtrosC" />
                </ng-template>
              </e-column>
              <e-column field="valorLibrosFin" headerText="V. libros fin" width="125" textAlign="Right">
                <ng-template #template let-p>{{ monto(p.valorLibrosFin) }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="valorLibrosFin" tipo="texto" [filtros]="filtrosC" />
                </ng-template>
              </e-column>
              <e-column field="estadoTexto" headerText="Estado" width="120">
                <ng-template #template let-p>
                  <span class="chip" [class]="p.estado === 1 ? 'chip completo' : 'chip pendiente'">{{
                    p.estadoTexto
                  }}</span>
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="estadoTexto" tipo="lista" [filtros]="filtrosC" [opciones]="opcionesCuota" />
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>

          @if (puedeEscribir()) {
            <div class="acciones">
              @if (contabilizable(); as p) {
                <button mat-flat-button erpAtajo="K" [disabled]="ocupado()" (click)="contabilizar(p)">
                  <mat-icon>done</mat-icon> Contabilizar período {{ p.periodo }} ({{ pesos(p.depreciacionPeriodo ?? '0') }})
                </button>
              }
              @if (revertible(); as p) {
                <button mat-stroked-button class="peligro" erpAtajo="R" [disabled]="ocupado()" (click)="revertir(p)">
                  <mat-icon>undo</mat-icon> Revertir período {{ p.periodo }}
                </button>
              }
              @for (o of otrosAnios(); track o.anio) {
                <button mat-stroked-button [disabled]="ocupado()" (click)="verAnioPanel(o.anio)">
                  <mat-icon>event</mat-icon> {{ o.texto }}
                </button>
              }
              @if (!contabilizable() && !revertible() && !cuotaUnidades() && otrosAnios().length === 0) {
                <span class="tenue">No hay cuotas para contabilizar ni revertir.</span>
              }
            </div>
            @if (cuotaUnidades(); as p) {
              <form class="unidades" (ngSubmit)="guardarUnidades(p)" (keydown.control.s)="atajoGuardar($event, p)">
                <h3>Unidades del período {{ p.periodo }} ({{ p.fechaFin }})</h3>
                <mat-form-field subscriptSizing="dynamic">
                  <mat-label>Unidades ({{ c.activo.unidadProduccion || 'uds.' }})</mat-label>
                  <input
                    matInput
                    name="unidades"
                    inputmode="decimal"
                    erpAtajo="U"
                    [(ngModel)]="unidades"
                  />
                </mat-form-field>
                <mat-form-field class="desc" subscriptSizing="dynamic">
                  <mat-label>Descripción</mat-label>
                  <input matInput name="descripcion" erpAtajo="D" maxlength="5000" [(ngModel)]="descripcion" />
                </mat-form-field>
                <button mat-flat-button type="submit" erpAtajo="S" [disabled]="ocupado()">
                  <mat-icon>save</mat-icon> Guardar unidades
                </button>
              </form>
            }
          }
        }
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
      padding-top: 1rem;
    }
    .barra,
    .acciones,
    .unidades {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem;
    }
    .acciones {
      margin-top: 0.75rem;
    }
    .unidades {
      margin-top: 1rem;
    }
    .unidades h3 {
      width: 100%;
      margin: 0;
      font-size: 0.95rem;
    }
    .anio {
      width: 7rem;
    }
    .desc {
      flex: 1;
      min-width: 14rem;
    }
    .error,
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      white-space: pre-line;
    }
    .error {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .aviso {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .resumen {
      display: flex;
      flex-wrap: wrap;
      gap: 1.5rem;
    }
    .resumen div {
      display: flex;
      flex-direction: column;
    }
    .resumen span {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .resumen .alerta b,
    .omitido {
      color: var(--mat-sys-error);
    }
    .num {
      text-align: right;
      white-space: nowrap;
    }
    .chip {
      padding: 0.15rem 0.6rem;
      font-size: 0.8rem;
      font-weight: 600;
      background: var(--mat-sys-surface-container-high);
    }
    .chip.completo {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .chip.omitido {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .chip.parcial {
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    .tenue {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class DepreciacionesCierre implements OnInit {
  private readonly api = inject(DepreciacionesApi);
  private readonly dialogo = inject(MatDialog);
  private readonly sesion = inject(SesionService);

  protected readonly puedeEscribir = computed(() =>
    this.sesion.tiene('integros.cierreFiscal.write'),
  );
  protected readonly vista = signal<Vista>('cuotas');
  protected readonly anio = signal(new Date().getFullYear());
  protected readonly error = signal<string | null>(null);
  protected readonly aviso = signal<string | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly ocupado = signal(false);

  private readonly activos = signal<ActivoDepreciacion[]>([]);
  protected readonly resumen = signal<ResumenDepreciacion | null>(null);
  protected readonly anioYaPaso = signal(false);
  private readonly listaAnios = signal<AnioDepreciacion[]>([]);

  protected readonly crono = signal<CronogramaActivo | null>(null);
  protected readonly anioPanel = signal(0);
  private readonly selCuota = signal<number | null>(null);
  protected unidades = '';
  protected descripcion = '';

  protected readonly filtrosV = new FiltrosGrilla();
  protected readonly filtrosA = new FiltrosGrilla();
  protected readonly filtrosC = new FiltrosGrilla();
  protected readonly opcionesEstado: OpcionFiltro[] = Object.values(ESTADOS).map((t) => ({
    valor: t,
    texto: t,
  }));
  protected readonly opcionesMetodo: OpcionFiltro[] = [
    'Línea recta',
    'Suma dígitos',
    'Saldo decreciente',
    'Por producción',
  ].map((t) => ({ valor: t, texto: t }));
  protected readonly opcionesCuota: OpcionFiltro[] = ['Pendiente', 'Contabilizado'].map((t) => ({
    valor: t,
    texto: t,
  }));
  protected readonly sinVentana = (): string | null => null;
  protected readonly claveActivos = computed(() =>
    this.vista() === 'cuotas' ? 'depreciaciones-cuotas' : 'depreciaciones-historial',
  );

  protected readonly activosVista = computed<ActivoVista[]>(() =>
    this.activos()
      .map((a) => ({
        ...a,
        montoPendiente: num(a.montoPendiente),
        montoContabilizado: num(a.montoContabilizado),
        estadoTexto: ESTADOS[a.estado],
        original: a,
      }))
      .filter((a) => this.filtrosV.cumple(a as unknown as Record<string, unknown>)),
  );
  protected readonly aniosVista = computed<AnioVista[]>(() =>
    this.listaAnios()
      .map((a) => ({
        ...a,
        montoPendiente: num(a.montoPendiente),
        montoContabilizado: num(a.montoContabilizado),
        estadoTexto: ESTADOS[a.estado],
        original: a,
      }))
      .filter((a) => this.filtrosA.cumple(a as unknown as Record<string, unknown>)),
  );
  protected readonly cuotasVista = computed<CuotaVista[]>(() =>
    (this.crono()?.periodos ?? [])
      .map((p) => ({
        ...p,
        estadoTexto: p.estado === 1 ? 'Contabilizado' : 'Pendiente',
        unidadesTexto: p.unidades ?? '',
      }))
      .filter((p) => this.filtrosC.cumple(p as unknown as Record<string, unknown>)),
  );
  protected readonly porProduccion = computed(
    () => this.crono()?.activo.metodo === 'por_produccion',
  );
  protected readonly contabilizable = computed(
    () => this.crono()?.periodos.find((p) => p.puedeContabilizar) ?? null,
  );
  protected readonly revertible = computed(
    () => this.crono()?.periodos.find((p) => p.puedeRevertir) ?? null,
  );
  /** Si la cuota que sigue o la última contabilizada caen en otro año: ir a ese año. */
  protected readonly otrosAnios = computed(() => {
    const c = this.crono();
    if (!c) return [];
    const r: Array<{ anio: number; texto: string }> = [];
    const anio = this.anioPanel();
    const s = c.siguiente;
    if (s && Number(s.fechaFin.slice(0, 4)) !== anio) {
      r.push({
        anio: Number(s.fechaFin.slice(0, 4)),
        texto: `La cuota que sigue es el período ${s.periodo} (${s.fechaFin}): ver ${s.fechaFin.slice(0, 4)}`,
      });
    }
    const n = c.sinUnidades;
    if (n && Number(n.fechaFin.slice(0, 4)) !== anio) {
      r.push({
        anio: Number(n.fechaFin.slice(0, 4)),
        texto: `Faltan las unidades del período ${n.periodo} (${n.fechaFin}): ver ${n.fechaFin.slice(0, 4)}`,
      });
    }
    const u = c.ultima;
    if (!s && u && Number(u.fechaFin.slice(0, 4)) !== anio) {
      r.push({
        anio: Number(u.fechaFin.slice(0, 4)),
        texto: `Última contabilizada: período ${u.periodo} (${u.fechaFin}): ver ${u.fechaFin.slice(0, 4)}`,
      });
    }
    return r.filter((x, i) => r.findIndex((y) => y.anio === x.anio) === i);
  });
  /** La cuota elegida si admite unidades; si no, la primera sin unidades que las pide. */
  protected readonly cuotaUnidades = computed(() => {
    const ps = this.crono()?.periodos ?? [];
    const sel = ps.find((p) => p.id === this.selCuota() && p.pideUnidades);
    return sel ?? ps.find((p) => p.pideUnidades && p.unidades === null) ?? null;
  });

  protected readonly pesos = pesosLibro;
  protected monto(v: string | null): string {
    return v === null ? '—' : pesosLibro(v);
  }

  ngOnInit(): Promise<void> {
    return this.cargar();
  }

  private async hacer(fn: () => Promise<void>, enPanel = false): Promise<void> {
    this.ocupado.set(true);
    (enPanel ? this.errorPanel : this.error).set(null);
    this.aviso.set(null);
    try {
      await fn();
    } catch (e) {
      (enPanel ? this.errorPanel : this.error).set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected cambiarVista(v: Vista): void {
    this.vista.set(v);
    void this.cargar();
  }

  protected cargar(): Promise<void> {
    return this.hacer(async () => {
      const v = this.vista();
      if (v === 'anios') {
        this.listaAnios.set(await this.api.anios());
        return;
      }
      if (v === 'cuotas') {
        const r = await this.api.vistaPrevia(this.anio());
        this.activos.set(r.activos);
        this.resumen.set(r.resumen);
        this.anioYaPaso.set(false);
      } else {
        const r = await this.api.historial(this.anio());
        this.activos.set(r.activos);
        this.resumen.set(r.resumen);
        this.anioYaPaso.set(r.anioYaPaso);
      }
    });
  }

  protected abrirAnio(e: RecordClickEventArgs): void {
    const a = e.rowData as AnioVista | undefined;
    if (!a) return;
    this.anio.set(a.anio);
    this.vista.set('activos');
    void this.cargar();
  }

  protected abrirActivo(e: RecordClickEventArgs): Promise<void> {
    const a = e.rowData as ActivoVista | undefined;
    if (!a) return Promise.resolve();
    this.anioPanel.set(this.anio());
    this.errorPanel.set(null);
    return this.hacer(async () => {
      this.filtrosC.limpiar();
      this.selCuota.set(null);
      this.unidades = '';
      this.descripcion = '';
      this.crono.set(await this.api.cronograma(a.id, this.anio()));
    });
  }

  protected cerrarPanel(): void {
    this.crono.set(null);
    this.errorPanel.set(null);
  }

  protected recargarCronograma(): Promise<void> {
    const c = this.crono();
    if (!c) return Promise.resolve();
    return this.hacer(async () => {
      this.crono.set(await this.api.cronograma(c.activo.id, this.anioPanel()));
    }, true);
  }

  protected verAnioPanel(anio: number): Promise<void> {
    this.anioPanel.set(anio);
    this.selCuota.set(null);
    return this.recargarCronograma();
  }

  protected alSeleccionarCuota(e: RowSelectEventArgs): void {
    const d = e.data as CuotaVista | CuotaVista[] | undefined;
    const p = Array.isArray(d) ? d[0] : d;
    if (!p) return;
    this.selCuota.set(p.id);
    if (p.pideUnidades) this.unidades = p.unidades ?? '';
  }

  /** Tras escribir: cronograma del panel y la lista de atrás al día. */
  private async refrescar(mensaje: string): Promise<void> {
    const c = this.crono();
    if (c) this.crono.set(await this.api.cronograma(c.activo.id, this.anioPanel()));
    await this.cargar();
    this.aviso.set(mensaje);
  }

  protected async contabilizar(p: PeriodoCronograma): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Contabilizar período',
      mensaje: `Se registra el asiento de depreciación del período ${p.periodo} (${p.fechaFin}) por ${pesosLibro(p.depreciacionPeriodo ?? '0')}, con fecha ${p.fechaFin}.`,
      aceptar: 'Contabilizar',
      icono: 'done',
    });
    if (!ok) return;
    await this.hacer(async () => {
      const r = await this.api.contabilizar(p.id);
      await this.refrescar(r.mensaje);
    }, true);
  }

  protected async revertir(p: PeriodoCronograma): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Revertir período',
      mensaje: `Se elimina el asiento de depreciación del período ${p.periodo} (${p.fechaFin}) y la cuota vuelve a quedar pendiente.`,
      aceptar: 'Revertir',
      peligro: true,
    });
    if (!ok) return;
    await this.hacer(async () => {
      const r = await this.api.revertir(p.id);
      await this.refrescar(r.mensaje);
    }, true);
  }

  protected atajoGuardar(e: Event, p: PeriodoCronograma): void {
    e.preventDefault();
    void this.guardarUnidades(p);
  }

  protected guardarUnidades(p: PeriodoCronograma): Promise<void> {
    const u = this.unidades.trim().replace(',', '.');
    if (!/^\d+(\.\d+)?$/.test(u) || Number(u) <= 0) {
      this.errorPanel.set('Escriba las unidades del período (un número mayor que cero).');
      return Promise.resolve();
    }
    return this.hacer(async () => {
      const r = await this.api.guardarUnidades(p.id, u, this.descripcion.trim());
      this.unidades = '';
      this.descripcion = '';
      this.selCuota.set(null);
      await this.refrescar(r.mensaje);
    }, true);
  }

  protected exportarActivos(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.activosVista().map(({ original: _o, ...a }) => a),
      this.vista() === 'cuotas' ? `depreciaciones-${this.anio()}` : `depreciaciones-historial-${this.anio()}`,
    );
  }

  protected exportarAnios(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.aniosVista().map(({ original: _o, ...a }) => a),
      'depreciaciones-por-anio',
    );
  }

  protected exportarCuotas(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    const c = this.crono();
    void vista.exportar(formato, this.cuotasVista(), `cronograma-${c?.activo.ref ?? ''}-${this.anioPanel()}`);
  }
}
