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
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';
import { type LineaToma, StockApi, type TomaFila } from './stock-api';

/** Toma física cerrada: encabezado, líneas, PDF y anular. */
@Component({
  selector: 'erp-detalle-toma',
  imports: [MatButtonModule, MatIconModule, MatProgressBarModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (t(); as t) {
      <div class="encabezado">
        <span class="estado" [class.anulado]="t.estado === 'anulado'">{{
          t.estado === 'anulado' ? 'Anulada' : 'Cerrada'
        }}</span>
        <strong
          >{{ t.almacen }} · Toma {{ t.numeroToma }} · {{ t.concepto ?? 'Sin concepto' }}</strong
        >
        <span class="espacio"></span>
        @if (sesion.tiene('integros.tomafisica.pdf_export')) {
          <a
            mat-stroked-button
            [href]="'/api/web/stock/toma/' + t.id + '/pdf'"
            target="_blank"
            rel="noopener"
          >
            <mat-icon>picture_as_pdf</mat-icon> PDF
          </a>
        }
        @if (puedeAnular() && t.estado === 'cerrado') {
          <button mat-stroked-button class="peligro" (click)="anular()" [disabled]="ocupado()">
            <mat-icon>undo</mat-icon> Anular
          </button>
        }
      </div>
      <dl class="info">
        <dt>Fecha</dt>
        <dd>{{ t.fecha ?? '—' }}</dd>
        <dt>Cerrada por</dt>
        <dd>{{ t.usuario ?? '—' }}</dd>
        <dt>Categorías</dt>
        <dd>{{ t.categorias || 'Todas las categorías' }}</dd>
        <dt>Productos contados</dt>
        <dd>{{ t.productos }} ({{ numero(t.totalToma) }} unidades)</dd>
        @if (+t.costoTotal !== 0 || +t.perdida !== 0) {
          <dt>Costo total</dt>
          <dd class="moneda">{{ pesos(t.costoTotal) }}</dd>
          <dt>Pérdida</dt>
          <dd class="moneda">{{ pesos(t.perdida) }}</dd>
        }
        @if (t.observacion) {
          <dt>Observación</dt>
          <dd>{{ t.observacion }}</dd>
        }
      </dl>
      <table class="tabla">
        <thead>
          <tr>
            <th>Producto</th>
            <th class="num">Existencia</th>
            <th class="num">Contado</th>
            <th class="num">Diferencia</th>
            @if (conPrecio()) {
              <th class="num">Precio</th>
            }
            <th>Contado por</th>
          </tr>
        </thead>
        <tbody>
          @for (l of lineas(); track l.idProducto) {
            <tr>
              <td>
                <strong>{{ l.ref }}</strong> {{ l.producto }}
              </td>
              <td class="num">{{ numero(l.existencia) }}</td>
              <td class="num">{{ l.conteo === null ? '' : numero(l.conteo) }}</td>
              <td class="num" [class.negativo]="+(l.diferencia ?? 0) > 0">
                {{ l.diferencia === null ? '' : numero(l.diferencia) }}
              </td>
              @if (conPrecio()) {
                <td class="num">{{ l.precio === null ? '' : pesos(l.precio) }}</td>
              }
              <td>{{ l.usuario ?? '' }}</td>
            </tr>
          }
        </tbody>
      </table>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .encabezado {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem;
      margin-bottom: 0.75rem;
    }
    .espacio {
      flex: 1;
    }
    .estado {
      padding: 0.1rem 0.6rem;
      font-size: 0.8rem;
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .estado.anulado {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    .info {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.25rem 1rem;
      margin: 0 0 1rem;
      font-size: 0.9rem;
    }
    .info dt {
      color: var(--mat-sys-on-surface-variant);
    }
    .info dd {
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
      border: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
    }
    .tabla thead th {
      background: var(--mat-sys-surface-container-high);
    }
    .num {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .negativo {
      color: var(--mat-sys-error);
    }
  `,
})
export class DetalleTomaComponente {
  private readonly api = inject(StockApi);
  protected readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  readonly id = input.required<number>();
  readonly anulada = output<void>();

  protected readonly t = signal<TomaFila | null>(null);
  protected readonly lineas = signal<LineaToma[]>([]);
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly pesos = formatoPesos;
  protected readonly puedeAnular = computed(() => this.sesion.tiene('integros.tomafisica.anular'));
  protected readonly conPrecio = computed(() => this.lineas().some((l) => l.precio !== null));

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.cargar(id));
    });
  }

  private async cargar(id: number): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const { lineas, ...t } = await this.api.toma(id);
      this.t.set(t);
      this.lineas.set(lineas);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected numero(v: string): string {
    const n = Number(v);
    return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 4 }) : v;
  }

  protected async anular(): Promise<void> {
    const t = this.t();
    if (!t) return;
    const ok = await confirmar(this.dialogo, {
      titulo: `Anular ${t.ref}`,
      mensaje:
        'Se revierte la corrección de stock de cada producto con diferencia, al mismo precio. Esta acción no se puede deshacer.',
      aceptar: 'Anular toma',
      icono: 'undo',
      peligro: true,
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.anularToma(t.id);
      this.aviso.open(r.mensaje, 'Cerrar', { duration: 5000 });
      await this.cargar(t.id);
      this.anulada.emit();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
