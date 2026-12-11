import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import {
  FilterService,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import { type FilaContacto, type FiltroFamilia, NominaFamiliaApi } from './familia-api';

const FILTROS: { id: FiltroFamilia; titulo: string; atajo: string }[] = [
  { id: 'EMERGENCIA', titulo: 'Emergencia', atajo: 'E' },
  { id: 'CARGO', titulo: 'Hijos y a cargo', atajo: 'H' },
  { id: 'REFERENCIA', titulo: 'Referencias', atajo: 'R' },
  { id: 'TODOS', titulo: 'Todos', atajo: 'D' },
  { id: 'SIN_EMERGENCIA', titulo: 'Sin contacto de emergencia', atajo: 'S' },
];

/**
 * Contactos de los empleados (API de Yeison, GET web/nomina/familia/listado): una fila por persona
 * registrada con los datos del empleado, o los empleados sin contacto de emergencia. Doble clic o
 * Enter abre la ficha del usuario, donde se editan (Perfil de Nómina → Familia).
 *
 * Atajos: E, H, R, D y S cambian el filtro; I incluye retirados.
 */
@Component({
  selector: 'erp-contactos-nomina',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonToggleModule,
    MatIconModule,
    MatProgressBarModule,
    MatSlideToggleModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="cabecera">
      <mat-button-toggle-group
        [value]="filtro()"
        (change)="cambiar($event.value)"
        aria-label="Qué contactos ver"
      >
        @for (f of filtrosTipo; track f.id) {
          <mat-button-toggle [value]="f.id" [erpAtajo]="f.atajo">
            {{ f.titulo }}
            @if (f.id === 'SIN_EMERGENCIA' && sinEmergencia() !== null) {
              ({{ sinEmergencia() }})
            }
          </mat-button-toggle>
        }
      </mat-button-toggle-group>
      <mat-slide-toggle
        erpAtajo="I"
        [checked]="retirados()"
        (change)="retirados.set($event.checked); cargar()"
        >Incluir retirados</mat-slide-toggle
      >
    </div>
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <div class="contenedor-grilla">
      <ejs-grid
        erpVistaGrilla="nomina-contactos"
        #vista="vistaGrilla"
        [dataSource]="filtradas()"
        locale="es"
        height="100%"
        [allowPaging]="true"
        [pageSettings]="{ pageSize: 50, pageSizes: [25, 50, 100, 200] }"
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
        [urlFila]="urlFicha"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="filtros.filtros().size"
            (excel)="exportar(vista, 'excel')"
            (csv)="exportar(vista, 'csv')"
            (recargar)="cargar()"
            (quitarFiltros)="filtros.limpiar()"
          />
        </ng-template>
        <e-columns>
          <e-column field="empleado" headerText="Empleado" width="200">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="empleado" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="cedula" headerText="Cédula" width="120">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="cedula" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="cargo" headerText="Cargo" width="160">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="cargo" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="estado_empleado" headerText="Estado" width="100">
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="estado_empleado"
                tipo="lista"
                [opciones]="opcionesEstado"
                [filtros]="filtros"
              />
            </ng-template>
          </e-column>
          <e-column field="tipo_label" headerText="Tipo" width="190">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="tipo_label" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="nombre" headerText="Nombre" width="200">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="parentesco" headerText="Parentesco / relación" width="170">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="parentesco" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="telefono" headerText="Teléfono" width="130">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="telefono" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="telefono2" headerText="Otro teléfono" width="130" [visible]="false" />
          <e-column field="principal_txt" headerText="Principal" width="90" [allowFiltering]="false" />
          <e-column field="documento_txt" headerText="Documento" width="140" [visible]="false" />
          <e-column
            field="fecha_nacimiento"
            headerText="Nacimiento"
            width="110"
            [visible]="false"
            [allowFiltering]="false"
          />
          <e-column
            field="edad"
            headerText="Edad"
            width="70"
            type="number"
            textAlign="Right"
            [visible]="false"
            [allowFiltering]="false"
          />
          <e-column
            field="dependiente_txt"
            headerText="Dependiente"
            width="100"
            [visible]="false"
            [allowFiltering]="false"
          />
          <e-column
            field="celular_empleado"
            headerText="Celular del empleado"
            width="140"
            [visible]="false"
          />
          <e-column field="direccion" headerText="Dirección" width="200" [visible]="false" />
          <e-column field="observaciones" headerText="Observaciones" width="200" [visible]="false" />
        </e-columns>
      </ejs-grid>
    </div>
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
    .cabecera {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1.5rem;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      color: var(--mat-sys-error);
    }
  `,
})
export class ContactosNomina implements OnInit {
  private readonly api = inject(NominaFamiliaApi);

  protected readonly filtrosTipo = FILTROS;
  protected readonly filtro = signal<FiltroFamilia>('EMERGENCIA');
  protected readonly retirados = signal(false);
  protected readonly filas = signal<FilaContacto[]>([]);
  protected readonly sinEmergencia = signal<number | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly filtros = new FiltrosGrilla();
  protected readonly opcionesEstado: OpcionFiltro[] = [
    { valor: 'Activo', texto: 'Activo' },
    { valor: 'Retirado', texto: 'Retirado' },
  ];
  protected readonly filtradas = computed(() =>
    this.filas().filter((f) => this.filtros.cumple(f as Record<string, unknown>)),
  );
  /** Abre la ficha del usuario (allí, Perfil de Nómina → Familia). */
  protected readonly urlFicha = (f: FilaContacto): string | null =>
    f['fk_user'] ? '/v/usuarios/' + f['fk_user'] : null;

  constructor() {
    inject(Syncfusion).preparar();
  }

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  protected cambiar(f: FiltroFamilia): void {
    this.filtro.set(f);
    void this.cargar();
  }

  async cargar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.contactosFamilia(this.filtro(), this.retirados());
      this.filas.set(r.filas);
      this.sinEmergencia.set(r.sin_emergencia);
    } catch (e) {
      this.filas.set([]);
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(formato, this.filtradas(), `nomina-contactos-${this.filtro().toLowerCase()}`);
  }
}
