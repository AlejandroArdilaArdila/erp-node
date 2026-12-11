import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import {
  FilterService,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { aFecha } from '../../../nucleo/grilla/cargador-grilla';
import { ClicFila } from '../../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../../nucleo/panel-lateral';
import { mensajeDeError } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import { type FilaFichajeTurnos, type MarcacionTurnos, NominaTurnosApi } from './turnos-api';

interface FilaFichaje {
  idUsuario: number;
  empleado: string;
  fecha: Date | null;
  fechaTexto: string;
  turno: string;
  color: string;
  descripcion: string;
  laborable: string;
  entrada: string;
  salida: string;
  horas: number | null;
  estado: string;
}

const ESTADOS: OpcionFiltro[] = [
  'Fichó',
  'Sin fichaje',
  'Fichó en día no laborable',
  'No aplica',
].map((e) => ({ valor: e, texto: e }));
const SI_NO: OpcionFiltro[] = [
  { valor: 'Sí', texto: 'Sí' },
  { valor: 'No', texto: 'No' },
];

const hora = (f: string | null) => (f ? f.slice(11, 16) : '');
const estado = (f: FilaFichajeTurnos) =>
  f.coincide === 1
    ? 'Fichó'
    : f.coincide === 0
      ? f.es_laborable
        ? 'Sin fichaje'
        : 'Fichó en día no laborable'
      : 'No aplica';

const aFila = (f: FilaFichajeTurnos): FilaFichaje => ({
  idUsuario: f.fk_user,
  empleado: f.empleado,
  fecha: aFecha(f.fecha),
  fechaTexto: f.fecha,
  turno: f.turno_codigo,
  color: f.turno_color || '#607d8b',
  descripcion: f.turno_desc ?? '',
  laborable: f.es_laborable ? 'Sí' : 'No',
  // La salida de un turno nocturno cae al día siguiente: se muestra con su fecha
  entrada: hora(f.entrada),
  salida: f.salida && f.salida.slice(0, 10) !== f.fecha ? `${hora(f.salida)} (+1)` : hora(f.salida),
  horas: f.horas_reales === null ? null : Number(f.horas_reales),
  estado: estado(f),
});

const hoy = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * Informe de fichaje de turnos (turnos.js, "Informe de fichaje"): el turno asignado a cada
 * empleado rotativo contra su marcación real en integrostime, por día. Clic o Enter en una fila
 * abre las marcaciones del día. Confirmar que alguien trabajó sin fichar se hace en el panel del
 * día del cuadro.
 *
 * Atajos: D desde, A hasta.
 */
@Component({
  selector: 'erp-fichaje-turnos',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    GridModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="cabecera">
      <mat-form-field class="fecha" subscriptSizing="dynamic">
        <mat-label>Desde</mat-label>
        <input
          matInput
          erpAtajo="D"
          type="date"
          [value]="inicio()"
          (change)="inicio.set($any($event.target).value)"
        />
      </mat-form-field>
      <mat-form-field class="fecha" subscriptSizing="dynamic">
        <mat-label>Hasta</mat-label>
        <input
          matInput
          erpAtajo="A"
          type="date"
          [value]="fin()"
          (change)="fin.set($any($event.target).value)"
        />
      </mat-form-field>
      <p class="ayuda">
        {{ filtradas().length }} día(s) con turno · {{ sinFichaje() }} laborable(s) sin fichaje
      </p>
    </div>
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="contenedor-grilla" [class.cargando]="cargando()">
      <ejs-grid
        erpVistaGrilla="nomina-turnos-fichaje"
        #vistaG="vistaGrilla"
        [dataSource]="filtradas()"
        locale="es"
        height="100%"
        [allowPaging]="true"
        [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 200] }"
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
        [urlFila]="sinVentana"
        (clicFila)="abrir($event.rowData)"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vistaG"
            [filtrosActivos]="filtros.filtros().size"
            (excel)="exportar(vistaG, 'excel')"
            (csv)="exportar(vistaG, 'csv')"
            (recargar)="recargar()"
            (quitarFiltros)="filtros.limpiar()"
          />
        </ng-template>
        <e-columns>
          <e-column field="empleado" headerText="Empleado" width="200">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="empleado" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="fecha" headerText="Fecha" width="115" type="date" format="dd/MM/yyyy">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="turno" headerText="Turno" width="95" textAlign="Center">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="turno" tipo="texto" [filtros]="filtros" />
            </ng-template>
            <ng-template #template let-data>
              <span class="turno" [style.background]="data.color" [title]="data.descripcion">{{
                data.turno
              }}</span>
            </ng-template>
          </e-column>
          <e-column field="descripcion" headerText="Descripción" width="180" [visible]="false" />
          <e-column field="laborable" headerText="Laborable" width="105">
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="laborable"
                tipo="lista"
                [opciones]="siNo"
                [filtros]="filtros"
              />
            </ng-template>
          </e-column>
          <e-column field="entrada" headerText="Entrada" width="95" [allowFiltering]="false" />
          <e-column field="salida" headerText="Salida" width="105" [allowFiltering]="false" />
          <e-column
            field="horas"
            headerText="Horas reales"
            width="115"
            type="number"
            textAlign="Right"
            format="N2"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="horas" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="estado" headerText="Estado" width="190">
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="estado"
                tipo="lista"
                [opciones]="estados"
                [filtros]="filtros"
              />
            </ng-template>
            <ng-template #template let-data>
              <span
                [class.alerta]="data.estado === 'Sin fichaje' || data.estado.startsWith('Fichó en')"
                >{{ data.estado }}</span
              >
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>

    @if (abierta(); as f) {
      <erp-panel-lateral
        [titulo]="f.empleado"
        [subtitulo]="'Marcaciones del ' + f.fechaTexto.split('-').reverse().join('/')"
        (cerrar)="abierta.set(null)"
      >
        <div class="formulario">
          <p>
            <span class="turno" [style.background]="f.color">{{ f.turno }}</span>
            {{ f.descripcion || 'Sin descripción' }} · {{ f.estado }}
          </p>
          @if (cargandoMarcas()) {
            <mat-progress-bar mode="indeterminate" />
          } @else if (marcaciones().length === 0) {
            <p class="ayuda">Sin marcaciones en integrostime ese día.</p>
          } @else {
            <ul class="lista">
              @for (m of marcaciones(); track $index) {
                <li>
                  <strong>{{ m.tipo_label }}</strong> {{ m.fecha_hora }}
                  <span class="ayuda"
                    >· {{ m.origen || 'sin origen' }}
                    @if (m.observaciones) {
                      · {{ m.observaciones }}
                    }
                  </span>
                </li>
              }
            </ul>
          }
          @if (errorPanel(); as e) {
            <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
          }
          <p class="ayuda">
            Para confirmar que trabajó sin fichar, abra el día en el Cuadro (Enter en la casilla).
          </p>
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
    .cabecera {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1rem;
    }
    .fecha {
      width: 10rem;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      color: var(--mat-sys-error);
    }
    .ayuda {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .alerta {
      color: #b26a00;
      font-weight: 600;
    }
    .turno {
      display: inline-block;
      min-width: 2rem;
      padding: 0.1rem 0.25rem;
      color: #fff;
      font-weight: 600;
      text-align: center;
    }
    .formulario {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      padding: 0.5rem 0;
    }
    .formulario p {
      margin: 0;
    }
    .lista {
      margin: 0;
      padding-left: 1.25rem;
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
    }
  `,
})
export class FichajeTurnos {
  private readonly api = inject(NominaTurnosApi);

  protected readonly estados = ESTADOS;
  protected readonly siNo = SI_NO;
  protected readonly inicio = signal(`${hoy().slice(0, 8)}01`);
  protected readonly fin = signal(hoy());
  protected readonly error = signal<string | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly cargando = signal(false);
  protected readonly cargandoMarcas = signal(false);
  protected readonly sinVentana = (): string | null => null;

  private readonly filas = signal<FilaFichaje[]>([]);
  protected readonly filtros = new FiltrosGrilla();
  protected readonly filtradas = computed(() =>
    this.filas().filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly sinFichaje = computed(
    () => this.filtradas().filter((f) => f.estado === 'Sin fichaje').length,
  );

  protected readonly abierta = signal<FilaFichaje | null>(null);
  protected readonly marcaciones = signal<MarcacionTurnos[]>([]);

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      this.inicio();
      this.fin();
      untracked(() => void this.cargar());
    });
  }

  private async cargar(): Promise<void> {
    const inicio = this.inicio();
    const fin = this.fin();
    if (!inicio || !fin) return;
    this.cargando.set(true);
    this.error.set(null);
    try {
      this.filas.set((await this.api.informeFichajeTurnos(inicio, fin)).map(aFila));
    } catch (e) {
      this.filas.set([]);
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected recargar(): void {
    void this.cargar();
  }

  protected async abrir(fila: unknown): Promise<void> {
    const f = fila as FilaFichaje | undefined;
    if (!f) return;
    this.abierta.set(f);
    this.marcaciones.set([]);
    this.errorPanel.set(null);
    this.cargandoMarcas.set(true);
    try {
      const m = await this.api.marcacionesDiaTurnos(f.idUsuario, f.fechaTexto);
      if (this.abierta() === f) this.marcaciones.set(m);
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.cargandoMarcas.set(false);
    }
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filtradas().map(({ idUsuario: _i, color: _c, fechaTexto: _t, ...f }) => f),
      `nomina-turnos-fichaje-${this.inicio()}-${this.fin()}`,
    );
  }
}
