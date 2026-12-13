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
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import {
  type FichaOrdenFabricacion,
  type ItemProduccion,
  type LineaPanelProduccion,
  OrdenesFabricacionApi,
  type PanelProduccion,
} from './fabricacion-api';
import { textoProducto } from './textos-lista-materiales';
import {
  esCantidadCero,
  numeroLegible,
  problemaFilaProduccion,
} from './textos-orden-fabricacion';

/** Lo que el usuario escribe en una línea. */
interface Fila {
  linea: LineaPanelProduccion;
  cantidad: string;
  idBodega: number | null;
  costo: string;
}

/**
 * Panel "Consumir y producir" de una orden validada o en curso (reemplaza la pestaña Producción de
 * mrp/mo_production.php): por cada línea la cantidad a consumir o producir (por defecto lo
 * pendiente), la bodega y, al producir, el costo unitario (solo con bom.read); la etiqueta y el
 * código del movimiento; "cerrar automáticamente"; y los botones Consumir y producir / Consumir y
 * producir todo. Cada envío mueve stock en el servidor en una sola transacción.
 */
@Component({
  selector: 'erp-panel-produccion-orden',
  imports: [
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (panel(); as p) {
      @if (!p.puedeProducir) {
        <p class="vacio">Solo se consume y produce con la orden validada o en curso.</p>
      } @else {
        <h3>A consumir</h3>
        @if (consumos().length === 0) {
          <p class="vacio">Sin líneas a consumir.</p>
        } @else {
          <table class="lineas">
            <thead>
              <tr>
                <th>Producto</th>
                <th class="num">Previsto</th>
                <th class="num">Consumido</th>
                <th class="num">Pendiente</th>
                <th class="entrada">Consumir ahora</th>
                <th class="bodega">Bodega</th>
                <th class="num">Stock</th>
              </tr>
            </thead>
            <tbody>
              @for (f of consumos(); track f.linea.idLinea; let i = $index) {
                <tr>
                  <td>{{ producto(f.linea) }}</td>
                  <td class="num">{{ numero(f.linea.cantidad) }}</td>
                  <td class="num">{{ numero(f.linea.hecho) }}</td>
                  <td class="num">{{ numero(f.linea.pendiente) }}</td>
                  <td class="entrada">
                    <input
                      class="campo"
                      inputmode="decimal"
                      [ngModel]="f.cantidad"
                      (ngModelChange)="cambiarConsumo(i, { cantidad: $event })"
                      [attr.aria-label]="'Cantidad a consumir de ' + producto(f.linea)"
                    />
                  </td>
                  <td class="bodega">
                    @if (f.linea.sinStock) {
                      <span class="tenue">{{
                        f.linea.servicio ? 'Servicio: no mueve stock' : 'Sin movimiento de stock'
                      }}</span>
                    } @else {
                      <mat-select
                        class="selector"
                        [ngModel]="f.idBodega"
                        (ngModelChange)="cambiarConsumo(i, { idBodega: $event })"
                        placeholder="Bodega"
                        [attr.aria-label]="'Bodega de ' + producto(f.linea)"
                      >
                        @for (b of p.bodegas; track b.id) {
                          <mat-option [value]="b.id">{{ b.nombre }}</mat-option>
                        }
                      </mat-select>
                    }
                  </td>
                  <td class="num">{{ existencia(f) }}</td>
                </tr>
                @if (problema(f, false); as m) {
                  <tr class="fila-error">
                    <td colspan="7">{{ m }}</td>
                  </tr>
                }
              }
            </tbody>
          </table>
        }

        <h3>A producir</h3>
        @if (producciones().length === 0) {
          <p class="vacio">Sin líneas a producir.</p>
        } @else {
          <table class="lineas">
            <thead>
              <tr>
                <th>Producto</th>
                <th class="num">Previsto</th>
                <th class="num">Producido</th>
                <th class="num">Pendiente</th>
                <th class="entrada">Producir ahora</th>
                <th class="bodega">Bodega</th>
                @if (verCosto()) {
                  <th class="entrada">Costo unitario</th>
                }
              </tr>
            </thead>
            <tbody>
              @for (f of producciones(); track f.linea.idLinea; let i = $index) {
                <tr>
                  <td>{{ producto(f.linea) }}</td>
                  <td class="num">{{ numero(f.linea.cantidad) }}</td>
                  <td class="num">{{ numero(f.linea.hecho) }}</td>
                  <td class="num">{{ numero(f.linea.pendiente) }}</td>
                  <td class="entrada">
                    <input
                      class="campo"
                      inputmode="decimal"
                      [ngModel]="f.cantidad"
                      (ngModelChange)="cambiarProduccion(i, { cantidad: $event })"
                      [attr.aria-label]="'Cantidad a producir de ' + producto(f.linea)"
                    />
                  </td>
                  <td class="bodega">
                    @if (f.linea.sinStock) {
                      <span class="tenue">{{
                        f.linea.servicio ? 'Servicio: no mueve stock' : 'Sin movimiento de stock'
                      }}</span>
                    } @else {
                      <mat-select
                        class="selector"
                        [ngModel]="f.idBodega"
                        (ngModelChange)="cambiarProduccion(i, { idBodega: $event })"
                        placeholder="Bodega"
                        [attr.aria-label]="'Bodega de ' + producto(f.linea)"
                      >
                        @for (b of p.bodegas; track b.id) {
                          <mat-option [value]="b.id">{{ b.nombre }}</mat-option>
                        }
                      </mat-select>
                    }
                  </td>
                  @if (verCosto()) {
                    <td class="entrada">
                      <input
                        class="campo"
                        inputmode="decimal"
                        [ngModel]="f.costo"
                        (ngModelChange)="cambiarProduccion(i, { costo: $event })"
                        [attr.aria-label]="'Costo unitario de ' + producto(f.linea)"
                      />
                    </td>
                  }
                </tr>
                @if (problema(f, true); as m) {
                  <tr class="fila-error">
                    <td [attr.colspan]="verCosto() ? 7 : 6">{{ m }}</td>
                  </tr>
                }
              }
            </tbody>
          </table>
        }

        <div class="movimiento">
          <mat-form-field class="etiqueta-mov">
            <mat-label>Etiqueta del movimiento</mat-label>
            <input matInput [ngModel]="etiqueta()" (ngModelChange)="etiqueta.set($event)" maxlength="255" />
          </mat-form-field>
          <mat-form-field class="codigo-mov">
            <mat-label>Código de inventario</mat-label>
            <input matInput [ngModel]="codigo()" (ngModelChange)="codigo.set($event)" maxlength="128" />
          </mat-form-field>
        </div>
        <mat-checkbox [ngModel]="cerrar()" (ngModelChange)="cerrar.set($event)">
          Cerrar automáticamente la orden si se alcanzan las cantidades por consumir y producir
        </mat-checkbox>
        <div class="acciones">
          <button
            mat-flat-button
            (click)="enviar(false)"
            [disabled]="ocupado() || !puedeEnviar()"
            matTooltip="Registra las cantidades escritas y mueve el stock"
          >
            <mat-icon>precision_manufacturing</mat-icon> Consumir y producir
          </button>
          <button
            mat-stroked-button
            (click)="enviar(true)"
            [disabled]="ocupado()"
            matTooltip="Usa lo pendiente de cada línea"
          >
            <mat-icon>done_all</mat-icon> Consumir y producir todo
          </button>
          <button mat-button (click)="restablecer()" [disabled]="ocupado()">
            Restablecer cantidades
          </button>
        </div>
      }
    }
  `,
  styles: `
    h3 {
      margin: 0.75rem 0 0.5rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .vacio,
    .tenue {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.875rem;
    }
    .lineas {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
    }
    .lineas th,
    .lineas td {
      padding: 0.3rem 0.5rem;
      border: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
      vertical-align: middle;
    }
    .lineas th {
      background: var(--mat-sys-surface-container-high);
    }
    .num {
      text-align: right !important;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .entrada {
      width: 8rem;
    }
    .bodega {
      min-width: 11rem;
    }
    .campo {
      width: 100%;
      box-sizing: border-box;
      padding: 0.3rem 0.4rem;
      text-align: right;
      font: inherit;
      color: inherit;
      background: var(--mat-sys-surface);
      border: 1px solid var(--mat-sys-outline);
    }
    .selector {
      width: 100%;
    }
    .fila-error td {
      color: var(--mat-sys-error);
      font-size: 0.8rem;
      border-top: 0;
    }
    .movimiento {
      display: flex;
      flex-wrap: wrap;
      gap: 0.75rem;
      margin-top: 1rem;
    }
    .etiqueta-mov {
      flex: 2 1 16rem;
    }
    .codigo-mov {
      flex: 1 1 10rem;
    }
    .acciones {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-top: 0.75rem;
    }
  `,
})
export class PanelProduccionOrden {
  private readonly api = inject(OrdenesFabricacionApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);

  readonly id = input.required<number>();
  /** Cambia con cada ficha recibida: el panel se recarga. */
  readonly version = input<unknown>(null);
  readonly producido = output<FichaOrdenFabricacion>();

  protected readonly panel = signal<PanelProduccion | null>(null);
  protected readonly consumos = signal<Fila[]>([]);
  protected readonly producciones = signal<Fila[]>([]);
  protected readonly etiqueta = signal('');
  protected readonly codigo = signal('');
  protected readonly cerrar = signal(true);
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly verCosto = computed(() => this.sesion.tiene('bom.read'));
  protected readonly numero = numeroLegible;
  protected readonly puedeEnviar = computed(() => {
    const filas = [...this.consumos(), ...this.producciones()];
    const conCantidad = filas.some((f) => !esCantidadCero(f.cantidad));
    return conCantidad && filas.every((f) => this.problema(f, this.producciones().includes(f)) === null);
  });

  constructor() {
    effect(() => {
      this.id();
      this.version();
      untracked(() => void this.cargar());
    });
  }

  protected producto(l: LineaPanelProduccion): string {
    return textoProducto(l.refProducto, l.nombreProducto, l.idProducto);
  }

  protected existencia(f: Fila): string {
    if (f.linea.sinStock) return '—';
    const e = f.linea.existencias.find((x) => x.idBodega === f.idBodega);
    return e ? numeroLegible(e.cantidad) : f.idBodega ? '0' : '—';
  }

  protected problema(f: Fila, aProducir: boolean): string | null {
    return problemaFilaProduccion({
      cantidad: f.cantidad,
      idBodega: f.idBodega,
      sinStock: f.linea.sinStock,
      aProducir,
      costo: f.costo,
    });
  }

  protected cambiarConsumo(i: number, cambio: Partial<Fila>): void {
    this.consumos.update((l) => l.map((f, j) => (j === i ? { ...f, ...cambio } : f)));
  }

  protected cambiarProduccion(i: number, cambio: Partial<Fila>): void {
    this.producciones.update((l) => l.map((f, j) => (j === i ? { ...f, ...cambio } : f)));
  }

  /** Cantidades por defecto: lo pendiente de cada línea (como "consumir y producir todo"). */
  protected restablecer(): void {
    const p = this.panel();
    if (!p) return;
    const fila = (l: LineaPanelProduccion): Fila => ({
      linea: l,
      cantidad: l.pendiente,
      idBodega: l.idBodegaSugerida,
      costo: l.costoSugerido ?? '',
    });
    this.consumos.set(p.aConsumir.map(fila));
    this.producciones.set(p.aProducir.map(fila));
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const p = await this.api.panelProduccion(this.id());
      this.panel.set(p);
      this.etiqueta.set(p.etiquetaSugerida);
      this.codigo.set(p.codigoSugerido);
      this.restablecer();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected async enviar(todo: boolean): Promise<void> {
    const p = this.panel();
    if (!p) return;
    if (todo) this.restablecer();
    const item = (f: Fila, aProducir: boolean): ItemProduccion => ({
      idLinea: f.linea.idLinea,
      cantidad: f.cantidad.trim().replace(',', '.'),
      idBodega: f.linea.sinStock ? null : f.idBodega,
      ...(aProducir && this.verCosto() ? { precio: f.costo.trim().replace(',', '.') || null } : {}),
    });
    const con = this.consumos()
      .filter((f) => !esCantidadCero(f.cantidad))
      .map((f) => item(f, false));
    const pro = this.producciones()
      .filter((f) => !esCantidadCero(f.cantidad))
      .map((f) => item(f, true));
    if (con.length + pro.length === 0) {
      this.error.set('No hay nada pendiente: todas las cantidades están en 0.');
      return;
    }
    if (todo && !this.puedeEnviar()) {
      this.error.set('Revise las líneas marcadas: falta la bodega o hay una cantidad inválida.');
      return;
    }
    const ok = await confirmar(this.dialogo, {
      titulo: todo ? 'Consumir y producir todo' : 'Consumir y producir',
      mensaje:
        `Se registrarán ${con.length} consumo(s) y ${pro.length} producción(es) y se moverá el stock de las bodegas elegidas. ` +
        'Para deshacerlo, cada consumo o producción tiene su papelera en Movimientos.',
      aceptar: 'Registrar',
      icono: 'precision_manufacturing',
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const ficha = await this.api.producir(p.id, {
        consumos: con,
        producciones: pro,
        etiqueta: this.etiqueta().trim() || null,
        codigo: this.codigo().trim(),
        cerrarAutomaticamente: this.cerrar(),
      });
      this.aviso.open(
        ficha.estado === 3 ? 'Registrado: la orden quedó producida.' : 'Registrado: la orden sigue en curso.',
        'Cerrar',
        { duration: 4000 },
      );
      this.producido.emit(ficha);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
