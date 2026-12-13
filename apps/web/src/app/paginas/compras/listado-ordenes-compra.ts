import { Atajo } from '../../nucleo/atajos/atajo';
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
import { confirmar } from '../../nucleo/confirmacion';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { BarraFiltrosRapidos } from '../../nucleo/grilla/barra-filtros-rapidos';
import type { OpcionRapida } from '../../nucleo/grilla/filtros-rapidos';
import { aFecha, CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import {
  type ColumnaListadoCompras,
  ESTADOS_ORDEN_COMPRA,
  type OrdenCompraFila,
  OrdenesCompraApi,
  ORDENABLES_ORDEN_COMPRA,
  type ResumenOrdenesCompra,
} from './compras-api';
import { AparienciaService } from '../../nucleo/apariencia/apariencia.service';
import { ResumenListado } from '../../nucleo/grilla/resumen-listado';
import { type Indicador, IndicadoresListado } from '../../nucleo/indicadores-listado';
import { conteo, formatoMiles } from '../../nucleo/conteo';
import { formatoPesos } from '../terceros/formato-tercero';
import { FichaOrdenCompraComponente } from './ficha-orden-compra';
import { NuevaOrdenCompra } from './nueva-orden-compra';
import { BotonEnvioMasivo } from '../correo/boton-envio-masivo';
import { type DocumentoMasivo, EnvioMasivo } from '../correo/envio-masivo';
import { Conteo } from '../../nucleo/conteo';

type Fila = Omit<
  OrdenCompraFila,
  'fecha' | 'entrega' | 'creada' | 'subtotal' | 'iva' | 'total' | 'facturado' | 'facturada'
> & {
  fecha: Date | null;
  entrega: Date | null;
  creada: Date | null;
  subtotal: number;
  iva: number;
  total: number;
  facturado: number;
  facturada: string;
};
const aFila = (f: OrdenCompraFila): Fila => ({
  ...f,
  fecha: aFecha(f.fecha),
  entrega: aFecha(f.entrega),
  creada: aFecha(f.creada),
  subtotal: Number(f.subtotal),
  iva: Number(f.iva),
  total: Number(f.total),
  facturado: Number(f.facturado),
  facturada: f.facturada ? '1' : '0',
});
const opciones = (m: Record<string | number, string>) =>
  Object.entries(m).map(([valor, texto]) => ({ valor, texto }));

/**
 * Órdenes de compra (reemplaza el listado de integros fourn/commande/list.php): grilla con datos
 * del servidor, avance de la recepción y lo facturado; clic → ficha en el panel lateral, donde se
 * edita, valida, aprueba o rechaza. "Nueva orden" abre el formulario en el panel. Pedir, recibir y
 * facturar siguen en integros.
 */
@Component({
  selector: 'erp-listado-ordenes-compra',
  imports: [
    Conteo,
    BotonEnvioMasivo,
    EnvioMasivo,
    Atajo,
    GridModule,
    ClicFila,
    MatButtonModule,
    MatIconModule,
    BarraGrilla,
    BarraFiltrosRapidos,
    IndicadoresListado,
    FiltroColumnaComponente,
    VistaGrilla,
    PanelLateral,
    FichaOrdenCompraComponente,
    NuevaOrdenCompra,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>shopping_bag</mat-icon> Órdenes de compra</h1>
      <span class="total">{{ c.datos().count | conteo: 'orden' : 'órdenes' }}</span>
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
          erpVistaGrilla="ordenes-compra"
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
                nombre="órdenes de compra"
                (abrir)="masivo.set($event)"
              />
              @if (puedeCrear()) {
                <button mat-flat-button erpAtajo="N" (click)="abrir('nuevo')">
                  <mat-icon>add_shopping_cart</mat-icon> Nueva orden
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
            <e-column
              field="refProveedor"
              headerText="Ref. proveedor"
              width="150"
              [visible]="false"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="refProveedor" tipo="texto" [filtros]="c.filtros" />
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
            <e-column
              field="fecha"
              headerText="Fecha del pedido"
              width="150"
              type="date"
              [format]="{ type: 'date', format: 'dd/MM/yyyy' }"
              textAlign="Right"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="entrega"
              headerText="Entrega prevista"
              width="150"
              type="date"
              [format]="{ type: 'date', format: 'dd/MM/yyyy' }"
              textAlign="Right"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="entrega" tipo="fecha" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="almacen" headerText="Almacén" width="160">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="almacen" tipo="texto" [filtros]="c.filtros" />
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
            <e-column field="recepcion" headerText="Recibido" width="130" textAlign="Right">
              <ng-template #template let-fila>
                <span class="avance" [style.--avance.%]="fila.recepcion"
                  >{{ fila.recepcion }} %</span
                >
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="recepcion" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="facturado"
              headerText="Facturado"
              width="150"
              textAlign="Right"
              format="N2"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="facturado" tipo="numero" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="facturada"
              headerText="Facturada"
              width="120"
              textAlign="Center"
              [visible]="false"
            >
              <ng-template #template let-fila>{{
                fila.facturada === '1' ? 'Sí' : 'No'
              }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna
                  campo="facturada"
                  tipo="lista"
                  [filtros]="c.filtros"
                  [opciones]="opcionesFacturada"
                />
              </ng-template>
            </e-column>
            <e-column field="estado" headerText="Estado" width="190" textAlign="Center">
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
            <e-column field="usuario" headerText="Usuario" width="130" [visible]="false">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="usuario" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="creada"
              headerText="Creada"
              width="150"
              type="date"
              [format]="{ type: 'date', format: 'dd/MM/yyyy' }"
              textAlign="Right"
              [visible]="false"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="creada" tipo="fecha" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <!-- Las demás columnas (del servidor). -->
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

    @if (ficha(); as f) {
      <erp-panel-lateral
        [titulo]="titulo()"
        subtitulo="Orden de compra"
        [urlVentana]="f === 'nuevo' ? null : '/v/ordenes-compra/' + f"
        [pestanas]="fichaOrden()?.pestanasTitulo() ?? []"
        [pestanaActiva]="fichaOrden()?.pestanaActiva() ?? null"
        (elegirPestana)="fichaOrden()?.elegirPestana($event)"
        (cerrarPestana)="fichaOrden()?.cerrarPestana($event)"
        (cerrar)="cerrar()"
      >
        @if (f === 'nuevo') {
          <erp-nueva-orden-compra (creada)="creada($event)" />
        } @else {
          <erp-ficha-orden-compra
            [id]="f"
            (cargada)="nombreAbierto.set($event)"
            (cambiada)="c.cargar()"
            (eliminada)="eliminada()"
          />
        }
      </erp-panel-lateral>
    }
    @if (masivo(); as docs) {
      <erp-envio-masivo
        url="/api/web/compras/ordenes"
        nombre="órdenes de compra"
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
    .avance {
      display: inline-block;
      min-width: 4.5rem;
      padding: 0 0.4rem;
      background: linear-gradient(
        to right,
        color-mix(in srgb, var(--mat-sys-primary) 22%, transparent) var(--avance, 0%),
        transparent 0
      );
    }
    .estado[data-estado='recibida'],
    .estado[data-estado='aprobada'] {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .estado[data-estado='validada'],
    .estado[data-estado='pedida'],
    .estado[data-estado='recibida_parcial'] {
      color: #7a4a00;
      background: color-mix(in srgb, #9a5b00 14%, transparent);
    }
    .estado[data-estado='cancelada'],
    .estado[data-estado='rechazada'] {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
  `,
})
export class ListadoOrdenesCompra implements OnInit {
  private readonly api = inject(OrdenesCompraApi);
  private readonly sesion = inject(SesionService);
  private readonly ruta = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly dialogo = inject(MatDialog);
  private readonly grilla = viewChild<GridComponent>('grilla');
  /** Envío masivo por correo de los elegidos (CO5). */
  protected readonly masivo = signal<DocumentoMasivo[] | null>(null);

  protected cerrarMasivo(): void {
    this.masivo.set(null);
    this.grilla()?.clearSelection();
    void this.c.cargar();
  }
  private readonly nueva = viewChild(NuevaOrdenCompra);
  private readonly vista = viewChild(VistaGrilla);
  /** La ficha abierta en el panel: sus pestañas van junto al título. */
  protected readonly fichaOrden = viewChild(FichaOrdenCompraComponente);

  protected readonly opcionesEstado = opciones(ESTADOS_ORDEN_COMPRA);
  /** Filtros rápidos por etapa de la orden (los mismos filtros de las columnas Estado y Facturada). */
  protected readonly rapidas: OpcionRapida[] = [
    { etiqueta: 'Todas', filtros: { estado: null, facturada: null } },
    {
      etiqueta: 'Borradores',
      filtros: { estado: { tipo: 'lista', valores: ['borrador'] }, facturada: null },
    },
    {
      etiqueta: 'Por aprobar',
      filtros: { estado: { tipo: 'lista', valores: ['validada'] }, facturada: null },
    },
    {
      etiqueta: 'Por recibir',
      filtros: {
        estado: { tipo: 'lista', valores: ['aprobada', 'pedida', 'recibida_parcial'] },
        facturada: null,
      },
    },
    {
      etiqueta: 'Recibidas',
      filtros: { estado: { tipo: 'lista', valores: ['recibida'] }, facturada: null },
    },
    {
      etiqueta: 'Por facturar',
      filtros: {
        estado: { tipo: 'lista', valores: ['recibida_parcial', 'recibida'] },
        facturada: { tipo: 'lista', valores: ['0'] },
      },
    },
  ];
  protected readonly opcionesFacturada = [
    { valor: '1', texto: 'Sí' },
    { valor: '0', texto: 'No' },
  ];
  protected readonly puedeExportar = computed(() =>
    this.sesion.tiene('fournisseur.commande.export'),
  );
  protected readonly puedeCrear = computed(() => this.sesion.tiene('fournisseur.commande.creer'));
  /** Ordenables: los de siempre más los que lleguen del servidor (se agregan al cargar columnas). */
  private readonly ordenables: string[] = [...ORDENABLES_ORDEN_COMPRA];
  protected readonly c = new CargadorGrilla<OrdenCompraFila, Fila>(
    (q) => this.api.consultar(q),
    aFila,
    this.ordenables,
  );
  private readonly apariencia = inject(AparienciaService);
  /** El administrador no los apagó (Apariencia): el listado ofrece sus indicadores. */
  protected readonly kpisPermitidos = computed(() => this.apariencia.kpiActivo('ordenes-compra'));
  /** Permitidos y el usuario quiere verlos (botón Indicadores, guardado en su vista). */
  protected readonly kpisActivos = computed(
    () => this.kpisPermitidos() && (this.vista()?.indicadores() ?? true),
  );
  protected readonly resumen = new ResumenListado<ResumenOrdenesCompra>((q) =>
    this.api.resumen(q),
  );
  protected readonly indicadores = computed<Indicador[]>(() => {
    const r = this.resumen.datos();
    const vacio = '—';
    return [
      {
        titulo: 'Órdenes',
        valor: r ? formatoMiles(r.ordenes) : vacio,
        detalle: r ? conteo(r.borradores, 'borrador', 'borradores') : undefined,
        icono: 'shopping_bag',
        tono: 'info',
      },
      {
        titulo: 'Total en órdenes',
        valor: r ? formatoPesos(r.total) : vacio,
        detalle: 'Validadas a recibidas',
        icono: 'functions',
      },
      {
        titulo: 'Por aprobar',
        valor: r ? formatoPesos(r.montoPorAprobar) : vacio,
        detalle: r ? conteo(r.porAprobar, 'orden', 'órdenes') : undefined,
        icono: 'approval',
        tono: 'aviso',
      },
      {
        titulo: 'Por recibir',
        valor: r ? formatoPesos(r.montoPorRecibir) : vacio,
        detalle: r ? conteo(r.porRecibir, 'orden', 'órdenes') : undefined,
        icono: 'local_shipping',
        tono: 'info',
      },
      {
        titulo: 'Por facturar',
        valor: r ? formatoPesos(r.montoPorFacturar) : vacio,
        detalle: r ? conteo(r.porFacturar, 'orden recibida', 'órdenes recibidas') : undefined,
        icono: 'receipt_long',
        tono: 'alerta',
      },
    ];
  });
  /** Columnas además de las de siempre (del servidor). */
  protected readonly columnas = signal<ColumnaListadoCompras[]>([]);
  protected readonly columnasListas = signal(false);

  /** Ficha abierta: id, 'nuevo' o null (de ?ficha=). */
  protected readonly ficha = toSignal(
    this.ruta.queryParamMap.pipe(
      map((p): number | 'nuevo' | null => {
        const v = p.get('ficha');
        if (v === 'nuevo') return 'nuevo';
        const n = Number(v);
        return v && Number.isInteger(n) && n > 0 ? n : null;
      }),
    ),
    { initialValue: null },
  );
  protected readonly nombreAbierto = signal<string | null>(null);
  protected readonly titulo = computed(() => {
    const id = this.ficha();
    if (id === 'nuevo') return 'Nueva orden de compra';
    const fila = this.c.datos().result.find((f) => f.id === id);
    return fila
      ? `${fila.ref} · ${fila.tercero ?? ''}`
      : (this.nombreAbierto() ?? 'Orden de compra');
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
      const sinOrden = new Set(['notaPublica', 'notaPrivada', 'ordenesVenta']);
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

  protected nombreEstado(e: OrdenCompraFila['estado']): string {
    return ESTADOS_ORDEN_COMPRA[e] ?? e;
  }

  /** Doble clic: el elemento en una pestaña independiente. */
  protected readonly urlFila = (f: Fila): string | null => '/v/ordenes-compra/' + f.id;

  protected seleccionar(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    if (f) this.abrir(f.id);
  }

  protected abrir(id: number | 'nuevo'): void {
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: id } });
  }

  protected async cerrar(): Promise<void> {
    if (this.nueva()?.sucio()) {
      const ok = await confirmar(this.dialogo, {
        titulo: 'Orden sin guardar',
        mensaje: 'Si cierra el formulario se pierde lo escrito.',
        aceptar: 'Cerrar sin guardar',
        cancelar: 'Seguir editando',
      });
      if (!ok) return;
    }
    this.nombreAbierto.set(null);
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: null } });
  }

  /** Se creó: la grilla la muestra y el panel pasa a su ficha. */
  protected creada(id: number): void {
    void this.c.cargar();
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { ficha: id },
      replaceUrl: true,
    });
  }

  protected eliminada(): void {
    this.nombreAbierto.set(null);
    void this.c.cargar();
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: null } });
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'ordenes-compra', (f) => ({
      ...aFila(f),
      facturada: f.facturada ? 'Sí' : 'No',
      estado: ESTADOS_ORDEN_COMPRA[f.estado],
    }));
  }
}
