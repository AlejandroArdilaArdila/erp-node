import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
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
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { type BodegaCorta, type ProductoTraslado, StockApi } from './stock-api';

interface Linea extends ProductoTraslado {
  cantidad: string;
}

const CANTIDAD = /^\d{1,15}([.,]\d{1,8})?$/;

/**
 * Traslado interno nuevo (reemplaza trasladoInterno.php de integros): bodega de origen y destino
 * (abiertas o solo para movimientos internos), productos con existencias en el origen (búsqueda
 * por referencia, nombre o código de barras) y cantidad de cada uno. El servidor vuelve a revisar
 * las existencias con los productos bloqueados.
 */
@Component({
  selector: 'erp-nuevo-traslado',
  imports: [
    FormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error(); as e) {
      <div class="error" role="alert">
        <mat-icon>error</mat-icon>
        <div>
          {{ e }}
          @if (errores().length > 0) {
            <ul>
              @for (x of errores(); track $index) {
                <li>{{ x }}</li>
              }
            </ul>
          }
        </div>
      </div>
    }

    <div class="fila">
      <mat-form-field>
        <mat-label>Bodega de origen</mat-label>
        <mat-select [ngModel]="origen()" (ngModelChange)="cambiarOrigen($event)" required>
          @for (b of abiertas(); track b.id) {
            <mat-option [value]="b.id">{{ b.ref }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-icon class="flecha">arrow_forward</mat-icon>
      <mat-form-field>
        <mat-label>Bodega de destino</mat-label>
        <mat-select [ngModel]="destino()" (ngModelChange)="destino.set($event)" required>
          @for (b of abiertas(); track b.id) {
            <mat-option [value]="b.id" [disabled]="b.id === origen()">{{ b.ref }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
    </div>
    @if (abiertas().length < 2 && !cargando()) {
      <p class="aviso">
        <mat-icon>info</mat-icon> Para trasladar se necesitan al menos dos bodegas abiertas. Cree
        otra en la pestaña Bodegas.
      </p>
    }

    <mat-form-field class="ancho-total">
      <mat-label>Agregar producto</mat-label>
      <mat-icon matIconPrefix>add</mat-icon>
      <input
        matInput
        [ngModel]="buscar()"
        (ngModelChange)="buscarProductos($event)"
        [matAutocomplete]="auto"
        [disabled]="!origen()"
        placeholder="Referencia, nombre o código de barras"
        autocomplete="off"
      />
      <mat-autocomplete
        #auto="matAutocomplete"
        [displayWith]="sinTexto"
        (optionSelected)="agregar($event)"
      >
        @for (p of candidatos(); track p.id) {
          <mat-option [value]="p" [disabled]="enLista().has(p.id)">
            <span class="opcion">
              <span>{{ p.ref }} · {{ p.nombre }}</span>
              <small>Existencias: {{ numero(p.existencia) }}</small>
            </span>
          </mat-option>
        } @empty {
          @if (buscar().trim()) {
            <mat-option disabled>Sin productos con existencias en el origen</mat-option>
          }
        }
      </mat-autocomplete>
      @if (!origen()) {
        <mat-hint>Elija primero la bodega de origen</mat-hint>
      }
    </mat-form-field>

    @if (lineas().length > 0) {
      <table class="tabla">
        <thead>
          <tr>
            <th>Producto</th>
            <th class="num">En origen</th>
            <th class="num">Cantidad</th>
            <th class="quitar"><span class="oculto">Quitar</span></th>
          </tr>
        </thead>
        <tbody>
          @for (l of lineas(); track l.id; let i = $index) {
            <tr>
              <td>
                <strong>{{ l.ref }}</strong> {{ l.nombre }}
              </td>
              <td class="num">{{ numero(l.existencia) }}</td>
              <td class="num">
                <input
                  class="cantidad"
                  [class.mal]="!valida(l)"
                  inputmode="decimal"
                  [ngModel]="l.cantidad"
                  (ngModelChange)="cambiarCantidad(i, $event)"
                  [attr.aria-label]="'Cantidad de ' + l.ref"
                />
                @if (excede(l)) {
                  <small class="mal">Supera las existencias</small>
                }
              </td>
              <td class="quitar">
                <button mat-icon-button (click)="quitar(i)" [attr.aria-label]="'Quitar ' + l.ref">
                  <mat-icon>close</mat-icon>
                </button>
              </td>
            </tr>
          }
        </tbody>
        <tfoot>
          <tr>
            <td>{{ lineas().length }} productos</td>
            <td></td>
            <td class="num">{{ numero(String(totalUnidades())) }}</td>
            <td></td>
          </tr>
        </tfoot>
      </table>
    }

    <mat-form-field class="ancho-total nota">
      <mat-label>Nota</mat-label>
      <input matInput [ngModel]="nota()" (ngModelChange)="nota.set($event)" maxlength="250" />
    </mat-form-field>

    <div class="pie">
      <button mat-flat-button (click)="trasladar()" [disabled]="!listo() || ocupado()">
        <mat-icon>local_shipping</mat-icon> Trasladar
      </button>
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    .error {
      display: flex;
      gap: 0.5rem;
      padding: 0.6rem 0.9rem;
      margin-bottom: 0.75rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .error ul {
      margin: 0.25rem 0 0;
      padding-left: 1.1rem;
    }
    .aviso {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-on-surface-variant);
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0 1rem;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 12rem;
    }
    .flecha {
      color: var(--mat-sys-on-surface-variant);
      margin-bottom: 1.25rem;
    }
    .ancho-total {
      width: 100%;
    }
    .nota {
      margin-top: 1rem;
    }
    .opcion {
      display: flex;
      flex-direction: column;
      line-height: 1.2;
    }
    .opcion small {
      color: var(--mat-sys-on-surface-variant);
    }
    .tabla {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.9rem;
    }
    .tabla th,
    .tabla td {
      padding: 0.3rem 0.6rem;
      border: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
    }
    .tabla thead th,
    .tabla tfoot td {
      background: var(--mat-sys-surface-container-high);
      font-weight: 600;
    }
    .tabla .num {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .tabla .quitar {
      width: 1%;
      padding: 0;
      text-align: center;
    }
    .cantidad {
      width: 7rem;
      padding: 0.3rem 0.4rem;
      border: 1px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface);
      color: inherit;
      font: inherit;
      text-align: right;
    }
    .cantidad.mal {
      border-color: var(--mat-sys-error);
    }
    small.mal {
      display: block;
      color: var(--mat-sys-error);
    }
    .oculto {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip: rect(0 0 0 0);
    }
    .pie {
      position: sticky;
      bottom: -1.5rem;
      display: flex;
      justify-content: flex-end;
      padding: 0.75rem 0;
      background: var(--mat-sys-surface);
      border-top: 1px solid var(--mat-sys-outline-variant);
    }
  `,
})
export class NuevoTraslado implements OnInit {
  private readonly api = inject(StockApi);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  readonly hecho = output<number>();

  protected readonly String = String;
  protected readonly sinTexto = () => '';
  private readonly bodegas = signal<BodegaCorta[]>([]);
  protected readonly abiertas = computed(() => this.bodegas().filter((b) => b.estado !== 0));
  protected readonly origen = signal<number | null>(null);
  protected readonly destino = signal<number | null>(null);
  protected readonly nota = signal('');
  protected readonly buscar = signal('');
  protected readonly candidatos = signal<ProductoTraslado[]>([]);
  protected readonly lineas = signal<Linea[]>([]);
  protected readonly cargando = signal(true);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly errores = signal<string[]>([]);
  protected readonly enLista = computed(() => new Set(this.lineas().map((l) => l.id)));
  protected readonly totalUnidades = computed(() =>
    this.lineas().reduce((s, l) => s + (Number(l.cantidad.replace(',', '.')) || 0), 0),
  );
  protected readonly listo = computed(
    () =>
      this.origen() !== null &&
      this.destino() !== null &&
      this.origen() !== this.destino() &&
      this.lineas().length > 0 &&
      this.lineas().every((l) => this.valida(l)),
  );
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
    } finally {
      this.cargando.set(false);
    }
  }

  /** Hay algo escrito (para preguntar antes de cerrar el panel). */
  sucio(): boolean {
    return this.lineas().length > 0;
  }

  protected numero(t: string): string {
    const n = Number(t);
    return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 4 }) : t;
  }

  protected valida(l: Linea): boolean {
    return CANTIDAD.test(l.cantidad.trim()) && Number(l.cantidad.replace(',', '.')) > 0;
  }

  protected excede(l: Linea): boolean {
    return this.valida(l) && Number(l.cantidad.replace(',', '.')) > Number(l.existencia);
  }

  protected async cambiarOrigen(id: number): Promise<void> {
    if (this.lineas().length > 0 && id !== this.origen()) {
      const ok = await confirmar(this.dialogo, {
        titulo: 'Cambiar la bodega de origen',
        mensaje: 'Las existencias son de la bodega anterior: se quitan los productos agregados.',
        aceptar: 'Cambiar',
        cancelar: 'Dejar como está',
      });
      if (!ok) {
        // El selector ya cambió: se vuelve a pintar con el valor anterior.
        this.origen.set(this.origen());
        return;
      }
      this.lineas.set([]);
    }
    this.origen.set(id);
    if (this.destino() === id) this.destino.set(null);
    this.candidatos.set([]);
  }

  protected buscarProductos(texto: string | ProductoTraslado): void {
    if (typeof texto !== 'string') return;
    this.buscar.set(texto);
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.pedir(texto), 250);
  }

  private async pedir(texto: string): Promise<void> {
    const numero = ++this.peticion;
    const origen = this.origen();
    if (!texto.trim() || origen === null) {
      this.candidatos.set([]);
      return;
    }
    try {
      const r = await this.api.productosTraslado(origen, texto.trim());
      if (numero === this.peticion) this.candidatos.set(r);
    } catch (e) {
      if (numero === this.peticion) this.error.set(mensajeDeError(e));
    }
  }

  protected agregar(e: MatAutocompleteSelectedEvent): void {
    const p = e.option.value as ProductoTraslado;
    if (!this.enLista().has(p.id)) this.lineas.update((l) => [...l, { ...p, cantidad: '1' }]);
    this.buscar.set('');
    this.candidatos.set([]);
  }

  protected cambiarCantidad(i: number, cantidad: string): void {
    this.lineas.update((l) => l.map((x, j) => (j === i ? { ...x, cantidad } : x)));
  }

  protected quitar(i: number): void {
    this.lineas.update((l) => l.filter((_, j) => j !== i));
  }

  protected async trasladar(): Promise<void> {
    const origen = this.origen();
    const destino = this.destino();
    if (!this.listo() || origen === null || destino === null) return;
    const nombre = (id: number) => this.bodegas().find((b) => b.id === id)?.ref ?? '';
    const ok = await confirmar(this.dialogo, {
      titulo: 'Confirmar traslado',
      mensaje: `${this.lineas().length} productos (${this.numero(String(this.totalUnidades()))} unidades) de ${nombre(origen)} a ${nombre(destino)}.`,
      aceptar: 'Trasladar',
      icono: 'local_shipping',
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.error.set(null);
    this.errores.set([]);
    try {
      const r = await this.api.trasladar({
        origen,
        destino,
        nota: this.nota().trim() || null,
        lineas: this.lineas().map((l) => ({
          idProducto: l.id,
          cantidad: l.cantidad.trim().replace(',', '.'),
        })),
      });
      this.lineas.set([]);
      this.aviso.open(`Traslado ${r.ref} realizado.`, 'Cerrar', { duration: 5000 });
      this.hecho.emit(r.id);
    } catch (e) {
      this.error.set(mensajeDeError(e));
      const detalle = (e as { error?: { errores?: unknown } }).error?.errores;
      if (Array.isArray(detalle)) {
        this.errores.set(detalle.map(String));
        // El mensaje general ya no repite la lista.
        this.error.set('No se hizo el traslado:');
      }
    } finally {
      this.ocupado.set(false);
    }
  }
}
