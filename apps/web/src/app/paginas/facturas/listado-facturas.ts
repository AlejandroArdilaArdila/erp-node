import { horaAmPm } from '../../nucleo/pestanas-ficha';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  type OnInit,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, Router } from '@angular/router';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { map } from 'rxjs';
import { Atajo } from '../../nucleo/atajos/atajo';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { type DocumentoMasivo, EnvioMasivo } from '../correo/envio-masivo';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { aFecha, CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { AparienciaService } from '../../nucleo/apariencia/apariencia.service';
import { BarraFiltrosRapidos } from '../../nucleo/grilla/barra-filtros-rapidos';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import type { OpcionRapida } from '../../nucleo/grilla/filtros-rapidos';
import { ResumenListado } from '../../nucleo/grilla/resumen-listado';
import { type Indicador, IndicadoresListado } from '../../nucleo/indicadores-listado';
import { formatoPesos } from '../terceros/formato-tercero';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import {
  type ColumnaListadoFactura,
  ESTADOS_DIAN,
  ESTADOS_FACTURA,
  type FacturaFila,
  FacturasApi,
  ORDENABLES_FACTURA,
  type ResumenFacturasVenta,
  TIPOS_FACTURA,
  tipoDocumentoVenta,
  TIPOS_FACTURACION,
} from './facturas-api';
import { FichaFacturaComponente } from './ficha-factura';
import { MetodosPagoCelda } from './metodos-pago-celda';

type Fila = Omit<
  FacturaFila,
  'fecha' | 'vencimiento' | 'creada' | 'subtotal' | 'iva' | 'total' | 'pagado' | 'pendiente'
> & {
  fecha: Date | null;
  vencimiento: Date | null;
  creada: Date | null;
  subtotal: number;
  iva: number;
  total: number;
  pagado: number;
  pendiente: number;
};
const aFila = (f: FacturaFila): Fila => ({
  ...f,
  fecha: aFecha(f.fecha),
  vencimiento: aFecha(f.vencimiento),
  creada: aFecha(f.creada),
  subtotal: Number(f.subtotal),
  iva: Number(f.iva),
  total: Number(f.total),
  pagado: Number(f.pagado),
  pendiente: Number(f.pendiente),
});
const opciones = (m: Record<string | number, string>) =>
  Object.entries(m).map(([valor, texto]) => ({ valor, texto }));

/**
 * Facturas de venta (reemplaza compta/facture/list.php y el listado de facturas de integros):
 * grilla con datos del servidor, estado de pago y estado DIAN; clic → ficha en el panel lateral.
 * Solo consulta: crear, validar y pagar siguen en Dolibarr.
 */
@Component({
  selector: 'erp-listado-facturas',
  imports: [
    GridModule,
    ClicFila,
    MatIconModule,
    BarraGrilla,
    BarraFiltrosRapidos,
    FiltroColumnaComponente,
    IndicadoresListado,
    VistaGrilla,
    PanelLateral,
    FichaFacturaComponente,
    MetodosPagoCelda,
    Atajo,
    MatButtonModule,
    MatTooltipModule,
    EnvioMasivo,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>receipt</mat-icon> Facturas de venta</h1>
      <span class="total">{{ c.datos().count }} facturas</span>
    </header>
    @if (c.error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <erp-barra-filtros-rapidos [filtros]="c.filtros" [opciones]="rapidas" campoFecha="fecha" />
    @if (kpisActivos()) {
      <erp-indicadores-listado
        [indicadores]="indicadores()"
        [cargando]="resumen.cargando()"
        [error]="resumen.error()"
      />
    }
    <div class="contenedor-grilla" [class.cargando]="c.cargando()">
      @if (columnasListas()) {
      <ejs-grid
        #grilla
        erpVistaGrilla="facturas"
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
        (clicFila)="seleccionar($event)"
        [selectionSettings]="{ type: 'Multiple', checkboxOnly: true, persistSelection: true }"
        (rowSelected)="contarSeleccion()"
        (rowDeselected)="contarSeleccion()"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="c.filtros.filtros().size"
            [exportable]="puedeExportar()"
            [ocupado]="c.exportando()"
            (excel)="exportar('excel')"
            (csv)="exportar('csv')"
            (recargar)="c.cargar()"
            (quitarFiltros)="c.filtros.limpiar()"
          >
            @if (elegidas() > 0) {
              <span class="seleccion">{{ elegidas() }} elegidas</span>
            }
            <button
              mat-button
              type="button"
              erpAtajo="M"
              [disabled]="elegidas() === 0"
              (click)="abrirMasivo()"
              matTooltip="Envía por correo las facturas elegidas con las casillas, cada una a su cliente"
            >
              <mat-icon>forward_to_inbox</mat-icon> Enviar por correo
            </button>
          </erp-barra-grilla>
        </ng-template>
        <e-columns>
          <e-column type="checkbox" width="46" />
          <e-column field="id" [isPrimaryKey]="true" headerText="Id" [visible]="false" />
          <e-column field="ref" headerText="Ref." width="140">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ref" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="refCliente" headerText="Ref. cliente" width="140" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="refCliente" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="fecha"
            headerText="Fecha"
            type="date"
            [format]="{ type: 'date', format: 'dd/MM/yyyy' }"
            width="140"
            textAlign="Right"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="vencimiento"
            headerText="Vencimiento"
            type="date"
            [format]="{ type: 'date', format: 'dd/MM/yyyy' }"
            width="140"
            textAlign="Right"
            [visible]="false"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="vencimiento" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="tercero" headerText="Tercero" width="240">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="documento" headerText="Documento" width="140" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="documento" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="tipo" headerText="Tipo" width="130">
            <ng-template #template let-fila
              ><span class="erp-tipo-doc" [attr.data-doc]="tipoDoc(fila.tipo)">{{
                tipos[fila.tipo] ?? fila.tipo
              }}</span></ng-template
            >
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="tipo"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="opcionesTipo"
              />
            </ng-template>
          </e-column>
          <e-column field="tipoFacturacion" headerText="Facturación" width="140" [visible]="false">
            <ng-template #template let-fila>{{
              facturacion[fila.tipoFacturacion ?? '']
            }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="tipoFacturacion"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="opcionesFacturacion"
              />
            </ng-template>
          </e-column>
          <e-column
            field="subtotal"
            headerText="Subtotal"
            width="140"
            textAlign="Right"
            format="N2"
            [visible]="false"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="subtotal" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="iva"
            headerText="IVA"
            width="130"
            textAlign="Right"
            format="N2"
            [visible]="false"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="iva" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="total" headerText="Total" width="150" textAlign="Right" format="N2">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="total" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="pagado"
            headerText="Pagado"
            width="140"
            textAlign="Right"
            format="N2"
            [visible]="false"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="pagado" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="pendiente"
            headerText="Pendiente"
            width="140"
            textAlign="Right"
            format="N2"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="pendiente" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="estado" headerText="Estado" width="170" textAlign="Center">
            <ng-template #template let-fila>
              <span class="estado" [attr.data-estado]="fila.estado">{{
                nombreEstado(fila.estado)
              }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="estado"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="opcionesEstado"
              />
            </ng-template>
          </e-column>
          <e-column field="estadoDian" headerText="DIAN" width="130" textAlign="Center">
            <ng-template #template let-fila>
              <span class="estado" [attr.data-dian]="fila.estadoDian">{{
                nombreDian(fila.estadoDian)
              }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="estadoDian"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="opcionesDian"
              />
            </ng-template>
          </e-column>
          <e-column field="modoPago" headerText="Modo de pago" width="150" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="modoPago" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="usuario" headerText="Usuario" width="130" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="usuario" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <!-- Las demás columnas de Dolibarr y los campos extra de la factura (del servidor). -->
          @for (col of columnas(); track col.campo) {
            <e-column
              [field]="col.campo"
              [headerText]="col.etiqueta"
              [visible]="col.visible"
              [width]="col.tipo === 'texto' ? 180 : 150"
              [textAlign]="col.tipo === 'numero' || col.tipo === 'fecha' ? 'Right' : 'Left'"
              [allowSorting]="ordenable(col.campo)"
            >
              <ng-template #template let-fila>
                @if (col.campo === 'ex_metodoPago') {
                  <erp-metodos-pago-celda [resumen]="fila.resumenPago" />
                } @else {
                  <span [class.moneda]="col.tipo === 'numero'">{{ valor(col, fila[col.campo]) }}</span>
                }
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna
                  [campo]="col.campo"
                  [tipo]="col.tipo"
                  [filtros]="c.filtros"
                  [opciones]="col.opciones ?? []"
                />
              </ng-template>
            </e-column>
          }
        </e-columns>
      </ejs-grid>
      }
    </div>

    @if (masivo(); as docs) {
      <erp-envio-masivo
        url="/api/web/facturas"
        nombre="facturas"
        [documentos]="docs"
        (cerrar)="cerrarMasivo()"
      />
    }
    @if (ficha(); as f) {
      <erp-panel-lateral
        [titulo]="titulo()"
        subtitulo="Factura de venta"
        [urlVentana]="'/v/facturas/' + f"
        [pestanas]="ficha.pestanasTitulo()"
        [pestanaActiva]="ficha.pestanaActiva()"
        (elegirPestana)="ficha.elegirPestana($event)"
        (cerrarPestana)="ficha.cerrarPestana($event)"
        (cerrar)="cerrar()"
      >
        <erp-ficha-factura
          #ficha
          [id]="f"
          (cargada)="nombreAbierto.set($event)"
          (pago)="c.cargar()"
        />
      </erp-panel-lateral>
    }
  `,
  styles: `
    .seleccion {
      margin-right: 0.5rem;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
      min-height: 26rem;
    }
    .cabecera {
      display: flex;
      align-items: center;
      gap: 1rem;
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
    .total {
      color: var(--mat-sys-on-surface-variant);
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
    .contenedor-grilla ::ng-deep .e-row {
      cursor: pointer;
    }
    .estado {
      padding: 0.1rem 0.6rem;
      font-size: 0.8rem;
      white-space: nowrap;
      background: var(--mat-sys-surface-variant);
      color: var(--mat-sys-on-surface-variant);
    }
    .estado[data-estado='pagada'],
    .estado[data-dian='aceptada'] {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .estado[data-estado='pendiente'],
    .estado[data-estado='parcial'],
    .estado[data-dian='pendiente'] {
      color: #7a4a00;
      background: color-mix(in srgb, #9a5b00 14%, transparent);
    }
    .estado[data-dian='rechazada'],
    .estado[data-estado='abandonada'] {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
  `,
})
export class ListadoFacturas implements OnInit {
  private readonly api = inject(FacturasApi);
  private readonly sesion = inject(SesionService);
  private readonly ruta = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);

  protected readonly tipos = TIPOS_FACTURA;
  protected readonly tipoDoc = tipoDocumentoVenta;
  protected readonly facturacion = TIPOS_FACTURACION;
  protected readonly opcionesTipo = opciones(TIPOS_FACTURA);
  protected readonly opcionesFacturacion = opciones(TIPOS_FACTURACION);
  protected readonly opcionesEstado = opciones(ESTADOS_FACTURA);
  protected readonly opcionesDian = opciones(ESTADOS_DIAN);
  protected readonly puedeExportar = computed(() => this.sesion.tiene('facture.facture_export'));
  /** Ordenables: los de siempre más los que lleguen del servidor (se agregan al cargar columnas). */
  private readonly ordenables: string[] = [...ORDENABLES_FACTURA];
  protected readonly c = new CargadorGrilla<FacturaFila, Fila>(
    (q) => this.api.consultar(q),
    aFila,
    this.ordenables,
  );
  /** Columnas además de las de siempre: las demás de Dolibarr y los campos extra de la factura. */
  protected readonly columnas = signal<ColumnaListadoFactura[]>([]);
  protected readonly columnasListas = signal(false);

  protected readonly ficha = toSignal(
    this.ruta.queryParamMap.pipe(
      map((p) => {
        const n = Number(p.get('ficha'));
        return Number.isInteger(n) && n > 0 ? n : null;
      }),
    ),
    { initialValue: null },
  );
  protected readonly nombreAbierto = signal<string | null>(null);
  protected readonly titulo = computed(() => {
    const id = this.ficha();
    const fila = this.c.datos().result.find((f) => f.id === id);
    return fila ? `${fila.ref} · ${fila.tercero ?? ''}` : (this.nombreAbierto() ?? 'Factura');
  });

  /** Filtros rápidos (los mismos de las columnas Tipo y Estado). */
  protected readonly rapidas: OpcionRapida[] = [
    { etiqueta: 'Todas', filtros: { tipo: null, estado: null } },
    {
      etiqueta: 'Facturas',
      filtros: { tipo: { tipo: 'lista', valores: ['0', '1', '5'] }, estado: null },
    },
    {
      etiqueta: 'Notas crédito',
      filtros: { tipo: { tipo: 'lista', valores: ['2'] }, estado: null },
    },
    {
      etiqueta: 'Anticipos',
      filtros: { tipo: { tipo: 'lista', valores: ['3'] }, estado: null },
    },
    {
      etiqueta: 'Pendientes de pago',
      filtros: { tipo: null, estado: { tipo: 'lista', valores: ['pendiente', 'parcial'] } },
    },
    {
      etiqueta: 'Borradores',
      filtros: { tipo: null, estado: { tipo: 'lista', valores: ['borrador'] } },
    },
  ];

  private readonly apariencia = inject(AparienciaService);
  /** KPI encendidos para este listado (Administración › Apariencia). */
  protected readonly kpisActivos = computed(() => this.apariencia.kpiActivo('facturas-venta'));
  protected readonly resumen = new ResumenListado<ResumenFacturasVenta>((q) =>
    this.api.resumen(q),
  );
  protected readonly indicadores = computed<Indicador[]>(() => {
    const r = this.resumen.datos();
    const vacio = '—';
    const veces = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
    return [
      {
        titulo: 'Documentos',
        valor: r ? String(r.documentos) : vacio,
        detalle: r ? veces(r.borradores, 'borrador', 'borradores') : undefined,
        icono: 'description',
        tono: 'info',
      },
      {
        titulo: 'Total vendido',
        valor: r ? formatoPesos(r.total) : vacio,
        detalle: 'Facturas menos notas crédito',
        icono: 'functions',
      },
      {
        titulo: 'Por cobrar',
        valor: r ? formatoPesos(r.pendiente) : vacio,
        detalle: r ? veces(r.porCobrar, 'factura', 'facturas') : undefined,
        icono: 'pending_actions',
        tono: 'aviso',
      },
      {
        titulo: 'Vencido',
        valor: r ? formatoPesos(r.vencido) : vacio,
        detalle: 'Por cobrar con vencimiento pasado',
        icono: 'event_busy',
        tono: 'alerta',
      },
      {
        titulo: 'Notas crédito',
        valor: r ? formatoPesos(r.notasCredito) : vacio,
        detalle: r ? veces(r.cantidadNotas, 'nota validada', 'notas validadas') : undefined,
        icono: 'undo',
        tono: 'exito',
      },
    ];
  });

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
    // Indicadores: cada vez que la grilla recarga (filtros, guardados…), con la misma consulta.
    effect(() => {
      this.c.datos();
      if (!this.kpisActivos()) return;
      untracked(() => this.resumen.pedirPronto(this.c.consultaActual()));
    });
    inject(DestroyRef).onDestroy(() => this.resumen.detener());
  }

  async ngOnInit(): Promise<void> {
    try {
      const columnas = await this.api.columnas();
      // Ni la nota pública/privada ni los comerciales se ordenan (textos largos / calculados).
      const sinOrden = new Set(['notaPublica', 'notaPrivada', 'vendedores']);
      this.ordenables.push(...columnas.map((x) => x.campo).filter((x) => !sinOrden.has(x)));
      this.columnas.set(columnas);
    } catch {
      // Sin las columnas adicionales el listado sigue con las de siempre.
    }
    this.columnasListas.set(true);
    void this.c.cargar();
  }

  protected ordenable(campo: string): boolean {
    return this.ordenables.includes(campo);
  }

  /** Valor de una columna adicional como lo muestra Dolibarr (opción, fecha local, número). */
  protected valor(col: ColumnaListadoFactura, v: unknown): string {
    if (v === null || v === undefined || v === '') return '';
    const t = typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
    if (col.tipo === 'lista') return col.opciones?.find((o) => o.valor === t)?.texto ?? t;
    if (col.tipo === 'fecha') {
      const [d, h] = t.split(' ');
      const [a, m, dia] = d.split('-');
      const hora = h && h !== '00:00:00' ? ` ${horaAmPm(h)}` : '';
      return a && m && dia ? `${dia}/${m}/${a}${hora}` : t;
    }
    if (col.tipo === 'numero') {
      const n = Number(t);
      if (!Number.isFinite(n)) return t;
      const decimales =
        col.moneda || ['double', 'price', 'pricecy'].includes(col.tipoDolibarr ?? '') ? 2 : 0;
      return n.toLocaleString('es-CO', {
        minimumFractionDigits: decimales,
        maximumFractionDigits: col.tipoDolibarr === 'double' ? 8 : decimales,
      });
    }
    return t;
  }

  protected nombreEstado(e: FacturaFila['estado']): string {
    return ESTADOS_FACTURA[e] ?? e;
  }

  protected nombreDian(e: FacturaFila['estadoDian']): string {
    return ESTADOS_DIAN[e] ?? e;
  }

  /** Doble clic: el elemento en una pestaña independiente. */
  protected readonly urlFila = (f: Fila): string | null => '/v/facturas/' + f.id;
  protected readonly elegidas = signal(0);
  protected readonly masivo = signal<DocumentoMasivo[] | null>(null);

  protected contarSeleccion(): void {
    this.elegidas.set(this.grilla()?.getSelectedRecords().length ?? 0);
  }

  /** Envío masivo de las facturas elegidas (CO5). */
  protected abrirMasivo(): void {
    const filas = (this.grilla()?.getSelectedRecords() ?? []) as Fila[];
    if (filas.length) this.masivo.set(filas.map((f) => ({ id: f.id, ref: f.ref })));
  }

  protected cerrarMasivo(): void {
    this.masivo.set(null);
    this.grilla()?.clearSelection();
    this.elegidas.set(0);
    this.c.cargar();
  }

  protected seleccionar(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    if (f) void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: f.id } });
  }

  protected cerrar(): void {
    this.nombreAbierto.set(null);
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: null } });
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'facturas-venta', (f) => ({
      ...aFila(f),
      tipo: TIPOS_FACTURA[f.tipo] ?? f.tipo,
      tipoFacturacion: TIPOS_FACTURACION[f.tipoFacturacion ?? ''] ?? f.tipoFacturacion,
      estado: ESTADOS_FACTURA[f.estado],
      estadoDian: ESTADOS_DIAN[f.estadoDian],
    }));
  }
}
