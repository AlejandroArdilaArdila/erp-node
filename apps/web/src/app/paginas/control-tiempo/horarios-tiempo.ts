import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import {
  FilterService,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { type EstadoHorario, type HorarioEmpleadoFila, HorariosTiempoApi } from './tiempo-api';

const NOMBRES: Record<EstadoHorario, string> = {
  configurado: 'Configurado',
  rotativo: 'Rotativo',
  falta: 'Sin configurar',
};
type Fila = HorarioEmpleadoFila & { estadoTexto: string };

/**
 * Control de tiempo · Estado de horarios (reemplaza custom/integrostime/horarios_list.php, solo
 * lectura): quién tiene jornada de nómina, quién es rotativo (usa Turnos) y a quién le falta. La
 * jornada se configura en la ficha del usuario, pestaña Perfil de Nómina → Jornada horaria; doble
 * clic (o Enter) abre la ficha.
 */
@Component({
  selector: 'erp-horarios-tiempo',
  imports: [
    BarraGrilla,
    ClicFila,
    DecimalPipe,
    FiltroColumnaComponente,
    GridModule,
    MatIconModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>event_available</mat-icon> Estado de horarios</h1>
      <div class="tarjetas" aria-label="Resumen">
        <div class="tarjeta"><span>Configurados</span><strong>{{ cuenta().configurado | number }}</strong></div>
        <div class="tarjeta"><span>Rotativos (Turnos)</span><strong>{{ cuenta().rotativo | number }}</strong></div>
        <div class="tarjeta" [class.alerta]="cuenta().falta > 0">
          <span>Sin configurar</span><strong>{{ cuenta().falta | number }}</strong>
        </div>
      </div>
    </header>
    <p class="nota">
      <mat-icon>info</mat-icon>
      La jornada de cada empleado se configura en su ficha: Perfil de Nómina → Jornada horaria. Doble
      clic o Enter abre la ficha.
    </p>
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="contenedor-grilla" [class.cargando]="cargando()">
      <ejs-grid
        erpVistaGrilla="tiempo-horarios"
        #vista="vistaGrilla"
        [dataSource]="filtradas()"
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
        [urlFila]="urlFila"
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
          <e-column field="nombre" headerText="Empleado" width="260">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="login" headerText="Usuario" width="150">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="login" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="estadoTexto" headerText="Estado" width="150" textAlign="Center">
            <ng-template #template let-fila>
              <span class="estado" [attr.data-estado]="fila.estado">{{ fila.estadoTexto }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="estadoTexto" tipo="lista" [filtros]="filtros" [opciones]="estados" />
            </ng-template>
          </e-column>
          <e-column field="detalle" headerText="Detalle" width="420">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="detalle" tipo="texto" [filtros]="filtros" />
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
      gap: 0.75rem;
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
    .estado {
      padding: 0.1rem 0.5rem;
      font-size: 0.8rem;
      white-space: nowrap;
      background: var(--mat-sys-surface-variant);
      color: var(--mat-sys-on-surface-variant);
    }
    .estado[data-estado='configurado'] {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .estado[data-estado='falta'] {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
  `,
})
export class HorariosTiempo {
  private readonly api = inject(HorariosTiempoApi);
  protected readonly filtros = new FiltrosGrilla();
  protected readonly estados: OpcionFiltro[] = Object.values(NOMBRES).map((t) => ({
    valor: t,
    texto: t,
  }));
  private readonly filas = signal<Fila[]>([]);
  protected readonly filtradas = computed(() =>
    this.filas().filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly cuenta = computed(() => {
    const c: Record<EstadoHorario, number> = { configurado: 0, rotativo: 0, falta: 0 };
    for (const f of this.filas()) c[f.estado]++;
    return c;
  });
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly urlFila = (f: Fila): string => '/v/usuarios/' + f.id;

  constructor() {
    inject(Syncfusion).preparar();
    void this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      this.filas.set(
        (await this.api.estado()).map((f) => ({ ...f, estadoTexto: NOMBRES[f.estado] })),
      );
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): Promise<void> {
    return vista.exportar(
      formato,
      this.filtradas().map((f) => ({
        nombre: f.nombre,
        login: f.login,
        estadoTexto: f.estadoTexto,
        detalle: f.detalle,
      })),
      'tiempo-horarios',
    );
  }
}
