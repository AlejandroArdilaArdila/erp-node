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
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  ResizeService,
  type RowDataBoundEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { BarraFiltrosRapidos } from '../../nucleo/grilla/barra-filtros-rapidos';
import type { OpcionRapida } from '../../nucleo/grilla/filtros-rapidos';
import { CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { type EgresoRegistrado } from '../compras/compras-api';
import { PagoAProveedor } from '../compras/pago-a-proveedor';
import { formatoPesos } from '../terceros/formato-tercero';
import { AnticipoForm } from './anticipo-form';
import { EgresoLibreForm } from './egreso-libre-form';
import { ESTADOS_EGRESO, FichaEgreso, TIPOS_EGRESO } from './ficha-egreso';
import {
  type EgresoFila,
  type EgresoLibreRegistrado,
  EgresosApi,
  ORDENABLES_EGRESO,
  type ResumenEgresos,
} from './egresos-api';
import { kpisListado } from '../../nucleo/grilla/kpis-listado';
import { type Indicador, IndicadoresListado } from '../../nucleo/indicadores-listado';
import { conteo, formatoMiles } from '../../nucleo/conteo';
import { BotonEnvioMasivo } from '../correo/boton-envio-masivo';
import { type DocumentoMasivo, EnvioMasivo } from '../correo/envio-masivo';
import { Conteo } from '../../nucleo/conteo';

const TIPOS_FILTRO: OpcionFiltro[] = [
  { valor: '1', texto: 'Pago' },
  { valor: '2', texto: 'Anticipo' },
  { valor: '3', texto: 'Libre' },
];
const ESTADOS_FILTRO: OpcionFiltro[] = [
  { valor: '0', texto: 'Borrador' },
  { valor: '10', texto: 'Validado' },
  { valor: '20', texto: 'Anulado' },
];

type FilaGrilla = Omit<EgresoFila, 'valor'> & {
  valor: number;
  tipoTexto: string;
  estadoTexto: string;
};

type Panel = { modo: 'nuevo'; que: 'libre' | 'anticipo' | 'pago' } | { modo: 'ficha'; id: number };

/**
 * Comprobantes de egreso (reemplaza contabilidad_list.php?action=egresos): listado del servidor de
 * todos los tipos y orígenes, con filtros por columna, total del valor filtrado y exportar; clic o
 * Enter en un egreso → ficha en el panel con medios de pago, facturas, líneas y asiento.
 * En la ficha, lo pagado, las líneas y el asiento van en grillas con filtros, exportar y vista
 * (claves `egreso-pagado`, `egreso-lineas` y `egreso-asiento`); los totales del asiento, bajo su grilla.
 *
 * Gestionar: pago a proveedor (una o varias facturas), anticipo y egreso libre nuevos; anular un
 * libre o anticipo validado, un pago simple de facturas o un borrador que dejó integros. Los que
 * generó Nómina o Gastos y viáticos se gestionan allí (la ficha lo dice).
 *
 * Corrige integros: el tipo Libre se muestra y se filtra (integros lo pintaba como "Anticipo").
 *
 * Teclas: P pago a proveedor, T anticipo, N egreso libre; en la ficha X anular, Esc cierra.
 */
@Component({
  selector: 'erp-egresos',
  imports: [
    Conteo,
    BotonEnvioMasivo,
    EnvioMasivo,
    AnticipoForm,
    Atajo,
    BarraGrilla,
    BarraFiltrosRapidos,
    IndicadoresListado,
    EgresoLibreForm,
    FichaEgreso,
    FiltroColumnaComponente,
    GridModule,
    MatButtonModule,
    MatIconModule,
    PagoAProveedor,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>outbox</mat-icon> Comprobantes de egreso</h1>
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
    <div
      class="contenedor-grilla"
      [class.cargando]="c.cargando()"
      (keydown.enter)="abrirSeleccionado()"
    >
      <ejs-grid
        #grilla
        [selectionSettings]="{ type: 'Multiple', checkboxOnly: true, persistSelection: true }"
        erpVistaGrilla="egresos"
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
        (rowDataBound)="marcarFila($event)"
        (dataStateChange)="c.cargar($event)"
        (recordClick)="clic($event)"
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
              nombre="egresos"
              (abrir)="masivo.set($event)"
            />
            @if (puedePagar()) {
              <button
                mat-stroked-button
                erpAtajo="P"
                erpAtajoEtiqueta="Pago a proveedor"
                (click)="nuevo('pago')"
              >
                <mat-icon>payments</mat-icon> Pago a proveedor
              </button>
            }
            <button
              mat-stroked-button
              erpAtajo="A"
              erpAtajoEtiqueta="Nuevo anticipo"
              (click)="nuevo('anticipo')"
            >
              <mat-icon>savings</mat-icon> Nuevo anticipo
            </button>
            <button mat-flat-button erpAtajo="N" (click)="nuevo('libre')">
              <mat-icon>add</mat-icon> Nuevo egreso libre
            </button>
          </erp-barra-grilla>
        </ng-template>
        <e-columns>
          <e-column type="checkbox" width="46" />
          <e-column field="id" [isPrimaryKey]="true" headerText="Id" [visible]="false" />
          <e-column field="ref" headerText="Referencia" width="160">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ref" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="fecha" headerText="Fecha" width="120">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="tercero" headerText="Tercero" width="240">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="tipoTexto" headerText="Tipo" width="120">
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="tipo"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="tiposFiltro"
              />
            </ng-template>
          </e-column>
          <e-column field="valor" headerText="Valor" width="150" textAlign="Right">
            <ng-template #template let-fila>
              {{ pesos(fila.valor) }}
              @if (fila.saldo !== null) {
                <span class="pista">saldo {{ pesos(fila.saldo) }}</span>
              }
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="valor" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="medioPago" headerText="Medio de pago" width="200">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="medioPago" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="estadoTexto" headerText="Estado" width="120">
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="estado"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="estadosFiltro"
              />
            </ng-template>
          </e-column>
          <e-column field="observacion" headerText="Observación" width="280">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="observacion" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="creador" headerText="Creador" width="160">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="creador" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="fechaModificacion" headerText="Modificado" width="130">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fechaModificacion" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="modificador" headerText="Modificador" width="160">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="modificador" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>
    <p class="pie">
      Total de lo filtrado ({{ c.datos().count | conteo: 'egreso' : 'egresos' }}):
      <strong>{{ pesos(valorTotal()) }}</strong>
    </p>

    @if (panel(); as pn) {
      @if (pn.modo === 'nuevo') {
        <erp-panel-lateral
          [titulo]="tituloNuevo[pn.que]"
          subtitulo="Comprobante de egreso"
          (cerrar)="panel.set(null)"
        >
          @switch (pn.que) {
            @case ('libre') {
              <erp-egreso-libre-form
                (registrado)="alRegistrar($event)"
                (cancelar)="panel.set(null)"
              />
            }
            @case ('anticipo') {
              <erp-anticipo-form (registrado)="alRegistrar($event)" (cancelar)="panel.set(null)" />
            }
            @case ('pago') {
              <erp-pago-a-proveedor (registrado)="alPagar($event)" (cancelar)="panel.set(null)" />
            }
          }
        </erp-panel-lateral>
      } @else {
        <erp-panel-lateral
          [titulo]="tituloFicha() ?? 'Comprobante de egreso'"
          subtitulo="Comprobante de egreso"
          (cerrar)="panel.set(null)"
        >
          <erp-ficha-egreso
            [id]="pn.id"
            [enPanel]="true"
            (cargada)="tituloFicha.set($event.ref)"
            (cambiado)="c.cargar()"
          />
        </erp-panel-lateral>
      }
    }
    @if (masivo(); as docs) {
      <erp-envio-masivo
        url="/api/web/egresos"
        nombre="egresos"
        [documentos]="docs"
        (cerrar)="cerrarMasivo()"
      />
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      padding: 1rem;
      height: calc(100vh - 6rem);
      box-sizing: border-box;
    }
    .cabecera,
    .acciones,
    .estado {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      flex-wrap: wrap;
    }
    .cabecera {
      gap: 0.5rem 1rem;
    }
    /* Acciones dentro de la barra de la grilla: sin encogerse ni partir el texto. */
    erp-barra-grilla > button,
    erp-boton-envio-masivo {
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
    .contenedor-grilla {
      flex: 1;
      min-height: 0;
      transition: opacity 0.15s;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
    .contenedor-grilla ::ng-deep .e-row.anulado td {
      color: var(--mat-sys-on-surface-variant);
      text-decoration: line-through;
    }
    .pie {
      margin: 0;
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
    .bloqueo {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.5rem 0.75rem;
      background: var(--mat-sys-surface-container-high);
    }
    .chip {
      padding: 0.15rem 0.6rem;
      font-size: 0.8rem;
      font-weight: 600;
      background: var(--mat-sys-surface-container-high);
    }
    .chip.validado {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .chip.anulado {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .datos {
      display: grid;
      grid-template-columns: 8rem 1fr;
      gap: 0.25rem 0.75rem;
      margin: 0.75rem 0;
    }
    .datos dt {
      color: var(--mat-sys-on-surface-variant);
    }
    .datos dd {
      margin: 0;
    }
    h3 {
      margin: 1rem 0 0.25rem;
      font-size: 1rem;
    }
    .pares {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 0;
      margin: 0;
      font-size: 0.875rem;
    }
    .pares dt,
    .pares dd {
      margin: 0;
      padding: 0.3rem 0.5rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    .pares dd {
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .totales {
      display: flex;
      justify-content: flex-end;
      flex-wrap: wrap;
      gap: 0.4rem 1.5rem;
      padding: 0.5rem 0.6rem;
      font-weight: 600;
      background: var(--mat-sys-surface-container);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .tenue,
    .teclas {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .pista {
      display: block;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.75rem;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
  `,
})
export class EgresosPagina {
  private readonly api = inject(EgresosApi);
  private readonly sesion = inject(SesionService);
  private readonly aviso = inject(MatSnackBar);
  private readonly grilla = viewChild<GridComponent>('grilla');
  /** Envío masivo por correo de los elegidos (CO5). */
  protected readonly masivo = signal<DocumentoMasivo[] | null>(null);

  protected cerrarMasivo(): void {
    this.masivo.set(null);
    this.grilla()?.clearSelection();
    void this.c.cargar();
  }
  private readonly vista = viewChild<VistaGrilla>('vista');

  protected readonly pesos = formatoPesos;
  protected readonly tiposFiltro = TIPOS_FILTRO;
  protected readonly estadosFiltro = ESTADOS_FILTRO;
  /** Filtros rápidos por tipo y estado (los mismos filtros de las columnas Tipo y Estado). */
  protected readonly rapidas: OpcionRapida[] = [
    { etiqueta: 'Todos', filtros: { tipo: null, estado: null } },
    {
      etiqueta: 'Pagos',
      filtros: { tipo: { tipo: 'lista', valores: ['1'] }, estado: null },
    },
    {
      etiqueta: 'Anticipos',
      filtros: { tipo: { tipo: 'lista', valores: ['2'] }, estado: null },
    },
    {
      etiqueta: 'Libres',
      filtros: { tipo: { tipo: 'lista', valores: ['3'] }, estado: null },
    },
    {
      etiqueta: 'Borradores',
      filtros: { estado: { tipo: 'lista', valores: ['0'] }, tipo: null },
    },
    {
      etiqueta: 'Anulados',
      filtros: { estado: { tipo: 'lista', valores: ['20'] }, tipo: null },
    },
  ];
  protected readonly tituloNuevo = {
    libre: 'Nuevo egreso libre',
    anticipo: 'Nuevo anticipo',
    pago: 'Pago a proveedor',
  };
  protected readonly valorTotal = signal('0');
  protected readonly c = new CargadorGrilla<EgresoFila, FilaGrilla>(
    async (q) => {
      const r = await this.api.consultar(q);
      this.valorTotal.set(r.valorTotal);
      return r;
    },
    (f) => ({
      ...f,
      valor: Number(f.valor),
      tipoTexto: TIPOS_EGRESO[f.tipo],
      estadoTexto: ESTADOS_EGRESO[f.estado],
    }),
    ORDENABLES_EGRESO,
  );

  protected readonly kpis = kpisListado<ResumenEgresos>({
    clave: 'egresos',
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
        titulo: 'Egresos',
        valor: r ? formatoMiles(r.egresos) : vacio,
        detalle: r ? conteo(r.anulados, 'anulado', 'anulados') : undefined,
        icono: 'outbox',
        tono: 'info',
      },
      {
        titulo: 'Total pagado',
        valor: r ? formatoPesos(r.pagado) : vacio,
        detalle: r ? conteo(r.validados, 'egreso validado', 'egresos validados') : undefined,
        icono: 'functions',
      },
      {
        titulo: 'Pagos a facturas',
        valor: r ? formatoPesos(r.montoPagos) : vacio,
        detalle: r ? conteo(r.pagos, 'egreso', 'egresos') : undefined,
        icono: 'price_check',
        tono: 'exito',
      },
      {
        titulo: 'Anticipos',
        valor: r ? formatoPesos(r.montoAnticipos) : vacio,
        detalle: r ? conteo(r.anticipos, 'egreso', 'egresos') : undefined,
        icono: 'savings',
        tono: 'aviso',
      },
      {
        titulo: 'Por validar',
        valor: r ? formatoPesos(r.montoBorradores) : vacio,
        detalle: r ? conteo(r.borradores, 'borrador', 'borradores') : undefined,
        icono: 'pending_actions',
        tono: 'alerta',
      },
    ];
  });

  /** Pagar facturas de proveedor: el mismo permiso que en la factura (fournisseur.facture.creer). */
  protected readonly puedePagar = computed(
    () =>
      this.sesion.tiene('fournisseur.facture.lire') &&
      (this.sesion.tiene('fournisseur.facture.creer') ||
        this.sesion.tiene('supplier_invoice.creer')),
  );
  protected readonly panel = signal<Panel | null>(null);
  protected readonly tituloFicha = signal<string | null>(null);
  protected marcarFila(a: RowDataBoundEventArgs): void {
    const f = a.data as FilaGrilla | undefined;
    if (f?.estado === 'anulado') a.row?.classList.add('anulado');
  }

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      this.c.filtros.filtros();
      untracked(() => this.c.volverAPrimeraPagina(this.grilla()));
    });
  }

  protected nuevo(que: 'libre' | 'anticipo' | 'pago'): void {
    this.panel.set({ modo: 'nuevo', que });
  }

  protected clic(e: RecordClickEventArgs): void {
    const f = e.rowData as FilaGrilla | undefined;
    if (f) this.abrir(f.id);
  }

  protected abrirSeleccionado(): void {
    if (this.panel()) return;
    const f = this.grilla()?.getSelectedRecords()[0] as FilaGrilla | undefined;
    if (f) this.abrir(f.id);
  }

  private abrir(id: number): void {
    this.tituloFicha.set(null);
    this.panel.set({ modo: 'ficha', id });
  }

  protected alRegistrar(r: Pick<EgresoLibreRegistrado, 'ref' | 'pagadas'>): void {
    this.panel.set(null);
    const n = r.pagadas.length;
    this.aviso.open(
      `Comprobante de egreso ${r.ref} registrado.${n > 0 ? ` ${n === 1 ? 'Una factura quedó pagada' : `${n} facturas quedaron pagadas`}.` : ''}`,
      'Cerrar',
      { duration: 8000 },
    );
    void this.c.cargar();
  }

  protected alPagar(r: EgresoRegistrado): void {
    this.alRegistrar(r);
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'comprobantes-egreso', (f) => ({
      ...f,
      tipo: TIPOS_EGRESO[f.tipo],
      estado: ESTADOS_EGRESO[f.estado],
      valor: Number(f.valor),
      saldo: f.saldo === null ? null : Number(f.saldo),
    }));
  }
}
