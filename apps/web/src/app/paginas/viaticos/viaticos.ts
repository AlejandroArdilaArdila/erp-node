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
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import { firstValueFrom } from 'rxjs';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  ResizeService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { BarraFiltrosRapidos } from '../../nucleo/grilla/barra-filtros-rapidos';
import type { OpcionRapida } from '../../nucleo/grilla/filtros-rapidos';
import { CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { formatoPesos } from '../terceros/formato-tercero';
import { type DatosDialogoViatico, DialogoViatico } from './dialogo-viatico';
import { FichaViatico } from './ficha-viatico';
import {
  ESTADOS_VIATICO,
  ORDENABLES_VIATICO,
  type ResumenViaticos,
  type SolicitudViatico,
  type ViaticoFila,
  ViaticosApi,
} from './viaticos-api';
import { Conteo, conteo, formatoMiles } from '../../nucleo/conteo';
import { kpisListado } from '../../nucleo/grilla/kpis-listado';
import { type Indicador, IndicadoresListado } from '../../nucleo/indicadores-listado';

type FilaGrilla = Omit<
  ViaticoFila,
  'montoSolicitado' | 'montoAprobado' | 'montoGastado' | 'saldo'
> & {
  montoSolicitado: number;
  montoAprobado: number;
  montoGastado: number;
  saldo: number | null;
};

const ESTADOS_FILTRO: OpcionFiltro[] = Object.entries(ESTADOS_VIATICO).map(([valor, texto]) => ({
  valor,
  texto,
}));

/**
 * Gastos y viáticos (custom/gastosviaticos/viaticos_list.php): tarjetas de resumen y la grilla del
 * servidor con filtros por columna y exportar. Clic o Enter abre la ficha de consulta en el panel;
 * doble clic o Ctrl+Enter, en su ventana (/v/viaticos/:id). Sin «Ver los viáticos de todos», solo
 * los propios. «Nuevo viático» (N) crea la solicitud; editarla, aprobarla, anularla y eliminarla se
 * hace desde la ficha, junto con el desembolso, la legalización y el cobro del saldo.
 */
@Component({
  selector: 'erp-viaticos',
  imports: [
    Conteo,
    Atajo,
    BarraGrilla,
    BarraFiltrosRapidos,
    IndicadoresListado,
    ClicFila,
    FichaViatico,
    FiltroColumnaComponente,
    GridModule,
    MatButtonModule,
    MatIconModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>receipt_long</mat-icon> Gastos y viáticos</h1>
      <span class="total">{{ c.datos().count | conteo: 'viático' : 'viáticos' }}</span>
      <erp-barra-filtros-rapidos
        [filtros]="c.filtros"
        [opciones]="rapidas"
        campoFecha="fechaSolicitud"
      />
    </header>
    @if (c.error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (kpis.activos()) {
      <erp-indicadores-listado
        [indicadores]="indicadores()"
        [cargando]="kpis.resumen.cargando()"
        [error]="kpis.resumen.error()"
      />
    }
    <div class="contenedor-grilla" [class.cargando]="c.cargando()">
      <ejs-grid
        #grilla
        erpVistaGrilla="viaticos"
        #vista="vistaGrilla"
        [dataSource]="c.datos()"
        locale="es"
        height="100%"
        [allowPaging]="true"
        [pageSettings]="{ pageSize: 100, pageSizes: [50, 100, 200, 500] }"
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
        [urlFila]="urlViatico"
        (clicFila)="abrir($event)"
        (dataStateChange)="c.cargar($event)"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [indicadores]="kpis.permitidos()"
            [filtrosActivos]="c.filtros.filtros().size"
            [ocupado]="c.exportando()"
            (excel)="exportar('excel')"
            (csv)="exportar('csv')"
            (recargar)="recargar()"
            (quitarFiltros)="c.filtros.limpiar()"
          >
            @if (puedeCrear()) {
              <button mat-flat-button erpAtajo="N" [disabled]="creando()" (click)="nuevo()">
                <mat-icon>add</mat-icon> Nuevo viático
              </button>
            }
          </erp-barra-grilla>
        </ng-template>
        <e-columns>
          <e-column
            field="id"
            [isPrimaryKey]="true"
            [visible]="false"
            [showInColumnChooser]="false"
          />
          <e-column field="ref" headerText="Ref." width="140">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ref" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="solicitante" headerText="Solicitante" width="200">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="solicitante" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="descripcion" headerText="Descripción" width="260">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="descripcion" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="fechaSolicitud" headerText="Solicitud" width="120">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fechaSolicitud" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="estadoTexto" headerText="Estado" width="140">
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="estado"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="estadosFiltro"
              />
            </ng-template>
          </e-column>
          <e-column field="montoSolicitado" headerText="Solicitado" width="140" textAlign="Right">
            <ng-template #template let-f>{{ pesos(f.montoSolicitado) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="montoSolicitado" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="montoAprobado" headerText="Aprobado" width="140" textAlign="Right">
            <ng-template #template let-f>{{ pesos(f.montoAprobado) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="montoAprobado" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="montoGastado" headerText="Gastado" width="140" textAlign="Right">
            <ng-template #template let-f>{{ pesos(f.montoGastado) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="montoGastado" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="saldo" headerText="Saldo" width="140" textAlign="Right">
            <ng-template #template let-f>
              @if (f.saldo !== null) {
                <span [class.negativo]="f.saldo < 0">{{ pesos(f.saldo) }}</span>
              }
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="saldo" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="diasAbierto" headerText="Días abierto" width="120" textAlign="Right">
            <ng-template #template let-f>
              @if (f.diasAbierto !== null) {
                <span [class.negativo]="f.diasAbierto > diasAlerta()">{{ f.diasAbierto }}</span>
              }
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="diasAbierto" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="aprobador" headerText="Aprobador" width="180" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="aprobador" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="fechaAprobacion" headerText="Aprobación" width="120" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fechaAprobacion" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="fechaEntrega" headerText="Desembolso" width="120" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fechaEntrega" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="fechaCierre" headerText="Cierre" width="120" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fechaCierre" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="refEgreso" headerText="Egreso" width="150" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="refEgreso" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>

    @if (abierto(); as a) {
      <erp-panel-lateral
        [titulo]="a.ref + (a.solicitante ? ' · ' + a.solicitante : '')"
        subtitulo="Viático"
        [urlVentana]="'/v/viaticos/' + a.id"
        (cerrar)="abierto.set(null)"
      >
        <erp-ficha-viatico
          [id]="a.id"
          (cargada)="abierto.set({ id: a.id, ref: $event.ref, solicitante: $event.solicitante })"
          (cambiada)="recargar()"
          (eliminada)="eliminado()"
        />
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      padding: 1rem 1.5rem;
      height: calc(100vh - 6rem);
      box-sizing: border-box;
    }
    .cabecera {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1rem;
    }
    /* Acciones dentro de la barra de la grilla: sin encogerse ni partir el texto. */
    erp-barra-grilla > button {
      flex-shrink: 0;
      white-space: nowrap;
    }
    .cabecera h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.4rem;
    }
    .total {
      color: var(--mat-sys-on-surface-variant);
    }
    .contenedor-grilla {
      flex: 1;
      min-height: 0;
      transition: opacity 0.15s;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
    .negativo {
      color: var(--mat-sys-error);
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
  `,
})
export class ViaticosPagina {
  private readonly api = inject(ViaticosApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild<VistaGrilla>('vista');

  protected readonly pesos = (v: string | number): string => formatoPesos(String(v));
  protected readonly estadosFiltro = ESTADOS_FILTRO;
  /** Filtros rápidos por etapa del viático (el mismo filtro de la columna Estado). */
  protected readonly rapidas: OpcionRapida[] = [
    { etiqueta: 'Todos', filtros: { estado: null } },
    { etiqueta: 'Borradores', filtros: { estado: { tipo: 'lista', valores: ['0'] } } },
    { etiqueta: 'Por aprobar', filtros: { estado: { tipo: 'lista', valores: ['1'] } } },
    { etiqueta: 'Por desembolsar', filtros: { estado: { tipo: 'lista', valores: ['2'] } } },
    { etiqueta: 'Sin legalizar', filtros: { estado: { tipo: 'lista', valores: ['3'] } } },
    { etiqueta: 'Legalizados', filtros: { estado: { tipo: 'lista', valores: ['4'] } } },
    { etiqueta: 'Anulados', filtros: { estado: { tipo: 'lista', valores: ['5'] } } },
  ];
  /** Días sin legalizar desde los que el viático se marca vencido (configuración del módulo). */
  private readonly diasConfigurados = signal(15);
  protected readonly diasAlerta = computed(
    () => this.kpis.resumen.datos()?.diasAlerta ?? this.diasConfigurados(),
  );
  protected readonly abierto = signal<{ id: number; ref: string; solicitante: string } | null>(
    null,
  );

  protected readonly c = new CargadorGrilla<ViaticoFila, FilaGrilla>(
    (q) => this.api.consultar(q),
    (f) => ({
      ...f,
      montoSolicitado: Number(f.montoSolicitado),
      montoAprobado: Number(f.montoAprobado),
      montoGastado: Number(f.montoGastado),
      saldo: f.saldo === null ? null : Number(f.saldo),
    }),
    ORDENABLES_VIATICO,
  );

  protected readonly kpis = kpisListado<ResumenViaticos>({
    clave: 'viaticos',
    vista: () => this.vista(),
    datos: () => this.c.datos(),
    consulta: () => this.c.consultaActual(),
    pedir: (q) => this.api.resumenFiltrado(q),
  });
  protected readonly indicadores = computed<Indicador[]>(() => {
    const r = this.kpis.resumen.datos();
    const vacio = '—';
    return [
      {
        titulo: 'Por aprobar',
        valor: r ? formatoPesos(r.montoPorAprobar) : vacio,
        detalle: r ? conteo(r.porAprobar, 'solicitud', 'solicitudes') : undefined,
        icono: 'hourglass_top',
        tono: 'aviso',
      },
      {
        titulo: 'Sin legalizar',
        valor: r ? formatoMiles(r.sinLegalizar) : vacio,
        detalle: 'Desembolsados sin legalizar',
        icono: 'pending_actions',
        tono: 'info',
      },
      {
        titulo: 'Saldo abierto',
        valor: r ? formatoPesos(r.saldoAbierto) : vacio,
        detalle: 'Aprobado menos gastado',
        icono: 'account_balance_wallet',
      },
      {
        titulo: 'Vencidos',
        valor: r ? formatoMiles(r.vencidos) : vacio,
        detalle: r ? `Más de ${r.diasAlerta} días sin legalizar` : undefined,
        icono: 'event_busy',
        tono: 'alerta',
      },
      {
        titulo: r ? `Legalizado ${r.anio}` : 'Legalizado en el año',
        valor: r ? formatoPesos(r.legalizadoAnio) : vacio,
        detalle: r ? conteo(r.cantLegalizadoAnio, 'viático', 'viáticos') : undefined,
        icono: 'task_alt',
        tono: 'exito',
      },
    ];
  });

  protected readonly creando = signal(false);
  protected readonly puedeCrear = computed(() =>
    this.sesion.tiene('gastosviaticos.solicitudes.create_viatico'),
  );

  protected readonly urlViatico = (f: FilaGrilla): string => `/v/viaticos/${f.id}`;

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      this.c.filtros.filtros();
      untracked(() => this.c.volverAPrimeraPagina(this.grilla()));
    });
    void this.cargarDiasAlerta();
  }

  /** Para marcar en rojo los días abiertos aunque el usuario tenga ocultos los indicadores. */
  private async cargarDiasAlerta(): Promise<void> {
    try {
      this.diasConfigurados.set((await this.api.resumen()).diasAlerta);
    } catch {
      // Sin el dato se queda en 15, el valor por defecto del módulo.
    }
  }

  protected recargar(): void {
    void this.c.cargar();
  }

  protected abrir(e: RecordClickEventArgs): void {
    const f = e.rowData as FilaGrilla | undefined;
    if (f) this.abierto.set({ id: f.id, ref: f.ref, solicitante: f.solicitante });
  }

  protected async nuevo(): Promise<void> {
    this.creando.set(true);
    try {
      const opciones = await this.api.opciones();
      const yo = this.sesion.usuario()?.id ?? opciones.solicitantes[0]?.id ?? 0;
      const datos = await firstValueFrom(
        this.dialogo
          .open<DialogoViatico, DatosDialogoViatico, SolicitudViatico>(DialogoViatico, {
            data: {
              modo: 'nuevo',
              ref: '',
              opciones,
              estado: 1,
              valores: {
                idSolicitante: yo,
                montoSolicitado: '',
                montoAprobado: '',
                descripcion: '',
                fechaSolicitud: new Date().toLocaleDateString('sv-SE'),
                fechaAprobacion: '',
              },
            },
          })
          .afterClosed(),
      );
      if (!datos) return;
      const r = await this.api.crear(datos);
      this.aviso.open(`${r.ref}: viático creado.`, 'Cerrar', { duration: 5000 });
      this.recargar();
      this.abierto.set({ id: r.id, ref: r.ref, solicitante: '' });
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    } finally {
      this.creando.set(false);
    }
  }

  protected eliminado(): void {
    this.abierto.set(null);
    this.recargar();
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'viaticos', (f) => ({ ...f }));
  }
}
