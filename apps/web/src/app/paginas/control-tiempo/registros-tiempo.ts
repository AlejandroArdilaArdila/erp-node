import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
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
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { aFecha, CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import type { EstadoPagina } from '../../nucleo/grilla/consulta-servidor';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import {
  type DiaTiempoFila,
  type EmpleadoTiempo,
  type IntentoTiempoFila,
  type MesTiempoFila,
  ORDENABLES_INTENTO_TIEMPO,
  ORDENABLES_REGISTRO_TIEMPO,
  type PeriodoTiempo,
  type RegistroTiempoFila,
  RegistrosTiempoApi,
  type TarjetasTiempo,
  type TipoMarcacion,
} from './tiempo-api';

type Vista = 'marcaciones' | 'dias' | 'empleados' | 'intentos';

type FilaRegistro = Omit<RegistroTiempoFila, 'fechaHora'> & {
  fechaHora: Date | null;
  turno: string;
};
type FilaIntento = Omit<IntentoTiempoFila, 'fechaHora'> & { fechaHora: Date | null };
type FilaDia = Omit<DiaTiempoFila, 'fecha'> & {
  fecha: Date | null;
  horaEntrada: string;
  horaSalidaAlmuerzo: string;
  horaRetornoAlmuerzo: string;
  horaSalida: string;
  almuerzo: string;
};

const dos = (n: number) => String(n).padStart(2, '0');
const hoy = new Date();
const PRIMERO = `${hoy.getFullYear()}-${dos(hoy.getMonth() + 1)}-01`;
const ULTIMO = (() => {
  const d = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0);
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
})();
/** 'Y-m-d H:i:s' → 'H:i' (como el ERP actual). */
const hora = (t: string | null) => (t ? t.slice(11, 16) : '');
const fechaHoraTexto = (d: Date | null) =>
  d
    ? `${dos(d.getDate())}/${dos(d.getMonth() + 1)}/${d.getFullYear()} ${dos(d.getHours())}:${dos(d.getMinutes())}`
    : '';
const minutosHoras = (m: number) => (m > 0 ? `${Math.floor(m / 60)}:${dos(m % 60)}` : '');

const aFilaRegistro = (f: RegistroTiempoFila): FilaRegistro => ({
  ...f,
  fechaHora: aFecha(f.fechaHora),
  turno: f.turnoCodigo ? `${f.turnoCodigo} - ${f.turnoDescripcion ?? ''}` : '',
});
const aFilaIntento = (f: IntentoTiempoFila): FilaIntento => ({
  ...f,
  fechaHora: aFecha(f.fechaHora),
});
const aFilaDia = (f: DiaTiempoFila): FilaDia => ({
  ...f,
  fecha: aFecha(`${f.fecha} 00:00:00`),
  horaEntrada: hora(f.entrada),
  horaSalidaAlmuerzo: hora(f.salidaAlmuerzo),
  horaRetornoAlmuerzo: hora(f.retornoAlmuerzo),
  horaSalida: hora(f.salida),
  almuerzo: minutosHoras(f.minutosAlmuerzo),
});

/**
 * Control de tiempo · Registros (reemplaza custom/integrostime/registros_list.php): las
 * marcaciones del período (vista diaria del ERP actual), un día por fila con las horas netas
 * (vista semanal), un empleado por fila con su cumplimiento (vista mensual) y los intentos de
 * marcación. Eliminar una marcación pide "Eliminar registros". Importar eventos del lector sigue
 * en el ERP actual. Las horas se muestran tal como están guardadas.
 *
 * Atajos: K marcaciones, D por día, E por empleado, I intentos; A desde, H hasta, L empleado.
 */
@Component({
  selector: 'erp-registros-tiempo',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    DecimalPipe,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    MatTooltipModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>schedule</mat-icon> Registros de tiempo</h1>
      @if (tarjetas(); as r) {
        <div class="tarjetas" aria-label="Resumen del período">
          <div class="tarjeta"><span>Registros</span><strong>{{ r.registros | number }}</strong></div>
          <div class="tarjeta" [class.alerta]="r.conAlerta > 0">
            <span>Con alerta</span><strong>{{ r.conAlerta | number }}</strong>
          </div>
          <div class="tarjeta"><span>Empleados</span><strong>{{ r.empleados | number }}</strong></div>
          <div class="tarjeta" [class.alerta]="r.fallidos > 0">
            <span>Intentos fallidos</span><strong>{{ r.fallidos | number }}</strong>
          </div>
        </div>
      }
    </header>
    <div class="filtros">
      <mat-button-toggle-group
        [value]="vista()"
        (change)="vista.set($event.value)"
        hideSingleSelectionIndicator
        aria-label="Vista"
      >
        <mat-button-toggle value="marcaciones" erpAtajo="K">Marcaciones</mat-button-toggle>
        <mat-button-toggle value="dias" erpAtajo="D">Por día</mat-button-toggle>
        <mat-button-toggle value="empleados" erpAtajo="E">Por empleado</mat-button-toggle>
        <mat-button-toggle value="intentos" erpAtajo="I">Intentos</mat-button-toggle>
      </mat-button-toggle-group>
      <mat-form-field class="fecha" subscriptSizing="dynamic">
        <mat-label>Desde</mat-label>
        <input
          matInput
          type="date"
          erpAtajo="A"
          [value]="desde()"
          (change)="desde.set($any($event.target).value || primero)"
        />
      </mat-form-field>
      <mat-form-field class="fecha" subscriptSizing="dynamic">
        <mat-label>Hasta</mat-label>
        <input
          matInput
          type="date"
          erpAtajo="H"
          [value]="hasta()"
          (change)="hasta.set($any($event.target).value || ultimo)"
        />
      </mat-form-field>
      <mat-form-field class="empleado" subscriptSizing="dynamic">
        <mat-label>Empleado</mat-label>
        <mat-select erpAtajo="L" [value]="empleado()" (selectionChange)="empleado.set($event.value)">
          <mat-option [value]="null">Todos</mat-option>
          @for (e of empleados(); track e.id) {
            <mat-option [value]="e.id">{{ e.nombre }} ({{ e.login }})</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field class="rotativo" subscriptSizing="dynamic">
        <mat-label>Tipo de empleado</mat-label>
        <mat-select [value]="rotativo()" (selectionChange)="rotativo.set($event.value)">
          <mat-option value="">Todos</mat-option>
          <mat-option value="1">Rotativos</mat-option>
          <mat-option value="0">No rotativos</mat-option>
        </mat-select>
      </mat-form-field>
      @if (vista() === 'dias') {
        <p class="ayuda">
          {{ filtradasDias().length | number }} día(s) ·
          <strong>{{ totalHorasDias() | number: '1.2-2' }} h netas</strong>
        </p>
      } @else if (vista() === 'empleados') {
        <p class="ayuda">
          {{ filtradasEmpleados().length | number }} empleado(s) ·
          <strong>{{ totalHorasEmpleados() | number: '1.2-2' }} h netas</strong>
        </p>
      }
    </div>
    <p class="nota">
      <mat-icon>info</mat-icon>
      @switch (vista()) {
        @case ('dias') {
          De cada tipo vale la última marca del día; las horas netas cuentan de la entrada a la
          salida, menos el almuerzo. Un día sin salida, o con la salida antes de la entrada, queda
          sin horas.
        }
        @case ('empleados') {
          Cumplimiento: horas netas sobre las pactadas por semana en la jornada del empleado, por
          las semanas del período.
        }
        @default {
          Horas tal como quedaron guardadas. Importar eventos del lector biométrico sigue en el ERP
          actual (Control de tiempo → Registros).
        }
      }
    </p>
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <!-- Una grilla por vista: Syncfusion no rehace las columnas si cambian después de crearse -->
    @for (v of [vista()]; track v) {
      <div class="contenedor-grilla" [class.cargando]="cargando()">
        @switch (v) {
          @case ('marcaciones') {
            <ejs-grid
              #grilla
              erpVistaGrilla="tiempo-registros-marcaciones"
              #vistaM="vistaGrilla"
              [dataSource]="registros.datos()"
              locale="es"
              height="100%"
              [allowPaging]="true"
              [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 200, 500] }"
              [allowSorting]="true"
              [allowMultiSorting]="false"
              [allowFiltering]="true"
              [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
              [allowResizing]="true"
              [allowReordering]="true"
              [showColumnChooser]="true"
              gridLines="Both"
              [enableHover]="true"
              [urlFila]="sinVentana"
              (dataStateChange)="registros.cargar($event)"
            >
              <ng-template #toolbarTemplate>
                <erp-barra-grilla
                  [vista]="vistaM"
                  [filtrosActivos]="registros.filtros.filtros().size"
                  [ocupado]="registros.exportando()"
                  (excel)="exportarRegistros(vistaM, 'excel')"
                  (csv)="exportarRegistros(vistaM, 'csv')"
                  (recargar)="recargar()"
                  (quitarFiltros)="registros.filtros.limpiar()"
                />
              </ng-template>
              <e-columns>
                <e-column field="id" [isPrimaryKey]="true" headerText="Id" width="90" textAlign="Right" [visible]="false">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="id" tipo="numero" [filtros]="registros.filtros" />
                  </ng-template>
                </e-column>
                <e-column
                  field="fechaHora"
                  headerText="Fecha y hora"
                  type="date"
                  [format]="{ type: 'date', format: 'dd/MM/yyyy HH:mm' }"
                  width="150"
                >
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="fechaHora" tipo="fecha" [filtros]="registros.filtros" />
                  </ng-template>
                </e-column>
                <e-column field="empleado" headerText="Empleado" width="220">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="empleado" tipo="texto" [filtros]="registros.filtros" />
                  </ng-template>
                </e-column>
                <e-column field="login" headerText="Usuario" width="120" [visible]="false">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="login" tipo="texto" [filtros]="registros.filtros" />
                  </ng-template>
                </e-column>
                <e-column field="tipo" headerText="Tipo" width="170">
                  <ng-template #template let-fila>
                    <span class="tipo" [style.border-color]="colorTipo(fila.tipo)">{{
                      nombreTipo(fila.tipo)
                    }}</span>
                    @if (fila.sinRestriccion) {
                      <mat-icon class="emergencia" [matTooltip]="'Emergencia: ' + (fila.motivoExcepcion ?? '')"
                        >emergency</mat-icon
                      >
                    }
                  </ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="tipo" tipo="lista" [filtros]="registros.filtros" [opciones]="opcionesTipo()" />
                  </ng-template>
                </e-column>
                <e-column field="turno" headerText="Turno" width="130" textAlign="Center">
                  <ng-template #template let-fila>
                    @if (fila.turnoCodigo) {
                      <span
                        class="turno"
                        [style.background]="fila.turnoColor || '#e0e0e0'"
                        [matTooltip]="fila.turnoDescripcion"
                        >{{ fila.turnoCodigo }}</span
                      >
                    }
                  </ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="turno" tipo="texto" [filtros]="registros.filtros" />
                  </ng-template>
                </e-column>
                <e-column field="alerta" headerText="Alerta" width="90" textAlign="Center">
                  <ng-template #template let-fila>
                    @if (fila.alerta) {
                      <mat-icon class="alerta-icono" matTooltip="Incumplimiento">warning</mat-icon>
                    }
                  </ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="alerta" tipo="lista" [filtros]="registros.filtros" [opciones]="siNo" />
                  </ng-template>
                </e-column>
                <e-column field="motivoAlerta" headerText="Motivo alerta" width="240">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="motivoAlerta" tipo="texto" [filtros]="registros.filtros" />
                  </ng-template>
                </e-column>
                <e-column field="origen" headerText="Origen" width="110">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="origen" tipo="texto" [filtros]="registros.filtros" />
                  </ng-template>
                </e-column>
                <e-column field="verificacion" headerText="Verificación" width="130" [visible]="false">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="verificacion" tipo="texto" [filtros]="registros.filtros" />
                  </ng-template>
                </e-column>
                <e-column field="ip" headerText="IP" width="130">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="ip" tipo="texto" [filtros]="registros.filtros" />
                  </ng-template>
                </e-column>
                <e-column field="observaciones" headerText="Observaciones" width="220" [allowSorting]="false">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="observaciones" tipo="texto" [filtros]="registros.filtros" />
                  </ng-template>
                </e-column>
                <e-column
                  headerText=""
                  width="60"
                  [allowFiltering]="false"
                  [allowSorting]="false"
                  [visible]="puedeEliminar()"
                >
                  <ng-template #template let-fila>
                    <button
                      mat-icon-button
                      class="eliminar"
                      [disabled]="ocupado()"
                      (click)="eliminar(fila)"
                      matTooltip="Eliminar marcación"
                      aria-label="Eliminar marcación"
                    >
                      <mat-icon>delete</mat-icon>
                    </button>
                  </ng-template>
                </e-column>
              </e-columns>
            </ejs-grid>
          }
          @case ('intentos') {
            <ejs-grid
              #grilla
              erpVistaGrilla="tiempo-registros-intentos"
              #vistaI="vistaGrilla"
              [dataSource]="intentos.datos()"
              locale="es"
              height="100%"
              [allowPaging]="true"
              [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 200, 500] }"
              [allowSorting]="true"
              [allowMultiSorting]="false"
              [allowFiltering]="true"
              [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
              [allowResizing]="true"
              [allowReordering]="true"
              [showColumnChooser]="true"
              gridLines="Both"
              [enableHover]="true"
              [urlFila]="sinVentana"
              (dataStateChange)="intentos.cargar($event)"
            >
              <ng-template #toolbarTemplate>
                <erp-barra-grilla
                  [vista]="vistaI"
                  [filtrosActivos]="intentos.filtros.filtros().size"
                  [ocupado]="intentos.exportando()"
                  (excel)="exportarIntentos(vistaI, 'excel')"
                  (csv)="exportarIntentos(vistaI, 'csv')"
                  (recargar)="recargar()"
                  (quitarFiltros)="intentos.filtros.limpiar()"
                />
              </ng-template>
              <e-columns>
                <e-column field="id" [isPrimaryKey]="true" headerText="Id" width="90" textAlign="Right" [visible]="false">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="id" tipo="numero" [filtros]="intentos.filtros" />
                  </ng-template>
                </e-column>
                <e-column
                  field="fechaHora"
                  headerText="Fecha y hora"
                  type="date"
                  [format]="{ type: 'date', format: 'dd/MM/yyyy HH:mm' }"
                  width="150"
                >
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="fechaHora" tipo="fecha" [filtros]="intentos.filtros" />
                  </ng-template>
                </e-column>
                <e-column field="empleado" headerText="Empleado" width="220">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="empleado" tipo="texto" [filtros]="intentos.filtros" />
                  </ng-template>
                </e-column>
                <e-column field="login" headerText="Usuario" width="120" [visible]="false">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="login" tipo="texto" [filtros]="intentos.filtros" />
                  </ng-template>
                </e-column>
                <e-column field="tipo" headerText="Tipo" width="170">
                  <ng-template #template let-fila>{{ fila.tipo ? nombreTipo(fila.tipo) : '' }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="tipo" tipo="lista" [filtros]="intentos.filtros" [opciones]="opcionesTipo()" />
                  </ng-template>
                </e-column>
                <e-column field="exitoso" headerText="Exitoso" width="100" textAlign="Center">
                  <ng-template #template let-fila>
                    <span class="exito" [class.no]="!fila.exitoso">{{ fila.exitoso ? 'Sí' : 'No' }}</span>
                  </ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="exitoso" tipo="lista" [filtros]="intentos.filtros" [opciones]="siNo" />
                  </ng-template>
                </e-column>
                <e-column field="motivoRechazo" headerText="Motivo del rechazo" width="280">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="motivoRechazo" tipo="texto" [filtros]="intentos.filtros" />
                  </ng-template>
                </e-column>
                <e-column field="origen" headerText="Origen" width="110">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="origen" tipo="texto" [filtros]="intentos.filtros" />
                  </ng-template>
                </e-column>
                <e-column field="idRegistro" headerText="Registro" width="100" textAlign="Right">
                  <ng-template #template let-fila>{{ fila.idRegistro ? '#' + fila.idRegistro : '' }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="idRegistro" tipo="numero" [filtros]="intentos.filtros" />
                  </ng-template>
                </e-column>
                <e-column field="ip" headerText="IP" width="130">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="ip" tipo="texto" [filtros]="intentos.filtros" />
                  </ng-template>
                </e-column>
              </e-columns>
            </ejs-grid>
          }
          @case ('dias') {
            <ejs-grid
              erpVistaGrilla="tiempo-registros-dias"
              #vistaD="vistaGrilla"
              [dataSource]="filtradasDias()"
              locale="es"
              height="100%"
              [allowPaging]="true"
              [pageSettings]="{ pageSize: 100, pageSizes: [50, 100, 200, 500] }"
              [allowSorting]="true"
              [allowMultiSorting]="false"
              [allowFiltering]="true"
              [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
              [allowResizing]="true"
              [allowReordering]="true"
              [showColumnChooser]="true"
              gridLines="Both"
              [enableHover]="true"
              [urlFila]="sinVentana"
            >
              <ng-template #toolbarTemplate>
                <erp-barra-grilla
                  [vista]="vistaD"
                  [filtrosActivos]="filtrosDias.filtros().size"
                  (excel)="exportarDias(vistaD, 'excel')"
                  (csv)="exportarDias(vistaD, 'csv')"
                  (recargar)="recargar()"
                  (quitarFiltros)="filtrosDias.limpiar()"
                />
              </ng-template>
              <e-columns>
                <e-column field="empleado" headerText="Empleado" width="220">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="empleado" tipo="texto" [filtros]="filtrosDias" />
                  </ng-template>
                </e-column>
                <e-column field="fecha" headerText="Fecha" type="date" format="dd/MM/yyyy" width="115">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="filtrosDias" />
                  </ng-template>
                </e-column>
                <e-column field="horaEntrada" headerText="Entrada" width="95" textAlign="Center" [allowFiltering]="false" />
                <e-column field="horaSalidaAlmuerzo" headerText="Sale almuerzo" width="120" textAlign="Center" [allowFiltering]="false" />
                <e-column field="horaRetornoAlmuerzo" headerText="Vuelve almuerzo" width="125" textAlign="Center" [allowFiltering]="false" />
                <e-column field="horaSalida" headerText="Salida" width="95" textAlign="Center" [allowFiltering]="false" />
                <e-column field="almuerzo" headerText="Almuerzo" width="100" textAlign="Right" [allowFiltering]="false" />
                <e-column field="horasNetas" headerText="Horas netas" type="number" format="N2" width="120" textAlign="Right">
                  <ng-template #template let-fila>
                    @if (fila.completo) {
                      <strong>{{ fila.horasNetas | number: '1.2-2' }}</strong>
                    } @else {
                      <span class="incompleto" matTooltip="Sin entrada o sin salida posterior">Incompleto</span>
                    }
                  </ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="horasNetas" tipo="numero" [filtros]="filtrosDias" />
                  </ng-template>
                </e-column>
              </e-columns>
            </ejs-grid>
          }
          @case ('empleados') {
            <ejs-grid
              erpVistaGrilla="tiempo-registros-empleados"
              #vistaE="vistaGrilla"
              [dataSource]="filtradasEmpleados()"
              locale="es"
              height="100%"
              [allowPaging]="true"
              [pageSettings]="{ pageSize: 100, pageSizes: [50, 100, 200, 500] }"
              [allowSorting]="true"
              [allowMultiSorting]="false"
              [allowFiltering]="true"
              [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
              [allowResizing]="true"
              [allowReordering]="true"
              [showColumnChooser]="true"
              gridLines="Both"
              [enableHover]="true"
              [urlFila]="sinVentana"
            >
              <ng-template #toolbarTemplate>
                <erp-barra-grilla
                  [vista]="vistaE"
                  [filtrosActivos]="filtrosEmpleados.filtros().size"
                  (excel)="exportarEmpleados(vistaE, 'excel')"
                  (csv)="exportarEmpleados(vistaE, 'csv')"
                  (recargar)="recargar()"
                  (quitarFiltros)="filtrosEmpleados.limpiar()"
                />
              </ng-template>
              <e-columns>
                <e-column field="empleado" headerText="Empleado" width="240">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="empleado" tipo="texto" [filtros]="filtrosEmpleados" />
                  </ng-template>
                </e-column>
                <e-column field="login" headerText="Usuario" width="130">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="login" tipo="texto" [filtros]="filtrosEmpleados" />
                  </ng-template>
                </e-column>
                <e-column field="dias" headerText="Días registrados" type="number" width="140" textAlign="Right">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="dias" tipo="numero" [filtros]="filtrosEmpleados" />
                  </ng-template>
                </e-column>
                <e-column field="horasNetas" headerText="Horas netas" type="number" format="N2" width="130" textAlign="Right">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="horasNetas" tipo="numero" [filtros]="filtrosEmpleados" />
                  </ng-template>
                </e-column>
                <e-column field="horasSemana" headerText="Pactadas / semana" type="number" format="N2" width="150" textAlign="Right">
                  <ng-template #template let-fila>{{ fila.horasSemana ? (fila.horasSemana | number: '1.0-2') : '' }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="horasSemana" tipo="numero" [filtros]="filtrosEmpleados" />
                  </ng-template>
                </e-column>
                <e-column field="porcentaje" headerText="Cumplimiento" type="number" width="130" textAlign="Right">
                  <ng-template #template let-fila>
                    @if (fila.porcentaje !== null) {
                      <span
                        class="cumplimiento"
                        [attr.data-nivel]="fila.porcentaje >= 95 ? 'bien' : fila.porcentaje >= 80 ? 'medio' : 'bajo'"
                        >{{ fila.porcentaje }} %</span
                      >
                    }
                  </ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="porcentaje" tipo="numero" [filtros]="filtrosEmpleados" />
                  </ng-template>
                </e-column>
              </e-columns>
            </ejs-grid>
          }
        }
      </div>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
      min-height: 26rem;
    }
    .cabecera,
    .filtros {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.5rem 0.75rem;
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
    .tarjeta.alerta {
      border-color: var(--mat-sys-error);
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
    .fecha {
      width: 10rem;
    }
    .empleado {
      width: 18rem;
    }
    .rotativo {
      width: 13rem;
    }
    .ayuda {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .nota {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .nota mat-icon {
      font-size: 1.1rem;
      width: 1.1rem;
      height: 1.1rem;
      flex: none;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .contenedor-grilla {
      flex: 1;
      min-height: 0;
      transition: opacity 0.15s;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
    .tipo {
      padding: 0.05rem 0.45rem;
      border-left: 4px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface-container);
      font-size: 0.82rem;
    }
    .turno {
      padding: 0.05rem 0.45rem;
      font-size: 0.8rem;
      font-weight: 600;
      color: #212121;
    }
    .emergencia,
    .alerta-icono {
      font-size: 1.15rem;
      width: 1.15rem;
      height: 1.15rem;
      vertical-align: middle;
    }
    .emergencia {
      color: var(--mat-sys-error);
      margin-left: 0.25rem;
    }
    .alerta-icono {
      color: #b26a00;
    }
    .exito {
      padding: 0.05rem 0.5rem;
      font-size: 0.8rem;
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .exito.no {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .incompleto {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .cumplimiento {
      padding: 0.05rem 0.5rem;
      font-size: 0.8rem;
      font-variant-numeric: tabular-nums;
    }
    .cumplimiento[data-nivel='bien'] {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .cumplimiento[data-nivel='medio'] {
      color: #7a4a00;
      background: color-mix(in srgb, #9a5b00 14%, transparent);
    }
    .cumplimiento[data-nivel='bajo'] {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .eliminar {
      color: var(--mat-sys-error);
    }
  `,
})
export class RegistrosTiempo {
  private readonly api = inject(RegistrosTiempoApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  private readonly grilla = viewChild<GridComponent>('grilla');

  protected readonly primero = PRIMERO;
  protected readonly ultimo = ULTIMO;
  protected readonly vista = signal<Vista>('marcaciones');
  protected readonly desde = signal(PRIMERO);
  protected readonly hasta = signal(ULTIMO);
  protected readonly empleado = signal<number | null>(null);
  protected readonly rotativo = signal<'' | '0' | '1'>('');
  private readonly periodo = computed<PeriodoTiempo>(() => ({
    desde: this.desde(),
    hasta: this.hasta(),
    empleado: this.empleado(),
    rotativo: this.rotativo(),
  }));

  private readonly tipos = signal<TipoMarcacion[]>([]);
  protected readonly empleados = signal<EmpleadoTiempo[]>([]);
  protected readonly tarjetas = signal<TarjetasTiempo | null>(null);
  protected readonly opcionesTipo = computed<OpcionFiltro[]>(() =>
    this.tipos().map((t) => ({ valor: String(t.id), texto: t.descripcion })),
  );
  protected readonly siNo: OpcionFiltro[] = [
    { valor: 'Sí', texto: 'Sí' },
    { valor: 'No', texto: 'No' },
  ];
  protected readonly sinVentana = (): string | null => null;
  protected readonly puedeEliminar = computed(() => this.sesion.tiene('integrostime.admin.delete'));
  protected readonly ocupado = signal(false);
  private readonly errorPropio = signal<string | null>(null);
  private readonly cargandoPropio = signal(false);

  protected readonly registros = new CargadorGrilla<RegistroTiempoFila, FilaRegistro>(
    (q) => this.api.registros(this.periodo(), q),
    aFilaRegistro,
    ORDENABLES_REGISTRO_TIEMPO,
  );
  protected readonly intentos = new CargadorGrilla<IntentoTiempoFila, FilaIntento>(
    (q) => this.api.intentos(this.periodo(), q),
    aFilaIntento,
    ORDENABLES_INTENTO_TIEMPO,
  );

  private readonly dias = signal<FilaDia[]>([]);
  protected readonly filtrosDias = new FiltrosGrilla();
  protected readonly filtradasDias = computed(() =>
    this.dias().filter((f) => this.filtrosDias.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly totalHorasDias = computed(() =>
    this.filtradasDias().reduce((s, f) => s + f.horasNetas, 0),
  );
  private readonly porEmpleado = signal<MesTiempoFila[]>([]);
  protected readonly filtrosEmpleados = new FiltrosGrilla();
  protected readonly filtradasEmpleados = computed(() =>
    this.porEmpleado().filter((f) =>
      this.filtrosEmpleados.cumple(f as unknown as Record<string, unknown>),
    ),
  );
  protected readonly totalHorasEmpleados = computed(() =>
    this.filtradasEmpleados().reduce((s, f) => s + f.horasNetas, 0),
  );

  protected readonly error = computed(() => {
    const v = this.vista();
    return (
      (v === 'marcaciones' ? this.registros.error() : v === 'intentos' ? this.intentos.error() : null) ??
      this.errorPropio()
    );
  });
  protected readonly cargando = computed(() => {
    const v = this.vista();
    return v === 'marcaciones'
      ? this.registros.cargando()
      : v === 'intentos'
        ? this.intentos.cargando()
        : this.cargandoPropio();
  });

  constructor() {
    inject(Syncfusion).preparar();
    void this.cargarCatalogos();
    // Período, empleado, tipo de empleado o vista cambiados: se recarga desde la primera página.
    effect(() => {
      this.periodo();
      this.vista();
      untracked(() => void this.recargar(0));
    });
    for (const c of [this.registros, this.intentos]) {
      let primera = true;
      effect(() => {
        c.filtros.filtros();
        if (primera) {
          primera = false;
          return;
        }
        untracked(() => c.volverAPrimeraPagina(this.grilla()));
      });
    }
  }

  private async cargarCatalogos(): Promise<void> {
    try {
      const c = await this.api.catalogos();
      this.tipos.set(c.tipos);
      this.empleados.set(c.empleados);
    } catch (e) {
      this.errorPropio.set(mensajeDeError(e));
    }
  }

  protected nombreTipo(id: number): string {
    return this.tipos().find((t) => t.id === id)?.descripcion ?? String(id);
  }

  protected colorTipo(id: number): string {
    return this.tipos().find((t) => t.id === id)?.color ?? '#1565c0';
  }

  protected async recargar(desde?: number): Promise<void> {
    const p = this.periodo();
    if (p.desde > p.hasta) {
      this.errorPropio.set('La fecha inicial es posterior a la final.');
      return;
    }
    this.errorPropio.set(null);
    const v = this.vista();
    const tarjetas = this.api
      .tarjetas(p)
      .then((t) => this.tarjetas.set(t))
      .catch((e: unknown) => this.errorPropio.set(mensajeDeError(e)));
    const estado = (c: { ultimoEstado: EstadoPagina }) =>
      desde === undefined ? undefined : { ...c.ultimoEstado, skip: desde };
    if (v === 'marcaciones') {
      await Promise.all([this.registros.cargar(estado(this.registros)), tarjetas]);
    } else if (v === 'intentos') {
      await Promise.all([this.intentos.cargar(estado(this.intentos)), tarjetas]);
    } else {
      this.cargandoPropio.set(true);
      try {
        if (v === 'dias') this.dias.set((await this.api.porDia(p)).map(aFilaDia));
        else this.porEmpleado.set(await this.api.porEmpleado(p));
      } catch (e) {
        if (v === 'dias') this.dias.set([]);
        else this.porEmpleado.set([]);
        this.errorPropio.set(mensajeDeError(e));
      } finally {
        this.cargandoPropio.set(false);
      }
      await tarjetas;
    }
  }

  protected async eliminar(f: FilaRegistro): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar marcación',
      mensaje: `${this.nombreTipo(f.tipo)} de ${f.empleado} del ${fechaHoraTexto(f.fechaHora)}. Deja de contar en los resúmenes, el fichaje y la nómina.`,
      aceptar: 'Eliminar',
      icono: 'delete',
      peligro: true,
    });
    if (!ok) return;
    this.ocupado.set(true);
    try {
      await this.api.eliminar(f.id);
      this.aviso.open('Marcación eliminada.', 'Cerrar', { duration: 4000 });
      await this.recargar();
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 6000 });
    } finally {
      this.ocupado.set(false);
    }
  }

  private nombreArchivo(): string {
    return `tiempo-${this.vista()}-${this.desde()}-${this.hasta()}`;
  }

  protected exportarRegistros(vista: VistaGrilla, formato: 'excel' | 'csv'): Promise<void> {
    return this.registros.exportar(vista, formato, this.nombreArchivo(), (f) => ({
      fechaHora: f.fechaHora,
      empleado: f.empleado,
      login: f.login,
      tipo: this.nombreTipo(f.tipo),
      turno: f.turnoCodigo ? `${f.turnoCodigo} - ${f.turnoDescripcion ?? ''}` : '',
      alerta: f.alerta ? 'Sí' : 'No',
      motivoAlerta: f.motivoAlerta,
      origen: f.origen,
      verificacion: f.verificacion,
      ip: f.ip,
      observaciones: f.observaciones,
    }));
  }

  protected exportarIntentos(vista: VistaGrilla, formato: 'excel' | 'csv'): Promise<void> {
    return this.intentos.exportar(vista, formato, this.nombreArchivo(), (f) => ({
      fechaHora: f.fechaHora,
      empleado: f.empleado,
      login: f.login,
      tipo: f.tipo ? this.nombreTipo(f.tipo) : '',
      exitoso: f.exitoso ? 'Sí' : 'No',
      motivoRechazo: f.motivoRechazo,
      origen: f.origen,
      idRegistro: f.idRegistro,
      ip: f.ip,
    }));
  }

  protected exportarDias(vista: VistaGrilla, formato: 'excel' | 'csv'): Promise<void> {
    return vista.exportar(
      formato,
      this.filtradasDias().map((f) => ({
        empleado: f.empleado,
        fecha: f.fecha,
        horaEntrada: f.horaEntrada,
        horaSalidaAlmuerzo: f.horaSalidaAlmuerzo,
        horaRetornoAlmuerzo: f.horaRetornoAlmuerzo,
        horaSalida: f.horaSalida,
        almuerzo: f.almuerzo,
        horasNetas: f.horasNetas,
      })),
      this.nombreArchivo(),
    );
  }

  protected exportarEmpleados(vista: VistaGrilla, formato: 'excel' | 'csv'): Promise<void> {
    return vista.exportar(
      formato,
      this.filtradasEmpleados().map(({ idUsuario: _i, ...f }) => f),
      this.nombreArchivo(),
    );
  }
}
