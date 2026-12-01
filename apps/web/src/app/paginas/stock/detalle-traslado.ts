import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';
import { type DetalleTraslado, StockApi } from './stock-api';

/** Traslado interno con sus líneas (existencias de origen y destino antes del traslado y PMP). */
@Component({
  selector: 'erp-detalle-traslado',
  imports: [MatIconModule, MatProgressBarModule],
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
          t.estado === 'anulado' ? 'Anulado' : 'Realizado'
        }}</span>
        <span class="ruta">
          <strong>{{ t.origen }}</strong> <mat-icon>arrow_forward</mat-icon>
          <strong>{{ t.destino }}</strong>
        </span>
      </div>
      <dl class="info">
        <dt>Fecha</dt>
        <dd>{{ fecha(t.fecha) }}</dd>
        <dt>Realizado por</dt>
        <dd>{{ t.usuario ?? '—' }}</dd>
        @if (t.nota) {
          <dt>Nota</dt>
          <dd>{{ t.nota }}</dd>
        }
      </dl>
      <table class="tabla">
        <thead>
          <tr>
            <th>Producto</th>
            <th class="num">Cantidad</th>
            <th class="num">En origen (antes)</th>
            <th class="num">En destino (antes)</th>
            <th class="num">Costo (PMP)</th>
          </tr>
        </thead>
        <tbody>
          @for (l of t.lineas; track l.idProducto) {
            <tr>
              <td>
                <strong>{{ l.ref }}</strong> {{ l.producto }}
              </td>
              <td class="num">{{ numero(l.cantidad) }}</td>
              <td class="num">{{ numero(l.stockOrigen) }}</td>
              <td class="num">{{ numero(l.stockDestino) }}</td>
              <td class="num">{{ pesos(l.pmp) }}</td>
            </tr>
          }
        </tbody>
        <tfoot>
          <tr>
            <td>{{ t.productos }} productos</td>
            <td class="num">{{ numero(t.unidades) }}</td>
            <td colspan="3"></td>
          </tr>
        </tfoot>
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
      align-items: center;
      gap: 1rem;
      margin-bottom: 0.75rem;
    }
    .ruta {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      font: var(--mat-sys-title-medium);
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
      font-size: 0.9rem;
    }
    .tabla th,
    .tabla td {
      padding: 0.35rem 0.6rem;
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
  `,
})
export class DetalleTrasladoComponente {
  private readonly api = inject(StockApi);
  readonly id = input.required<number>();
  protected readonly t = signal<DetalleTraslado | null>(null);
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly pesos = formatoPesos;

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
      this.t.set(await this.api.traslado(id));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected numero(t: string): string {
    const n = Number(t);
    return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 4 }) : t;
  }

  protected fecha(t: string | null): string {
    if (!t) return '—';
    const [d, h] = t.split(' ');
    const [a, m, dia] = (d ?? '').split('-');
    return `${dia}/${m}/${a} ${h?.slice(0, 5) ?? ''}`;
  }
}
