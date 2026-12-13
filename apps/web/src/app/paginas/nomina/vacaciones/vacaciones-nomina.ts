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
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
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
import { Atajo } from '../../../nucleo/atajos/atajo';
import { confirmar } from '../../../nucleo/confirmacion';
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { aFecha, CargadorGrilla } from '../../../nucleo/grilla/cargador-grilla';
import { ClicFila } from '../../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../../nucleo/panel-lateral';
import { PagoNomina } from '../pagos/pago-nomina';
import { InputMoneda } from '../../../nucleo/moneda/input-moneda';
import { mensajeDeError, SesionService } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import { type AnticipoVacacionesWeb, type EmpleadoVacaciones, type EstadisticasVacaciones, NominaVacacionesApi, ORDENABLES_EMPLEADOS_VACACIONES, ORDENABLES_REGISTROS_VACACIONES, type RegistroVacaciones, type SolicitudAprobadaLibro, type VacacionPendientePago } from './vacaciones-api';
import { NominaPagosApi } from '../pagos/pagos-api';
import { fechaCorta } from '../libro-vacaciones/libro-vacaciones-api';

type Vista = 'empleados' | 'historial' | 'pendientes';

interface FilaEmpleado {
  u_rowid: number;
  fullname: string;
  ue_cedula: string;
  u_salary: number;
  sinceDate: Date | null;
  diasCausados: number;
  diasTomados: number;
  diasDisponibles: number;
  solicitud: SolicitudAprobadaLibro | null;
}

interface FilaRegistro {
  rowid: number;
  vac_ref: string;
  fullname: string;
  cedula: string;
  inicia_vacaciones: Date | null;
  vuelve_vacaciones: Date | null;
  dias_vacaciones: number;
  dias_anteriores: number;
  valor_vacaciones: number;
  trabajadas: string;
  estado_pago: string;
  ref_egreso: string;
  pagada: boolean;
}

interface FilaPendiente {
  vac_rowid: number;
  vac_ref: string;
  fullname: string;
  inicia_vacaciones: Date | null;
  vuelve_vacaciones: Date | null;
  dias_vacaciones: number;
  valor_vacaciones: number;
  nomina_borrador: string;
}

const refVacacion = (id: number) => `VAC-${String(id).padStart(5, '0')}`;
const n = (v: string | number | null | undefined) => Number(v ?? 0) || 0;

const aEmpleado = (e: EmpleadoVacaciones): FilaEmpleado => ({
  u_rowid: e.u_rowid,
  fullname: e.fullname,
  ue_cedula: e.ue_cedula ?? '',
  u_salary: n(e.u_salary),
  sinceDate: aFecha(e.sinceDate),
  diasCausados: n(e.diasCausadosExactos),
  diasTomados: n(e.diasTomados),
  diasDisponibles: e.diasDisponibles,
  solicitud: e.solicitud ?? null,
});

const aRegistro = (r: RegistroVacaciones): FilaRegistro => ({
  rowid: r.rowid,
  vac_ref: refVacacion(r.rowid),
  fullname: r.fullname,
  cedula: r.cedula ?? '',
  inicia_vacaciones: aFecha(r.inicia_vacaciones),
  vuelve_vacaciones: aFecha(r.vuelve_vacaciones),
  dias_vacaciones: r.dias_vacaciones,
  dias_anteriores: r.dias_anteriores,
  valor_vacaciones: n(r.valor_vacaciones),
  trabajadas: r.trabajadas,
  estado_pago: r.estado_pago,
  ref_egreso: r.ref_egreso ?? '',
  pagada: r.estado_pago !== 'Pendiente',
});

const aPendiente = (p: VacacionPendientePago): FilaPendiente => ({
  vac_rowid: p.vac_rowid,
  vac_ref: p.vac_ref,
  fullname: p.fullname,
  inicia_vacaciones: aFecha(p.inicia_vacaciones),
  vuelve_vacaciones: aFecha(p.vuelve_vacaciones),
  dias_vacaciones: p.dias_vacaciones,
  valor_vacaciones: n(p.valor_vacaciones),
  nomina_borrador: p.nomina_borrador,
});

const hoy = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Filas del anticipo, en el orden de la liquidación de Dolibarr. */
const FILAS_ANTICIPO: Array<[keyof AnticipoVacacionesWeb, string, boolean?]> = [
  ['valor', 'Vacaciones (días hábiles)'],
  ['valor_descanso', 'Descansos dentro del periodo'],
  ['total', 'Total vacaciones', true],
  ['salud', 'Salud (empleado)'],
  ['pension', 'Pensión (empleado)'],
  ['fondo_solidaridad', 'Fondo de solidaridad'],
  ['retencion', 'Retención en la fuente'],
  ['neto', 'Neto a pagar', true],
  ['aporte_pension_empresa', 'Pensión (empresa)'],
  ['aporte_caja', 'Caja de compensación (empresa)'],
  ['provision_usada', 'Provisión usada'],
  ['gasto', 'Gasto (lo que pasa de la provisión)'],
  ['saldo_provision', 'Saldo de la provisión'],
];

/**
 * Vacaciones (el menú "Liquidar Vacaciones" de custom/nomina, vacaciones_list.php): empleados con su
 * saldo, programar vacaciones (el servidor calcula el último día con la jornada, los festivos, los
 * turnos y las licencias, y el valor), historial con eliminar, y las pendientes de pago con lo que
 * pagaría el anticipo y pagarlo con egreso (orquestador de pagos de nómina), o anular ese pago.
 *
 * Atajos en el panel: I inicio, D días, G guardar.
 */
@Component({
  selector: 'erp-vacaciones-nomina',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    InputMoneda,
    GridModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatTooltipModule,
    PagoNomina,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="cabecera">
      <mat-button-toggle-group [value]="vista()" (change)="vista.set($event.value)" aria-label="Vista">
        <mat-button-toggle value="empleados">Empleados</mat-button-toggle>
        <mat-button-toggle value="historial">Historial</mat-button-toggle>
        <mat-button-toggle value="pendientes">Pendientes de pago</mat-button-toggle>
      </mat-button-toggle-group>
      @if (estadisticas(); as e) {
        <div class="tarjetas" aria-label="Vacaciones">
          <div class="tarjeta"><span>Empleados</span><strong>{{ e.empleados }}</strong></div>
          <div class="tarjeta"><span>Registros</span><strong>{{ e.total_registros }}</strong></div>
          <div class="tarjeta"><span>Pendientes de pago</span><strong>{{ e.pendientes_pago }}</strong></div>
          <div class="tarjeta ancha"><span>Valor pendiente</span><strong>{{ e.valor_pendiente }}</strong></div>
        </div>
      }
    </div>
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    @switch (vista()) {
      @case ('empleados') {
        @if (cE.error(); as e) {
          <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
        }
        <div class="contenedor-grilla" [class.cargando]="cE.cargando()">
          <ejs-grid
            #grillaE
            erpVistaGrilla="nomina-vacaciones-empleados"
            #vistaE="vistaGrilla"
            [dataSource]="cE.datos()"
            locale="es"
            height="100%"
            [allowPaging]="true"
            [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 200] }"
            [allowSorting]="true"
            [allowMultiSorting]="false"
            [allowFiltering]="true"
            [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
            [allowResizing]="true"
            [allowReordering]="true"
            [showColumnChooser]="true"
            gridLines="Both"
            [enableHover]="true"
            (dataStateChange)="cE.cargar($event)"
            [urlFila]="sinVentana"
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vistaE"
                [filtrosActivos]="cE.filtros.filtros().size"
                [ocupado]="cE.exportando()"
                (excel)="exportarEmpleados(vistaE, 'excel')"
                (csv)="exportarEmpleados(vistaE, 'csv')"
                (recargar)="recargar()"
                (quitarFiltros)="cE.filtros.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="fullname" headerText="Empleado" width="220">
                <ng-template #template let-f>
                  {{ f.fullname }}
                  @if (f.solicitud) {
                    <span
                      class="libro"
                      [matTooltip]="'Solicitud aprobada en el Libro de vacaciones: ' + f.solicitud.dias + ' días desde ' + fechaCorta(f.solicitud.inicio) + '. Al programar ya vienen cargados.'"
                      ><mat-icon inline>menu_book</mat-icon> Libro: aprobada</span
                    >
                  }
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="fullname" tipo="texto" [filtros]="cE.filtros" />
                </ng-template>
              </e-column>
              <e-column field="ue_cedula" headerText="Cédula" width="130">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="ue_cedula" tipo="texto" [filtros]="cE.filtros" />
                </ng-template>
              </e-column>
              <e-column field="u_salary" headerText="Salario" width="130" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="u_salary" tipo="numero" [filtros]="cE.filtros" />
                </ng-template>
              </e-column>
              <e-column field="sinceDate" headerText="Ingreso" width="120" type="date" format="dd/MM/yyyy">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="sinceDate" tipo="fecha" [filtros]="cE.filtros" />
                </ng-template>
              </e-column>
              <e-column field="diasCausados" headerText="Días causados" width="130" textAlign="Right" format="N2" [allowSorting]="false" [allowFiltering]="false" />
              <e-column field="diasTomados" headerText="Días tomados" width="120" textAlign="Right" format="N0" [allowSorting]="false" [allowFiltering]="false" />
              <e-column field="diasDisponibles" headerText="Días disponibles" width="140" textAlign="Right" format="N0" [allowSorting]="false" [allowFiltering]="false" />
              @if (puedeRegistrar() || puedePagar()) {
                <e-column headerText="Acciones" width="100" [allowFiltering]="false" [allowSorting]="false">
                  <ng-template #template let-f>
                    <button
                      mat-icon-button
                      type="button"
                      matTooltip="Programar vacaciones"
                      [attr.aria-label]="'Programar vacaciones de ' + f.fullname"
                      (click)="$event.stopPropagation(); programar(f)"
                    >
                      <mat-icon>beach_access</mat-icon>
                    </button>
                  </ng-template>
                </e-column>
              }
            </e-columns>
          </ejs-grid>
        </div>
      }
      @case ('historial') {
        @if (cH.error(); as e) {
          <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
        }
        <div class="contenedor-grilla" [class.cargando]="cH.cargando()">
          <ejs-grid
            #grillaH
            erpVistaGrilla="nomina-vacaciones-historial"
            #vistaH="vistaGrilla"
            [dataSource]="cH.datos()"
            locale="es"
            height="100%"
            [allowPaging]="true"
            [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 200] }"
            [allowSorting]="true"
            [allowMultiSorting]="false"
            [allowFiltering]="true"
            [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
            [allowResizing]="true"
            [allowReordering]="true"
            [showColumnChooser]="true"
            gridLines="Both"
            [enableHover]="true"
            (dataStateChange)="cH.cargar($event)"
            [urlFila]="sinVentana"
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vistaH"
                [filtrosActivos]="cH.filtros.filtros().size"
                [ocupado]="cH.exportando()"
                (excel)="exportarHistorial(vistaH, 'excel')"
                (csv)="exportarHistorial(vistaH, 'csv')"
                (recargar)="recargar()"
                (quitarFiltros)="cH.filtros.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="vac_ref" headerText="Referencia" width="120">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="vac_ref" tipo="texto" [filtros]="cH.filtros" />
                </ng-template>
              </e-column>
              <e-column field="fullname" headerText="Empleado" width="200">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="fullname" tipo="texto" [filtros]="cH.filtros" />
                </ng-template>
              </e-column>
              <e-column field="cedula" headerText="Cédula" width="120" [visible]="false">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="cedula" tipo="texto" [filtros]="cH.filtros" />
                </ng-template>
              </e-column>
              <e-column field="inicia_vacaciones" headerText="Inicio" width="115" type="date" format="dd/MM/yyyy">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="inicia_vacaciones" tipo="fecha" [filtros]="cH.filtros" />
                </ng-template>
              </e-column>
              <e-column field="vuelve_vacaciones" headerText="Último día" width="115" type="date" format="dd/MM/yyyy">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="vuelve_vacaciones" tipo="fecha" [filtros]="cH.filtros" />
                </ng-template>
              </e-column>
              <e-column field="dias_vacaciones" headerText="Días" width="90" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="dias_vacaciones" tipo="numero" [filtros]="cH.filtros" />
                </ng-template>
              </e-column>
              <e-column field="dias_anteriores" headerText="Días anteriores" width="130" textAlign="Right" format="N0" [visible]="false">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="dias_anteriores" tipo="numero" [filtros]="cH.filtros" />
                </ng-template>
              </e-column>
              <e-column field="valor_vacaciones" headerText="Valor" width="130" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="valor_vacaciones" tipo="numero" [filtros]="cH.filtros" />
                </ng-template>
              </e-column>
              <e-column field="trabajadas" headerText="Trabajadas" width="110" [allowSorting]="false" [allowFiltering]="false" />
              <e-column field="estado_pago" headerText="Pago" width="150">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="estado_pago" tipo="texto" [filtros]="cH.filtros" />
                </ng-template>
              </e-column>
              <e-column field="ref_egreso" headerText="Egreso" width="140" [visible]="false">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="ref_egreso" tipo="texto" [filtros]="cH.filtros" />
                </ng-template>
              </e-column>
              @if (puedeRegistrar()) {
                <e-column headerText="Acciones" width="100" [allowFiltering]="false" [allowSorting]="false">
                  <ng-template #template let-f>
                    @if (f.estado_pago === 'Pagada por anticipo' && puedePagar()) {
                      <button
                        mat-icon-button
                        type="button"
                        matTooltip="Anular el pago del anticipo"
                        [attr.aria-label]="'Anular el pago del anticipo de ' + f.vac_ref"
                        [disabled]="ocupado()"
                        (click)="$event.stopPropagation(); anularAnticipo(f)"
                      >
                        <mat-icon>money_off</mat-icon>
                      </button>
                    }
                    @if (!f.pagada && puedeRegistrar()) {
                      <button
                        mat-icon-button
                        type="button"
                        matTooltip="Eliminar"
                        [attr.aria-label]="'Eliminar ' + f.vac_ref"
                        [disabled]="ocupado()"
                        (click)="$event.stopPropagation(); eliminar(f)"
                      >
                        <mat-icon>delete</mat-icon>
                      </button>
                    }
                  </ng-template>
                </e-column>
              }
            </e-columns>
          </ejs-grid>
        </div>
      }
      @case ('pendientes') {
        <p class="ayuda">
          Vacaciones sin pagar: la nómina del periodo las paga, o se pagan por anticipado. Aquí se ve lo
          que pagaría el anticipo y pagarlo con egreso (nota de causación y egreso validados).
        </p>
        @if (cP.error(); as e) {
          <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
        }
        <div class="contenedor-grilla" [class.cargando]="cP.cargando()">
          <ejs-grid
            #grillaP
            erpVistaGrilla="nomina-vacaciones-pendientes"
            #vistaP="vistaGrilla"
            [dataSource]="cP.datos()"
            locale="es"
            height="100%"
            [allowPaging]="true"
            [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 200] }"
            [allowSorting]="true"
            [allowMultiSorting]="false"
            [allowFiltering]="true"
            [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
            [allowResizing]="true"
            [allowReordering]="true"
            [showColumnChooser]="true"
            gridLines="Both"
            [enableHover]="true"
            (dataStateChange)="cP.cargar($event)"
            [urlFila]="sinVentana"
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vistaP"
                [filtrosActivos]="cP.filtros.filtros().size"
                [ocupado]="cP.exportando()"
                (excel)="exportarPendientes(vistaP, 'excel')"
                (csv)="exportarPendientes(vistaP, 'csv')"
                (recargar)="recargar()"
                (quitarFiltros)="cP.filtros.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="vac_ref" headerText="Referencia" width="120">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="vac_ref" tipo="texto" [filtros]="cP.filtros" />
                </ng-template>
              </e-column>
              <e-column field="fullname" headerText="Empleado" width="200">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="fullname" tipo="texto" [filtros]="cP.filtros" />
                </ng-template>
              </e-column>
              <e-column field="inicia_vacaciones" headerText="Inicio" width="115" type="date" format="dd/MM/yyyy">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="inicia_vacaciones" tipo="fecha" [filtros]="cP.filtros" />
                </ng-template>
              </e-column>
              <e-column field="vuelve_vacaciones" headerText="Último día" width="115" type="date" format="dd/MM/yyyy">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="vuelve_vacaciones" tipo="fecha" [filtros]="cP.filtros" />
                </ng-template>
              </e-column>
              <e-column field="dias_vacaciones" headerText="Días" width="90" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="dias_vacaciones" tipo="numero" [filtros]="cP.filtros" />
                </ng-template>
              </e-column>
              <e-column field="valor_vacaciones" headerText="Valor" width="130" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="valor_vacaciones" tipo="numero" [filtros]="cP.filtros" />
                </ng-template>
              </e-column>
              <e-column field="nomina_borrador" headerText="Nómina sin validar" width="170" [allowSorting]="false" [allowFiltering]="false" />
              <e-column headerText="Acciones" width="100" [allowFiltering]="false" [allowSorting]="false">
                <ng-template #template let-f>
                  <button
                    mat-icon-button
                    type="button"
                    matTooltip="Ver lo que pagaría el anticipo"
                    [attr.aria-label]="'Anticipo de ' + f.vac_ref"
                    (click)="$event.stopPropagation(); verAnticipo(f)"
                  >
                    <mat-icon>calculate</mat-icon>
                  </button>
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
        </div>
      }
    }

    @if (aProgramar(); as f) {
      <erp-panel-lateral [titulo]="f.fullname" subtitulo="Programar vacaciones" (cerrar)="aProgramar.set(null)">
        <div class="formulario">
          <p class="ayuda">
            Disponibles: <strong>{{ f.diasDisponibles }}</strong> días · causados {{ f.diasCausados }} ·
            tomados {{ f.diasTomados }}
          </p>
          @if (f.solicitud; as sol) {
            <mat-checkbox name="liquidarSolicitud" [(ngModel)]="liquidarSolicitud" (ngModelChange)="usarSolicitud(f)">
              Registrar la solicitud {{ refSolicitud(sol.id) }} aprobada en el Libro de vacaciones ({{ sol.dias }} días desde
              {{ fechaCorta(sol.inicio) }})
            </mat-checkbox>
            <p class="ayuda">
              Si la desmarcas, la solicitud queda aprobada en el libro y estas vacaciones se registran aparte.
            </p>
          }
          <mat-form-field>
            <mat-label>Inicio</mat-label>
            <input matInput type="date" erpAtajo="I" name="inicio" [(ngModel)]="inicio" />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Días hábiles a tomar</mat-label>
            <input matInput type="number" min="1" max="365" erpAtajo="D" name="dias" [(ngModel)]="dias" />
            <mat-hint>El último día lo calcula el sistema con la jornada, festivos, turnos y licencias.</mat-hint>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Días anteriores (tomados antes del sistema)</mat-label>
            <input matInput type="number" min="0" name="anteriores" [(ngModel)]="anteriores" />
          </mat-form-field>
          <mat-checkbox name="trabajadas" [(ngModel)]="trabajadas">Vacaciones trabajadas (compensadas en dinero)</mat-checkbox>
          <p class="ayuda">
            Valor estimado: <strong>{{ pesos((f.u_salary * (dias || 0)) / 30) }}</strong> (salario ÷ 30 × días)
          </p>
          @if (dias > f.diasDisponibles) {
            <p class="aviso" role="status"><mat-icon>warning</mat-icon> Toma más días de los disponibles.</p>
          }
          @if (errorPanel(); as e) {
            <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
          }
          <div class="acciones">
            <button mat-flat-button type="button" erpAtajo="G" [disabled]="ocupado() || !inicio || !(dias > 0)" (click)="guardar(f)">
              <mat-icon>save</mat-icon> Guardar
            </button>
          </div>
          @if (ocupado()) {
            <mat-progress-bar mode="indeterminate" />
          }
        </div>
      </erp-panel-lateral>
    }

    @if (anticipo(); as a) {
      <erp-panel-lateral [titulo]="a.fila.vac_ref + ' · ' + a.fila.fullname" subtitulo="Anticipo de vacaciones" (cerrar)="anticipo.set(null)">
        <div class="formulario">
          @if (a.error) {
            <p class="error" role="alert"><mat-icon>error</mat-icon> {{ a.error }}</p>
          }
          <div class="retencion">
            <mat-form-field>
              <mat-label>Retención en la fuente</mat-label>
              <input matInput erpMoneda erpAtajo="R" name="retencion" [(ngModel)]="retencionAnticipo" />
            </mat-form-field>
            <button mat-stroked-button type="button" erpAtajo="L" (click)="verAnticipo(a.fila)">
              <mat-icon>calculate</mat-icon> Recalcular
            </button>
          </div>
          @if (a.datos; as d) {
            <table class="liquidacion">
              <tbody>
                @for (x of filasAnticipo; track x[0]) {
                  <tr [class.total]="x[2]">
                    <th scope="row">{{ x[1] }}</th>
                    <td>{{ x[0] === 'retencion' || x[0] === 'salud' || x[0] === 'pension' || x[0] === 'fondo_solidaridad' ? '− ' : '' }}{{ pesos(d[x[0]]) }}</td>
                  </tr>
                }
              </tbody>
            </table>
            <p class="ayuda">{{ d.dias_descanso }} día(s) de descanso dentro del periodo.</p>
          }
          @if (a.datos; as d) {
            @if (puedePagar()) {
              @for (n of [d.neto + '|' + a.retencion]; track n) {
                <erp-pago-nomina
                  origen="anticipo-vacaciones"
                  [id]="a.fila.vac_rowid"
                  titulo="Pagar el anticipo"
                  [neto]="d.neto"
                  [retencion]="a.retencion ?? null"
                  (pagado)="anticipoPagado($event)"
                />
              }
            } @else {
              <p class="ayuda">Pagar el anticipo requiere el permiso de escritura del liquidador.</p>
            }
          }
        </div>
      </erp-panel-lateral>
    }
  `,
  styles:
    ESTILOS_GRILLA +
    `
    .libro {
      display: inline-flex;
      align-items: center;
      gap: 0.2rem;
      margin-left: 0.35rem;
      font-size: 0.75rem;
      font-weight: 600;
      color: var(--mat-sys-primary);
    }
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: 100%;
      min-height: 0;
    }
    .cabecera {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1rem;
    }
    .tarjetas {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-left: auto;
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      padding: 0.35rem 0.75rem;
      min-width: 6rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
    }
    .tarjeta.ancha {
      min-width: 10rem;
    }
    .tarjeta span {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .tarjeta strong {
      font-size: 1.05rem;
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .error,
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
    }
    .error {
      color: var(--mat-sys-error);
    }
    .aviso {
      color: var(--erp-alerta, #b45309);
    }
    .ayuda {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .formulario {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      padding: 0.5rem 0;
    }
    .acciones {
      display: flex;
      justify-content: flex-end;
    }
    .retencion {
      display: flex;
      gap: 0.5rem;
      align-items: center;
    }
    .liquidacion {
      border-collapse: collapse;
      width: 100%;
    }
    .liquidacion th,
    .liquidacion td {
      padding: 0.35rem 0.5rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    .liquidacion th {
      text-align: left;
      font-weight: 400;
    }
    .liquidacion td {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .liquidacion tr.total th,
    .liquidacion tr.total td {
      font-weight: 600;
    }
  `,
})
export class VacacionesNomina implements OnInit {
  private readonly api = inject(NominaVacacionesApi);
  private readonly apiPagos = inject(NominaPagosApi);
  private readonly sesion = inject(SesionService);
  private readonly snack = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);
  private readonly grillaE = viewChild<GridComponent>('grillaE');
  private readonly grillaH = viewChild<GridComponent>('grillaH');
  private readonly grillaP = viewChild<GridComponent>('grillaP');

  protected readonly vista = signal<Vista>('empleados');
  protected readonly estadisticas = signal<EstadisticasVacaciones | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly aProgramar = signal<FilaEmpleado | null>(null);
  protected retencionAnticipo = '';
  protected readonly puedePagar = computed(() => this.sesion.tiene('nomina.liquidador.write'));
  protected readonly anticipo = signal<{
    retencion?: string;
    fila: FilaPendiente;
    datos: AnticipoVacacionesWeb | null;
    error: string | null;
  } | null>(null);
  protected readonly puedeRegistrar = computed(() => this.sesion.tiene('nomina.empleados.write'));
  protected readonly filasAnticipo = FILAS_ANTICIPO;
  protected readonly sinVentana = (): string | null => null;
  protected readonly pesos = (t: string | number) =>
    '$ ' + Number(t).toLocaleString('es-CO', { maximumFractionDigits: 0 });

  protected inicio = hoy();
  protected dias = 15;
  protected anteriores = 0;
  protected trabajadas = false;
  protected liquidarSolicitud = false;
  protected readonly fechaCorta = fechaCorta;
  protected readonly refSolicitud = (id: number) => `SV-${String(id).padStart(5, '0')}`;

  protected readonly cE = new CargadorGrilla<EmpleadoVacaciones, FilaEmpleado>(
    (q) => this.api.empleadosVacaciones(q),
    aEmpleado,
    ORDENABLES_EMPLEADOS_VACACIONES,
  );
  protected readonly cH = new CargadorGrilla<RegistroVacaciones, FilaRegistro>(
    (q) => this.api.historialVacaciones(q),
    aRegistro,
    ORDENABLES_REGISTROS_VACACIONES,
  );
  protected readonly cP = new CargadorGrilla<VacacionPendientePago, FilaPendiente>(
    (q) => this.api.pendientesPagoVacaciones(q),
    aPendiente,
    ORDENABLES_REGISTROS_VACACIONES,
  );

  constructor() {
    inject(Syncfusion).preparar();
    // Filtros cambiados: desde la primera página de su grilla.
    const alFiltrar = (c: CargadorGrilla<unknown, unknown>, g: () => GridComponent | undefined) => {
      let primera = true;
      effect(() => {
        c.filtros.filtros();
        if (primera) {
          primera = false;
          return;
        }
        untracked(() => c.volverAPrimeraPagina(g()));
      });
    };
    alFiltrar(this.cE as CargadorGrilla<unknown, unknown>, () => this.grillaE());
    alFiltrar(this.cH as CargadorGrilla<unknown, unknown>, () => this.grillaH());
    alFiltrar(this.cP as CargadorGrilla<unknown, unknown>, () => this.grillaP());
    effect(() => {
      const v = this.vista();
      untracked(() => void this.cargador(v).cargar({ skip: 0, take: 50 }));
    });
  }

  ngOnInit(): void {
    void this.cargarEstadisticas();
  }

  private cargador(v: Vista): CargadorGrilla<unknown, unknown> {
    return (v === 'empleados' ? this.cE : v === 'historial' ? this.cH : this.cP) as CargadorGrilla<
      unknown,
      unknown
    >;
  }

  private async cargarEstadisticas(): Promise<void> {
    try {
      this.estadisticas.set(await this.api.estadisticasVacaciones());
    } catch {
      this.estadisticas.set(null);
    }
  }

  protected recargar(): void {
    void this.cargador(this.vista()).cargar();
    void this.cargarEstadisticas();
  }

  protected programar(f: FilaEmpleado): void {
    this.inicio = hoy();
    this.dias = Math.max(1, Math.min(15, f.diasDisponibles || 15));
    this.anteriores = 0;
    this.trabajadas = false;
    // Libro de vacaciones: la aprobada sin registrar precarga inicio y días (vacaciones.js).
    this.liquidarSolicitud = f.solicitud !== null;
    this.usarSolicitud(f);
    this.errorPanel.set(null);
    this.aProgramar.set(f);
  }

  /** Con la solicitud marcada, inicio y días son los aprobados en el libro. */
  protected usarSolicitud(f: FilaEmpleado): void {
    if (this.liquidarSolicitud && f.solicitud) {
      this.inicio = f.solicitud.inicio;
      this.dias = f.solicitud.dias;
    }
  }

  protected async guardar(f: FilaEmpleado): Promise<void> {
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      const r = await this.api.registrarVacaciones([
        {
          fk_user: f.u_rowid,
          inicioVacaciones: this.inicio,
          dias: Number(this.dias),
          diasAnteriores: Number(this.anteriores) || 0,
          vacations_worked: this.trabajadas,
          fk_solicitud: this.liquidarSolicitud && f.solicitud ? f.solicitud.id : null,
        },
      ]);
      this.snack.open(r.message, 'Cerrar', { duration: 6000 });
      this.aProgramar.set(null);
      this.recargar();
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async eliminar(f: FilaRegistro): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar vacaciones',
      mensaje: `¿Eliminar ${f.vac_ref} de ${f.fullname} (${f.dias_vacaciones} días)? También se quita de Turnos.`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.eliminarVacacion(f.rowid);
      this.snack.open(r.message, 'Cerrar', { duration: 6000 });
      this.recargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async verAnticipo(f: FilaPendiente): Promise<void> {
    if (this.anticipo()?.fila !== f) this.retencionAnticipo = '';
    const retencion = String(Number.parseFloat(this.retencionAnticipo || '0') || 0);
    this.anticipo.set({ fila: f, datos: null, error: null, retencion });
    try {
      const d = await this.api.anticipoVacaciones(f.vac_rowid, Number(retencion));
      this.anticipo.set({ fila: f, datos: d, error: null, retencion });
    } catch (e) {
      this.anticipo.set({ fila: f, datos: null, error: mensajeDeError(e), retencion });
    }
  }

  protected anticipoPagado(r: { mensaje: string }): void {
    this.anticipo.set(null);
    this.snack.open(r.mensaje, 'Cerrar', { duration: 8000 });
    this.recargar();
  }

  protected async anularAnticipo(f: FilaRegistro): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Anular el pago del anticipo',
      mensaje: `Se anula el egreso ${f.ref_egreso} y su nota de causación (reversa del asiento y del banco). La vacación ${f.vac_ref} vuelve a quedar pendiente de pago. Solo se puede con el periodo abierto y sin conciliar el banco.`,
      aceptar: 'Anular el pago',
      peligro: true,
    });
    if (!si) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.apiPagos.anularPagoNomina('anticipo-vacaciones', f.rowid);
      this.snack.open(r.mensaje, 'Cerrar', { duration: 8000 });
      this.recargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected exportarEmpleados(vista: VistaGrilla, formato: 'excel' | 'csv'): Promise<void> {
    return this.cE.exportar(vista, formato, 'nomina-vacaciones-empleados', aEmpleado);
  }

  protected exportarHistorial(vista: VistaGrilla, formato: 'excel' | 'csv'): Promise<void> {
    return this.cH.exportar(vista, formato, 'nomina-vacaciones-historial', (r) => {
      const { pagada: _p, rowid: _r, ...f } = aRegistro(r);
      return f;
    });
  }

  protected exportarPendientes(vista: VistaGrilla, formato: 'excel' | 'csv'): Promise<void> {
    return this.cP.exportar(vista, formato, 'nomina-vacaciones-pendientes', (p) => {
      const { vac_rowid: _r, ...f } = aPendiente(p);
      return f;
    });
  }
}
