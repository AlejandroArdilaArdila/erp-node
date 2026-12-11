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
import { mensajeDeError, SesionService } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import { PagoNomina } from '../pagos/pago-nomina';
import { type AnticipoPrimaEmpleado, type EstadisticasPrimas, type LiquidacionAnticipoPrima, NominaPrimasApi, ORDENABLES_ANTICIPOS_PRIMA, ORDENABLES_HISTORIAL_PRIMAS, ORDENABLES_PRIMAS_PENDIENTES_EGRESO, type PrimaPendienteEgreso, type PrimaPorRegistrar, type PrimaRegistradaEmpleado, type SemestrePrimas } from './primas-api';

type Vista = 'registrar' | 'historial' | 'pendientes' | 'anticipos';

const n = (v: string | number | null | undefined) => Number(v ?? 0) || 0;

interface FilaRegistrar {
  u_rowid: number;
  fullname: string;
  ue_cedula: string;
  ingreso: Date | null;
  dias_trabajados: number;
  dias_descuento: number;
  descuentos: string;
  dias_liquidados: number;
  num_nominas: number;
  salario: number;
  auxilio: number;
  base_calculo: number;
  /** Base que se registra: la calculada o la digitada a mano. */
  base: number;
  manual: boolean;
  /** Prima del servidor; con base manual, estimada (base × días ÷ 360). */
  prima: number;
  anticipado: number;
  u_novedades: string;
  variacion: string;
}

interface FilaHistorial {
  ref: string;
  anio: number;
  semestre: number;
  periodo: string;
  total_empleados: number;
  valor_prima: number;
  pagadas: number;
  usuarios: PrimaRegistradaEmpleado[];
}

interface FilaDetalle {
  ref: string;
  fullname: string;
  cedula: string;
  fechaingreso: Date | null;
  dias_trabajados: number;
  base_prima: number;
  valor_prima: number;
  egreso: string;
}

interface FilaPendiente {
  pri_rowid: number;
  pri_ref: string;
  fullname: string;
  anio: number;
  semestre: number;
  periodo: string;
  dias_trabajados: number;
  base_prima: number;
  valor_prima: number;
}

interface FilaAnticipo {
  fk_user: number;
  fullname: string;
  cedula: string;
  dias: number;
  base: number;
  causado: number;
  anticipado: number;
  disponible: number;
  liquidada: boolean;
  nota: string;
  /** Prima creada sin pagar que se puede pagar aquí con egreso (id de llx_prima y saldo). */
  primaPagable: { id: number; ref: string; saldo: string; dias: number } | null;
}

const refPrima = (id: number) => `PRI-${String(id).padStart(5, '0')}`;

const aHistorial = (s: SemestrePrimas): FilaHistorial => ({
  ref: s.ref,
  anio: s.anio,
  semestre: s.semestre,
  periodo: s.periodo,
  total_empleados: s.total_empleados,
  valor_prima: n(s.valor_prima),
  pagadas: s.usuarios.filter((u) => u.egreso_estado === 10).length,
  usuarios: s.usuarios,
});

const aPendiente = (p: PrimaPendienteEgreso): FilaPendiente => ({
  pri_rowid: p.pri_rowid,
  pri_ref: p.pri_ref,
  fullname: p.fullname,
  anio: p.anio,
  semestre: p.semestre,
  periodo: p.periodo,
  dias_trabajados: p.dias_trabajados,
  base_prima: n(p.base_prima),
  valor_prima: n(p.valor_prima),
});

const aAnticipo = (a: AnticipoPrimaEmpleado): FilaAnticipo => ({
  fk_user: a.fk_user,
  fullname: a.fullname,
  cedula: a.cedula ?? '',
  dias: a.dias,
  base: n(a.base),
  causado: n(a.causado),
  anticipado: n(a.anticipado),
  disponible: n(a.disponible),
  liquidada: a.liquidada,
  nota: a.nota,
  primaPagable: a.prima_creada?.pagable
    ? {
        id: a.prima_creada.id,
        ref: a.prima_creada.ref,
        saldo: a.prima_creada.saldo,
        dias: a.prima_creada.dias,
      }
    : null,
});

const hoy = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Filas de la liquidación previa del anticipo. */
const FILAS_LIQUIDACION: Array<[keyof LiquidacionAnticipoPrima, string, boolean?]> = [
  ['causado', 'Prima causada al corte'],
  ['anticipado', 'Ya anticipado'],
  ['disponible', 'Disponible para anticipar', true],
  ['valor', 'Valor del anticipo'],
  ['retencion', 'Retención en la fuente'],
  ['neto', 'Neto a pagar', true],
  ['provision_usada', 'Provisión usada'],
  ['gasto', 'Gasto (lo que pasa de la provisión)'],
  ['saldo_provision', 'Saldo de la provisión'],
];

/**
 * Primas de servicios (el menú "Liquidar Prima" de custom/nomina): primas del semestre por
 * registrar (el servidor recalcula días y valor; aquí solo se puede cambiar la base a mano),
 * historial por semestre con su detalle y eliminar, pendientes de pago y anticipos (cuánto se puede
 * anticipar y cómo se contabilizaría; la prima creada y sin pagar se paga con egreso desde aquí).
 * Registrar anticipos sigue en el ERP actual.
 *
 * Atajos: G registrar primas; en los paneles, B base y A aplicar / calcular.
 */
@Component({
  selector: 'erp-primas-nomina',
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
        <mat-button-toggle value="registrar">Por registrar</mat-button-toggle>
        <mat-button-toggle value="historial">Historial</mat-button-toggle>
        <mat-button-toggle value="pendientes">Pendientes de pago</mat-button-toggle>
        <mat-button-toggle value="anticipos">Anticipos</mat-button-toggle>
      </mat-button-toggle-group>
      @if (vista() === 'registrar' || vista() === 'anticipos') {
        <mat-form-field class="corto" subscriptSizing="dynamic">
          <mat-label>Año</mat-label>
          <mat-select [value]="anio()" (valueChange)="anio.set($event)">
            @for (a of anios; track a) {
              <mat-option [value]="a">{{ a }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field class="corto ancho" subscriptSizing="dynamic">
          <mat-label>Semestre</mat-label>
          <mat-select [value]="semestre()" (valueChange)="semestre.set($event)">
            <mat-option [value]="1">Enero - Junio</mat-option>
            <mat-option [value]="2">Julio - Diciembre</mat-option>
          </mat-select>
        </mat-form-field>
      }
      @if (estadisticas(); as e) {
        <div class="tarjetas" [attr.aria-label]="'Primas del semestre ' + e.semestre + ' de ' + e.year">
          <div class="tarjeta"><span>Empleados</span><strong>{{ e.empleados }}</strong></div>
          <div class="tarjeta"><span>Registradas</span><strong>{{ e.total_registros }}</strong></div>
          <div class="tarjeta"><span>Pendientes de pago</span><strong>{{ e.pendientes_pago }}</strong></div>
          <div class="tarjeta ancha"><span>Valor pendiente</span><strong>{{ e.valor_pendiente }}</strong></div>
        </div>
      }
    </div>
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    @switch (vista()) {
      @case ('registrar') {
        <div class="barra-registrar">
          <p class="ayuda">
            {{ filasRegistrar().length }} empleado(s) con nóminas liquidadas en el semestre y sin prima
            registrada · total <strong>{{ pesos(totalRegistrar()) }}</strong>.
            @if (manuales().size) {
              {{ manuales().size }} con base manual.
            }
            @if (totalServidor() > 500) {
              <span class="aviso-texto">El servidor tiene {{ totalServidor() }}; se muestran los primeros 500.</span>
            }
          </p>
          @if (puedeRegistrar()) {
            <button
              mat-flat-button
              type="button"
              erpAtajo="G"
              [disabled]="ocupado() || !filasRegistrar().length"
              (click)="registrar()"
            >
              <mat-icon>save</mat-icon> Registrar primas
            </button>
          }
        </div>
        <div class="contenedor-grilla" [class.cargando]="cargandoRegistrar()">
          <ejs-grid
            erpVistaGrilla="nomina-primas-registrar"
            #vistaR="vistaGrilla"
            [dataSource]="registrarFiltradas()"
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
                [vista]="vistaR"
                [filtrosActivos]="filtrosR.filtros().size"
                (excel)="exportarRegistrar(vistaR, 'excel')"
                (csv)="exportarRegistrar(vistaR, 'csv')"
                (recargar)="recargar()"
                (quitarFiltros)="filtrosR.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="fullname" headerText="Empleado" width="210">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="fullname" tipo="texto" [filtros]="filtrosR" />
                </ng-template>
              </e-column>
              <e-column field="ue_cedula" headerText="Cédula" width="120">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="ue_cedula" tipo="texto" [filtros]="filtrosR" />
                </ng-template>
              </e-column>
              <e-column field="ingreso" headerText="Ingreso" width="115" type="date" format="dd/MM/yyyy">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="ingreso" tipo="fecha" [filtros]="filtrosR" />
                </ng-template>
              </e-column>
              <e-column field="dias_trabajados" headerText="Días" width="80" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="dias_trabajados" tipo="numero" [filtros]="filtrosR" />
                </ng-template>
              </e-column>
              <e-column field="dias_descuento" headerText="Días descontados" width="130" textAlign="Right" format="N0">
                <ng-template #template let-f>
                  <span [matTooltip]="f.descuentos">{{ f.dias_descuento }}</span>
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="dias_descuento" tipo="numero" [filtros]="filtrosR" />
                </ng-template>
              </e-column>
              <e-column field="dias_liquidados" headerText="Días liquidados" width="120" textAlign="Right" format="N0" [visible]="false">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="dias_liquidados" tipo="numero" [filtros]="filtrosR" />
                </ng-template>
              </e-column>
              <e-column field="num_nominas" headerText="Nóminas" width="95" textAlign="Right" format="N0" [visible]="false">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="num_nominas" tipo="numero" [filtros]="filtrosR" />
                </ng-template>
              </e-column>
              <e-column field="salario" headerText="Salario promedio" width="140" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="salario" tipo="numero" [filtros]="filtrosR" />
                </ng-template>
              </e-column>
              <e-column field="auxilio" headerText="Auxilio" width="110" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="auxilio" tipo="numero" [filtros]="filtrosR" />
                </ng-template>
              </e-column>
              <e-column field="base" headerText="Base" width="130" textAlign="Right" format="N0">
                <ng-template #template let-f>
                  <span [class.manual]="f.manual" [matTooltip]="f.manual ? 'Base digitada a mano (calculada: ' + pesos(f.base_calculo) + ')' : ''">{{ miles(f.base) }}</span>
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="base" tipo="numero" [filtros]="filtrosR" />
                </ng-template>
              </e-column>
              <e-column field="prima" headerText="Prima" width="130" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="prima" tipo="numero" [filtros]="filtrosR" />
                </ng-template>
              </e-column>
              <e-column field="anticipado" headerText="Anticipado" width="120" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="anticipado" tipo="numero" [filtros]="filtrosR" />
                </ng-template>
              </e-column>
              <e-column field="u_novedades" headerText="Novedades" width="260" [visible]="false">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="u_novedades" tipo="texto" [filtros]="filtrosR" />
                </ng-template>
              </e-column>
              <e-column field="variacion" headerText="Variación salarial" width="140" [allowFiltering]="false" />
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
            erpVistaGrilla="nomina-primas-historial"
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
              <e-column field="ref" headerText="Referencia" width="120">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="ref" tipo="texto" [filtros]="cH.filtros" />
                </ng-template>
              </e-column>
              <e-column field="anio" headerText="Año" width="90" textAlign="Right" format="N0" [visible]="false">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="anio" tipo="numero" [filtros]="cH.filtros" />
                </ng-template>
              </e-column>
              <e-column field="semestre" headerText="Semestre" width="100" textAlign="Right" format="N0" [visible]="false">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="semestre" tipo="numero" [filtros]="cH.filtros" />
                </ng-template>
              </e-column>
              <e-column field="periodo" headerText="Periodo" width="200" [allowSorting]="false" [allowFiltering]="false" />
              <e-column field="total_empleados" headerText="Empleados" width="110" textAlign="Right" format="N0" [allowSorting]="false" [allowFiltering]="false" />
              <e-column field="valor_prima" headerText="Valor" width="140" textAlign="Right" format="N0" [allowSorting]="false" [allowFiltering]="false" />
              <e-column field="pagadas" headerText="Pagadas" width="100" textAlign="Right" format="N0" [allowSorting]="false" [allowFiltering]="false" />
              <e-column headerText="Acciones" width="110" [allowFiltering]="false" [allowSorting]="false">
                <ng-template #template let-f>
                  <button
                    mat-icon-button
                    type="button"
                    matTooltip="Ver el detalle"
                    [attr.aria-label]="'Detalle de las primas ' + f.ref"
                    (click)="$event.stopPropagation(); verDetalle(f)"
                  >
                    <mat-icon>visibility</mat-icon>
                  </button>
                  @if (puedeBorrar() && !f.pagadas) {
                    <button
                      mat-icon-button
                      type="button"
                      matTooltip="Eliminar las primas del semestre"
                      [attr.aria-label]="'Eliminar las primas ' + f.ref"
                      [disabled]="ocupado()"
                      (click)="$event.stopPropagation(); eliminar(f)"
                    >
                      <mat-icon>delete</mat-icon>
                    </button>
                  }
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
        </div>
      }
      @case ('pendientes') {
        <p class="ayuda">
          Primas registradas sin egreso validado; el valor es el saldo después de los anticipos. Se pagan
          con egreso en la vista Anticipos (eligiendo su semestre) o en la nómina.
        </p>
        @if (cP.error(); as e) {
          <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
        }
        <div class="contenedor-grilla" [class.cargando]="cP.cargando()">
          <ejs-grid
            #grillaP
            erpVistaGrilla="nomina-primas-pendientes"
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
              <e-column field="pri_rowid" headerText="Referencia" width="120" textAlign="Left">
                <ng-template #template let-f>{{ f.pri_ref }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="pri_rowid" tipo="numero" [filtros]="cP.filtros" />
                </ng-template>
              </e-column>
              <e-column field="fullname" headerText="Empleado" width="210">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="fullname" tipo="texto" [filtros]="cP.filtros" />
                </ng-template>
              </e-column>
              <e-column field="anio" headerText="Año" width="90" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="anio" tipo="numero" [filtros]="cP.filtros" />
                </ng-template>
              </e-column>
              <e-column field="semestre" headerText="Semestre" width="100" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="semestre" tipo="numero" [filtros]="cP.filtros" />
                </ng-template>
              </e-column>
              <e-column field="dias_trabajados" headerText="Días" width="80" textAlign="Right" format="N0" [allowSorting]="false" [allowFiltering]="false" />
              <e-column field="base_prima" headerText="Base" width="130" textAlign="Right" format="N0" [allowSorting]="false" [allowFiltering]="false" />
              <e-column field="valor_prima" headerText="Por pagar" width="130" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="valor_prima" tipo="numero" [filtros]="cP.filtros" />
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
        </div>
      }
      @case ('anticipos') {
        <p class="ayuda">
          Prima causada al {{ corte() }} (o al cierre del semestre), lo ya anticipado y lo que se puede
          anticipar. La prima ya creada en "Crear Primas" y sin pagar se paga aquí con egreso. Registrar
          el anticipo (egreso) sigue en el ERP actual.
        </p>
        @if (cA.error(); as e) {
          <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
        }
        <div class="contenedor-grilla" [class.cargando]="cA.cargando()">
          <ejs-grid
            #grillaA
            erpVistaGrilla="nomina-primas-anticipos"
            #vistaA="vistaGrilla"
            [dataSource]="cA.datos()"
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
            (dataStateChange)="cA.cargar($event)"
            [urlFila]="sinVentana"
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vistaA"
                [filtrosActivos]="cA.filtros.filtros().size"
                [ocupado]="cA.exportando()"
                (excel)="exportarAnticipos(vistaA, 'excel')"
                (csv)="exportarAnticipos(vistaA, 'csv')"
                (recargar)="recargar()"
                (quitarFiltros)="cA.filtros.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="fullname" headerText="Empleado" width="210">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="fullname" tipo="texto" [filtros]="cA.filtros" />
                </ng-template>
              </e-column>
              <e-column field="cedula" headerText="Cédula" width="120">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="cedula" tipo="texto" [filtros]="cA.filtros" />
                </ng-template>
              </e-column>
              <e-column field="dias" headerText="Días" width="80" textAlign="Right" format="N0" [allowSorting]="false" [allowFiltering]="false" />
              <e-column field="base" headerText="Base" width="130" textAlign="Right" format="N0" [allowSorting]="false" [allowFiltering]="false" />
              <e-column field="causado" headerText="Causado" width="130" textAlign="Right" format="N0" [allowSorting]="false" [allowFiltering]="false" />
              <e-column field="anticipado" headerText="Anticipado" width="120" textAlign="Right" format="N0" [allowSorting]="false" [allowFiltering]="false" />
              <e-column field="disponible" headerText="Disponible" width="130" textAlign="Right" format="N0" [allowSorting]="false" [allowFiltering]="false" />
              <e-column field="nota" headerText="Nota" width="260" [allowSorting]="false" [allowFiltering]="false" />
              <e-column headerText="Acciones" width="100" [allowFiltering]="false" [allowSorting]="false">
                <ng-template #template let-f>
                  @if (f.primaPagable && puedeRegistrar()) {
                    <button
                      mat-icon-button
                      type="button"
                      matTooltip="Pagar con egreso"
                      [attr.aria-label]="'Pagar con egreso la prima de ' + f.fullname"
                      (click)="$event.stopPropagation(); aPagar.set(f)"
                    >
                      <mat-icon>payments</mat-icon>
                    </button>
                  }
                  @if (f.disponible > 0) {
                    <button
                      mat-icon-button
                      type="button"
                      matTooltip="Calcular un anticipo"
                      [attr.aria-label]="'Calcular un anticipo de ' + f.fullname"
                      (click)="$event.stopPropagation(); abrirAnticipo(f)"
                    >
                      <mat-icon>calculate</mat-icon>
                    </button>
                  }
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
        </div>
      }
    }

    @if (editandoBase(); as f) {
      <erp-panel-lateral [titulo]="f.fullname" subtitulo="Base de la prima" (cerrar)="editandoBase.set(null)">
        <div class="formulario">
          <p class="ayuda">
            Calculada: <strong>{{ pesos(f.base_calculo) }}</strong> (salario promedio
            {{ pesos(f.salario) }} + auxilio {{ pesos(f.auxilio) }}) · {{ f.dias_trabajados }} días.
          </p>
          <mat-form-field>
            <mat-label>Base a registrar</mat-label>
            <input matInput erpMoneda erpAtajo="B" name="base" [(ngModel)]="baseManual" />
            <mat-hint>El servidor recalcula los días y la prima con esta base.</mat-hint>
          </mat-form-field>
          <p class="ayuda">
            Prima estimada: <strong>{{ pesos(estimada(f)) }}</strong> (base × días ÷ 360)
          </p>
          <div class="acciones">
            @if (f.manual) {
              <button mat-button type="button" (click)="quitarBase(f)">
                <mat-icon>undo</mat-icon> Usar la calculada
              </button>
            }
            <button mat-flat-button type="button" erpAtajo="A" [disabled]="!(n(baseManual) > 0)" (click)="aplicarBase(f)">
              <mat-icon>check</mat-icon> Aplicar
            </button>
          </div>
        </div>
      </erp-panel-lateral>
    }

    @if (detalle(); as d) {
      <erp-panel-lateral [titulo]="d.fila.periodo" [subtitulo]="'Primas ' + d.fila.ref" (cerrar)="detalle.set(null)">
        <div class="detalle">
          <ejs-grid
            erpVistaGrilla="nomina-primas-detalle"
            #vistaD="vistaGrilla"
            [dataSource]="detalleFiltrado()"
            locale="es"
            height="100%"
            [allowSorting]="true"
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
                [filtrosActivos]="filtrosD.filtros().size"
                (excel)="exportarDetalle(vistaD, 'excel')"
                (csv)="exportarDetalle(vistaD, 'csv')"
                (recargar)="recargar()"
                (quitarFiltros)="filtrosD.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="ref" headerText="Referencia" width="110">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="ref" tipo="texto" [filtros]="filtrosD" />
                </ng-template>
              </e-column>
              <e-column field="fullname" headerText="Empleado" width="200">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="fullname" tipo="texto" [filtros]="filtrosD" />
                </ng-template>
              </e-column>
              <e-column field="cedula" headerText="Cédula" width="120" [visible]="false">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="cedula" tipo="texto" [filtros]="filtrosD" />
                </ng-template>
              </e-column>
              <e-column field="dias_trabajados" headerText="Días" width="80" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="dias_trabajados" tipo="numero" [filtros]="filtrosD" />
                </ng-template>
              </e-column>
              <e-column field="base_prima" headerText="Base" width="130" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="base_prima" tipo="numero" [filtros]="filtrosD" />
                </ng-template>
              </e-column>
              <e-column field="valor_prima" headerText="Prima" width="130" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="valor_prima" tipo="numero" [filtros]="filtrosD" />
                </ng-template>
              </e-column>
              <e-column field="egreso" headerText="Egreso" width="140">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="egreso" tipo="texto" [filtros]="filtrosD" />
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
        </div>
      </erp-panel-lateral>
    }

    @if (aPagar(); as f) {
      @if (f.primaPagable; as p) {
        <erp-panel-lateral [titulo]="p.ref + ' · ' + f.fullname" subtitulo="Pagar la prima con egreso" (cerrar)="aPagar.set(null)">
          <div class="formulario">
            <p class="ayuda">
              Prima creada en "Crear Primas" ({{ p.dias }} días) menos lo anticipado en el semestre
              ({{ pesos(f.anticipado) }}). La nota de causación toma la provisión del empleado hasta el
              valor a pagar y el faltante va al gasto de prima. Con el egreso, la nómina ya no la paga.
            </p>
            <erp-pago-nomina origen="prima" [id]="p.id" titulo="Pagar la prima" [neto]="p.saldo" (pagado)="primaPagada($event)" />
          </div>
        </erp-panel-lateral>
      }
    }

    @if (anticipo(); as a) {
      <erp-panel-lateral [titulo]="a.fila.fullname" subtitulo="Anticipo de prima" (cerrar)="anticipo.set(null)">
        <div class="formulario">
          <p class="ayuda">Disponible: <strong>{{ pesos(a.fila.disponible) }}</strong></p>
          <mat-form-field>
            <mat-label>Fecha del pago</mat-label>
            <input matInput type="date" name="fecha" [(ngModel)]="fechaAnticipo" />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Valor (vacío: todo lo disponible)</mat-label>
            <input matInput erpMoneda name="valor" [(ngModel)]="valorAnticipo" />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Retención en la fuente</mat-label>
            <input matInput erpMoneda name="retencion" [(ngModel)]="retencionAnticipo" />
          </mat-form-field>
          <div class="acciones">
            <button mat-flat-button type="button" erpAtajo="A" [disabled]="ocupado() || !fechaAnticipo" (click)="calcularAnticipo(a.fila)">
              <mat-icon>calculate</mat-icon> Calcular
            </button>
          </div>
          @if (ocupado()) {
            <mat-progress-bar mode="indeterminate" />
          }
          @if (a.error) {
            <p class="error" role="alert"><mat-icon>error</mat-icon> {{ a.error }}</p>
          }
          @if (a.datos; as d) {
            <table class="liquidacion">
              <tbody>
                @for (x of filasLiquidacion; track x[0]) {
                  @if (d[x[0]] !== undefined) {
                    <tr [class.total]="x[2]">
                      <th scope="row">{{ x[1] }}</th>
                      <td>{{ x[0] === 'retencion' ? '− ' : '' }}{{ pesos($any(d[x[0]])) }}</td>
                    </tr>
                  }
                }
              </tbody>
            </table>
            @if (d.desde) {
              <p class="ayuda">{{ d.dias }} días del {{ dma(d.desde) }} al {{ dma(d.hasta ?? '') }} · base {{ pesos(d.base ?? 0) }}.</p>
            }
          }
          <p class="ayuda">Registrar el egreso del anticipo sigue en el ERP actual.</p>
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
    .corto.ancho {
      width: 13rem;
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
    .detalle {
      height: 100%;
      min-height: 24rem;
    }
    .acciones {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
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
export class PrimasNomina {
  private readonly api = inject(NominaPrimasApi);
  private readonly sesion = inject(SesionService);
  private readonly snack = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);
  private readonly grillaH = viewChild<GridComponent>('grillaH');
  private readonly grillaP = viewChild<GridComponent>('grillaP');
  private readonly grillaA = viewChild<GridComponent>('grillaA');

  protected readonly n = n;
  private readonly hoyFecha = new Date();
  protected readonly anios = [0, 1, 2, 3].map((i) => this.hoyFecha.getFullYear() - i);
  protected readonly anio = signal(this.hoyFecha.getFullYear());
  protected readonly semestre = signal(this.hoyFecha.getMonth() < 6 ? 1 : 2);
  protected readonly vista = signal<Vista>('registrar');
  protected readonly estadisticas = signal<EstadisticasPrimas | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly puedeRegistrar = computed(() => this.sesion.tiene('nomina.liquidador.write'));
  protected readonly puedeBorrar = computed(() => this.sesion.tiene('nomina.liquidador.delete'));
  protected readonly sinVentana = (): string | null => null;
  protected readonly filasLiquidacion = FILAS_LIQUIDACION;
  protected readonly miles = (t: string | number) =>
    Number(t).toLocaleString('es-CO', { maximumFractionDigits: 0 });
  protected readonly pesos = (t: string | number) => '$ ' + this.miles(t);
  /** AAAA-MM-DD → DD/MM/AAAA. */
  protected readonly dma = (f: string) => f.split('-').reverse().join('/');

  // Por registrar: todas las del semestre (hasta 500), filtradas en el navegador
  private readonly porRegistrar = signal<PrimaPorRegistrar[]>([]);
  protected readonly totalServidor = signal(0);
  protected readonly cargandoRegistrar = signal(false);
  /** Bases digitadas a mano, por empleado (texto decimal). */
  protected readonly manuales = signal<ReadonlyMap<number, string>>(new Map());
  protected readonly filtrosR = new FiltrosGrilla();
  protected readonly filasRegistrar = computed<FilaRegistrar[]>(() => {
    const m = this.manuales();
    return this.porRegistrar().map((p) => {
      const manual = m.get(p.u_rowid);
      const base = manual !== undefined ? n(manual) : n(p.base_calculo);
      return {
        u_rowid: p.u_rowid,
        fullname: p.fullname,
        ue_cedula: p.ue_cedula ?? '',
        ingreso: aFecha(p.ue_fechaingreso),
        dias_trabajados: p.dias_trabajados,
        dias_descuento: p.dias_descuento,
        descuentos: p.dias_descuento_detalle.map((d) => `${d.dias} ${d.tipo}`).join(' · '),
        dias_liquidados: p.dias_liquidados,
        num_nominas: p.num_nominas,
        salario: n(p.u_salary),
        auxilio: n(p.auxilio_transporte),
        base_calculo: n(p.base_calculo),
        base,
        manual: manual !== undefined,
        prima: manual !== undefined ? Math.round((base * p.dias_trabajados) / 360) : n(p.pagoPrima),
        anticipado: n(p.anticipado),
        u_novedades: p.u_novedades,
        variacion: p.has_variation ? 'Sí' : '',
      };
    });
  });
  protected readonly registrarFiltradas = computed(() =>
    this.filasRegistrar().filter((f) => this.filtrosR.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly totalRegistrar = computed(() =>
    this.filasRegistrar().reduce((s, f) => s + f.prima, 0),
  );
  protected readonly editandoBase = signal<FilaRegistrar | null>(null);
  protected baseManual = '';

  protected readonly detalle = signal<{ fila: FilaHistorial } | null>(null);
  protected readonly filtrosD = new FiltrosGrilla();
  protected readonly detalleFiltrado = computed<FilaDetalle[]>(() =>
    (this.detalle()?.fila.usuarios ?? [])
      .map((u) => ({
        ref: refPrima(u.rowid),
        fullname: u.fullname,
        cedula: u.cedula ?? '',
        fechaingreso: aFecha(u.fechaingreso),
        dias_trabajados: u.dias_trabajados,
        base_prima: n(u.base_prima),
        valor_prima: n(u.valor_prima),
        egreso: u.ref_egreso ? `${u.ref_egreso}${u.egreso_estado === 10 ? '' : ' (borrador)'}` : '',
      }))
      .filter((f) => this.filtrosD.cumple(f as unknown as Record<string, unknown>)),
  );

  protected readonly anticipo = signal<{
    fila: FilaAnticipo;
    datos: LiquidacionAnticipoPrima | null;
    error: string | null;
  } | null>(null);
  protected readonly corte = signal('');
  protected fechaAnticipo = hoy();
  protected valorAnticipo = '';
  protected retencionAnticipo = '';

  protected readonly cH = new CargadorGrilla<SemestrePrimas, FilaHistorial>(
    (q) => this.api.historialPrimas(q),
    aHistorial,
    ORDENABLES_HISTORIAL_PRIMAS,
  );
  protected readonly cP = new CargadorGrilla<PrimaPendienteEgreso, FilaPendiente>(
    (q) => this.api.primasPendientesEgreso(q),
    aPendiente,
    ORDENABLES_PRIMAS_PENDIENTES_EGRESO,
  );
  protected readonly cA = new CargadorGrilla<AnticipoPrimaEmpleado, FilaAnticipo>(
    (q) => this.api.anticiposPrima(this.anio(), this.semestre(), q),
    aAnticipo,
    ORDENABLES_ANTICIPOS_PRIMA,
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
    alFiltrar(this.cA as CargadorGrilla<unknown, unknown>, () => this.grillaA());
    // Vista, año o semestre cambiados: recargar la vista y las tarjetas
    effect(() => {
      const v = this.vista();
      this.anio();
      this.semestre();
      untracked(() => {
        void this.cargarVista(v);
        void this.cargarEstadisticas();
      });
    });
  }

  private async cargarVista(v: Vista): Promise<void> {
    this.error.set(null);
    if (v === 'registrar') {
      await this.cargarPorRegistrar();
      return;
    }
    const c = (v === 'historial' ? this.cH : v === 'pendientes' ? this.cP : this.cA) as CargadorGrilla<
      unknown,
      unknown
    >;
    await c.cargar({ skip: 0, take: 50 });
    if (v === 'anticipos') {
      const fin = this.semestre() === 1 ? `${this.anio()}-06-30` : `${this.anio()}-12-31`;
      const h = hoy();
      this.corte.set((h < fin ? h : fin).split('-').reverse().join('/'));
    }
  }

  private async cargarPorRegistrar(): Promise<void> {
    this.cargandoRegistrar.set(true);
    try {
      const r = await this.api.primasPorRegistrar(this.anio(), this.semestre());
      this.porRegistrar.set(r.rowData);
      this.totalServidor.set(r.count);
      this.manuales.set(new Map());
    } catch (e) {
      this.porRegistrar.set([]);
      this.totalServidor.set(0);
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargandoRegistrar.set(false);
    }
  }

  private async cargarEstadisticas(): Promise<void> {
    try {
      this.estadisticas.set(await this.api.estadisticasPrimas(this.anio(), this.semestre()));
    } catch {
      this.estadisticas.set(null);
    }
  }

  protected recargar(): void {
    void this.cargarVista(this.vista());
    void this.cargarEstadisticas();
  }

  protected editarBase(f: FilaRegistrar): void {
    this.baseManual = String(f.base);
    this.editandoBase.set(f);
  }

  protected estimada(f: FilaRegistrar): number {
    return Math.round((n(this.baseManual) * f.dias_trabajados) / 360);
  }

  protected aplicarBase(f: FilaRegistrar): void {
    const m = new Map(this.manuales());
    if (n(this.baseManual) === f.base_calculo) m.delete(f.u_rowid);
    else m.set(f.u_rowid, this.baseManual);
    this.manuales.set(m);
    this.editandoBase.set(null);
  }

  protected quitarBase(f: FilaRegistrar): void {
    const m = new Map(this.manuales());
    m.delete(f.u_rowid);
    this.manuales.set(m);
    this.editandoBase.set(null);
  }

  protected async registrar(): Promise<void> {
    const filas = this.filasRegistrar();
    const periodo = `${this.semestre() === 1 ? 'Enero - Junio' : 'Julio - Diciembre'} ${this.anio()}`;
    const si = await confirmar(this.dialogo, {
      titulo: 'Registrar primas',
      mensaje: `¿Registrar la prima de ${periodo} de ${filas.length} empleado(s) por ${this.pesos(this.totalRegistrar())}? El servidor recalcula días y valores.`,
      aceptar: 'Registrar',
    });
    if (!si) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const m = this.manuales();
      const r = await this.api.registrarPrimas(
        this.anio(),
        this.semestre(),
        filas.map((f) => ({
          idUser: f.u_rowid,
          ...(m.has(f.u_rowid) ? { base: m.get(f.u_rowid) } : {}),
          annotation: f.u_novedades,
        })),
      );
      this.snack.open(`${r.message} (${r.registradas})`, 'Cerrar', { duration: 6000 });
      this.recargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected verDetalle(f: FilaHistorial): void {
    this.filtrosD.limpiar();
    this.detalle.set({ fila: f });
  }

  protected async eliminar(f: FilaHistorial): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar primas',
      mensaje: `¿Eliminar las ${f.total_empleados} primas de ${f.periodo} (${this.pesos(f.valor_prima)})?`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.eliminarPrimasSemestre(f.anio, f.semestre);
      this.snack.open(r.msg, 'Cerrar', { duration: 6000 });
      this.recargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  /** Prima creada que se está pagando con egreso (panel lateral). */
  protected readonly aPagar = signal<FilaAnticipo | null>(null);

  protected primaPagada(r: { mensaje: string }): void {
    this.aPagar.set(null);
    this.snack.open(r.mensaje, 'Cerrar', { duration: 6000 });
    this.recargar();
  }

  protected abrirAnticipo(f: FilaAnticipo): void {
    this.fechaAnticipo = hoy();
    this.valorAnticipo = '';
    this.retencionAnticipo = '';
    this.anticipo.set({ fila: f, datos: null, error: null });
  }

  protected async calcularAnticipo(f: FilaAnticipo): Promise<void> {
    this.ocupado.set(true);
    try {
      const d = await this.api.liquidarAnticipoPrima({
        fkUser: f.fk_user,
        fecha: this.fechaAnticipo,
        valor: this.valorAnticipo,
        retencion: this.retencionAnticipo,
        anio: this.anio(),
        semestre: this.semestre(),
      });
      this.anticipo.set({ fila: f, datos: d, error: d.status === 0 ? d.msg : null });
    } catch (e) {
      this.anticipo.set({ fila: f, datos: null, error: mensajeDeError(e) });
    } finally {
      this.ocupado.set(false);
    }
  }

  protected exportarRegistrar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.registrarFiltradas().map(({ u_rowid: _i, manual: _m, ...f }) => f),
      `nomina-primas-${this.anio()}-${this.semestre()}-por-registrar`,
    );
  }

  protected exportarHistorial(vista: VistaGrilla, formato: 'excel' | 'csv'): Promise<void> {
    return this.cH.exportar(vista, formato, 'nomina-primas-historial', (s) => {
      const { usuarios: _u, ...f } = aHistorial(s);
      return f;
    });
  }

  protected exportarDetalle(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(formato, this.detalleFiltrado(), `nomina-primas-${this.detalle()?.fila.ref ?? ''}`);
  }

  protected exportarPendientes(vista: VistaGrilla, formato: 'excel' | 'csv'): Promise<void> {
    return this.cP.exportar(vista, formato, 'nomina-primas-pendientes', aPendiente);
  }

  protected exportarAnticipos(vista: VistaGrilla, formato: 'excel' | 'csv'): Promise<void> {
    return this.cA.exportar(vista, formato, 'nomina-primas-anticipos', aAnticipo);
  }
}
