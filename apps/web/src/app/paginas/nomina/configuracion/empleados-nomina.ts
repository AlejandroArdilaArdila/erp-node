import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  type OnInit,
  signal,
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
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { CargadorGrilla } from '../../../nucleo/grilla/cargador-grilla';
import { ClicFila } from '../../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../../nucleo/panel-lateral';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import { EditorEmpleadoNomina } from './editor-empleado-nomina';
import { type EmpleadoNomina, NominaConfiguracionApi, ORDENABLES_EMPLEADOS } from './configuracion-api';
import { type Opcion } from '../comun/api-comun';

/** Fila de la grilla: la cuenta de pago (de RRHH y Banco) en columnas. */
interface FilaEmpleado extends EmpleadoNomina {
  banco: string;
  tipoCuenta: string;
  numeroCuenta: string;
  aviso: string;
}

const aFila = (f: EmpleadoNomina): FilaEmpleado => ({
  ...f,
  banco: f.cuentaPago.banco,
  tipoCuenta: f.cuentaPago.tipoCuentaTexto,
  numeroCuenta: f.cuentaPago.numero,
  aviso: f.cuentaPago.aviso ?? '',
});

/**
 * Empleados de la nómina con su cuenta de pago (Configuraciones → "Bonos y Deducciones" e
 * "Información bancaria básica" de custom/nomina/configuracion.php, en una sola grilla). La cuenta
 * del empleado es la predeterminada de RRHH y Banco (fuente única); la grilla avisa a quien no
 * tiene. Clic o Enter en un empleado: panel con su cuenta, bonos y deducciones.
 */
@Component({
  selector: 'erp-empleados-nomina',
  imports: [
    BarraGrilla,
    ClicFila,
    EditorEmpleadoNomina,
    FiltroColumnaComponente,
    GridModule,
    MatIconModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (c.error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="contenedor-grilla" [class.cargando]="c.cargando()">
      <ejs-grid
        #grilla
        erpVistaGrilla="nomina-empleados"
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
        (clicFila)="abrir($event)"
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
          <e-column field="nombre" headerText="Trabajador" width="260">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="cedula" headerText="Cédula" width="140">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="cedula" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="banco" headerText="Banco del empleado" width="200">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="banco" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="tipoCuenta" headerText="Tipo de cuenta" width="170">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="tipoCuenta" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="numeroCuenta" headerText="N° de cuenta" width="170">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="numeroCuenta" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="aviso" headerText="RRHH y Banco" width="200" [allowSorting]="false" [allowFiltering]="false">
            <ng-template #template let-f>
              @if (f.aviso) {
                <span class="aviso-cuenta" [title]="f.aviso"><mat-icon>warning</mat-icon> {{ f.aviso }}</span>
              }
            </ng-template>
          </e-column>
          <e-column field="cuentaEmpresa" headerText="Cuenta de la empresa para pagar" width="230">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="cuentaEmpresa" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="login" headerText="Usuario" width="140" [visible]="false" [allowSorting]="false" [allowFiltering]="false" />
        </e-columns>
      </ejs-grid>
    </div>
    @if (abierto(); as e) {
      <erp-panel-lateral
        [titulo]="e.nombre"
        subtitulo="Configuración de nómina del empleado"
        [urlVentana]="'/v/usuarios/' + e.id"
        (cerrar)="abierto.set(null)"
      >
        @for (x of [e]; track x.id) {
          <erp-editor-empleado-nomina
          [empleado]="x"
          [cuentasEmpresa]="cuentasEmpresa()"
          (guardado)="c.cargar()"
        />
        }
      </erp-panel-lateral>
    }
  `,
  styles: [
    ESTILOS_GRILLA,
    `
      .aviso-cuenta {
        display: inline-flex;
        align-items: center;
        gap: 0.25rem;
        color: var(--mat-sys-error);
      }
      .aviso-cuenta mat-icon {
        font-size: 1.1rem;
        width: 1.1rem;
        height: 1.1rem;
      }
    `,
  ],
})
export class EmpleadosNomina implements OnInit {
  private readonly api = inject(NominaConfiguracionApi);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);

  protected readonly cuentasEmpresa = signal<Opcion[]>([]);
  protected readonly abierto = signal<FilaEmpleado | null>(null);

  protected readonly c = new CargadorGrilla<EmpleadoNomina, FilaEmpleado>(
    async (q) => {
      const r = await this.api.empleados(q);
      this.cuentasEmpresa.set(r.cuentasEmpresa);
      return r;
    },
    aFila,
    ORDENABLES_EMPLEADOS,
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

  /** Doble clic: la ficha del usuario (con su perfil de nómina) en otra pestaña. */
  protected readonly urlFila = (f: FilaEmpleado): string | null => '/v/usuarios/' + f.id;

  protected abrir(e: RecordClickEventArgs): void {
    const f = e.rowData as FilaEmpleado | undefined;
    if (f) this.abierto.set(f);
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'nomina-empleados', (e) => {
      const f = aFila(e);
      return {
        nombre: f.nombre,
        cedula: f.cedula,
        banco: f.banco,
        tipoCuenta: f.tipoCuenta,
        numeroCuenta: f.numeroCuenta,
        aviso: f.aviso,
        cuentaEmpresa: f.cuentaEmpresa,
        login: f.login,
      };
    });
  }
}
