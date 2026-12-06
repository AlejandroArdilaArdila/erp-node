import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  ComprasSugeridasApi,
  type DetalleAnalisis,
  type ResumenAnalisis,
} from './compras-sugeridas-api';

const PERIODOS: Record<string, string> = { week: 'Semanal', '15d': 'Quincenal', month: 'Mensual' };
/** Productos que se pintan del detalle (se filtran con el buscador). */
const MAX_VISIBLES = 300;

/** "Guardar análisis": notas opcionales. Teclas: Enter o C guarda. */
@Component({
  selector: 'erp-notas-analisis',
  imports: [Atajo, FormsModule, MatButtonModule, MatDialogModule, MatFormFieldModule, MatInputModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>Guardar análisis</h2>
    <mat-dialog-content>
      <p class="ayuda">
        Se guarda lo que muestra la grilla (con sus filtros) en el historial: conteos por urgencia y
        el detalle de cada producto.
      </p>
      <mat-form-field subscriptSizing="dynamic" class="ancho">
        <mat-label>Notas (opcional)</mat-label>
        <input
          matInput
          maxlength="500"
          placeholder="Ej.: revisión semanal"
          [(ngModel)]="notas"
          (keydown.enter)="guardar()"
          cdkFocusInitial
        />
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button mat-flat-button erpAtajo="C" erpAtajoEtiqueta="Guardar el análisis" (click)="guardar()">
        Guardar
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .ayuda {
      margin-top: 0;
      color: var(--mat-sys-on-surface-variant);
    }
    .ancho {
      width: 100%;
    }
  `,
})
export class NotasAnalisis {
  private readonly ref = inject(MatDialogRef<NotasAnalisis, string>);
  protected notas = '';
  protected guardar(): void {
    this.ref.close(this.notas.trim());
  }
}

/**
 * Historial de análisis de Compras sugeridas (pestaña "Historial" de integros): los análisis
 * guardados, del más reciente, y su detalle (filtros con que se calculó y cada producto; integros
 * no dejaba verlo). Elimina quien lo guardó o un administrador.
 *
 * Teclas: B buscar; Enter en una fila abre el detalle; V volver a la lista; X eliminar el análisis.
 */
@Component({
  selector: 'erp-historial-compras-sugeridas',
  imports: [
    Atajo,
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSlideToggleModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="historial" aria-label="Historial de análisis">
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      @if (detalle(); as d) {
        <div class="fila">
          <button mat-stroked-button erpAtajo="V" erpAtajoEtiqueta="Volver a la lista" (click)="volver()">
            <mat-icon>arrow_back</mat-icon> Volver
          </button>
          <span class="espacio"></span>
          @if (d.puedeBorrar) {
            <button
              mat-stroked-button
              class="peligro"
              erpAtajo="X"
              erpAtajoEtiqueta="Eliminar el análisis"
              (click)="borrar(d)"
              [disabled]="ocupado()"
            >
              <mat-icon>delete</mat-icon> Eliminar
            </button>
          }
        </div>
        <dl class="datos">
          <dt>Guardado</dt>
          <dd>{{ d.fecha }} por {{ d.usuario ?? 'desconocido' }}</dd>
          <dt>Período</dt>
          <dd>{{ periodo(d) }}</dd>
          @if (d.notas) {
            <dt>Notas</dt>
            <dd>{{ d.notas }}</dd>
          }
          <dt>Urgencias</dt>
          <dd>
            {{ d.total }} productos: {{ d.quiebre }} quiebre · {{ d.critico }} crítico ·
            {{ d.alerta }} alerta · {{ d.ok }} OK
          </dd>
          @if (d.filtros; as f) {
            <dt>Precio de compra</dt>
            <dd>{{ f.fuente }}</dd>
            <dt>Almacenes</dt>
            <dd>{{ f.almacenes.length ? f.almacenes.join(', ') : 'Todos' }}</dd>
            @if (f.categoriasProducto.length) {
              <dt>Categorías de producto</dt>
              <dd>{{ f.categoriasProducto.join(', ') }}</dd>
            }
            @if (f.categoriasProveedor.length) {
              <dt>Categorías de proveedor</dt>
              <dd>{{ f.categoriasProveedor.join(', ') }}</dd>
            }
            @if (f.soloPendientes) {
              <dt>Filtro</dt>
              <dd>Solo pendientes</dd>
            }
            @if (f.columnas.length) {
              <dt>Filtros de columna</dt>
              <dd>{{ f.columnas.length }}</dd>
            }
          } @else {
            <dt>Filtros</dt>
            <dd>No guardados (análisis de integros)</dd>
          }
        </dl>
        <div class="fila">
          <mat-form-field subscriptSizing="dynamic" class="ancho">
            <mat-icon matIconPrefix>search</mat-icon>
            <input
              matInput
              erpAtajo="B"
              erpAtajoEtiqueta="Buscar producto"
              placeholder="Producto (referencia o nombre)"
              [ngModel]="qProducto()"
              (ngModelChange)="qProducto.set($event)"
            />
          </mat-form-field>
          <mat-slide-toggle [ngModel]="soloPendientes()" (ngModelChange)="soloPendientes.set($event)">
            Solo pendientes
          </mat-slide-toggle>
        </div>
        <p class="pista">
          {{ productos().total }} productos
          @if (productos().total > productos().filas.length) {
            · se muestran los primeros {{ productos().filas.length }}; busque para ver otros
          }
        </p>
        <table class="tabla">
          <thead>
            <tr>
              <th>Producto</th>
              @if (conAlmacen()) {
                <th>Almacén</th>
              }
              <th>Urgencia</th>
              <th class="num">Stock</th>
              <th class="num">En camino</th>
              <th class="num">Sugerencia</th>
              <th class="num">Margen %</th>
            </tr>
          </thead>
          <tbody>
            @for (p of productos().filas; track $index) {
              <tr>
                <td>
                  {{ p.nombre }}<span class="pista">{{ p.ref }}</span>
                </td>
                @if (conAlmacen()) {
                  <td>{{ p.almacen ?? '' }}</td>
                }
                <td>{{ p.urgencia }}</td>
                <td class="num">{{ p.stock }}</td>
                <td class="num">{{ p.enCamino ?? '' }}</td>
                <td class="num">{{ p.suger }}</td>
                <td class="num">{{ p.margen ?? '' }}</td>
              </tr>
            }
          </tbody>
        </table>
      } @else {
        <div class="fila">
          <mat-form-field subscriptSizing="dynamic" class="ancho">
            <mat-icon matIconPrefix>search</mat-icon>
            <input
              matInput
              erpAtajo="B"
              erpAtajoEtiqueta="Buscar análisis"
              placeholder="Notas, proveedor o usuario"
              [ngModel]="q()"
              (ngModelChange)="buscar($event)"
            />
          </mat-form-field>
        </div>
        <table class="tabla lista">
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Usuario</th>
              <th>Período</th>
              <th class="num">Productos</th>
              <th class="num" matTooltip="Quiebre / Crítico / Alerta / OK">Q / C / A / OK</th>
              <th>Notas</th>
            </tr>
          </thead>
          <tbody>
            @for (h of filas(); track h.id) {
              <tr
                tabindex="0"
                (click)="abrir(h)"
                (keydown.enter)="abrir(h)"
                (keydown.arrowdown)="mover($event, 1)"
                (keydown.arrowup)="mover($event, -1)"
              >
                <td>{{ h.fecha }}</td>
                <td>{{ h.usuario ?? '' }}</td>
                <td>{{ periodo(h) }}</td>
                <td class="num">{{ h.total }}</td>
                <td class="num">{{ h.quiebre }} / {{ h.critico }} / {{ h.alerta }} / {{ h.ok }}</td>
                <td>{{ h.notas }}</td>
              </tr>
            } @empty {
              <tr>
                <td colspan="6" class="vacio">Sin análisis guardados.</td>
              </tr>
            }
          </tbody>
        </table>
        @if (filas().length < total()) {
          <button mat-button (click)="mas()" [disabled]="ocupado()">
            Ver más ({{ filas().length }} de {{ total() }})
          </button>
        }
      }
    </section>
  `,
  styles: `
    .historial {
      padding: 1rem;
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }
    .error {
      color: var(--mat-sys-error);
      display: flex;
      gap: 0.5rem;
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1rem;
    }
    .espacio {
      flex: 1;
    }
    .ancho {
      flex: 1;
      min-width: 18rem;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    .datos {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.25rem 1rem;
      margin: 0;
    }
    .datos dt {
      color: var(--mat-sys-on-surface-variant);
    }
    .datos dd {
      margin: 0;
    }
    .tabla {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
    }
    .tabla th,
    .tabla td {
      padding: 0.3rem 0.6rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
    }
    .lista tbody tr {
      cursor: pointer;
    }
    .lista tbody tr:hover,
    .lista tbody tr:focus {
      background: var(--mat-sys-surface-container-high);
      outline: none;
    }
    .num {
      text-align: right;
    }
    .pista {
      display: block;
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class HistorialComprasSugeridas implements OnInit {
  private readonly api = inject(ComprasSugeridasApi);
  private readonly dialogo = inject(MatDialog);

  protected readonly q = signal('');
  protected readonly filas = signal<ResumenAnalisis[]>([]);
  protected readonly total = signal(0);
  protected readonly detalle = signal<DetalleAnalisis | null>(null);
  protected readonly qProducto = signal('');
  protected readonly soloPendientes = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly conAlmacen = computed(
    () => this.detalle()?.productos.some((p) => !!p.almacen) ?? false,
  );
  protected readonly productos = computed(() => {
    const d = this.detalle();
    if (!d) return { filas: [], total: 0 };
    const q = this.qProducto().trim().toLowerCase();
    const todas = d.productos.filter(
      (p) =>
        (!this.soloPendientes() || ['Quiebre', 'Critico', 'Alerta'].includes(p.urgencia)) &&
        (q === '' || p.ref.toLowerCase().includes(q) || p.nombre.toLowerCase().includes(q)),
    );
    return { filas: todas.slice(0, MAX_VISIBLES), total: todas.length };
  });
  private espera: ReturnType<typeof setTimeout> | undefined;
  private peticion = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.espera));
  }

  ngOnInit(): void {
    void this.cargar();
  }

  /** Recarga la lista (p. ej. al guardar un análisis nuevo). */
  recargar(): void {
    this.detalle.set(null);
    void this.cargar();
  }

  protected periodo(h: ResumenAnalisis): string {
    const p = PERIODOS[h.periodo] ?? h.periodo;
    return h.fechaInicio && h.fechaFin ? `${p}, del ${h.fechaInicio} al ${h.fechaFin}` : p;
  }

  protected buscar(q: string): void {
    this.q.set(q);
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.cargar(), 300);
  }

  private async cargar(desde = 0): Promise<void> {
    const n = ++this.peticion;
    try {
      const r = await this.api.historial(this.q().trim(), desde);
      if (n !== this.peticion) return;
      this.filas.set(desde === 0 ? r.filas : [...this.filas(), ...r.filas]);
      this.total.set(r.total);
      this.error.set(null);
    } catch (e) {
      if (n === this.peticion) this.error.set(mensajeDeError(e));
    }
  }

  protected async mas(): Promise<void> {
    this.ocupado.set(true);
    await this.cargar(this.filas().length);
    this.ocupado.set(false);
  }

  protected mover(e: Event, paso: number): void {
    e.preventDefault();
    const fila = e.target as HTMLElement;
    const otra = paso > 0 ? fila.nextElementSibling : fila.previousElementSibling;
    if (otra instanceof HTMLElement) otra.focus();
  }

  protected async abrir(h: ResumenAnalisis): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.qProducto.set('');
      this.soloPendientes.set(false);
      this.detalle.set(await this.api.analisis(h.id));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected volver(): void {
    this.detalle.set(null);
  }

  protected async borrar(d: DetalleAnalisis): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar el análisis',
      mensaje: `¿Eliminar el análisis del ${d.fecha}${d.notas ? ` (${d.notas})` : ''}?`,
      aceptar: 'Eliminar',
      peligro: true,
      icono: 'delete',
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await this.api.borrarAnalisis(d.id);
      this.recargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
