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
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute } from '@angular/router';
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
import { AparienciaService } from '../../nucleo/apariencia/apariencia.service';
import { saludMargen } from '../../nucleo/apariencia/color';
import { Atajo } from '../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { InputMoneda } from '../../nucleo/moneda/input-moneda';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { margenDesdePrecio, type TipoMargen } from '../productos/calculo-precio';
import { formatoPesos } from '../terceros/formato-tercero';
import {
  type CambioPrecioFila,
  ORDENABLES_CAMBIO_PRECIO,
  PreciosApi,
} from './precios-api';
import { CeldaProducto } from '../../nucleo/celda-producto';
import { Conteo } from '../../nucleo/conteo';

type FilaGrilla = Omit<
  CambioPrecioFila,
  'compraAnterior' | 'compraNueva' | 'ventaAnterior' | 'ventaNueva' | 'minimo' | 'diferencia'
> & {
  compraAnterior: number | null;
  compraNueva: number;
  ventaAnterior: number | null;
  ventaNueva: number;
  minimo: number | null;
  diferencia: number;
  /** Margen % (el guardado o, si no hay, el real del precio sobre la compra). */
  margenPct: number | null;
  /** La compra subió (+1), bajó (−1) o igual (0) frente a la anterior. */
  tendencia: number;
};

const ETIQUETADO_FILTRO: OpcionFiltro[] = [
  { valor: '0', texto: 'Pendiente' },
  { valor: '1', texto: 'Etiquetado' },
];

const numero = (t: string | null): number | null => (t === null || t === '' ? null : Number(t));

/**
 * Precios › Cambios de precio (pantalla Precios del módulo Precios de integros, conf_precios.php):
 * las propuestas de precio de venta que deja una compra cuando su costo varió y los cambios
 * manuales, para confirmarlos (con el precio propuesto o uno corregido), descartarlos y llevar el
 * etiquetado. Al abrir muestra los pendientes de etiquetar (como integros); `?factura=<id>` muestra
 * los de esa compra (botón de la ficha de la factura de proveedor).
 *
 * Teclas: clic o Enter abre el cambio en el panel; doble clic o Ctrl+Enter, el producto. En el
 * panel: P precio, M mínimo, G o Ctrl+S confirmar, X descartar, E etiquetado, Esc cierra.
 */
@Component({
  selector: 'erp-cambios-precio',
  imports: [
    Conteo,
    CeldaProducto,
    Atajo,
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    InputMoneda,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatTooltipModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>price_change</mat-icon> Cambios de precio</h1>
      <span class="espacio"></span>
      @if (noSoportado(); as m) {
        <span class="aviso"><mat-icon>info</mat-icon> {{ m }}</span>
      }
    </header>
    @if (c.error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="contenedor-grilla" [class.cargando]="c.cargando()">
      <ejs-grid
        #grilla
        erpVistaGrilla="precios-cambios"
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
        [urlFila]="urlProducto"
        (clicFila)="abrir($event)"
        (dataStateChange)="c.cargar($event)"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="c.filtros.filtros().size"
            [ocupado]="c.exportando()"
            (excel)="exportar('excel')"
            (csv)="exportar('csv')"
            (recargar)="c.cargar()"
            (quitarFiltros)="c.filtros.limpiar()"
          />
        </ng-template>
        <e-columns>
          <e-column field="id" [isPrimaryKey]="true" [visible]="false" [showInColumnChooser]="false" />
          <e-column field="ref" headerText="Ref." width="110" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ref" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="producto" headerText="Producto" width="260">
            <ng-template #template let-p>
              <erp-celda-producto
                [nombre]="p.producto"
                [ref]="p.ref"
                [idProducto]="p.idProducto"
                [codigoBarras]="p.codigoBarras"
              />
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="producto" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="codigoBarras"
            headerText="Código de barras"
            width="160"
            [visible]="false"
            [allowSorting]="false"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="codigoBarras" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="proveedor" headerText="Proveedor" width="180">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="proveedor" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="origen" headerText="Origen" width="170">
            <ng-template #template let-x>
              @if (x.idFacturaCompra) {
                <a
                  class="erp-enlace"
                  [href]="'/v/facturas-proveedor/' + x.idFacturaCompra"
                  target="_blank"
                  rel="noopener"
                  (click)="$event.stopPropagation()"
                  [attr.aria-label]="'Abrir ' + x.origen"
                  >{{ x.origen }}</a
                >
              } @else {
                {{ x.origen }}
              }
              @if (x.usuario) {
                <small class="tenue">· {{ x.usuario }}</small>
              }
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="origen" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="compraAnterior"
            headerText="Compra anterior"
            width="140"
            textAlign="Right"
            type="number"
          >
            <ng-template #template let-x>{{
              x.compraAnterior === null ? '' : pesos(x.compraAnterior)
            }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="compraAnterior" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="compraNueva"
            headerText="Compra nueva"
            width="150"
            textAlign="Right"
            type="number"
          >
            <ng-template #template let-x>
              <span
                class="erp-semaforo"
                [attr.data-tendencia]="x.tendencia > 0 ? 'sube' : x.tendencia < 0 ? 'baja' : 'igual'"
              >
                @if (x.tendencia > 0) {
                  <mat-icon aria-label="Subió">arrow_upward</mat-icon>
                } @else if (x.tendencia < 0) {
                  <mat-icon aria-label="Bajó">arrow_downward</mat-icon>
                }
                {{ pesos(x.compraNueva) }}
              </span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="compraNueva" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="ventaAnterior"
            headerText="Venta anterior"
            width="140"
            textAlign="Right"
            type="number"
          >
            <ng-template #template let-x>{{
              x.ventaAnterior === null ? '' : pesos(x.ventaAnterior)
            }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ventaAnterior" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="ventaNueva"
            headerText="Venta nueva"
            width="140"
            textAlign="Right"
            type="number"
          >
            <ng-template #template let-x
              ><strong>{{ pesos(x.ventaNueva) }}</strong></ng-template
            >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ventaNueva" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="minimo" headerText="Mínimo" width="130" textAlign="Right" type="number">
            <ng-template #template let-x>{{ x.minimo ? pesos(x.minimo) : '' }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="minimo" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="diferencia"
            headerText="Venta − compra"
            width="170"
            textAlign="Right"
            type="number"
          >
            <ng-template #template let-x>
              @if (x.margenPct !== null) {
                <span
                  class="erp-margen"
                  [attr.data-salud]="salud(x.margenPct)"
                  [matTooltip]="ayudaSalud(x.margenPct)"
                  >{{ pesos(x.diferencia) }} ({{ porcentaje(x.margenPct) }})</span
                >
              } @else {
                {{ pesos(x.diferencia) }}
              }
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="diferencia" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="fecha" headerText="Fecha" width="150">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="etiquetado" headerText="Etiquetado" width="120" textAlign="Center">
            <ng-template #template let-x>
              <mat-checkbox
                [checked]="x.etiquetado"
                [disabled]="!puedeEditar() || ocupado()"
                (change)="etiquetar(x.id, $event.checked)"
                (click)="$event.stopPropagation()"
                [attr.aria-label]="'Etiquetado de ' + (x.ref ?? '')"
              />
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="etiquetado"
                tipo="lista"
                [opciones]="etiquetadoFiltro"
                [filtros]="c.filtros"
              />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>
    <p class="pie">{{ c.datos().count | conteo: 'cambio de precio' : 'cambios de precio' }}</p>

    @if (abierto(); as f) {
      <erp-panel-lateral
        [titulo]="(f.ref ?? '') + ' ' + (f.producto ?? '')"
        subtitulo="Cambio de precio"
        [urlVentana]="'/v/productos/' + f.idProducto"
        (cerrar)="cerrar()"
      >
        <section class="cambio" (keydown.control.s)="atajoConfirmar($event)">
          @if (errorPanel(); as m) {
            <div class="error" role="alert"><mat-icon>error</mat-icon> {{ m }}</div>
          }
          <dl class="datos">
            <dt>Origen</dt>
            <dd>
              @if (f.idFacturaCompra) {
                <a
                  class="erp-enlace"
                  [href]="'/v/facturas-proveedor/' + f.idFacturaCompra"
                  target="_blank"
                  rel="noopener"
                  >{{ f.origen }}</a
                >
              } @else {
                {{ f.origen }}
              }
              {{ f.usuario ? ' · ' + f.usuario : '' }}
            </dd>
            <dt>Proveedor</dt>
            <dd>{{ f.proveedor ?? '—' }}</dd>
            <dt>Compra</dt>
            <dd class="moneda">
              {{ f.compraAnterior === null ? '—' : pesos(f.compraAnterior) }} →
              <strong>{{ pesos(f.compraNueva) }}</strong>
            </dd>
            <dt>Venta vigente</dt>
            <dd class="moneda">{{ f.ventaAnterior === null ? '—' : pesos(f.ventaAnterior) }}</dd>
            <dt>Venta propuesta</dt>
            <dd class="moneda">{{ pesos(f.ventaNueva) }}</dd>
            <dt>IVA</dt>
            <dd>{{ porcentaje(f.iva) }}</dd>
          </dl>
          @if (puedeEditar() && !noSoportado()) {
            <div class="campos">
              <mat-form-field>
                <mat-label>Precio de venta (con IVA)</mat-label>
                <input
                  matInput
                  erpMoneda
                  erpAtajo="P"
                  erpAtajoEtiqueta="Precio de venta"
                  [ngModel]="precio()"
                  (ngModelChange)="precio.set($event)"
                />
                <mat-hint
                  >Margen {{ margenEscrito() === null ? '—' : porcentaje(margenEscrito()!) }}
                  ({{ tipoMargen() }})</mat-hint
                >
              </mat-form-field>
              <mat-form-field>
                <mat-label>Precio mínimo (con IVA)</mat-label>
                <input
                  matInput
                  erpMoneda
                  erpAtajo="M"
                  erpAtajoEtiqueta="Precio mínimo"
                  placeholder="El del producto"
                  [ngModel]="minimo()"
                  (ngModelChange)="minimo.set($event)"
                />
              </mat-form-field>
            </div>
            <p class="tenue">
              El precio se redondea como en la pestaña Precios del producto. Sin mínimo se conserva
              el del producto (si no supera el precio nuevo).
            </p>
            <div class="acciones">
              <button
                mat-stroked-button
                class="peligro"
                erpAtajo="X"
                erpAtajoEtiqueta="Descartar el cambio"
                [disabled]="ocupado()"
                (click)="descartar(f)"
              >
                <mat-icon>block</mat-icon> Descartar
              </button>
              <button
                mat-stroked-button
                erpAtajo="E"
                erpAtajoEtiqueta="Marcar o quitar etiquetado"
                [disabled]="ocupado()"
                (click)="etiquetar(f.id, !f.etiquetado)"
              >
                <mat-icon>{{ f.etiquetado ? 'label_off' : 'label' }}</mat-icon>
                {{ f.etiquetado ? 'Quitar etiquetado' : 'Etiquetado' }}
              </button>
              <span class="espacio"></span>
              <button
                mat-flat-button
                erpAtajo="G"
                erpAtajoEtiqueta="Confirmar el precio"
                [disabled]="ocupado() || !precioValido()"
                (click)="confirmar(f)"
              >
                <mat-icon>check</mat-icon> Confirmar precio
              </button>
            </div>
          } @else if (noSoportado(); as m) {
            <p class="aviso"><mat-icon>info</mat-icon> {{ m }}</p>
          }
          <p class="teclas">
            P precio · M mínimo · G o Ctrl+S confirmar · X descartar · E etiquetado · Esc cerrar
          </p>
        </section>
      </erp-panel-lateral>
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
    .acciones {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      flex-wrap: wrap;
    }
    .cabecera h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.4rem;
    }
    .espacio {
      flex: 1;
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
      margin: 0;
      text-align: right;
    }
    .error,
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .error {
      padding: 0.75rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .aviso {
      color: #7a4a00;
    }
    .tenue,
    .teclas {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .datos {
      display: grid;
      grid-template-columns: 9rem 1fr;
      gap: 0.25rem 0.75rem;
      margin: 0 0 1rem;
    }
    .datos dt {
      color: var(--mat-sys-on-surface-variant);
    }
    .datos dd {
      margin: 0;
    }
    .moneda {
      font-variant-numeric: tabular-nums;
    }
    .campos {
      display: flex;
      flex-wrap: wrap;
      gap: 0.75rem;
    }
    .campos mat-form-field {
      flex: 1;
      min-width: 12rem;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
  `,
})
export class CambiosPrecio {
  private readonly api = inject(PreciosApi);
  private readonly apariencia = inject(AparienciaService);
  private readonly sesion = inject(SesionService);
  private readonly aviso = inject(MatSnackBar);
  private readonly ruta = inject(ActivatedRoute);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild<VistaGrilla>('vista');

  protected readonly pesos = (v: string | number): string => formatoPesos(String(v));
  protected readonly etiquetadoFiltro = ETIQUETADO_FILTRO;
  protected readonly tipoMargen = signal<TipoMargen>('rentabilidad');
  protected readonly noSoportado = signal<string | null>(null);
  protected readonly puedeEditar = computed(() => this.sesion.tiene('precios.price.write'));
  protected readonly abierto = signal<FilaGrilla | null>(null);
  protected readonly precio = signal('');
  protected readonly minimo = signal('');
  protected readonly ocupado = signal(false);
  protected readonly errorPanel = signal<string | null>(null);

  protected readonly c = new CargadorGrilla<CambioPrecioFila, FilaGrilla>(
    async (q) => {
      const r = await this.api.consultar(q);
      this.tipoMargen.set(r.tipoMargen);
      this.noSoportado.set(r.noSoportado);
      return r;
    },
    (f) => {
      const compraNueva = Number(f.compraNueva);
      const compraAnterior = numero(f.compraAnterior);
      const ventaNueva = Number(f.ventaNueva);
      const guardado = numero(f.margen);
      return {
        ...f,
        compraAnterior,
        compraNueva,
        ventaAnterior: numero(f.ventaAnterior),
        ventaNueva,
        minimo: numero(f.minimo),
        diferencia: Number(f.diferencia),
        margenPct:
          guardado !== null && guardado !== 0
            ? guardado
            : margenDesdePrecio(ventaNueva, compraNueva, this.tipoMargen(), Number(f.iva)),
        tendencia:
          compraAnterior === null || Math.abs(compraNueva - compraAnterior) < 0.5
            ? 0
            : Math.sign(compraNueva - compraAnterior),
      };
    },
    ORDENABLES_CAMBIO_PRECIO,
  );

  protected readonly precioValido = computed(() => Number(this.precio()) > 0);
  protected readonly margenEscrito = computed(() => {
    const f = this.abierto();
    return f ? margenDesdePrecio(Number(this.precio()), f.compraNueva, this.tipoMargen(), Number(f.iva)) : null;
  });

  protected readonly urlProducto = (f: FilaGrilla): string => `/v/productos/${f.idProducto}`;

  constructor() {
    inject(Syncfusion).preparar();
    // Como integros: al abrir, los pendientes de etiquetar; con ?factura=, los de esa compra.
    const factura = Number(this.ruta.snapshot.queryParamMap.get('factura'));
    if (Number.isInteger(factura) && factura > 0) {
      this.c.filtros.poner('idFacturaCompra', { tipo: 'numero', operador: 'igual', valor: factura });
    } else {
      this.c.filtros.poner('etiquetado', { tipo: 'lista', valores: ['0'] });
    }
    effect(() => {
      this.c.filtros.filtros();
      untracked(() => this.c.volverAPrimeraPagina(this.grilla()));
    });
  }

  /** Salud del margen con los umbrales de Administración › Apariencia. */
  protected salud(pct: number): string {
    return saludMargen(pct, this.apariencia.umbralesMargen());
  }

  protected ayudaSalud(pct: number): string {
    const u = this.apariencia.umbralesMargen();
    const texto = { alto: 'Margen alto', medio: 'Margen estándar', bajo: 'Margen bajo' }[
      saludMargen(pct, u)
    ];
    return `${texto} (alto > ${u.alto} %, bajo < ${u.bajo} %)`;
  }

  protected porcentaje(v: number | string): string {
    return `${Number(v).toLocaleString('es-CO', { maximumFractionDigits: 2 })} %`;
  }

  protected abrir(e: RecordClickEventArgs): void {
    const f = e.rowData as FilaGrilla | undefined;
    if (!f) return;
    this.errorPanel.set(null);
    this.precio.set(String(f.ventaNueva));
    this.minimo.set(f.minimo && f.minimo > 0 ? String(f.minimo) : '');
    this.abierto.set(f);
  }

  protected cerrar(): void {
    this.abierto.set(null);
  }

  protected atajoConfirmar(ev: Event): void {
    ev.preventDefault();
    const f = this.abierto();
    if (f && !this.ocupado() && this.precioValido()) void this.confirmar(f);
  }

  protected async confirmar(f: FilaGrilla): Promise<void> {
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      const cuerpo: { precioVenta?: string; precioMinimo?: string } = {};
      if (Number(this.precio()) !== f.ventaNueva) cuerpo.precioVenta = this.precio();
      if (this.minimo().trim() !== '') cuerpo.precioMinimo = this.minimo();
      const r = await this.api.confirmar(f.id, cuerpo);
      this.aviso.open(
        r.cambio
          ? `${f.ref ?? ''}: precio ${this.pesos(r.precio)} (mínimo ${this.pesos(r.minimo)}).`
          : `${f.ref ?? ''}: el producto ya tenía ese precio; el cambio quedó confirmado.`,
        'Cerrar',
        { duration: 8000 },
      );
      this.abierto.set(null);
      await this.c.cargar();
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async descartar(f: FilaGrilla): Promise<void> {
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      await this.api.descartar(f.id);
      this.aviso.open(`${f.ref ?? ''}: cambio de precio descartado.`, 'Cerrar', { duration: 6000 });
      this.abierto.set(null);
      await this.c.cargar();
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async etiquetar(id: number, etiquetado: boolean): Promise<void> {
    this.ocupado.set(true);
    try {
      await this.api.etiquetado(id, etiquetado);
      const f = this.abierto();
      if (f?.id === id) this.abierto.set({ ...f, etiquetado });
      await this.c.cargar();
    } catch (e) {
      const m = mensajeDeError(e);
      if (this.abierto()) this.errorPanel.set(m);
      else this.c.error.set(m);
    } finally {
      this.ocupado.set(false);
    }
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'cambios-precio', (f) => ({
      ...f,
      etiquetado: f.etiquetado ? 'Sí' : 'No',
    }));
  }
}
