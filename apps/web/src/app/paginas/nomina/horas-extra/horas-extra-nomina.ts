import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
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
import { mensajeDeError, SesionService } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import { NominaHorasExtraApi, type SolicitudHorasExtra } from './horas-extra-api';

type Vista = 'pendientes' | 'historial';

const ESTADO: Record<string, string> = {
  pendiente: 'Pendiente',
  aprobado: 'Aprobada',
  rechazado: 'Rechazada',
};
const ESTADOS: OpcionFiltro[] = [
  { valor: 'Aprobada', texto: 'Aprobada' },
  { valor: 'Rechazada', texto: 'Rechazada' },
];

interface FilaHoras {
  id: number;
  empleado: string;
  fecha: Date | null;
  hora_desde: string;
  hora_hasta: string;
  solicitadas: number;
  actividad: string;
  estado: string;
  aprobadas: number | null;
  aprobador: string;
  decidida: Date | null;
  comentario: string;
  creada: Date | null;
}

const aFila = (s: SolicitudHorasExtra): FilaHoras => ({
  id: s.id,
  empleado: s.empleado,
  fecha: aFecha(s.fecha),
  hora_desde: s.hora_desde,
  hora_hasta: s.hora_hasta,
  solicitadas: Number(s.horas_solicitadas) || 0,
  actividad: s.actividad ?? '',
  estado: ESTADO[s.estado] ?? s.estado,
  aprobadas: s.horas_aprobadas === null ? null : Number(s.horas_aprobadas),
  aprobador: s.aprobador,
  decidida: s.fecha_aprobacion ? new Date(s.fecha_aprobacion.replace(' ', 'T')) : null,
  comentario: s.comentario_aprobacion ?? '',
  creada: s.date_creation ? new Date(s.date_creation.replace(' ', 'T')) : null,
});

const horasTexto = (h: number) =>
  h.toLocaleString('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

/**
 * Aprobación de horas extra (el menú "Horas extra pendientes" de custom/nomina): las solicitudes
 * que el empleado registra en integrostime; nómina decide cuántas de las horas solicitadas se
 * pagan (de 0 a las solicitadas, con hasta 2 decimales) o las rechaza. La categoría (diurna,
 * nocturna, dominical) la pone la nómina al liquidar. Ver: nomina.horas_extra.read; decidir:
 * nomina.horas_extra.write.
 *
 * Atajos: clic o Enter en una fila pendiente abre el panel; en el panel, H horas, M comentario,
 * P aprobar y X rechazar.
 */
@Component({
  selector: 'erp-horas-extra-nomina',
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
    MatProgressBarModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="cabecera">
      <mat-button-toggle-group
        [value]="vista()"
        (change)="vista.set($event.value)"
        aria-label="Vista"
      >
        <mat-button-toggle value="pendientes">Pendientes</mat-button-toggle>
        <mat-button-toggle value="historial">Historial</mat-button-toggle>
      </mat-button-toggle-group>
      <mat-form-field class="fecha" subscriptSizing="dynamic">
        <mat-label>Desde</mat-label>
        <input
          matInput
          type="date"
          [value]="inicio()"
          (change)="inicio.set($any($event.target).value)"
        />
      </mat-form-field>
      <mat-form-field class="fecha" subscriptSizing="dynamic">
        <mat-label>Hasta</mat-label>
        <input matInput type="date" [value]="fin()" (change)="fin.set($any($event.target).value)" />
      </mat-form-field>
      <p class="ayuda">
        {{ filas().length }} solicitud(es) · {{ horas(totalSolicitadas()) }} h solicitadas
        @if (vista() === 'historial') {
          · {{ horas(totalAprobadas()) }} h aprobadas
        }
      </p>
    </div>
    @if (vista() === 'pendientes') {
      <p class="ayuda">
        Las registra el empleado en integrostime. Abra una para aprobar las horas que se pagan
        (hasta las solicitadas) o rechazarla; la nómina las clasifica y paga al liquidar.
      </p>
    }
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <!-- Una grilla por vista: Syncfusion no rehace las columnas si cambian después de crearse -->
    @for (v of [vista()]; track v) {
      <div class="contenedor-grilla" [class.cargando]="cargando()">
        <ejs-grid
          [erpVistaGrilla]="'nomina-horas-extra-' + v"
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
          (clicFila)="alClicFila($event)"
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
            <e-column field="empleado" headerText="Empleado" width="210">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="empleado" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="fecha" headerText="Fecha" width="115" type="date" format="dd/MM/yyyy">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="hora_desde" headerText="Desde" width="90" [allowFiltering]="false" />
            <e-column field="hora_hasta" headerText="Hasta" width="90" [allowFiltering]="false" />
            <e-column
              field="solicitadas"
              headerText="Solicitadas"
              width="110"
              type="number"
              textAlign="Right"
              format="N2"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="solicitadas" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="actividad" headerText="Actividad" width="240">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="actividad" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="creada"
              headerText="Registrada"
              width="150"
              type="date"
              format="dd/MM/yyyy HH:mm"
              [visible]="false"
              [allowFiltering]="false"
            />
            @if (v === 'historial') {
              <e-column field="estado" headerText="Estado" width="120">
                <ng-template #filterTemplate>
                  <erp-filtro-columna
                    campo="estado"
                    tipo="lista"
                    [opciones]="estados"
                    [filtros]="filtros"
                  />
                </ng-template>
              </e-column>
              <e-column
                field="aprobadas"
                headerText="Aprobadas"
                width="110"
                type="number"
                textAlign="Right"
                format="N2"
              >
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="aprobadas" tipo="numero" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="aprobador" headerText="Decidió" width="170">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="aprobador" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column
                field="decidida"
                headerText="Decidida"
                width="150"
                type="date"
                format="dd/MM/yyyy HH:mm"
                [allowFiltering]="false"
              />
              <e-column field="comentario" headerText="Comentario" width="220">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="comentario" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
            }
          </e-columns>
        </ejs-grid>
      </div>
    }

    @if (decidiendo(); as f) {
      <erp-panel-lateral
        [titulo]="f.empleado"
        subtitulo="Decidir horas extra"
        (cerrar)="decidiendo.set(null)"
      >
        <div class="formulario">
          <p class="ayuda">
            {{ fechaTexto(f.fecha) }} de {{ f.hora_desde }} a {{ f.hora_hasta }} ·
            <strong>{{ horas(f.solicitadas) }} h solicitadas</strong>
          </p>
          @if (f.actividad) {
            <p class="actividad">{{ f.actividad }}</p>
          }
          <mat-form-field>
            <mat-label>Horas que se pagan</mat-label>
            <input
              matInput
              erpAtajo="H"
              name="horas"
              inputmode="decimal"
              (focus)="$any($event.target).select()"
              [ngModel]="horasAprobar()"
              (ngModelChange)="horasAprobar.set($event)"
            />
            <mat-hint>De 0 a {{ horas(f.solicitadas) }}, con hasta 2 decimales.</mat-hint>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Comentario</mat-label>
            <textarea
              matInput
              erpAtajo="M"
              name="comentario"
              rows="3"
              [(ngModel)]="comentario"
            ></textarea>
          </mat-form-field>
          @if (errorPanel(); as e) {
            <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
          }
          <div class="acciones">
            <button
              mat-stroked-button
              type="button"
              erpAtajo="X"
              [disabled]="ocupado()"
              (click)="rechazar(f)"
            >
              <mat-icon>block</mat-icon> Rechazar
            </button>
            <button
              mat-flat-button
              type="button"
              erpAtajo="P"
              [disabled]="ocupado() || !horasValidas()"
              (click)="aprobar(f)"
            >
              <mat-icon>check</mat-icon> Aprobar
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
    .actividad {
      margin: 0;
      white-space: pre-wrap;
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
export class HorasExtraNomina {
  private readonly api = inject(NominaHorasExtraApi);
  private readonly sesion = inject(SesionService);
  private readonly snack = inject(MatSnackBar);

  protected readonly estados = ESTADOS;
  protected readonly vista = signal<Vista>('pendientes');
  protected readonly inicio = signal('');
  protected readonly fin = signal('');
  protected readonly error = signal<string | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly puedeDecidir = computed(() => this.sesion.tiene('nomina.horas_extra.write'));
  protected readonly sinVentana = (): string | null => null;
  protected readonly horas = horasTexto;
  protected readonly fechaTexto = (d: Date | null) => (d ? d.toLocaleDateString('es-CO') : '');

  private readonly solicitudes = signal<FilaHoras[]>([]);
  protected readonly filtros = new FiltrosGrilla();
  protected readonly filas = computed(() => this.solicitudes());
  protected readonly filtradas = computed(() =>
    this.filas().filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly totalSolicitadas = computed(() =>
    this.filtradas().reduce((s, f) => s + f.solicitadas, 0),
  );
  protected readonly totalAprobadas = computed(() =>
    this.filtradas().reduce((s, f) => s + (f.aprobadas ?? 0), 0),
  );

  protected readonly decidiendo = signal<FilaHoras | null>(null);
  protected readonly horasAprobar = signal('');
  protected comentario = '';
  /** Lo que acepta el servidor: hasta 3 enteros y 2 decimales, sin pasar las solicitadas. */
  protected readonly horasValidas = computed(() => {
    const t = this.normalizarHoras(this.horasAprobar());
    const f = this.decidiendo();
    return !!f && /^\d{1,3}(\.\d{1,2})?$/.test(t) && Number(t) <= f.solicitadas;
  });

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      this.vista();
      this.inicio();
      this.fin();
      untracked(() => void this.cargar());
    });
  }

  private normalizarHoras(t: string): string {
    return String(t ?? '')
      .trim()
      .replace(',', '.');
  }

  private async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const r = await this.api.horasExtra(this.vista(), this.inicio(), this.fin());
      this.solicitudes.set(r.map(aFila));
    } catch (e) {
      this.solicitudes.set([]);
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected recargar(): void {
    void this.cargar();
  }

  protected alClicFila(e: { rowData?: unknown }): void {
    if (this.vista() !== 'pendientes' || !this.puedeDecidir() || this.ocupado()) return;
    const f = e.rowData as FilaHoras | undefined;
    if (!f) return;
    this.horasAprobar.set(String(f.solicitadas));
    this.comentario = '';
    this.errorPanel.set(null);
    this.decidiendo.set(f);
  }

  private async decidir(f: FilaHoras, accion: () => Promise<unknown>, mensaje: string) {
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      await accion();
      this.snack.open(mensaje, 'Cerrar', { duration: 5000 });
      this.decidiendo.set(null);
      this.solicitudes.set(this.solicitudes().filter((s) => s.id !== f.id));
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected aprobar(f: FilaHoras): Promise<void> {
    const h = this.normalizarHoras(this.horasAprobar());
    return this.decidir(
      f,
      () => this.api.aprobarHorasExtra(f.id, h, this.comentario),
      `Aprobadas ${horasTexto(Number(h))} h de ${f.empleado}`,
    );
  }

  protected rechazar(f: FilaHoras): Promise<void> {
    return this.decidir(
      f,
      () => this.api.rechazarHorasExtra(f.id, this.comentario),
      `Rechazadas las horas extra de ${f.empleado}`,
    );
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    const historial = this.vista() === 'historial';
    void vista.exportar(
      formato,
      this.filtradas().map(
        ({ id: _i, estado, aprobadas, aprobador, decidida, comentario, ...f }) =>
          historial ? { ...f, estado, aprobadas, aprobador, decidida, comentario } : f,
      ),
      `nomina-horas-extra-${this.vista()}`,
    );
  }
}
