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
  ESTADOS_PRESUPUESTO,
  type LineaPresupuesto,
  type PresupuestoFicha,
  PresupuestosApi,
} from './presupuestos-api';

interface FilaLinea extends LineaPresupuesto {
  productoTexto: string;
  cantidadN: number;
  precioN: number;
  descuentoN: number;
  ivaN: number;
  totalSinIvaN: number;
  totalN: number;
}

interface FilaFactura {
  id: number;
  ref: string;
  estadoTexto: string;
  totalN: number;
  total: string;
}

const ESTADO_FACTURA: Record<number, string> = {
  0: 'Borrador',
  1: 'Validada',
  2: 'Pagada',
  3: 'Abandonada',
};

/**
 * Ficha de un presupuesto (comm/propal/card.php, solo lectura): cabecera, líneas y facturas creadas
 * desde él. Doble clic o Ctrl+Enter en una línea abre el producto; en una factura, la factura.
 * Crear, editar, validar, cerrar y facturar siguen en Dolibarr.
 */
@Component({
  selector: 'erp-ficha-presupuesto',
  imports: [
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    GridModule,
    MatIconModule,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ResizeService, ToolbarService],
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
          <dd>
            {{ estados[p.estado] }}
            @if (p.vencido) {
              <span class="vencido">· vencido</span>
            }
          </dd>
        </div>
        <div>
          <dt>Ref. del cliente</dt>
          <dd>{{ p.refCliente ?? '—' }}</dd>
        </div>
        <div>
          <dt>Fecha</dt>
          <dd>{{ p.fecha ?? '—' }}</dd>
        </div>
        <div>
          <dt>Válido hasta</dt>
          <dd>{{ p.finValidez ?? '—' }}</dd>
        </div>
        <div>
          <dt>Entrega</dt>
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
        erpVistaGrilla="presupuesto-lineas"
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
            [exportable]="true"
            (excel)="exportarLineas(vistaLineas, 'excel')"
            (csv)="exportarLineas(vistaLineas, 'csv')"
            (recargar)="cargar()"
            (quitarFiltros)="filtrosLineas.limpiar()"
          />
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

      @if (facturas().length) {
        <h3>Facturas</h3>
        <ejs-grid
          erpVistaGrilla="presupuesto-facturas"
          #vistaFacturas="vistaGrilla"
          [dataSource]="facturas()"
          locale="es"
          [allowSorting]="true"
          [allowResizing]="true"
          [allowReordering]="true"
          [showColumnChooser]="true"
          gridLines="Both"
          [enableHover]="true"
          [urlFila]="urlFactura"
          (clicFila)="nada($event)"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaFacturas"
              [filtrosActivos]="0"
              [exportable]="true"
              (excel)="exportarFacturas(vistaFacturas, 'excel')"
              (csv)="exportarFacturas(vistaFacturas, 'csv')"
              (recargar)="cargar()"
            />
          </ng-template>
          <e-columns>
            <e-column
              field="id"
              [isPrimaryKey]="true"
              [visible]="false"
              [showInColumnChooser]="false"
            />
            <e-column field="ref" headerText="Factura" width="160" />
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
        Crear, editar, validar, cerrar y facturar presupuestos sigue en Dolibarr (Comercial ›
        Presupuestos).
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
    .vencido {
      color: var(--mat-sys-error);
    }
    h3 {
      margin: 1rem 0 0.5rem;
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
export class FichaPresupuesto {
  private readonly api = inject(PresupuestosApi);
  readonly id = input.required<number>();
  /** Al cargar: la referencia y el cliente, para el título del panel o la ventana. */
  readonly cargada = output<{ ref: string; tercero: string | null }>();

  protected readonly estados = ESTADOS_PRESUPUESTO;
  protected readonly pesos = (v: string | number) => formatoPesos(String(v));
  protected readonly numero = (v: string | number) =>
    Number(v).toLocaleString('es-CO', { maximumFractionDigits: 4 });
  protected readonly ficha = signal<PresupuestoFicha | null>(null);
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
  protected readonly facturas = computed<FilaFactura[]>(() =>
    (this.ficha()?.facturas ?? []).map((f) => ({
      id: f.id,
      ref: f.ref,
      estadoTexto: ESTADO_FACTURA[f.estado] ?? String(f.estado),
      total: f.total,
      totalN: Number(f.total),
    })),
  );

  protected readonly urlProducto = (l: FilaLinea): string | null =>
    l.idProducto ? `/v/productos/${l.idProducto}` : null;
  protected readonly urlFactura = (f: FilaFactura): string => `/v/facturas/${f.id}`;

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

  /** Un clic en una fila no abre nada (la ficha es de solo lectura): el doble clic sí. */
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
      `presupuesto-${this.ficha()?.ref ?? this.id()}-lineas`,
    );
  }

  protected exportarFacturas(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.facturas().map((f) => ({ ...f, total: Number(f.total) })),
      `presupuesto-${this.ficha()?.ref ?? this.id()}-facturas`,
    );
  }
}
