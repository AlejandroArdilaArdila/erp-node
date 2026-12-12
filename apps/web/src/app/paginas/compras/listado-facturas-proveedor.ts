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
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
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
import { firstValueFrom, map } from 'rxjs';
import { Atajo } from '../../nucleo/atajos/atajo';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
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
import { CargueXmlFactura } from './cargue-xml-factura';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import {
  type ColumnaListadoCompras,
  ComprasApi,
  type EgresoRegistrado,
  ESTADOS_FACTURA_PROVEEDOR,
  type FacturaProveedorFila,
  type FacturaSinOrden,
  ORDENABLES_FACTURA_PROVEEDOR,
  type ResumenFacturasProveedor,
  TIPOS_FACTURA_PROVEEDOR,
  tipoDocumentoCompra,
} from './compras-api';
import { crearNotaDeFactura, DialogoFacturaSinOrden } from './dialogos-factura-proveedor';
import { FichaFacturaProveedorComponente, type PestanaFactura } from './ficha-factura-proveedor';
import { PagoAProveedor } from './pago-a-proveedor';
import { BotonEnvioMasivo } from '../correo/boton-envio-masivo';
import { type DocumentoMasivo, EnvioMasivo } from '../correo/envio-masivo';
import { Conteo } from '../../nucleo/conteo';

type Fila = Omit<
  FacturaProveedorFila,
  'fecha' | 'vencimiento' | 'creada' | 'subtotal' | 'iva' | 'inc' | 'total' | 'pagado' | 'pendiente'
> & {
  fecha: Date | null;
  vencimiento: Date | null;
  creada: Date | null;
  subtotal: number;
  iva: number;
  inc: number;
  total: number;
  pagado: number;
  pendiente: number;
};
const aFila = (f: FacturaProveedorFila): Fila => ({
  ...f,
  fecha: aFecha(f.fecha),
  vencimiento: aFecha(f.vencimiento),
  creada: aFecha(f.creada),
  subtotal: Number(f.subtotal),
  iva: Number(f.iva),
  inc: Number(f.inc),
  total: Number(f.total),
  pagado: Number(f.pagado),
  pendiente: Number(f.pendiente),
});
const opciones = (m: Record<string | number, string>) =>
  Object.entries(m).map(([valor, texto]) => ({ valor, texto }));

/**
 * Facturas de proveedor (reemplaza el listado de integros list_facturasProveedoresAg.php y
 * fourn/facture/list.php): grilla con datos del servidor y lo pagado con comprobantes de egreso;
 * clic → ficha en el panel lateral. "Nueva factura" crea el borrador sin orden y abre su ficha;
 * "Pagar a proveedor" abre el pago con comprobante de egreso de varias facturas del proveedor.
 *
 * Teclas: N nueva factura; X cargar el XML de la DIAN; A pagar a proveedor.
 */
@Component({
  selector: 'erp-listado-facturas-proveedor',
  imports: [
    Conteo,
    BotonEnvioMasivo,
    EnvioMasivo,
    GridModule,
    ClicFila,
    Atajo,
    MatButtonModule,
    MatIconModule,
    BarraGrilla,
    BarraFiltrosRapidos,
    FiltroColumnaComponente,
    IndicadoresListado,
    VistaGrilla,
    PanelLateral,
    CargueXmlFactura,
    FichaFacturaProveedorComponente,
    PagoAProveedor,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>request_page</mat-icon> Compras</h1>
      <span class="total">{{ c.datos().count | conteo: 'factura' : 'facturas' }}</span>
      <erp-barra-filtros-rapidos [filtros]="c.filtros" [opciones]="rapidas" campoFecha="fecha" />
    </header>
    @if (c.error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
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
          [selectionSettings]="{ type: 'Multiple', checkboxOnly: true, persistSelection: true }"
          erpVistaGrilla="facturas-proveedor"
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
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vista"
              [indicadores]="kpisPermitidos()"
              [filtrosActivos]="c.filtros.filtros().size"
              [exportable]="puedeExportar()"
              [ocupado]="c.exportando()"
              (excel)="exportar('excel')"
              (csv)="exportar('csv')"
              (recargar)="c.cargar()"
              (quitarFiltros)="c.filtros.limpiar()"
            >
              <erp-boton-envio-masivo
                [grilla]="grilla"
                nombre="documentos soporte"
                (abrir)="masivo.set($event)"
              />
              @if (puedeCrear()) {
                <button
                  mat-stroked-button
                  erpAtajo="A"
                  erpAtajoEtiqueta="Pagar a proveedor"
                  (click)="pagar()"
                >
                  <mat-icon>payments</mat-icon> Pagar a proveedor
                </button>
                <button
                  mat-stroked-button
                  erpAtajo="D"
                  erpAtajoEtiqueta="Nueva nota crédito"
                  (click)="nueva(true)"
                  [disabled]="creando()"
                >
                  <mat-icon>undo</mat-icon> Nueva nota crédito
                </button>
                <button
                  mat-stroked-button
                  erpAtajo="X"
                  erpAtajoEtiqueta="Cargar el XML de la DIAN"
                  (click)="cargarXml()"
                >
                  <mat-icon>upload_file</mat-icon> Cargar XML
                </button>
                <button mat-flat-button erpAtajo="N" (click)="nueva()" [disabled]="creando()">
                  <mat-icon>note_add</mat-icon> Nueva factura
                </button>
              }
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
            <e-column field="refProveedor" headerText="Ref. proveedor" width="150">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="refProveedor" tipo="texto" [filtros]="c.filtros" />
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
            <e-column field="tercero" headerText="Proveedor" width="240">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="documento" headerText="NIT" width="140" [visible]="false">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="documento" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="tipo" headerText="Tipo" width="150">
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
            <e-column
              field="inc"
              headerText="INC"
              width="130"
              textAlign="Right"
              format="N2"
              [visible]="false"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="inc" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="total" headerText="Total" width="150" textAlign="Right" format="N2">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="total" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="pagado" headerText="Pagado" width="140" textAlign="Right" format="N2">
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
            <e-column field="modoPago" headerText="Modo de pago" width="150" [visible]="false">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="modoPago" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="etiqueta" headerText="Etiqueta" width="180" [visible]="false">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="etiqueta" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="usuario" headerText="Usuario" width="130" [visible]="false">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="usuario" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <!-- Las demás columnas y los campos extra de la factura (del servidor). -->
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
                  <span [class.moneda]="col.tipo === 'numero'">{{
                    valor(col, fila[col.campo])
                  }}</span>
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

    @if (pagando()) {
      <erp-panel-lateral
        titulo="Pagar a proveedor"
        subtitulo="Comprobante de egreso"
        (cerrar)="pagando.set(false)"
      >
        <erp-pago-a-proveedor (registrado)="alPagar($event)" (cancelar)="pagando.set(false)" />
      </erp-panel-lateral>
    }
    @if (cargandoXml()) {
      <erp-panel-lateral
        titulo="Cargar factura desde el XML"
        subtitulo="Factura electrónica del proveedor (DIAN)"
        (cerrar)="cargandoXml.set(false)"
      >
        <erp-cargue-xml-factura (creada)="alCargarXml($event)" />
      </erp-panel-lateral>
    }
    @if (ficha(); as f) {
      <erp-panel-lateral
        [titulo]="titulo()"
        subtitulo="Factura de proveedor"
        [urlVentana]="'/v/facturas-proveedor/' + f"
        [pestanas]="fichaAbierta.pestanasTitulo()"
        [pestanaActiva]="fichaAbierta.pestanaActiva()"
        (elegirPestana)="fichaAbierta.elegirPestana($event)"
        (cerrarPestana)="fichaAbierta.cerrarPestana($event)"
        (cerrar)="cerrar()"
      >
        <erp-ficha-factura-proveedor
          #fichaAbierta
          [id]="f"
          [pestanaInicial]="pestanaNueva()"
          (cargada)="nombreAbierto.set($event)"
          (cambiada)="c.cargar()"
          (eliminada)="eliminada()"
          (abrir)="abrirFicha($event)"
        />
      </erp-panel-lateral>
    }
    @if (masivo(); as docs) {
      <erp-envio-masivo
        url="/api/web/compras/facturas"
        nombre="documentos soporte"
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
      height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
      min-height: 26rem;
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
    .estado[data-estado='pagada'] {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .estado[data-estado='pendiente'],
    .estado[data-estado='parcial'] {
      color: #7a4a00;
      background: color-mix(in srgb, #9a5b00 14%, transparent);
    }
    .estado[data-estado='abandonada'] {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
  `,
})
export class ListadoFacturasProveedor implements OnInit {
  private readonly api = inject(ComprasApi);
  private readonly sesion = inject(SesionService);
  private readonly ruta = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly grilla = viewChild<GridComponent>('grilla');
  /** Envío masivo por correo de los elegidos (CO5). */
  protected readonly masivo = signal<DocumentoMasivo[] | null>(null);

  protected cerrarMasivo(): void {
    this.masivo.set(null);
    this.grilla()?.clearSelection();
    void this.c.cargar();
  }
  private readonly vista = viewChild(VistaGrilla);

  protected readonly tipos: Record<string, string> = TIPOS_FACTURA_PROVEEDOR;
  protected readonly tipoDoc = tipoDocumentoCompra;
  protected readonly opcionesTipo = opciones(TIPOS_FACTURA_PROVEEDOR);
  protected readonly opcionesEstado = opciones(ESTADOS_FACTURA_PROVEEDOR);
  protected readonly puedeExportar = computed(() =>
    this.sesion.tiene('fournisseur.facture.export'),
  );
  /** Ordenables: los de siempre más los que lleguen del servidor (se agregan al cargar columnas). */
  private readonly ordenables: string[] = [...ORDENABLES_FACTURA_PROVEEDOR];
  protected readonly c = new CargadorGrilla<FacturaProveedorFila, Fila>(
    (q) => this.api.consultar(q),
    aFila,
    this.ordenables,
  );
  /** Columnas además de las de siempre: las demás fijas y los campos extra de la factura. */
  protected readonly columnas = signal<ColumnaListadoCompras[]>([]);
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
      filtros: { tipo: { tipo: 'lista', valores: ['factura', 'reemplazo'] }, estado: null },
    },
    {
      etiqueta: 'Notas crédito',
      filtros: { tipo: { tipo: 'lista', valores: ['nota_credito', 'nota_ajuste'] }, estado: null },
    },
    {
      etiqueta: 'Documentos soporte',
      filtros: { tipo: { tipo: 'lista', valores: ['soporte'] }, estado: null },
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
  /** El administrador no los apagó (Apariencia): el listado ofrece sus indicadores. */
  protected readonly kpisPermitidos = computed(() => this.apariencia.kpiActivo('facturas-proveedor'));
  /** Permitidos y el usuario quiere verlos (botón Indicadores, guardado en su vista). */
  protected readonly kpisActivos = computed(
    () => this.kpisPermitidos() && (this.vista()?.indicadores() ?? true),
  );
  protected readonly resumen = new ResumenListado<ResumenFacturasProveedor>((q) =>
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
        titulo: 'Total validado',
        valor: r ? formatoPesos(r.total) : vacio,
        detalle: 'Facturas menos notas crédito',
        icono: 'functions',
      },
      {
        titulo: 'Pendiente de pago',
        valor: r ? formatoPesos(r.pendiente) : vacio,
        detalle: r ? veces(r.porPagar, 'factura', 'facturas') : undefined,
        icono: 'pending_actions',
        tono: 'aviso',
      },
      {
        titulo: 'Vencido',
        valor: r ? formatoPesos(r.vencido) : vacio,
        detalle: 'Pendiente con vencimiento pasado',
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
      // Ni la nota pública ni la privada se ordenan (textos largos).
      const sinOrden = new Set(['notaPublica', 'notaPrivada']);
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
  protected valor(col: ColumnaListadoCompras, v: unknown): string {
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

  protected nombreEstado(e: FacturaProveedorFila['estado']): string {
    return ESTADOS_FACTURA_PROVEEDOR[e] ?? e;
  }

  /** Doble clic: el elemento en una pestaña independiente. */
  protected readonly urlFila = (f: Fila): string | null => '/v/facturas-proveedor/' + f.id;

  protected seleccionar(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    if (!f) return;
    this.pestanaNueva.set(null);
    this.pagando.set(false);
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: f.id } });
  }

  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  protected readonly puedeCrear = computed(() => this.sesion.tiene('fournisseur.facture.creer'));
  protected readonly creando = signal(false);
  /** Pestaña con que abre la ficha de la factura recién creada (las demás, en Factura). */
  protected readonly pestanaNueva = signal<PestanaFactura | null>(null);

  /** La nota crédito recién creada desde la ficha de su factura. */
  protected abrirFicha(id: number): void {
    this.pestanaNueva.set(null);
    void this.c.cargar();
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: id } });
  }

  /**
   * Factura sin orden (o nota crédito sin factura de origen): el diálogo con la cabecera; creada,
   * se abre su ficha para las líneas.
   */
  protected async nueva(notaCredito = false): Promise<void> {
    const datos = await firstValueFrom(
      this.dialogo
        .open<
          DialogoFacturaSinOrden,
          { notaCredito: boolean },
          FacturaSinOrden | { idOrigen: number }
        >(DialogoFacturaSinOrden, { data: { notaCredito }, width: '46rem', maxWidth: '95vw' })
        .afterClosed(),
    );
    if (!datos) return;
    this.creando.set(true);
    this.c.error.set(null);
    if ('idOrigen' in datos) {
      // Nota de una factura: el panel para elegir sus productos (completa o parcial).
      try {
        const r = await crearNotaDeFactura(this.dialogo, this.api, datos.idOrigen);
        if (r) {
          this.aviso.open(
            `${r.soporte ? 'Nota de ajuste' : 'Nota crédito'} ${r.ref} creada en borrador.`,
            'Cerrar',
            { duration: 5000 },
          );
          this.abrirFicha(r.id);
        }
      } catch (e) {
        this.c.error.set(mensajeDeError(e));
      } finally {
        this.creando.set(false);
      }
      return;
    }
    if (notaCredito) {
      try {
        const { idLinea: _l, vencimiento: _v, ...cabecera } = datos;
        const r = await this.api.crearNotaCredito(cabecera);
        this.aviso.open(`Nota crédito ${r.ref} creada. Agregue sus líneas.`, 'Cerrar', {
          duration: 5000,
        });
        this.abrirFicha(r.id);
      } catch (e) {
        this.c.error.set(mensajeDeError(e));
      } finally {
        this.creando.set(false);
      }
      return;
    }
    try {
      const r = await this.api.crear(datos);
      this.aviso.open(`${r.ref} creada. Agregue los productos en la grilla.`, 'Cerrar', {
        duration: 5000,
      });
      // La ficha de la factura nueva abre en la grilla de productos (como la orden por línea).
      this.pestanaNueva.set('productos');
      void this.c.cargar();
      void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: r.id } });
    } catch (e) {
      this.c.error.set(mensajeDeError(e));
    } finally {
      this.creando.set(false);
    }
  }

  /** Pago con egreso desde el listado: cierra la ficha abierta para no tener dos paneles. */
  protected readonly pagando = signal(false);

  protected pagar(): void {
    if (this.ficha() !== null) this.cerrar();
    this.cargandoXml.set(false);
    this.pagando.set(true);
  }

  protected alPagar(r: EgresoRegistrado): void {
    this.pagando.set(false);
    const n = r.pagadas.length;
    this.aviso.open(
      `Comprobante de egreso ${r.ref} registrado.${n > 0 ? ` ${n === 1 ? 'Una factura quedó pagada' : `${n} facturas quedaron pagadas`}.` : ''}`,
      'Cerrar',
      { duration: 8000 },
    );
    void this.c.cargar();
  }

  /** Cargue desde el XML: cierra la ficha abierta para no tener dos paneles. */
  protected readonly cargandoXml = signal(false);

  protected cargarXml(): void {
    if (this.ficha() !== null) this.cerrar();
    this.pagando.set(false);
    this.cargandoXml.set(true);
  }

  protected alCargarXml(r: { id: number; ref: string; avisos: string[] }): void {
    this.cargandoXml.set(false);
    this.aviso.open(
      `Borrador ${r.ref} creado desde el XML.${r.avisos.length ? ` ${r.avisos.join(' ')}` : ''}`,
      'Cerrar',
      { duration: r.avisos.length ? 15000 : 6000 },
    );
    void this.c.cargar();
    this.abrirFicha(r.id);
  }

  protected eliminada(): void {
    void this.c.cargar();
    this.cerrar();
  }

  protected cerrar(): void {
    this.nombreAbierto.set(null);
    this.pestanaNueva.set(null);
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: null } });
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'facturas-proveedor', (f) => ({
      ...aFila(f),
      tipo: TIPOS_FACTURA_PROVEEDOR[f.tipo] ?? f.tipo,
      estado: ESTADOS_FACTURA_PROVEEDOR[f.estado],
    }));
  }
}
