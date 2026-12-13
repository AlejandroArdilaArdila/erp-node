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
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { BarraFiltrosRapidos } from '../../nucleo/grilla/barra-filtros-rapidos';
import type { OpcionRapida } from '../../nucleo/grilla/filtros-rapidos';
import { CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { formatoPesos } from '../terceros/formato-tercero';
import { FichaPedido } from './ficha-pedido';
import { NuevoPedido } from './nuevo-pedido';
import {
  CODIGO_ESTADO_PEDIDO,
  ESTADOS_PEDIDO,
  ORDENABLES_PEDIDO,
  type PedidoFila,
  PedidosApi,
  type ResumenPedidos,
  textoEstadoPedido,
} from './pedidos-api';
import { kpisListado } from '../../nucleo/grilla/kpis-listado';
import { type Indicador, IndicadoresListado } from '../../nucleo/indicadores-listado';
import { conteo, formatoMiles } from '../../nucleo/conteo';
import { BotonEnvioMasivo } from '../correo/boton-envio-masivo';
import { type DocumentoMasivo, EnvioMasivo } from '../correo/envio-masivo';
import { Conteo } from '../../nucleo/conteo';

type FilaGrilla = Omit<PedidoFila, 'totalSinIva' | 'iva' | 'total'> & {
  totalSinIva: number;
  iva: number;
  total: number;
  estadoTexto: string;
  facturadoTexto: string;
};

const ESTADOS_FILTRO: OpcionFiltro[] = Object.entries(ESTADOS_PEDIDO).map(([k, texto]) => ({
  valor: CODIGO_ESTADO_PEDIDO[k as keyof typeof CODIGO_ESTADO_PEDIDO],
  texto,
}));
const FACTURADO_FILTRO: OpcionFiltro[] = [
  { valor: '1', texto: 'Sí' },
  { valor: '0', texto: 'No' },
];

/**
 * Ventas › Pedidos (commande/list.php): pedidos de venta de Dolibarr con filtros por columna, totales
 * de lo filtrado y exportar. Clic o Enter abre la ficha de consulta en el panel; doble clic o
 * Ctrl+Enter, en su ventana (/v/pedidos/:id). Sin «ver todos los clientes» (societe.client.voir),
 * solo los pedidos de los clientes del comercial, como Dolibarr. «Nuevo pedido» (N) crea el
 * borrador; sus productos se agregan en Dolibarr.
 */
@Component({
  selector: 'erp-pedidos',
  imports: [
    Conteo,
    BotonEnvioMasivo,
    EnvioMasivo,
    Atajo,
    BarraGrilla,
    BarraFiltrosRapidos,
    IndicadoresListado,
    ClicFila,
    FichaPedido,
    FiltroColumnaComponente,
    GridModule,
    MatButtonModule,
    MatIconModule,
    NuevoPedido,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>inbox</mat-icon> Pedidos</h1>
      <span class="total">{{ c.datos().count | conteo: 'pedido' : 'pedidos' }}</span>
      <erp-barra-filtros-rapidos [filtros]="c.filtros" [opciones]="rapidas" campoFecha="fecha" />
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
        [selectionSettings]="{ type: 'Multiple', checkboxOnly: true, persistSelection: true }"
        erpVistaGrilla="pedidos"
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
        [urlFila]="urlPedido"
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
            (recargar)="c.cargar()"
            (quitarFiltros)="c.filtros.limpiar()"
          >
            <erp-boton-envio-masivo
              [grilla]="grilla"
              nombre="pedidos"
              (abrir)="masivo.set($event)"
            />
            @if (puedeCrear()) {
              <button mat-flat-button erpAtajo="N" (click)="nuevo()">
                <mat-icon>add</mat-icon> Nuevo pedido
              </button>
            }
          </erp-barra-grilla>
        </ng-template>
        <e-columns>
          <e-column type="checkbox" width="46" />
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
          <e-column field="refCliente" headerText="Ref. del cliente" width="150">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="refCliente" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="tercero" headerText="Cliente" width="240">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="nit" headerText="NIT" width="130" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="nit" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="fecha" headerText="Fecha" width="120">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="entrega" headerText="Entrega" width="120">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="entrega" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="totalSinIva" headerText="Total sin IVA" width="150" textAlign="Right">
            <ng-template #template let-f>{{ pesos(f.totalSinIva) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="totalSinIva" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="iva" headerText="IVA" width="130" textAlign="Right" [visible]="false">
            <ng-template #template let-f>{{ pesos(f.iva) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="iva" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="total" headerText="Total" width="150" textAlign="Right">
            <ng-template #template let-f>{{ pesos(f.total) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="total" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="estadoTexto" headerText="Estado" width="160">
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="estado"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="estadosFiltro"
              />
            </ng-template>
          </e-column>
          <e-column field="facturadoTexto" headerText="Facturado" width="110" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="facturado"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="facturadoFiltro"
              />
            </ng-template>
          </e-column>
          <e-column field="origen" headerText="Origen" width="120" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="origen" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="autor" headerText="Creado por" width="170" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="autor" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="fechaValidacion" headerText="Validado" width="150" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fechaValidacion" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="fechaCierre" headerText="Cerrado" width="150" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fechaCierre" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>
    <div class="pie">
      <span>Total de lo filtrado</span>
      <span>Sin IVA</span>
      <strong class="cifra">{{ pesos(sinIva()) }}</strong>
      <span>Con IVA</span>
      <strong class="cifra">{{ pesos(conIva()) }}</strong>
    </div>

    @if (abierto(); as a) {
      <erp-panel-lateral
        [titulo]="a.id === 0 ? 'Nuevo pedido' : a.ref + (a.tercero ? ' · ' + a.tercero : '')"
        subtitulo="Pedido"
        [urlVentana]="a.id === 0 ? null : '/v/pedidos/' + a.id"
        (cerrar)="cerrar()"
      >
        @if (a.id === 0) {
          <erp-nuevo-pedido (creado)="creado($event)" />
        } @else {
          <erp-ficha-pedido
            [id]="a.id"
            (cargada)="abierto.set({ id: a.id, ref: $event.ref, tercero: $event.tercero })"
            (cambiada)="c.cargar()"
            (eliminada)="eliminado()"
          />
        }
      </erp-panel-lateral>
    }
    @if (masivo(); as docs) {
      <erp-envio-masivo
        url="/api/web/pedidos"
        nombre="pedidos"
        [documentos]="docs"
        (cerrar)="cerrarMasivo()"
      />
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
    /* Acciones dentro de la barra de la grilla: sin encogerse ni partir el texto. */
    erp-barra-grilla > button,
    erp-boton-envio-masivo {
      flex-shrink: 0;
      white-space: nowrap;
    }
    .cabecera {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1rem;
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
    .pie {
      display: flex;
      justify-content: flex-end;
      align-items: baseline;
      gap: 0.75rem;
      white-space: nowrap;
    }
    .cifra {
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
  `,
})
export class PedidosPagina {
  private readonly api = inject(PedidosApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly formulario = viewChild(NuevoPedido);
  private readonly grilla = viewChild<GridComponent>('grilla');
  /** Envío masivo por correo de los elegidos (CO5). */
  protected readonly masivo = signal<DocumentoMasivo[] | null>(null);

  protected cerrarMasivo(): void {
    this.masivo.set(null);
    this.grilla()?.clearSelection();
    void this.c.cargar();
  }
  private readonly vista = viewChild<VistaGrilla>('vista');

  protected readonly pesos = (v: string | number): string => formatoPesos(String(v));
  protected readonly estadosFiltro = ESTADOS_FILTRO;
  /** Filtros rápidos por etapa (los mismos filtros de las columnas Estado y Facturado). */
  protected readonly rapidas: OpcionRapida[] = [
    { etiqueta: 'Todos', filtros: { estado: null, facturado: null } },
    {
      etiqueta: 'Borradores',
      filtros: { estado: { tipo: 'lista', valores: ['0'] }, facturado: null },
    },
    {
      etiqueta: 'Por entregar',
      filtros: { estado: { tipo: 'lista', valores: ['1', '2'] }, facturado: null },
    },
    {
      etiqueta: 'Entregados',
      filtros: { estado: { tipo: 'lista', valores: ['3'] }, facturado: null },
    },
    {
      etiqueta: 'Por facturar',
      filtros: {
        estado: { tipo: 'lista', valores: ['1', '2', '3'] },
        facturado: { tipo: 'lista', valores: ['0'] },
      },
    },
    {
      etiqueta: 'Anulados',
      filtros: { estado: { tipo: 'lista', valores: ['-1'] }, facturado: null },
    },
  ];
  protected readonly facturadoFiltro = FACTURADO_FILTRO;
  protected readonly sinIva = signal('0');
  protected readonly conIva = signal('0');
  protected readonly abierto = signal<{ id: number; ref: string; tercero: string | null } | null>(
    null,
  );

  protected readonly c = new CargadorGrilla<PedidoFila, FilaGrilla>(
    async (q) => {
      const r = await this.api.consultar(q);
      this.sinIva.set(r.sinIva);
      this.conIva.set(r.conIva);
      return r;
    },
    (f) => ({
      ...f,
      totalSinIva: Number(f.totalSinIva),
      iva: Number(f.iva),
      total: Number(f.total),
      estadoTexto: textoEstadoPedido(f.estado, f.facturado),
      facturadoTexto: f.facturado ? 'Sí' : 'No',
    }),
    ORDENABLES_PEDIDO,
  );

  protected readonly kpis = kpisListado<ResumenPedidos>({
    clave: 'pedidos',
    vista: () => this.vista(),
    datos: () => this.c.datos(),
    consulta: () => this.c.consultaActual(),
    pedir: (q) => this.api.resumen(q),
  });
  protected readonly indicadores = computed<Indicador[]>(() => {
    const r = this.kpis.resumen.datos();
    const vacio = '—';
    return [
      {
        titulo: 'Pedidos',
        valor: r ? formatoMiles(r.pedidos) : vacio,
        detalle: r
          ? [
              conteo(r.borradores, 'borrador', 'borradores'),
              conteo(r.anulados, 'anulado', 'anulados'),
            ].join(' · ')
          : undefined,
        icono: 'inbox',
        tono: 'info',
      },
      {
        titulo: 'Total en pedidos',
        valor: r ? formatoPesos(r.total) : vacio,
        detalle: 'Validados a entregados',
        icono: 'functions',
      },
      {
        titulo: 'Por entregar',
        valor: r ? formatoPesos(r.montoPorEntregar) : vacio,
        detalle: r ? conteo(r.porEntregar, 'pedido', 'pedidos') : undefined,
        icono: 'local_shipping',
        tono: 'aviso',
      },
      {
        titulo: 'Entrega atrasada',
        valor: r ? formatoPesos(r.montoAtrasado) : vacio,
        detalle: r ? conteo(r.atrasados, 'pedido vencido', 'pedidos vencidos') : undefined,
        icono: 'event_busy',
        tono: 'alerta',
      },
      {
        titulo: 'Por facturar',
        valor: r ? formatoPesos(r.montoPorFacturar) : vacio,
        detalle: r ? conteo(r.porFacturar, 'pedido', 'pedidos') : undefined,
        icono: 'receipt_long',
        tono: 'exito',
      },
    ];
  });

  protected readonly puedeCrear = computed(() => this.sesion.tiene('commande.creer'));

  protected readonly urlPedido = (f: FilaGrilla): string => `/v/pedidos/${f.id}`;

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      this.c.filtros.filtros();
      untracked(() => this.c.volverAPrimeraPagina(this.grilla()));
    });
  }

  protected abrir(e: RecordClickEventArgs): void {
    const f = e.rowData as FilaGrilla | undefined;
    if (f) this.abierto.set({ id: f.id, ref: f.ref, tercero: f.tercero });
  }

  protected nuevo(): void {
    this.abierto.set({ id: 0, ref: '', tercero: null });
  }

  protected async cerrar(): Promise<void> {
    if (this.formulario()?.sucio()) {
      const ok = await confirmar(this.dialogo, {
        titulo: 'Pedido sin guardar',
        mensaje: 'Si cierra el formulario se pierde lo escrito.',
        aceptar: 'Cerrar sin guardar',
        cancelar: 'Seguir editando',
      });
      if (!ok) return;
    }
    this.abierto.set(null);
  }

  /** Se creó: la grilla lo muestra y el panel pasa a su ficha. */
  protected creado(r: { id: number; ref: string }): void {
    void this.c.cargar();
    this.abierto.set({ id: r.id, ref: r.ref, tercero: null });
  }

  protected eliminado(): void {
    this.abierto.set(null);
    void this.c.cargar();
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'pedidos', (f) => ({
      ...f,
      estado: textoEstadoPedido(f.estado, f.facturado),
      facturado: f.facturado ? 'Sí' : 'No',
    }));
  }
}
