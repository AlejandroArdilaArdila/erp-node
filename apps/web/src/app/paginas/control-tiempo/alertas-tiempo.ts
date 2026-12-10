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
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { aFecha, CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import type { FiltroApi } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import {
  type EmpleadoTiempo,
  ORDENABLES_REGISTRO_TIEMPO,
  type PeriodoTiempo,
  type RegistroTiempoFila,
  RegistrosTiempoApi,
  type TipoMarcacion,
} from './tiempo-api';

type Fila = Omit<RegistroTiempoFila, 'fechaHora'> & { fechaHora: Date | null };

const dos = (n: number) => String(n).padStart(2, '0');
const hoy = new Date();
const PRIMERO = `${hoy.getFullYear()}-${dos(hoy.getMonth() + 1)}-01`;
const ULTIMO = (() => {
  const d = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0);
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
})();
/** Solo las marcaciones con alerta de incumplimiento (getAlertas del ERP actual). */
const CON_ALERTA: FiltroApi = { campo: 'alerta', operador: 'igual', valores: ['Sí'] };

/**
 * Control de tiempo · Alertas de incumplimiento (reemplaza custom/integrostime/alertas_list.php):
 * las marcaciones del período que quedaron con alerta (llegada tarde, salida temprana...), con su
 * motivo. Las mismas que muestra Registros con el filtro Alerta = Sí.
 *
 * Atajos: A desde, H hasta, L empleado.
 */
@Component({
  selector: 'erp-alertas-tiempo',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    DecimalPipe,
    FiltroColumnaComponente,
    GridModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>warning</mat-icon> Alertas de incumplimiento</h1>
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
      <div class="tarjetas">
        <div class="tarjeta" [class.alerta]="c.datos().count > 0">
          <span>Alertas encontradas</span><strong>{{ c.datos().count | number }}</strong>
        </div>
      </div>
    </header>
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="contenedor-grilla" [class.cargando]="c.cargando()">
      <ejs-grid
        #grilla
        erpVistaGrilla="tiempo-alertas"
        #vista="vistaGrilla"
        [dataSource]="c.datos()"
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
        (dataStateChange)="c.cargar($event)"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="c.filtros.filtros().size"
            [ocupado]="c.exportando()"
            (excel)="exportar(vista, 'excel')"
            (csv)="exportar(vista, 'csv')"
            (recargar)="recargar()"
            (quitarFiltros)="c.filtros.limpiar()"
          />
        </ng-template>
        <e-columns>
          <e-column
            field="fechaHora"
            headerText="Fecha y hora"
            type="date"
            [format]="{ type: 'date', format: 'dd/MM/yyyy HH:mm' }"
            width="150"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fechaHora" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="empleado" headerText="Empleado" width="240">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="empleado" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="login" headerText="Usuario" width="130" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="login" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="tipo" headerText="Tipo de marcación" width="180">
            <ng-template #template let-fila>
              <span class="tipo" [style.border-color]="colorTipo(fila.tipo)">{{ nombreTipo(fila.tipo) }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="tipo" tipo="lista" [filtros]="c.filtros" [opciones]="opcionesTipo()" />
            </ng-template>
          </e-column>
          <e-column field="motivoAlerta" headerText="Motivo de la alerta" width="420">
            <ng-template #template let-fila>
              <mat-icon class="alerta-icono">warning</mat-icon> {{ fila.motivoAlerta }}
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="motivoAlerta" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="origen" headerText="Origen" width="110" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="origen" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
      min-height: 26rem;
    }
    .cabecera {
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
    .fecha {
      width: 10rem;
    }
    .empleado {
      width: 18rem;
    }
    .tarjetas {
      display: flex;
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
    .alerta-icono {
      font-size: 1.15rem;
      width: 1.15rem;
      height: 1.15rem;
      vertical-align: middle;
      color: #b26a00;
    }
  `,
})
export class AlertasTiempo {
  private readonly api = inject(RegistrosTiempoApi);
  private readonly grilla = viewChild<GridComponent>('grilla');

  protected readonly primero = PRIMERO;
  protected readonly ultimo = ULTIMO;
  protected readonly desde = signal(PRIMERO);
  protected readonly hasta = signal(ULTIMO);
  protected readonly empleado = signal<number | null>(null);
  private readonly periodo = computed<PeriodoTiempo>(() => ({
    desde: this.desde(),
    hasta: this.hasta(),
    empleado: this.empleado(),
    rotativo: '',
  }));
  private readonly tipos = signal<TipoMarcacion[]>([]);
  protected readonly empleados = signal<EmpleadoTiempo[]>([]);
  protected readonly opcionesTipo = computed<OpcionFiltro[]>(() =>
    this.tipos().map((t) => ({ valor: String(t.id), texto: t.descripcion })),
  );
  protected readonly sinVentana = (): string | null => null;
  private readonly errorPropio = signal<string | null>(null);

  protected readonly c = new CargadorGrilla<RegistroTiempoFila, Fila>(
    (q) => this.api.registros(this.periodo(), { ...q, filtros: [...q.filtros, CON_ALERTA] }),
    (f) => ({ ...f, fechaHora: aFecha(f.fechaHora) }),
    ORDENABLES_REGISTRO_TIEMPO,
  );
  protected readonly error = computed(() => this.c.error() ?? this.errorPropio());

  constructor() {
    inject(Syncfusion).preparar();
    void this.cargarCatalogos();
    effect(() => {
      this.periodo();
      untracked(() => void this.recargar(0));
    });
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

  private async cargarCatalogos(): Promise<void> {
    try {
      const r = await this.api.catalogos();
      this.tipos.set(r.tipos);
      this.empleados.set(r.empleados);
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
    if (this.desde() > this.hasta()) {
      this.errorPropio.set('La fecha inicial es posterior a la final.');
      return;
    }
    this.errorPropio.set(null);
    await this.c.cargar(desde === undefined ? undefined : { ...this.c.ultimoEstado, skip: desde });
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(vista, formato, `tiempo-alertas-${this.desde()}-${this.hasta()}`, (f) => ({
      fechaHora: f.fechaHora,
      empleado: f.empleado,
      login: f.login,
      tipo: this.nombreTipo(f.tipo),
      motivoAlerta: f.motivoAlerta,
      origen: f.origen,
    }));
  }
}
