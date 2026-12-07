import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import {
  FilterService,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { formatoPesos } from '../terceros/formato-tercero';
import {
  FacturasApi,
  type LineaNotaCredito,
  type NotaCreditoRegistrada,
  type OpcionesNotaCredito,
} from './facturas-api';

const CANTIDAD = /^\d{1,10}([.,]\d{1,4})?$/;
const num = (v: string) => Number(v.trim().replace(',', '.'));

/** Línea en la grilla: números para ordenar y filtrar. */
interface Fila extends LineaNotaCredito {
  indice: number;
  producto: string;
  quedanN: number;
  precioN: number;
}

/**
 * Nota crédito de la factura de venta (integros: «Crear nota crédito» con las líneas de la factura
 * y su validación). Se elige cuánto devolver de cada línea (O: todo lo que queda), la bodega a la
 * que vuelve la mercancía (B) y el motivo (M); G o Ctrl+S la crean y validan: consecutivo, asiento,
 * cruce con lo pendiente de la factura y envío a la DIAN. En las cantidades, ↑/↓ y Enter recorren
 * la columna.
 */
@Component({
  selector: 'erp-nota-credito-factura',
  imports: [
    Atajo,
    BarraGrilla,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="nota" aria-label="Nota crédito" (keydown.control.s)="atajoCrear($event)">
      <h3>Nota crédito</h3>
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      @if (op(); as o) {
        @if (o.bloqueo) {
          <p class="aviso"><mat-icon>info</mat-icon> {{ o.bloqueo }}</p>
          <button mat-stroked-button (click)="cancelar.emit()">Cerrar</button>
        } @else {
          <ejs-grid
            erpVistaGrilla="factura-nota-credito"
            #vista="vistaGrilla"
            [dataSource]="filas()"
            locale="es"
            [allowPaging]="o.lineas.length > 50"
            [pageSettings]="{ pageSize: 50, pageSizes: [25, 50, 100, 500] }"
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
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vista"
                [filtrosActivos]="filtros.filtros().size"
                [ocupado]="ocupado()"
                (recargar)="cargar()"
                (quitarFiltros)="filtros.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="producto" headerText="Producto" width="300">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="producto" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column
                field="precioN"
                headerText="Precio"
                width="130"
                textAlign="Right"
                type="number"
              >
                <ng-template #template let-x>{{ pesos(x.subprecio) }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="precioN" tipo="numero" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="descuento" headerText="Desc. %" width="90" textAlign="Right">
                <ng-template #template let-x>{{ +x.descuento ? numero(x.descuento) : '' }}</ng-template>
              </e-column>
              <e-column field="cantidad" headerText="Facturado" width="100" textAlign="Right">
                <ng-template #template let-x>{{ numero(x.cantidad) }}</ng-template>
              </e-column>
              <e-column
                field="quedanN"
                headerText="Quedan"
                width="100"
                textAlign="Right"
                type="number"
              >
                <ng-template #template let-x>{{ numero(x.quedanN + '') }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="quedanN" tipo="numero" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column
                field="devolver"
                headerText="Devolver"
                width="120"
                textAlign="Right"
                [allowFiltering]="false"
                [allowSorting]="false"
              >
                <ng-template #template let-x>
                  @if (x.conLote) {
                    <span class="pista">Con lote: en integros</span>
                  } @else {
                    <input
                      class="cantidad"
                      [class.mal]="!valida(x)"
                      inputmode="decimal"
                      placeholder="0"
                      [disabled]="x.quedanN <= 0"
                      [ngModel]="cantidades()[x.indice]"
                      (ngModelChange)="cambiar(x.indice, $event)"
                      (keydown)="teclaCelda($event)"
                      (click)="$event.stopPropagation()"
                      [attr.aria-label]="'Cantidad a devolver de ' + x.producto"
                    />
                  }
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
          <div class="totales">
            <span>Factura <strong class="moneda">{{ pesos(o.total) }}</strong></span>
            <span>Pendiente <strong class="moneda">{{ pesos(o.pendiente) }}</strong></span>
            <span
              >Nota (aprox.) <strong class="moneda">{{ pesos(estimado() + '') }}</strong></span
            >
          </div>
          <div class="campos">
            <button
              mat-stroked-button
              erpAtajo="O"
              erpAtajoEtiqueta="Devolver todo lo que queda"
              (click)="todo()"
              [disabled]="ocupado()"
            >
              <mat-icon>select_all</mat-icon> Todo
            </button>
            @if (o.devuelveInventario) {
              <mat-form-field class="bodega">
                <mat-label>Bodega que recibe la mercancía</mat-label>
                <mat-select
                  erpAtajo="B"
                  erpAtajoEtiqueta="Bodega"
                  [ngModel]="bodega()"
                  (ngModelChange)="bodega.set($event)"
                >
                  @for (b of o.bodegas; track b.id) {
                    <mat-option [value]="b.id">{{ b.nombre }}</mat-option>
                  }
                </mat-select>
              </mat-form-field>
            }
            <mat-form-field class="motivo">
              <mat-label>Motivo</mat-label>
              <input
                matInput
                erpAtajo="M"
                erpAtajoEtiqueta="Motivo"
                [ngModel]="motivo()"
                (ngModelChange)="motivo.set($event)"
                maxlength="255"
                placeholder="Devolución, error en el precio…"
              />
            </mat-form-field>
          </div>
          <div class="acciones">
            <button mat-stroked-button (click)="cancelar.emit()" [disabled]="ocupado()">
              Cancelar
            </button>
            <button
              mat-flat-button
              erpAtajo="G"
              erpAtajoEtiqueta="Crear la nota crédito"
              (click)="crear()"
              [disabled]="ocupado() || !lista()"
            >
              <mat-icon>undo</mat-icon> Crear nota crédito
            </button>
          </div>
        }
      }
    </section>
  `,
  styles: `
    .nota {
      margin-bottom: 1rem;
      padding: 0.75rem 1rem;
      border: 1px solid var(--mat-sys-primary);
    }
    h3 {
      margin: 0 0 0.5rem;
    }
    .error,
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .error {
      color: var(--mat-sys-error);
    }
    .aviso {
      color: #7a4a00;
    }
    .totales {
      display: flex;
      justify-content: flex-end;
      gap: 1.5rem;
      padding: 0.5rem 0.6rem;
      background: var(--mat-sys-surface-container-high);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .totales span {
      display: flex;
      align-items: baseline;
      gap: 0.4rem;
    }
    .campos,
    .acciones {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 0.75rem;
      margin-top: 0.75rem;
    }
    .acciones {
      justify-content: flex-end;
    }
    .bodega {
      width: 16rem;
    }
    .motivo {
      flex: 1;
      min-width: 16rem;
    }
    .cantidad {
      width: 6rem;
      padding: 0.25rem 0.4rem;
      border: 1px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface);
      color: inherit;
      font: inherit;
      text-align: right;
    }
    .cantidad.mal {
      border-color: var(--mat-sys-error);
    }
    .pista {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class NotaCreditoFactura implements OnInit {
  private readonly api = inject(FacturasApi);
  readonly idFactura = input.required<number>();
  readonly creada = output<NotaCreditoRegistrada>();
  readonly cancelar = output<void>();

  protected readonly pesos = formatoPesos;
  protected readonly filtros = new FiltrosGrilla();
  protected readonly op = signal<OpcionesNotaCredito | null>(null);
  protected readonly cantidades = signal<string[]>([]);
  protected readonly bodega = signal<number>(0);
  protected readonly motivo = signal('');
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly filas = computed<Fila[]>(() =>
    (this.op()?.lineas ?? [])
      .map((l, indice) => ({
        ...l,
        indice,
        producto: [l.ref, l.etiqueta ?? l.descripcion].filter(Boolean).join(' '),
        quedanN: Math.max(0, num(l.cantidad) - num(l.devuelta)),
        precioN: num(l.subprecio),
      }))
      .filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );

  /** Total aproximado (el definitivo lo calcula el servidor con el redondeo de Dolibarr). */
  protected readonly estimado = computed(() => {
    const ls = this.op()?.lineas ?? [];
    const c = this.cantidades();
    let total = 0;
    ls.forEach((l, i) => {
      const q = num(c[i] ?? '');
      if (!(q > 0)) return;
      total +=
        q === num(l.cantidad)
          ? num(l.totalConIva)
          : Math.round(num(l.subprecio) * q * (1 - num(l.descuento) / 100) * (1 + num(l.iva) / 100) * 100) /
            100;
    });
    return -total;
  });

  protected readonly lista = computed(() => {
    const ls = this.op()?.lineas ?? [];
    const c = this.cantidades();
    const alguna = ls.some((_, i) => num(c[i] ?? '') > 0);
    const validas = this.filas().every((f) => this.valida(f));
    const bodegaOk = !this.op()?.devuelveInventario || this.bodega() > 0;
    return alguna && validas && bodegaOk && this.motivo().trim().length >= 3;
  });

  constructor() {
    inject(Syncfusion).preparar();
  }

  ngOnInit(): void {
    void this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.error.set(null);
    try {
      const o = await this.api.opcionesNotaCredito(this.idFactura());
      this.op.set(o);
      this.cantidades.set(o.lineas.map(() => ''));
      this.bodega.set(o.bodega ?? o.bodegas[0]?.id ?? 0);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected numero(t: string): string {
    const n = Number(t);
    return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 4 }) : t;
  }

  protected valida(f: Fila): boolean {
    const v = (this.cantidades()[f.indice] ?? '').trim();
    if (v === '') return true;
    return CANTIDAD.test(v) && num(v) <= f.quedanN + 1e-9;
  }

  protected cambiar(indice: number, v: string): void {
    this.cantidades.update((c) => c.map((x, i) => (i === indice ? v : x)));
  }

  protected todo(): void {
    const ls = this.op()?.lineas ?? [];
    this.cantidades.set(
      ls.map((l) => {
        const q = Math.max(0, num(l.cantidad) - num(l.devuelta));
        return l.conLote || q <= 0 ? '' : String(q);
      }),
    );
  }

  protected teclaCelda(e: KeyboardEvent): void {
    e.stopPropagation();
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
      this.atajoCrear(e);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key) || e.altKey || e.ctrlKey) return;
    const actual = e.target as HTMLInputElement;
    const grilla = actual.closest('ejs-grid');
    if (!grilla) return;
    const todas = [...grilla.querySelectorAll<HTMLInputElement>('input.cantidad')].filter(
      (x) => !x.disabled,
    );
    const paso = e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey) ? -1 : 1;
    const destino = todas[todas.indexOf(actual) + paso];
    if (e.key === 'Enter') e.preventDefault();
    if (destino) {
      e.preventDefault();
      destino.focus();
      destino.select();
    }
  }

  protected atajoCrear(ev: Event): void {
    ev.preventDefault();
    if (this.lista() && !this.ocupado()) void this.crear();
  }

  protected async crear(): Promise<void> {
    const o = this.op();
    if (!o || !this.lista()) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const c = this.cantidades();
      const r = await this.api.crearNotaCredito(this.idFactura(), {
        lineas: o.lineas
          .map((l, i) => ({ idLinea: l.id, cantidad: (c[i] ?? '').trim().replace(',', '.') }))
          .filter((l) => num(l.cantidad) > 0),
        bodega: o.devuelveInventario ? this.bodega() : 0,
        motivo: this.motivo().trim(),
      });
      this.creada.emit(r);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
