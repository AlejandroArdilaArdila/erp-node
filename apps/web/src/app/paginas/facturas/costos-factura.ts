import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';
import { type CostosUtilidadFactura, FacturasApi } from './facturas-api';

/**
 * Pestaña Costos y utilidad de la factura (custom/integros/facture/costos.php), en consulta:
 * utilidad real (venta − costo de productos − costos vinculados) y los costos vinculados (envíos,
 * horas, administrativos…). Agregar y editar costos sigue en integros.
 */
@Component({
  selector: 'erp-costos-factura',
  imports: [MatIconModule, MatProgressBarModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (c(); as c) {
      <div class="resumen">
        <div>
          <span>Venta (sin IVA)</span><strong class="moneda">{{ pesos(c.resumen.venta) }}</strong>
        </div>
        <div>
          <span>Costo de productos</span
          ><strong class="moneda">{{ pesos(c.resumen.costoProductos) }}</strong>
        </div>
        <div>
          <span>Costos vinculados</span
          ><strong class="moneda">{{ pesos(c.resumen.costosVinculados) }}</strong>
        </div>
        <div>
          <span>Costo total</span><strong class="moneda">{{ pesos(c.resumen.costoTotal) }}</strong>
        </div>
        <div class="destacado" [class.negativo]="+c.resumen.utilidad < 0">
          <span>Utilidad</span><strong class="moneda">{{ pesos(c.resumen.utilidad) }}</strong>
        </div>
        <div class="destacado" [class.negativo]="+c.resumen.utilidad < 0">
          <span>Margen</span><strong>{{ porcentaje(c.resumen.margen) }}</strong>
        </div>
      </div>

      <h3>Costos vinculados</h3>
      @if (c.costos.length === 0) {
        <p class="vacio">
          Esta factura no tiene costos vinculados (envíos, horas de trabajo, administrativos…).
        </p>
      } @else {
        <table class="tabla">
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Tipo</th>
              <th>Descripción</th>
              <th>Línea de la factura</th>
              <th>Centro de costos</th>
              <th class="num">Cantidad</th>
              <th class="num">Valor unitario</th>
              <th class="num">Total</th>
            </tr>
          </thead>
          <tbody>
            @for (x of c.costos; track x.id) {
              <tr>
                <td>{{ fecha(x.fecha) }}</td>
                <td>
                  {{ x.tipo }}
                  @if (x.tipoHoraTexto) {
                    <small>{{ x.tipoHoraTexto }}</small>
                  }
                </td>
                <td>
                  {{ x.descripcion }}
                  @if (x.empleado) {
                    <small>{{ x.empleado }}</small>
                  }
                </td>
                <td>{{ x.linea ?? '' }}</td>
                <td>{{ x.centroCostos ?? '' }}</td>
                <td class="num">{{ numero(x.cantidad) }}</td>
                <td class="num">{{ x.valorUnitario === null ? '—' : pesos(x.valorUnitario) }}</td>
                <td class="num">{{ pesos(x.total) }}</td>
              </tr>
            }
          </tbody>
          <tfoot>
            <tr>
              <th colspan="7">Total costos vinculados</th>
              <th class="num">{{ pesos(c.resumen.costosVinculados) }}</th>
            </tr>
          </tfoot>
        </table>
      }
    }
  `,
  styles: `
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .resumen {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr));
      gap: 1px;
      background: color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .resumen > div {
      display: flex;
      flex-direction: column;
      gap: 0.15rem;
      padding: 0.6rem 0.9rem;
      background: var(--mat-sys-surface);
    }
    .resumen span {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .resumen strong {
      font: var(--mat-sys-title-medium);
      font-variant-numeric: tabular-nums;
    }
    .resumen .destacado {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .resumen .destacado span {
      color: inherit;
    }
    .resumen .destacado.negativo {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    h3 {
      margin: 1.25rem 0 0.5rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .tabla {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
    }
    .tabla th,
    .tabla td {
      padding: 0.4rem 0.6rem;
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
      text-align: left;
      vertical-align: top;
    }
    .tabla thead th,
    .tabla tfoot th {
      background: var(--mat-sys-surface-container-high);
    }
    .tabla small {
      display: block;
      color: var(--mat-sys-on-surface-variant);
    }
    .num {
      text-align: right !important;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class PestanaCostosFactura implements OnInit {
  private readonly api = inject(FacturasApi);
  readonly idFactura = input.required<number>();
  protected readonly c = signal<CostosUtilidadFactura | null>(null);
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly pesos = formatoPesos;

  async ngOnInit(): Promise<void> {
    this.cargando.set(true);
    try {
      this.c.set(await this.api.costos(this.idFactura()));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected numero(t: string): string {
    const n = Number(t);
    return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 2 }) : t;
  }

  protected porcentaje(t: string): string {
    return `${Number(t).toLocaleString('es-CO', { maximumFractionDigits: 2 })} %`;
  }

  protected fecha(t: string | null): string {
    if (!t) return '—';
    const [a, m, d] = t.slice(0, 10).split('-');
    return `${d}/${m}/${a}`;
  }
}
