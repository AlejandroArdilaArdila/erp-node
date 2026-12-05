import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  type MatAutocompleteSelectedEvent,
  MatAutocompleteModule,
} from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';
import { type BodegaCorta, type KardexProducto, StockApi, TIPOS_MOVIMIENTO } from './stock-api';

type Producto = { id: number; ref: string; nombre: string | null };

/**
 * Kárdex de un producto (reemplaza la vista por producto de listMovimientos de integros):
 * movimientos en orden cronológico con entradas, salidas y saldo valorizados por promedio
 * ponderado; lo anterior a "Desde" queda en el saldo inicial. Filtro por bodega opcional.
 */
@Component({
  selector: 'erp-kardex',
  imports: [
    FormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="filtros">
      <mat-form-field class="producto" subscriptSizing="dynamic">
        <mat-label>Producto</mat-label>
        <mat-icon matIconPrefix>search</mat-icon>
        <input
          matInput
          [ngModel]="texto()"
          (ngModelChange)="buscarProductos($event)"
          [matAutocomplete]="auto"
          placeholder="Referencia, nombre o código de barras"
          autocomplete="off"
        />
        <mat-autocomplete
          #auto="matAutocomplete"
          [displayWith]="nombre"
          (optionSelected)="elegir($event)"
        >
          @for (p of candidatos(); track p.id) {
            <mat-option [value]="p">{{ p.ref }} · {{ p.nombre }}</mat-option>
          }
        </mat-autocomplete>
      </mat-form-field>
      <mat-form-field subscriptSizing="dynamic">
        <mat-label>Bodega</mat-label>
        <mat-select [ngModel]="bodega()" (ngModelChange)="bodega.set($event); consultar()">
          <mat-option [value]="null">Todas</mat-option>
          @for (b of bodegas(); track b.id) {
            <mat-option [value]="b.id">{{ b.ref }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field class="fecha" subscriptSizing="dynamic">
        <mat-label>Desde</mat-label>
        <input
          matInput
          type="date"
          [ngModel]="desde()"
          (ngModelChange)="desde.set($event || null); consultar()"
        />
      </mat-form-field>
      <mat-form-field class="fecha" subscriptSizing="dynamic">
        <mat-label>Hasta</mat-label>
        <input
          matInput
          type="date"
          [ngModel]="hasta()"
          (ngModelChange)="hasta.set($event || null); consultar()"
        />
      </mat-form-field>
    </div>

    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    @if (k(); as k) {
      <div class="contenedor">
        <table class="tabla">
          <thead>
            <tr>
              <th rowspan="2">Fecha</th>
              <th rowspan="2">Documento</th>
              <th rowspan="2">Tipo</th>
              <th rowspan="2">Descripción</th>
              <th rowspan="2">Bodega</th>
              <th colspan="3" class="grupo">Entradas</th>
              <th colspan="3" class="grupo">Salidas</th>
              <th colspan="3" class="grupo">Saldo</th>
              <th rowspan="2">Usuario</th>
            </tr>
            <tr>
              <th class="num">Cant.</th>
              <th class="num">Costo unit.</th>
              <th class="num">Total</th>
              <th class="num">Cant.</th>
              <th class="num">Costo unit.</th>
              <th class="num">Total</th>
              <th class="num">Cant.</th>
              <th class="num">Costo prom.</th>
              <th class="num">Valor</th>
            </tr>
          </thead>
          <tbody>
            <tr class="saldo">
              <td colspan="11">Saldo inicial{{ desde() ? ' al ' + fechaCorta(desde()) : '' }}</td>
              <td class="num">{{ numero(k.saldoInicial.cantidad) }}</td>
              <td class="num">{{ pesos(k.saldoInicial.costo) }}</td>
              <td class="num">{{ pesos(k.saldoInicial.valor) }}</td>
              <td></td>
            </tr>
            @for (r of k.renglones; track r.id) {
              <tr>
                <td class="nowrap">{{ fecha(r.fecha) }}</td>
                <td class="nowrap">{{ r.documento ?? '' }}</td>
                <td class="nowrap">{{ tipos[r.tipo] ?? r.tipo }}</td>
                <td>{{ r.etiqueta ?? '' }}</td>
                <td class="nowrap">{{ r.bodega ?? '' }}</td>
                <td class="num entrada">
                  {{ r.entradaCantidad === null ? '' : numero(r.entradaCantidad) }}
                </td>
                <td class="num">
                  {{ r.entradaCosto === null ? '' : pesos(r.entradaCosto) }}
                  @if (r.costoEstimado && r.entradaCosto !== null) {
                    <mat-icon
                      class="estimado"
                      matTooltip="Sin costo en el movimiento: se tomó el promedio"
                      >info</mat-icon
                    >
                  }
                </td>
                <td class="num">{{ r.entradaTotal === null ? '' : pesos(r.entradaTotal) }}</td>
                <td class="num salida">
                  {{ r.salidaCantidad === null ? '' : numero(r.salidaCantidad) }}
                </td>
                <td class="num">
                  {{ r.salidaCosto === null ? '' : pesos(r.salidaCosto) }}
                  @if (r.costoEstimado && r.salidaCosto !== null) {
                    <mat-icon
                      class="estimado"
                      matTooltip="Sin entradas con costo antes: se tomó el costo promedio del producto"
                      >info</mat-icon
                    >
                  }
                </td>
                <td class="num">{{ r.salidaTotal === null ? '' : pesos(r.salidaTotal) }}</td>
                <td class="num" [class.negativo]="+r.saldoCantidad < 0">
                  {{ numero(r.saldoCantidad) }}
                </td>
                <td class="num">{{ pesos(r.saldoCosto) }}</td>
                <td class="num">{{ pesos(r.saldoValor) }}</td>
                <td class="nowrap">{{ r.usuario ?? '' }}</td>
              </tr>
            } @empty {
              <tr>
                <td colspan="15" class="vacio">Sin movimientos en el período.</td>
              </tr>
            }
          </tbody>
          <tfoot>
            <tr>
              <td colspan="5">Totales del período</td>
              <td class="num">{{ numero(k.totales.entradaCantidad) }}</td>
              <td></td>
              <td class="num">{{ pesos(k.totales.entradaTotal) }}</td>
              <td class="num">{{ numero(k.totales.salidaCantidad) }}</td>
              <td></td>
              <td class="num">{{ pesos(k.totales.salidaTotal) }}</td>
              <td colspan="4"></td>
            </tr>
            <tr class="saldo">
              <td colspan="11">Saldo final</td>
              <td class="num" [class.negativo]="+k.saldoFinal.cantidad < 0">
                {{ numero(k.saldoFinal.cantidad) }}
              </td>
              <td class="num">{{ pesos(k.saldoFinal.costo) }}</td>
              <td class="num">{{ pesos(k.saldoFinal.valor) }}</td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>
    } @else if (!cargando()) {
      <p class="vacio"><mat-icon>receipt_long</mat-icon> Elija un producto para ver su kárdex.</p>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      height: 100%;
    }
    .filtros {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem 1rem;
    }
    .producto {
      flex: 1 1 22rem;
    }
    .fecha {
      width: 11rem;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .contenedor {
      flex: 1;
      min-height: 0;
      overflow: auto;
      border: 1px solid var(--mat-sys-outline-variant);
    }
    .tabla {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.85rem;
    }
    .tabla th,
    .tabla td {
      padding: 0.3rem 0.55rem;
      border: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
    }
    .tabla thead th {
      position: sticky;
      top: 0;
      background: var(--mat-sys-surface-container-high);
      font-weight: 600;
    }
    .tabla thead tr:nth-child(2) th {
      top: 1.9rem;
    }
    .tabla th.grupo {
      text-align: center;
    }
    .tabla tbody tr:nth-child(even) {
      background: var(--mat-sys-surface-container-lowest);
    }
    .tabla tr.saldo td,
    .tabla tfoot td {
      background: var(--mat-sys-surface-container-high);
      font-weight: 600;
    }
    .num {
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .nowrap {
      white-space: nowrap;
    }
    .entrada {
      color: var(--erp-exito);
    }
    .salida,
    .negativo {
      color: var(--mat-sys-error);
    }
    .estimado {
      font-size: 14px;
      width: 14px;
      height: 14px;
      vertical-align: -2px;
      color: #9a5b00;
    }
    .vacio {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class KardexComponente implements OnInit {
  private readonly api = inject(StockApi);
  /** Producto con que abrir (de la URL). */
  readonly idProducto = input<number | null>(null);
  readonly producto = output<number | null>();

  protected readonly tipos = TIPOS_MOVIMIENTO;
  protected readonly pesos = formatoPesos;
  protected readonly nombre = (p: Producto | string | null) =>
    !p ? '' : typeof p === 'string' ? p : `${p.ref} · ${p.nombre ?? ''}`;
  protected readonly bodegas = signal<BodegaCorta[]>([]);
  protected readonly texto = signal<string | Producto>('');
  protected readonly candidatos = signal<Producto[]>([]);
  private readonly elegido = signal<number | null>(null);
  protected readonly bodega = signal<number | null>(null);
  protected readonly desde = signal<string | null>(null);
  protected readonly hasta = signal<string | null>(null);
  protected readonly k = signal<KardexProducto | null>(null);
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);
  private espera: ReturnType<typeof setTimeout> | undefined;
  private peticion = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.espera));
  }

  async ngOnInit(): Promise<void> {
    try {
      this.bodegas.set(await this.api.listaBodegas());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
    const id = this.idProducto();
    if (id) {
      this.elegido.set(id);
      await this.consultar();
    }
  }

  protected buscarProductos(t: string | Producto): void {
    this.texto.set(t);
    if (typeof t !== 'string') return;
    clearTimeout(this.espera);
    this.espera = setTimeout(async () => {
      if (!t.trim()) return this.candidatos.set([]);
      try {
        this.candidatos.set(await this.api.productosKardex(t.trim()));
      } catch (e) {
        this.error.set(mensajeDeError(e));
      }
    }, 250);
  }

  protected elegir(e: MatAutocompleteSelectedEvent): void {
    const p = e.option.value as Producto;
    this.elegido.set(p.id);
    this.producto.emit(p.id);
    void this.consultar();
  }

  protected async consultar(): Promise<void> {
    const producto = this.elegido();
    if (!producto) return;
    const numero = ++this.peticion;
    this.cargando.set(true);
    this.error.set(null);
    try {
      const r = await this.api.kardex({
        producto,
        bodega: this.bodega(),
        desde: this.desde(),
        hasta: this.hasta(),
      });
      if (numero !== this.peticion) return;
      this.k.set(r);
      if (typeof this.texto() === 'string' && !this.texto()) this.texto.set(r.producto);
    } catch (e) {
      if (numero === this.peticion) this.error.set(mensajeDeError(e));
    } finally {
      if (numero === this.peticion) this.cargando.set(false);
    }
  }

  protected numero(t: string): string {
    const n = Number(t);
    return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 4 }) : t;
  }

  protected fecha(t: string): string {
    const [d, h] = t.split(' ');
    return `${this.fechaCorta(d ?? '')} ${h?.slice(0, 5) ?? ''}`;
  }

  protected fechaCorta(d: string | null): string {
    const [a, m, dia] = (d ?? '').split('-');
    return `${dia}/${m}/${a}`;
  }
}
