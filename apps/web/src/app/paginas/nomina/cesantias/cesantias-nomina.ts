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
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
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
import { Atajo } from '../../../nucleo/atajos/atajo';
import { confirmar } from '../../../nucleo/confirmacion';
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { aFecha, CargadorGrilla } from '../../../nucleo/grilla/cargador-grilla';
import { ClicFila } from '../../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { InputMoneda } from '../../../nucleo/moneda/input-moneda';
import { PanelLateral } from '../../../nucleo/panel-lateral';
import { PagoNomina } from '../pagos/pago-nomina';
import { mensajeDeError, SesionService } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import { type CesantiaPendienteEgreso, type CesantiaPorLiquidar, type CesantiaRegistrada, NominaCesantiasApi, ORDENABLES_CESANTIAS_PENDIENTES, ORDENABLES_HISTORIAL_CESANTIAS } from './cesantias-api';
import { NominaPagosApi } from '../pagos/pagos-api';

type Vista = 'liquidar' | 'historial' | 'pendientes';

const n = (v: string | number | null | undefined) => Number(v ?? 0) || 0;

const ORIGEN: Record<string, string> = {
  promedio: 'Promedio de las nóminas',
  ultimo: 'Salario + auxilio',
  manual: 'Digitada a mano',
};

interface FilaLiquidar {
  u_rowid: number;
  fullname: string;
  ingreso: Date | null;
  fondo: string;
  inicio: Date | null;
  corte: Date | null;
  dias: number;
  dias_no_computables: number;
  dias_liquidados: number;
  auxilio: number;
  base: number;
  origen: string;
  manual: boolean;
  cesantias: number;
  intereses: number;
  proyectado: string;
}

interface FilaHistorial {
  ces_rowid: number;
  ces_ref: string;
  u_rowid: number;
  fullname: string;
  fondo: string;
  c_fecha: Date | null;
  dias: number;
  u_salary: number;
  c_valor_cesantias: number;
  c_interes_cesantias: number;
  egreso: string;
  pagada: boolean;
}

interface FilaPendiente {
  ces_rowid: number;
  ces_ref: string;
  fullname: string;
  fondo: string;
  anio: number;
  dias: number;
  base: number;
  valor: number;
  /** Valor exacto (texto decimal) para el pago. */
  valorTexto: string;
  intereses: number;
}

const aLiquidar = (c: CesantiaPorLiquidar, manual: boolean): FilaLiquidar => ({
  u_rowid: c.u_rowid,
  fullname: c.fullname,
  ingreso: aFecha(c.ue_fechaingreso),
  fondo: c.ncss_descripcion ?? '',
  inicio: aFecha(c.fechaInicio),
  corte: aFecha(c.actualYear),
  dias: c.diasTrabajados,
  dias_no_computables: c.diasNoComputables,
  dias_liquidados: c.diasLiquidados,
  auxilio: n(c.auxilio),
  base: n(c.base),
  origen: ORIGEN[c.origenBase] ?? c.origenBase,
  manual,
  cesantias: n(c.totalCesantias),
  intereses: n(c.totalCesantiasInteres),
  proyectado: c.proyectado ? 'Sí' : '',
});

const aHistorial = (c: CesantiaRegistrada): FilaHistorial => ({
  ces_rowid: c.ces_rowid,
  ces_ref: c.ces_ref,
  u_rowid: c.u_rowid,
  fullname: c.fullname,
  fondo: c.ncss_descripcion ?? '',
  c_fecha: aFecha(c.c_fecha),
  dias: c.diasTrabajados,
  u_salary: n(c.u_salary),
  c_valor_cesantias: n(c.c_valor_cesantias),
  c_interes_cesantias: n(c.c_interes_cesantias),
  egreso: c.ref_egreso ? `${c.ref_egreso}${c.egreso_estado === 10 ? '' : ' (borrador)'}` : '',
  pagada: c.egreso_estado === 10,
});

const aPendiente = (c: CesantiaPendienteEgreso): FilaPendiente => ({
  ces_rowid: c.ces_rowid,
  ces_ref: c.ces_ref,
  fullname: c.fullname,
  fondo: c.ncss_descripcion ?? '',
  anio: c.anio,
  dias: c.dias_trabajados,
  base: n(c.base_cesantias),
  valor: n(c.valor_cesantias),
  valorTexto: c.valor_cesantias,
  intereses: n(c.interes_cesantias),
});

/**
 * Cesantías e intereses de cesantías (el menú "Liquidar Cesantías" de custom/nomina): por liquidar
 * del año (el servidor calcula días, base, cesantías e intereses; aquí solo se puede corregir la
 * base, y el servidor recalcula), registrar el año cuando ya terminó, historial con eliminar y
 * pendientes de pago, con consignar al fondo (egreso del orquestador de pagos) y anularlo. Los
 * intereses los paga la nómina de enero.
 *
 * Atajos: G registrar; en el panel de la base, B base y A aplicar.
 */
@Component({
  selector: 'erp-cesantias-nomina',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    InputMoneda,
    MatButtonModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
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
        <mat-button-toggle value="liquidar">Por liquidar</mat-button-toggle>
        <mat-button-toggle value="historial">Historial</mat-button-toggle>
        <mat-button-toggle value="pendientes">Pendientes de pago</mat-button-toggle>
      </mat-button-toggle-group>
      @if (vista() !== 'pendientes') {
        <mat-form-field class="corto" subscriptSizing="dynamic">
          <mat-label>Año</mat-label>
          <mat-select [value]="anio()" (valueChange)="anio.set($event)">
            @for (a of anios; track a) {
              <mat-option [value]="a">{{ a }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      }
    </div>
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    @switch (vista()) {
      @case ('liquidar') {
        <div class="barra-registrar">
          <p class="ayuda">
            {{ filasLiquidar().length }} empleado(s) sin cesantías registradas en {{ anio() }} · cesantías
            <strong>{{ pesos(totalCesantias()) }}</strong> · intereses
            <strong>{{ pesos(totalIntereses()) }}</strong>.
            @if (manuales().size) {
              {{ manuales().size }} con base manual.
            }
            @if (!anioCerrado()) {
              <span class="aviso-texto">{{ anio() }} todavía no termina: es una proyección al 31 de diciembre.</span>
            }
          </p>
          @if (puedeRegistrar()) {
            <button
              mat-flat-button
              type="button"
              erpAtajo="G"
              [disabled]="ocupado() || !anioCerrado() || !filasLiquidar().length"
              (click)="registrar()"
            >
              <mat-icon>save</mat-icon> Registrar cesantías
            </button>
          }
        </div>
        <div class="contenedor-grilla" [class.cargando]="cargandoLiquidar()">
          <ejs-grid
            erpVistaGrilla="nomina-cesantias-liquidar"
            #vistaL="vistaGrilla"
            [dataSource]="liquidarFiltradas()"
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
            [urlFila]="sinVentana"
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vistaL"
                [filtrosActivos]="filtrosL.filtros().size"
                (excel)="exportarLiquidar(vistaL, 'excel')"
                (csv)="exportarLiquidar(vistaL, 'csv')"
                (recargar)="recargar()"
                (quitarFiltros)="filtrosL.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="fullname" headerText="Empleado" width="210">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="fullname" tipo="texto" [filtros]="filtrosL" />
                </ng-template>
              </e-column>
              <e-column field="ingreso" headerText="Ingreso" width="115" type="date" format="dd/MM/yyyy">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="ingreso" tipo="fecha" [filtros]="filtrosL" />
                </ng-template>
              </e-column>
              <e-column field="fondo" headerText="Fondo" width="150">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="fondo" tipo="texto" [filtros]="filtrosL" />
                </ng-template>
              </e-column>
              <e-column field="inicio" headerText="Desde" width="115" type="date" format="dd/MM/yyyy" [visible]="false">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="inicio" tipo="fecha" [filtros]="filtrosL" />
                </ng-template>
              </e-column>
              <e-column field="dias" headerText="Días" width="80" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="dias" tipo="numero" [filtros]="filtrosL" />
                </ng-template>
              </e-column>
              <e-column field="dias_no_computables" headerText="Días no computables" width="150" textAlign="Right" format="N0" [visible]="false">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="dias_no_computables" tipo="numero" [filtros]="filtrosL" />
                </ng-template>
              </e-column>
              <e-column field="dias_liquidados" headerText="Días en nómina" width="125" textAlign="Right" format="N0" [visible]="false">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="dias_liquidados" tipo="numero" [filtros]="filtrosL" />
                </ng-template>
              </e-column>
              <e-column field="auxilio" headerText="Auxilio" width="110" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="auxilio" tipo="numero" [filtros]="filtrosL" />
                </ng-template>
              </e-column>
              <e-column field="base" headerText="Base" width="130" textAlign="Right" format="N0">
                <ng-template #template let-f>
                  <span [class.manual]="f.manual" [matTooltip]="f.origen">{{ miles(f.base) }}</span>
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="base" tipo="numero" [filtros]="filtrosL" />
                </ng-template>
              </e-column>
              <e-column field="origen" headerText="Origen de la base" width="170" [visible]="false">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="origen" tipo="texto" [filtros]="filtrosL" />
                </ng-template>
              </e-column>
              <e-column field="cesantias" headerText="Cesantías" width="130" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="cesantias" tipo="numero" [filtros]="filtrosL" />
                </ng-template>
              </e-column>
              <e-column field="intereses" headerText="Intereses" width="120" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="intereses" tipo="numero" [filtros]="filtrosL" />
                </ng-template>
              </e-column>
              <e-column field="proyectado" headerText="Proyectado" width="110" [allowFiltering]="false" />
              @if (puedeRegistrar()) {
                <e-column headerText="Acciones" width="100" [allowFiltering]="false" [allowSorting]="false">
                  <ng-template #template let-f>
                    <button
                      mat-icon-button
                      type="button"
                      matTooltip="Cambiar la base"
                      [attr.aria-label]="'Cambiar la base de ' + f.fullname"
                      (click)="$event.stopPropagation(); editarBase(f)"
                    >
                      <mat-icon>edit</mat-icon>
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
            erpVistaGrilla="nomina-cesantias-historial"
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
              <e-column field="ces_ref" headerText="Referencia" width="120" [allowSorting]="false" [allowFiltering]="false" />
              <e-column field="fullname" headerText="Empleado" width="210">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="fullname" tipo="texto" [filtros]="cH.filtros" />
                </ng-template>
              </e-column>
              <e-column field="fondo" headerText="Fondo" width="150" [allowSorting]="false">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="ncss_descripcion" tipo="texto" [filtros]="cH.filtros" />
                </ng-template>
              </e-column>
              <e-column field="c_fecha" headerText="Corte" width="115" type="date" format="dd/MM/yyyy">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="c_fecha" tipo="fecha" [filtros]="cH.filtros" />
                </ng-template>
              </e-column>
              <e-column field="dias" headerText="Días" width="80" textAlign="Right" format="N0" [allowSorting]="false" [allowFiltering]="false" />
              <e-column field="u_salary" headerText="Base" width="130" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="u_salary" tipo="numero" [filtros]="cH.filtros" />
                </ng-template>
              </e-column>
              <e-column field="c_valor_cesantias" headerText="Cesantías" width="130" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="c_valor_cesantias" tipo="numero" [filtros]="cH.filtros" />
                </ng-template>
              </e-column>
              <e-column field="c_interes_cesantias" headerText="Intereses" width="120" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="c_interes_cesantias" tipo="numero" [filtros]="cH.filtros" />
                </ng-template>
              </e-column>
              <e-column field="egreso" headerText="Egreso" width="150" [allowSorting]="false" [allowFiltering]="false" />
              @if (puedeBorrar() || puedePagar()) {
                <e-column headerText="Acciones" width="100" [allowFiltering]="false" [allowSorting]="false">
                  <ng-template #template let-f>
                    @if (f.pagada && puedePagar()) {
                      <button
                        mat-icon-button
                        type="button"
                        matTooltip="Anular la consignación al fondo"
                        [attr.aria-label]="'Anular la consignación de ' + f.ces_ref"
                        [disabled]="ocupado()"
                        (click)="$event.stopPropagation(); anularConsignacion(f)"
                      >
                        <mat-icon>money_off</mat-icon>
                      </button>
                    }
                    @if (!f.pagada && puedeBorrar()) {
                      <button
                        mat-icon-button
                        type="button"
                        matTooltip="Eliminar"
                        [attr.aria-label]="'Eliminar ' + f.ces_ref"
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
          Cesantías registradas sin egreso validado. Consignarlas al fondo genera y valida el egreso a nombre
          del fondo del empleado; los intereses los paga la nómina de enero.
        </p>
        @if (cP.error(); as e) {
          <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
        }
        <div class="contenedor-grilla" [class.cargando]="cP.cargando()">
          <ejs-grid
            #grillaP
            erpVistaGrilla="nomina-cesantias-pendientes"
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
              <e-column field="ces_ref" headerText="Referencia" width="120" [allowSorting]="false" [allowFiltering]="false" />
              <e-column field="fullname" headerText="Empleado" width="210">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="fullname" tipo="texto" [filtros]="cP.filtros" />
                </ng-template>
              </e-column>
              <e-column field="fondo" headerText="Fondo" width="150" [allowSorting]="false" [allowFiltering]="false" />
              <e-column field="anio" headerText="Año" width="90" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="anio" tipo="numero" [filtros]="cP.filtros" />
                </ng-template>
              </e-column>
              <e-column field="dias" headerText="Días" width="80" textAlign="Right" format="N0" [allowSorting]="false" [allowFiltering]="false" />
              <e-column field="base" headerText="Base" width="130" textAlign="Right" format="N0" [allowSorting]="false" [allowFiltering]="false" />
              <e-column field="valor" headerText="Cesantías" width="130" textAlign="Right" format="N0" [allowSorting]="false" [allowFiltering]="false" />
              <e-column field="intereses" headerText="Intereses" width="120" textAlign="Right" format="N0" [allowSorting]="false" [allowFiltering]="false" />
              @if (puedePagar()) {
                <e-column headerText="Acciones" width="100" [allowFiltering]="false" [allowSorting]="false">
                  <ng-template #template let-f>
                    <button
                      mat-icon-button
                      type="button"
                      matTooltip="Consignar al fondo"
                      [attr.aria-label]="'Consignar al fondo ' + f.ces_ref"
                      [disabled]="ocupado()"
                      (click)="$event.stopPropagation(); aConsignar.set(f)"
                    >
                      <mat-icon>payments</mat-icon>
                    </button>
                  </ng-template>
                </e-column>
              }
            </e-columns>
          </ejs-grid>
        </div>
      }
    }

    @if (aConsignar(); as f) {
      <erp-panel-lateral [titulo]="f.ces_ref + ' · ' + f.fullname" subtitulo="Consignar cesantías al fondo" (cerrar)="aConsignar.set(null)">
        <div class="formulario">
          <p class="ayuda">
            Fondo: <strong>{{ f.fondo || 'sin fondo configurado' }}</strong> · año {{ f.anio }} · {{ f.dias }} días.
            El egreso queda a nombre del fondo; sus líneas, a nombre del empleado (pasivo provisionado y la
            diferencia al gasto).
          </p>
          <erp-pago-nomina
            origen="cesantias-fondo"
            [id]="f.ces_rowid"
            titulo="Consignar"
            [neto]="f.valorTexto"
            (pagado)="consignado($event)"
          />
        </div>
      </erp-panel-lateral>
    }

    @if (editandoBase(); as f) {
      <erp-panel-lateral [titulo]="f.fullname" subtitulo="Base de cesantías" (cerrar)="editandoBase.set(null)">
        <div class="formulario">
          <p class="ayuda">
            Base actual: <strong>{{ pesos(f.base) }}</strong> ({{ f.origen }}) · {{ f.dias }} días ·
            cesantías {{ pesos(f.cesantias) }} · intereses {{ pesos(f.intereses) }}.
          </p>
          <mat-form-field>
            <mat-label>Base a registrar</mat-label>
            <input matInput erpMoneda erpAtajo="B" name="base" [(ngModel)]="baseManual" />
            <mat-hint>El servidor recalcula cesantías e intereses con esta base.</mat-hint>
          </mat-form-field>
          @if (errorPanel(); as e) {
            <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
          }
          <div class="acciones">
            @if (f.manual) {
              <button mat-button type="button" (click)="quitarBase(f)">
                <mat-icon>undo</mat-icon> Usar la calculada
              </button>
            }
            <button
              mat-flat-button
              type="button"
              erpAtajo="A"
              [disabled]="ocupado() || !(n(baseManual) > 0)"
              (click)="aplicarBase(f)"
            >
              <mat-icon>check</mat-icon> Aplicar
            </button>
          </div>
          @if (ocupado()) {
            <mat-progress-bar mode="indeterminate" />
          }
        </div>
      </erp-panel-lateral>
    }
  `,
  styles:
    ESTILOS_GRILLA +
    `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: 100%;
      min-height: 0;
    }
    .cabecera,
    .barra-registrar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1rem;
    }
    .barra-registrar {
      justify-content: space-between;
    }
    .corto {
      width: 8rem;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      color: var(--mat-sys-error);
    }
    .aviso-texto {
      color: var(--erp-alerta, #b45309);
    }
    .manual {
      font-weight: 600;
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
      gap: 0.5rem;
    }
  `,
})
export class CesantiasNomina {
  private readonly api = inject(NominaCesantiasApi);
  private readonly apiPagos = inject(NominaPagosApi);
  private readonly sesion = inject(SesionService);
  private readonly snack = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);
  private readonly grillaH = viewChild<GridComponent>('grillaH');
  private readonly grillaP = viewChild<GridComponent>('grillaP');

  protected readonly n = n;
  private readonly hoy = new Date();
  protected readonly anios = [0, 1, 2, 3, 4].map((i) => this.hoy.getFullYear() - i);
  /** Por omisión el año anterior: las cesantías se registran al cerrar el año. */
  protected readonly anio = signal(this.hoy.getFullYear() - 1);
  protected readonly anioCerrado = computed(() => this.anio() < this.hoy.getFullYear());
  protected readonly vista = signal<Vista>('liquidar');
  protected readonly error = signal<string | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly puedeRegistrar = computed(() => this.sesion.tiene('nomina.empleados.write'));
  protected readonly puedeBorrar = computed(() => this.sesion.tiene('nomina.empleados.delete'));
  protected readonly puedePagar = computed(() => this.sesion.tiene('nomina.liquidador.write'));
  protected readonly aConsignar = signal<FilaPendiente | null>(null);
  protected readonly sinVentana = (): string | null => null;
  protected readonly miles = (t: string | number) =>
    Number(t).toLocaleString('es-CO', { maximumFractionDigits: 0 });
  protected readonly pesos = (t: string | number) => '$ ' + this.miles(t);

  // Por liquidar: todas las del año (hasta 500), filtradas en el navegador
  private readonly porLiquidar = signal<CesantiaPorLiquidar[]>([]);
  protected readonly cargandoLiquidar = signal(false);
  /** Filas recalculadas por el servidor con una base manual, por empleado. */
  protected readonly manuales = signal<ReadonlyMap<number, CesantiaPorLiquidar>>(new Map());
  protected readonly filtrosL = new FiltrosGrilla();
  protected readonly filasLiquidar = computed<FilaLiquidar[]>(() => {
    const m = this.manuales();
    return this.porLiquidar().map((c) => {
      const manual = m.get(c.u_rowid);
      return aLiquidar(manual ?? c, !!manual);
    });
  });
  protected readonly liquidarFiltradas = computed(() =>
    this.filasLiquidar().filter((f) => this.filtrosL.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly totalCesantias = computed(() =>
    this.filasLiquidar().reduce((s, f) => s + f.cesantias, 0),
  );
  protected readonly totalIntereses = computed(() =>
    this.filasLiquidar().reduce((s, f) => s + f.intereses, 0),
  );
  protected readonly editandoBase = signal<FilaLiquidar | null>(null);
  protected baseManual = '';

  protected readonly cH = new CargadorGrilla<CesantiaRegistrada, FilaHistorial>(
    (q) => this.api.historialCesantias(this.anio(), q),
    aHistorial,
    ORDENABLES_HISTORIAL_CESANTIAS,
  );
  protected readonly cP = new CargadorGrilla<CesantiaPendienteEgreso, FilaPendiente>(
    (q) => this.api.cesantiasPendientesEgreso(q),
    aPendiente,
    ORDENABLES_CESANTIAS_PENDIENTES,
  );

  constructor() {
    inject(Syncfusion).preparar();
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
    alFiltrar(this.cH as CargadorGrilla<unknown, unknown>, () => this.grillaH());
    alFiltrar(this.cP as CargadorGrilla<unknown, unknown>, () => this.grillaP());
    effect(() => {
      const v = this.vista();
      this.anio();
      untracked(() => void this.cargarVista(v));
    });
  }

  private async cargarVista(v: Vista): Promise<void> {
    this.error.set(null);
    if (v === 'liquidar') {
      await this.cargarPorLiquidar();
      return;
    }
    await (v === 'historial' ? this.cH : this.cP).cargar({ skip: 0, take: 50 });
  }

  private async cargarPorLiquidar(): Promise<void> {
    this.cargandoLiquidar.set(true);
    try {
      this.porLiquidar.set((await this.api.cesantiasPorLiquidar(this.anio())).rowData);
      this.manuales.set(new Map());
    } catch (e) {
      this.porLiquidar.set([]);
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargandoLiquidar.set(false);
    }
  }

  protected recargar(): void {
    void this.cargarVista(this.vista());
  }

  protected editarBase(f: FilaLiquidar): void {
    this.baseManual = String(f.base);
    this.errorPanel.set(null);
    this.editandoBase.set(f);
  }

  protected async aplicarBase(f: FilaLiquidar): Promise<void> {
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      const r = await this.api.calcularCesantia(this.anio(), f.u_rowid, this.baseManual);
      const m = new Map(this.manuales());
      m.set(f.u_rowid, r);
      this.manuales.set(m);
      this.editandoBase.set(null);
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected quitarBase(f: FilaLiquidar): void {
    const m = new Map(this.manuales());
    m.delete(f.u_rowid);
    this.manuales.set(m);
    this.editandoBase.set(null);
  }

  protected async registrar(): Promise<void> {
    const filas = this.filasLiquidar();
    const si = await confirmar(this.dialogo, {
      titulo: 'Registrar cesantías',
      mensaje: `¿Registrar las cesantías de ${this.anio()} de ${filas.length} empleado(s): ${this.pesos(this.totalCesantias())} en cesantías y ${this.pesos(this.totalIntereses())} en intereses? El servidor recalcula los valores.`,
      aceptar: 'Registrar',
    });
    if (!si) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const m = this.manuales();
      const r = await this.api.registrarCesantias(
        this.anio(),
        filas.map((f) => ({
          idUser: f.u_rowid,
          ...(m.has(f.u_rowid) ? { base: m.get(f.u_rowid)?.base } : {}),
        })),
      );
      const omitidos = r.omitidos.length ? `; ${r.omitidos.length} en 0 no se registraron` : '';
      this.snack.open(`${r.message} (${r.rows}${omitidos})`, 'Cerrar', { duration: 6000 });
      this.recargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected consignado(r: { mensaje: string }): void {
    this.aConsignar.set(null);
    this.snack.open(r.mensaje, 'Cerrar', { duration: 8000 });
    this.recargar();
  }

  protected async anularConsignacion(f: FilaHistorial): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Anular la consignación al fondo',
      mensaje: `Se anula el egreso ${f.egreso} (reversa del asiento y del banco) y la cesantía ${f.ces_ref} vuelve a quedar pendiente de pago. Solo se puede con el periodo abierto y sin conciliar el banco.`,
      aceptar: 'Anular la consignación',
      peligro: true,
    });
    if (!si) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.apiPagos.anularPagoNomina('cesantias-fondo', f.ces_rowid);
      this.snack.open(r.mensaje, 'Cerrar', { duration: 8000 });
      this.recargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async eliminar(f: FilaHistorial): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar cesantías',
      mensaje: `¿Eliminar las cesantías de ${this.anio()} de ${f.fullname} (${this.pesos(f.c_valor_cesantias)})?`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.eliminarCesantias(f.u_rowid, this.anio());
      this.snack.open(r.msg, 'Cerrar', { duration: 6000 });
      this.recargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected exportarLiquidar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.liquidarFiltradas().map(({ u_rowid: _i, manual: _m, ...f }) => f),
      `nomina-cesantias-${this.anio()}-por-liquidar`,
    );
  }

  protected exportarHistorial(vista: VistaGrilla, formato: 'excel' | 'csv'): Promise<void> {
    return this.cH.exportar(vista, formato, `nomina-cesantias-${this.anio()}`, (c) => {
      const { ces_rowid: _r, u_rowid: _u, pagada: _p, ...f } = aHistorial(c);
      return f;
    });
  }

  protected exportarPendientes(vista: VistaGrilla, formato: 'excel' | 'csv'): Promise<void> {
    return this.cP.exportar(vista, formato, 'nomina-cesantias-pendientes', (c) => {
      const { ces_rowid: _r, ...f } = aPendiente(c);
      return f;
    });
  }
}
