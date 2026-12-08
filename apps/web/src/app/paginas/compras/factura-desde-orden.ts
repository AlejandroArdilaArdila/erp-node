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
import { ComprasApi, type PropuestaFacturaOrden } from './compras-api';
import { ESTILOS_DOCUMENTO_TRABAJO } from './estilos-documento-trabajo';
import { aDecimal, decimalCorto, decimalValido } from './numeros-compra';

const hoy = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

type LineaPropuesta = PropuestaFacturaOrden['lineas'][number];
/** Línea en la grilla: números para ordenar y filtrar; `i` es su índice en la propuesta. */
interface Fila extends LineaPropuesta {
  i: number;
  productoTexto: string;
  pedidoN: number;
  recibidoN: number;
  facturadoN: number;
  /** Lo que se agrega con el botón de la fila: lo propuesto o, sin propuesta, lo pedido sin facturar. */
  completa: string;
}

/** La factura creada (en borrador): la ficha de la orden la abre en su pestaña. */
export interface FacturaOrdenCreada {
  id: number;
  ref: string;
}

/**
 * Factura de proveedor desde la orden de compra. Se abre en su propia pestaña junto al título de la
 * ficha y ocupa todo el espacio, con fondo ámbar. Arriba la cabecera: ref. del proveedor (R),
 * fecha (H), condición y forma de pago, vencimiento, cuenta, CIIU (si el proveedor tiene varios),
 * etiqueta (E) y las notas. Por línea, cuánto se factura (propone lo recibido aún sin facturar, o
 * lo pedido si la orden no tiene recepciones): Agregar todos (O), Quitar todos (Q), el botón de
 * cada fila o + / − en la cantidad; la fila agregada se resalta en verde y la que tiene el foco,
 * en azul. G o Ctrl+S la crean en borrador: la pestaña pasa a mostrarla para revisarla y validarla.
 */
@Component({
  selector: 'erp-factura-desde-orden',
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
    <section
      class="doc"
      aria-label="Factura de proveedor desde la orden"
      (keydown.control.s)="atajoCrear($event)"
      (keydown.meta.s)="atajoCrear($event)"
    >
      <header class="encabezado">
        <div class="titulo">
          <mat-icon>request_page</mat-icon>
          <div>
            <span class="tipo">Factura de proveedor</span>
            <strong>Desde la orden {{ refOrden() }}</strong>
          </div>
        </div>
        @if (p(); as p) {
          <div class="totales">
            <span>Proveedor <strong>{{ p.proveedor }}</strong></span>
            <span
              >Líneas <strong>{{ agregadas() }} de {{ p.lineas.length }}</strong></span
            >
            <span class="nota-total"
              >Total (aprox.) <strong>{{ pesos(totales().total + '') }}</strong></span
            >
          </div>
        }
      </header>
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      @if (p(); as p) {
        <div class="cabecera">
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Ref. del proveedor</mat-label>
            <input
              matInput
              required
              maxlength="255"
              erpAtajo="R"
              erpAtajoEtiqueta="Ref. de la factura del proveedor"
              [ngModel]="refProveedor()"
              (ngModelChange)="refProveedor.set($event)"
            />
          </mat-form-field>
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Fecha de la factura</mat-label>
            <input
              matInput
              type="date"
              required
              erpAtajo="H"
              erpAtajoEtiqueta="Fecha de la factura"
              [max]="maximo"
              [ngModel]="fecha()"
              (ngModelChange)="fecha.set($event)"
            />
            @if (fecha() > maximo) {
              <mat-error>No puede ser futura</mat-error>
            }
          </mat-form-field>
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Condición de pago</mat-label>
            <mat-select [(ngModel)]="condicionPago">
              <mat-option [value]="null">—</mat-option>
              @for (c of p.condiciones; track c.id) {
                <mat-option [value]="c.id">{{ c.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Vencimiento (vacío: por la condición)</mat-label>
            <input matInput type="date" [(ngModel)]="vencimiento" />
          </mat-form-field>
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Forma de pago</mat-label>
            <mat-select [(ngModel)]="modoPago">
              <mat-option [value]="null">—</mat-option>
              @for (m of p.modos; track m.id) {
                <mat-option [value]="m.id">{{ m.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Cuenta bancaria</mat-label>
            <mat-select [(ngModel)]="cuenta">
              <mat-option [value]="null">—</mat-option>
              @for (c of p.cuentas; track c.id) {
                <mat-option [value]="c.id">{{ c.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          @if (p.ciius.length > 1) {
            <mat-form-field subscriptSizing="dynamic">
              <mat-label>CIIU aplicado</mat-label>
              <mat-select [(ngModel)]="ciiu">
                @for (c of p.ciius; track c) {
                  <mat-option [value]="c">{{ c }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          }
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Etiqueta</mat-label>
            <input
              matInput
              maxlength="255"
              erpAtajo="E"
              erpAtajoEtiqueta="Etiqueta"
              [(ngModel)]="etiqueta"
            />
          </mat-form-field>
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Nota pública</mat-label>
            <input matInput [(ngModel)]="notaPublica" />
          </mat-form-field>
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Nota privada</mat-label>
            <input matInput [(ngModel)]="notaPrivada" />
          </mat-form-field>
        </div>
        <div class="herramientas">
          <button
            mat-stroked-button
            erpAtajo="O"
            erpAtajoEtiqueta="Agregar todas las líneas"
            (click)="todo()"
            [disabled]="ocupado()"
          >
            <mat-icon>playlist_add</mat-icon> Agregar todos
          </button>
          <button
            mat-stroked-button
            erpAtajo="Q"
            erpAtajoEtiqueta="Quitar todas las líneas"
            (click)="quitarTodos()"
            [disabled]="ocupado() || agregadas() === 0"
          >
            <mat-icon>playlist_remove</mat-icon> Quitar todos
          </button>
          <span class="ayuda">
            {{
              p.sinRecepciones
                ? 'La orden no tiene recepciones: se propone lo pedido aún sin facturar.'
                : 'Se propone lo recibido aún sin facturar.'
            }}
            En A facturar: ↑/↓ y Enter recorren la columna; + agrega la línea y − la quita.
          </span>
        </div>
        <div class="grilla">
          <ejs-grid
            erpVistaGrilla="compras-factura-desde-orden-lineas"
            #vista="vistaGrilla"
            [dataSource]="filas()"
            locale="es"
            height="100%"
            [allowPaging]="p.lineas.length > 500"
            [pageSettings]="{ pageSize: 500, pageSizes: [100, 500, 1000] }"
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
                [exportable]="true"
                [ocupado]="ocupado()"
                (excel)="exportar(vista, 'excel')"
                (csv)="exportar(vista, 'csv')"
                (recargar)="cargar()"
                (quitarFiltros)="filtros.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column
                field="productoTexto"
                headerText="Producto"
                minWidth="180"
                [clipMode]="'EllipsisWithTooltip'"
              >
                <ng-template #template let-x>
                  @if (x.ref) {
                    <strong>{{ x.ref }}</strong>
                  }
                  {{ x.producto }}
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="productoTexto" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column
                field="pedidoN"
                headerText="Pedido"
                width="90"
                textAlign="Right"
                type="number"
              >
                <ng-template #template let-x>{{ corto(x.pedido) }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="pedidoN" tipo="numero" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column
                field="recibidoN"
                headerText="Recibido"
                width="95"
                textAlign="Right"
                type="number"
              >
                <ng-template #template let-x>{{ corto(x.recibido) }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="recibidoN" tipo="numero" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column
                field="facturadoN"
                headerText="Facturado"
                width="95"
                textAlign="Right"
                type="number"
              >
                <ng-template #template let-x>{{ corto(x.facturado) }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="facturadoN" tipo="numero" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column
                field="cantidad"
                headerText="A facturar"
                width="120"
                textAlign="Right"
                [allowFiltering]="false"
                [allowSorting]="false"
              >
                <ng-template #template let-x>
                  <input
                    class="cantidad"
                    [class.mal]="!valida(x.i)"
                    [class.agregada]="agregada(x.i)"
                    inputmode="decimal"
                    placeholder="0"
                    [ngModel]="cantidades()[x.i]"
                    (ngModelChange)="cambiar(x.i, $event)"
                    (keydown)="teclaCelda($event, x)"
                    (click)="$event.stopPropagation()"
                    [attr.aria-label]="'A facturar de ' + x.producto"
                  />
                </ng-template>
              </e-column>
              <e-column
                field="valor"
                headerText="Valor"
                width="120"
                textAlign="Right"
                [allowFiltering]="false"
                [allowSorting]="false"
              >
                <ng-template #template let-x>{{
                  valorLinea(x.i) > 0 ? pesos(valorLinea(x.i) + '') : ''
                }}</ng-template>
              </e-column>
              <e-column
                field="accion"
                headerText=""
                width="105"
                [allowFiltering]="false"
                [allowSorting]="false"
              >
                <ng-template #template let-x>
                  @if (agregada(x.i)) {
                    <button
                      type="button"
                      class="accion quitar"
                      (click)="quitar(x.i); $event.stopPropagation()"
                      [attr.aria-label]="'Quitar ' + x.producto"
                    >
                      <mat-icon>remove_circle_outline</mat-icon> Quitar
                    </button>
                  } @else if (+x.completa > 0) {
                    <button
                      type="button"
                      class="accion"
                      (click)="agregar(x); $event.stopPropagation()"
                      [attr.aria-label]="'Agregar ' + x.producto"
                    >
                      <mat-icon>add_circle_outline</mat-icon> Agregar
                    </button>
                  }
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
        </div>
        <footer class="pie">
          <span class="desglose">
            Subtotal <strong>{{ pesos(totales().subtotal + '') }}</strong> · IVA
            <strong>{{ pesos(totales().iva + '') }}</strong>
            <span class="pista">(antes de retenciones; se calculan al crearla)</span>
          </span>
          <div class="acciones">
            <button mat-stroked-button (click)="cancelar.emit()" [disabled]="ocupado()">
              Cancelar
            </button>
            <button
              mat-flat-button
              erpAtajo="G"
              erpAtajoEtiqueta="Crear la factura en borrador"
              (click)="crear()"
              [disabled]="ocupado() || !lista()"
            >
              <mat-icon>request_page</mat-icon> Crear factura
            </button>
          </div>
        </footer>
      }
    </section>
  `,
  styles: ESTILOS_DOCUMENTO_TRABAJO,
})
export class FacturaDesdeOrden implements OnInit {
  private readonly api = inject(ComprasApi);
  readonly idOrden = input.required<number>();
  /** Número de la orden, para el encabezado. */
  readonly refOrden = input('');
  readonly creada = output<FacturaOrdenCreada>();
  readonly cancelar = output<void>();

  protected readonly pesos = formatoPesos;
  protected readonly corto = decimalCorto;
  protected readonly maximo = hoy();
  protected readonly filtros = new FiltrosGrilla();
  protected readonly p = signal<PropuestaFacturaOrden | null>(null);
  protected readonly cantidades = signal<string[]>([]);
  protected readonly refProveedor = signal('');
  protected readonly fecha = signal(hoy());
  protected condicionPago: number | null = null;
  protected modoPago: number | null = null;
  protected cuenta: number | null = null;
  protected vencimiento = '';
  protected etiqueta = '';
  protected notaPublica = '';
  protected notaPrivada = '';
  protected ciiu: string | null = null;
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly filas = computed<Fila[]>(() =>
    (this.p()?.lineas ?? [])
      .map((l, i) => {
        const sinFacturar = Math.max(0, Number(l.pedido) - Number(l.facturado));
        return {
          ...l,
          i,
          productoTexto: `${l.ref ?? ''} ${l.producto}`.trim(),
          pedidoN: Number(l.pedido),
          recibidoN: Number(l.recibido),
          facturadoN: Number(l.facturado),
          completa:
            Number(l.propuesta) > 0 ? decimalCorto(l.propuesta) : decimalCorto(String(sinFacturar)),
        };
      })
      .filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );

  /** Líneas con cantidad a facturar. */
  protected readonly agregadas = computed(
    () => this.cantidades().filter((_, i) => this.cantidad(i) > 0).length,
  );

  /** Subtotal, IVA y total aproximados (el servidor calcula retenciones al crearla). */
  protected readonly totales = computed(() => {
    this.cantidades();
    let subtotal = 0;
    let iva = 0;
    (this.p()?.lineas ?? []).forEach((l, i) => {
      const v = this.valorLinea(i);
      subtotal += v;
      iva += (v * Number(l.iva)) / 100;
    });
    const r = (x: number) => Math.round(x * 100) / 100;
    return { subtotal: r(subtotal), iva: r(iva), total: r(subtotal + iva) };
  });

  protected readonly lista = computed(
    () =>
      !!this.p() &&
      this.refProveedor().trim() !== '' &&
      !!this.fecha() &&
      this.fecha() <= this.maximo &&
      (this.p()?.lineas ?? []).every((_, i) => this.valida(i)) &&
      this.agregadas() > 0,
  );

  constructor() {
    inject(Syncfusion).preparar();
  }

  ngOnInit(): void {
    void this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.error.set(null);
    try {
      const p = await this.api.propuestaDesdeOrden(this.idOrden());
      this.p.set(p);
      this.refProveedor.set(p.cabecera.refProveedor);
      this.fecha.set(p.cabecera.fecha || hoy());
      this.condicionPago = p.cabecera.condicionPago;
      this.modoPago = p.cabecera.modoPago;
      this.cuenta = p.cabecera.cuenta;
      this.ciiu = p.ciius[0] ?? null;
      this.cantidades.set(
        p.lineas.map((l) => (Number(l.propuesta) > 0 ? decimalCorto(l.propuesta) : '')),
      );
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  /** Cantidad escrita como número (0 si vacía o inválida). */
  private cantidad(i: number): number {
    const t = (this.cantidades()[i] ?? '').trim();
    return t && decimalValido(t) ? Number(aDecimal(t)) : 0;
  }

  protected agregada(i: number): boolean {
    return this.cantidad(i) > 0;
  }

  protected valida(i: number): boolean {
    const t = (this.cantidades()[i] ?? '').trim();
    return !t || decimalValido(t);
  }

  /** Valor sin IVA de lo que se factura de la línea (precio con su descuento). */
  protected valorLinea(i: number): number {
    const l = this.p()?.lineas[i];
    if (!l) return 0;
    return this.cantidad(i) * Number(l.precio) * (1 - Number(l.descuento) / 100);
  }

  protected cambiar(i: number, v: string): void {
    this.cantidades.update((c) => c.map((x, j) => (j === i ? v : x)));
  }

  protected agregar(f: Fila): void {
    if (+f.completa > 0) this.cambiar(f.i, f.completa);
  }

  protected quitar(i: number): void {
    this.cambiar(i, '');
  }

  /** Todas las líneas: lo propuesto o, sin propuesta, lo pedido aún sin facturar. */
  protected todo(): void {
    const porIndice = new Map(
      (this.p()?.lineas ?? []).map((l, i) => {
        const sinFacturar = Math.max(0, Number(l.pedido) - Number(l.facturado));
        const v = Number(l.propuesta) > 0 ? Number(l.propuesta) : sinFacturar;
        return [i, v > 0 ? decimalCorto(String(v)) : ''] as const;
      }),
    );
    this.cantidades.update((c) => c.map((_, i) => porIndice.get(i) ?? ''));
  }

  protected quitarTodos(): void {
    this.cantidades.update((c) => c.map(() => ''));
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filas().map((l) => ({
        ...l,
        cantidad: this.cantidades()[l.i] ?? '',
        valor: this.valorLinea(l.i) || '',
      })),
      `factura-desde-${this.refOrden()}`,
    );
  }

  protected teclaCelda(e: KeyboardEvent, f: Fila): void {
    e.stopPropagation();
    // + agrega la línea y − la quita (la cantidad solo admite dígitos y coma).
    if (!e.ctrlKey && !e.altKey && !e.metaKey && (e.key === '+' || e.key === '-')) {
      e.preventDefault();
      if (e.key === '+') this.agregar(f);
      else this.quitar(f.i);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
      this.atajoCrear(e);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key) || e.altKey || e.ctrlKey) return;
    const actual = e.target as HTMLInputElement;
    const grilla = actual.closest('ejs-grid');
    if (!grilla) return;
    // Las filas en el orden en pantalla (la grilla puede estar ordenada o filtrada).
    const todas = [...grilla.querySelectorAll<HTMLInputElement>('input.cantidad')];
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
    const p = this.p();
    if (!p || !this.lista()) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.crearDesdeOrden(this.idOrden(), {
        refProveedor: this.refProveedor().trim(),
        etiqueta: this.etiqueta.trim(),
        fecha: this.fecha(),
        vencimiento: this.vencimiento || null,
        condicionPago: this.condicionPago,
        modoPago: this.modoPago,
        cuenta: this.cuenta,
        notaPublica: this.notaPublica,
        notaPrivada: this.notaPrivada,
        ciiu: this.ciiu,
        lineas: p.lineas
          .map((l, i) => ({ idLinea: l.idLinea, cantidad: (this.cantidades()[i] ?? '').trim() }))
          .filter((l) => l.cantidad !== '' && decimalValido(l.cantidad, { positivo: true }))
          .map((l) => ({ ...l, cantidad: aDecimal(l.cantidad) })),
      });
      this.creada.emit(r);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
