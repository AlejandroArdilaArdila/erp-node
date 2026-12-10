import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import {
  FilterService,
  GridModule,
  type RecordClickEventArgs,
  ResizeService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { formatoPesos } from '../terceros/formato-tercero';
import {
  type DocumentoVinculadoPedido,
  type LineaPedido,
  type PedidoFicha,
  PedidosApi,
  textoEstadoPedido,
} from './pedidos-api';

const ESTADO_FACTURA: Record<number, string> = {
  0: 'Borrador',
  1: 'Validada',
  2: 'Pagada',
  3: 'Abandonada',
};
const ESTADO_PRESUPUESTO: Record<number, string> = {
  0: 'Borrador',
  1: 'Validado',
  2: 'Firmado',
  3: 'No firmado',
  4: 'Facturado',
};

type FilaLinea = LineaPedido & {
  productoTexto: string;
  cantidadN: number;
  precioN: number;
  descuentoN: number;
  ivaN: number;
  totalSinIvaN: number;
  totalN: number;
};

interface FilaVinculada {
  id: number;
  tipo: 'Factura' | 'Presupuesto';
  ref: string;
  estadoTexto: string;
  total: string;
  totalN: number;
}

/**
 * Ficha de consulta de un pedido de venta (commande/card.php): cabecera, líneas, totales,
 * facturas y presupuestos vinculados y notas. Crear, editar, validar, cerrar, anular, facturar y
 * el PDF siguen en Dolibarr.
 */
@Component({
  selector: 'erp-ficha-pedido',
  imports: [BarraGrilla, ClicFila, FiltroColumnaComponente, GridModule, MatIconModule, VistaGrilla],
  providers: [SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (ficha(); as p) {
      <dl class="datos">
        <div>
          <dt>Cliente</dt>
          <dd>
            <a [href]="'/v/terceros/' + p.idTercero" target="_blank" rel="noopener">{{
              p.tercero ?? '—'
            }}</a>
            @if (p.nit) {
              · NIT {{ p.nit }}
            }
          </dd>
        </div>
        <div>
          <dt>Estado</dt>
          <dd [class.anulado]="p.estado === 'anulado'">{{ estado(p) }}</dd>
        </div>
        <div>
          <dt>Ref. del cliente</dt>
          <dd>{{ p.refCliente ?? '—' }}</dd>
        </div>
        <div>
          <dt>Fecha del pedido</dt>
          <dd>{{ p.fecha ?? '—' }}</dd>
        </div>
        <div>
          <dt>Entrega prevista</dt>
          <dd>{{ p.entrega ?? '—' }}</dd>
        </div>
        <div>
          <dt>Condición de pago</dt>
          <dd>{{ p.condicionPago ?? '—' }}</dd>
        </div>
        <div>
          <dt>Modo de pago</dt>
          <dd>{{ p.modoPago ?? '—' }}</dd>
        </div>
        @if (p.origen) {
          <div>
            <dt>Origen</dt>
            <dd>{{ p.origen }}</dd>
          </div>
        }
        <div>
          <dt>Creado por</dt>
          <dd>{{ p.autor ?? '—' }} · {{ p.fechaCreacion ?? '' }}</dd>
        </div>
        @if (p.fechaValidacion) {
          <div>
            <dt>Validado</dt>
            <dd>{{ p.validador ?? '—' }} · {{ p.fechaValidacion }}</dd>
          </div>
        }
        @if (p.fechaCierre) {
          <div>
            <dt>Cerrado</dt>
            <dd>{{ p.cerrador ?? '—' }} · {{ p.fechaCierre }}</dd>
          </div>
        }
      </dl>

      <h3>Líneas</h3>
      <ejs-grid
        erpVistaGrilla="pedido-lineas"
        #vistaLineas="vistaGrilla"
        [dataSource]="lineas()"
        locale="es"
        [allowSorting]="true"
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
        (clicFila)="nada($event)"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vistaLineas"
            [filtrosActivos]="filtrosLineas.filtros().size"
            (excel)="exportarLineas(vistaLineas, 'excel')"
            (csv)="exportarLineas(vistaLineas, 'csv')"
            (recargar)="cargar()"
            (quitarFiltros)="filtrosLineas.limpiar()"
          >
            <span class="conteo">{{ conteoLineas() }}</span>
          </erp-barra-grilla>
        </ng-template>
        <e-columns>
          <e-column
            field="id"
            [isPrimaryKey]="true"
            [visible]="false"
            [showInColumnChooser]="false"
          />
          <e-column field="productoTexto" headerText="Producto o descripción" width="300">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="productoTexto" tipo="texto" [filtros]="filtrosLineas" />
            </ng-template>
          </e-column>
          <e-column field="cantidadN" headerText="Cant." width="90" textAlign="Right" type="number">
            <ng-template #template let-x>{{ numero(x.cantidad) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="cantidadN" tipo="numero" [filtros]="filtrosLineas" />
            </ng-template>
          </e-column>
          <e-column
            field="precioN"
            headerText="Precio sin IVA"
            width="140"
            textAlign="Right"
            type="number"
          >
            <ng-template #template let-x>{{ pesos(x.precio) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="precioN" tipo="numero" [filtros]="filtrosLineas" />
            </ng-template>
          </e-column>
          <e-column
            field="descuentoN"
            headerText="Desc. %"
            width="90"
            textAlign="Right"
            type="number"
          >
            <ng-template #template let-x>{{ numero(x.descuento) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="descuentoN" tipo="numero" [filtros]="filtrosLineas" />
            </ng-template>
          </e-column>
          <e-column field="ivaN" headerText="IVA %" width="80" textAlign="Right" type="number">
            <ng-template #template let-x>{{ numero(x.iva) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ivaN" tipo="numero" [filtros]="filtrosLineas" />
            </ng-template>
          </e-column>
          <e-column
            field="totalSinIvaN"
            headerText="Total sin IVA"
            width="140"
            textAlign="Right"
            type="number"
          >
            <ng-template #template let-x>{{ pesos(x.totalSinIva) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="totalSinIvaN" tipo="numero" [filtros]="filtrosLineas" />
            </ng-template>
          </e-column>
          <e-column field="totalN" headerText="Total" width="140" textAlign="Right" type="number">
            <ng-template #template let-x>{{ pesos(x.total) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="totalN" tipo="numero" [filtros]="filtrosLineas" />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
      <div class="totales">
        <span>Sin IVA</span><strong class="moneda">{{ pesos(p.totalSinIva) }}</strong>
        <span>IVA</span><strong class="moneda">{{ pesos(p.iva) }}</strong>
        <span>Total</span><strong class="moneda">{{ pesos(p.total) }}</strong>
      </div>

      @if (vinculados().length) {
        <h3>Documentos vinculados</h3>
        <ejs-grid
          erpVistaGrilla="pedido-vinculados"
          #vistaVinculados="vistaGrilla"
          [dataSource]="vinculados()"
          locale="es"
          [allowSorting]="true"
          [allowResizing]="true"
          [allowReordering]="true"
          [showColumnChooser]="true"
          gridLines="Both"
          [enableHover]="true"
          [urlFila]="urlVinculado"
          (clicFila)="nada($event)"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaVinculados"
              [filtrosActivos]="0"
              [exportable]="false"
              (recargar)="cargar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="tipo" headerText="Tipo" width="130" />
            <e-column field="ref" headerText="Referencia" width="160" />
            <e-column field="estadoTexto" headerText="Estado" width="130" />
            <e-column field="totalN" headerText="Total" width="150" textAlign="Right" type="number">
              <ng-template #template let-x>{{ pesos(x.total) }}</ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      }

      @if (p.notaPublica || p.notaPrivada) {
        <h3>Notas</h3>
        @if (p.notaPublica; as n) {
          <p class="nota"><strong>Pública:</strong> {{ n }}</p>
        }
        @if (p.notaPrivada; as n) {
          <p class="nota"><strong>Privada:</strong> {{ n }}</p>
        }
      }
      <p class="tenue">
        Crear y editar pedidos, validarlos, cerrarlos, anularlos, facturarlos y el PDF siguen en
        el ERP actual.
      </p>
    } @else if (!error()) {
      <p class="tenue">Cargando…</p>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      color: var(--mat-sys-error);
    }
    .datos {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
      gap: 0.5rem 1.5rem;
      margin: 0 0 1rem;
    }
    .datos dt {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .datos dd {
      margin: 0;
    }
    .anulado {
      color: var(--mat-sys-error);
    }
    h3 {
      margin: 1rem 0 0.5rem;
    }
    .conteo {
      margin-right: auto;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .totales {
      display: grid;
      grid-template-columns: 1fr auto;
      justify-items: end;
      gap: 0.15rem 1rem;
      padding: 0.5rem 0.6rem;
      background: var(--mat-sys-surface-container-high);
    }
    .moneda {
      font-variant-numeric: tabular-nums;
    }
    .nota {
      white-space: pre-wrap;
    }
    .tenue {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
  `,
})
export class FichaPedido {
  private readonly api = inject(PedidosApi);
  readonly id = input.required<number>();
  /** Al cargar: la referencia y el cliente, para el título del panel o la ventana. */
  readonly cargada = output<{ ref: string; tercero: string | null }>();

  protected readonly pesos = (v: string | number) => formatoPesos(String(v));
  protected readonly numero = (v: string | number) =>
    Number(v).toLocaleString('es-CO', { maximumFractionDigits: 4 });
  protected readonly estado = (p: PedidoFicha) => textoEstadoPedido(p.estado, p.facturado);
  protected readonly ficha = signal<PedidoFicha | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly filtrosLineas = new FiltrosGrilla();

  protected readonly lineas = computed<FilaLinea[]>(() =>
    (this.ficha()?.lineas ?? [])
      .map((l) => ({
        ...l,
        productoTexto: [l.ref, l.producto ?? l.descripcion].filter(Boolean).join(' · '),
        cantidadN: Number(l.cantidad),
        precioN: Number(l.precio),
        descuentoN: Number(l.descuento),
        ivaN: Number(l.iva),
        totalSinIvaN: Number(l.totalSinIva),
        totalN: Number(l.total),
      }))
      .filter((f) => this.filtrosLineas.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly conteoLineas = computed(() => {
    const n = this.ficha()?.lineas.length ?? 0;
    return `${n} ${n === 1 ? 'producto' : 'productos'} en este pedido`;
  });
  protected readonly vinculados = computed<FilaVinculada[]>(() => {
    const p = this.ficha();
    if (!p) return [];
    const fila = (
      d: DocumentoVinculadoPedido,
      tipo: FilaVinculada['tipo'],
      estados: Record<number, string>,
    ): FilaVinculada => ({
      id: d.id,
      tipo,
      ref: d.ref,
      estadoTexto: estados[d.estado] ?? String(d.estado),
      total: d.total,
      totalN: Number(d.total),
    });
    return [
      ...p.presupuestos.map((d) => fila(d, 'Presupuesto', ESTADO_PRESUPUESTO)),
      ...p.facturas.map((d) => fila(d, 'Factura', ESTADO_FACTURA)),
    ];
  });

  protected readonly urlProducto = (l: FilaLinea): string | null =>
    l.idProducto ? `/v/productos/${l.idProducto}` : null;
  protected readonly urlVinculado = (f: FilaVinculada): string =>
    f.tipo === 'Factura' ? `/v/facturas/${f.id}` : `/v/presupuestos/${f.id}`;

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      this.id();
      untracked(() => void this.cargar());
    });
  }

  async cargar(): Promise<void> {
    this.error.set(null);
    try {
      const p = await this.api.ficha(this.id());
      this.ficha.set(p);
      this.cargada.emit({ ref: p.ref, tercero: p.tercero });
    } catch (e) {
      this.ficha.set(null);
      this.error.set(mensajeDeError(e));
    }
  }

  /** Un clic en una fila no abre nada (la ficha es de consulta): el doble clic sí. */
  protected nada(_: RecordClickEventArgs): void {
    // sin acción
  }

  protected exportarLineas(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.lineas().map((l) => ({
        ...l,
        cantidad: Number(l.cantidad),
        precio: Number(l.precio),
        descuento: Number(l.descuento),
        iva: Number(l.iva),
        totalSinIva: Number(l.totalSinIva),
        total: Number(l.total),
      })),
      `pedido-${this.ficha()?.ref ?? this.id()}-lineas`,
    );
  }
}
