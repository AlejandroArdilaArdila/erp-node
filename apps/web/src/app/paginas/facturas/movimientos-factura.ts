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
import { FacturasApi, type MovimientosFactura } from './facturas-api';

/** Débito y crédito como integros: $36.400,00. */
function pesosContables(v: string): string {
  const n = Number(v);
  return `$${n.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Pestaña Movimientos contables de la factura (custom/integros/cuentasContables.php): el asiento
 * registrado o, si la factura no está contabilizada, la vista previa del asiento que se generaría;
 * si la configuración contable no lo permite, el motivo.
 */
@Component({
  selector: 'erp-movimientos-factura',
  imports: [MatIconModule, MatProgressBarModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="aviso error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (m(); as m) {
      @switch (m.estado) {
        @case ('registrado') {
          <p class="aviso ok"><mat-icon>verified</mat-icon> Asiento registrado en contabilidad.</p>
        }
        @case ('vista_previa') {
          <p class="aviso info">
            <mat-icon>visibility</mat-icon>
            <span
              ><strong>Factura sin contabilizar.</strong> Vista previa del asiento que se generaría
              con la configuración contable actual.</span
            >
          </p>
        }
        @case ('error') {
          <p class="aviso error" role="alert">
            <mat-icon>error</mat-icon>
            <span
              ><strong>No se puede generar el asiento.</strong>
              {{ m.mensaje ?? 'Revise la configuración contable.' }}</span
            >
          </p>
        }
      }
      @if (m.errorContable && m.estado !== 'registrado' && m.errorContable !== m.mensaje) {
        <p class="aviso alerta">
          <mat-icon>warning</mat-icon>
          <span><strong>Último intento de contabilizar:</strong> {{ m.errorContable }}</span>
        </p>
      }
      @if (m.movimientos.length > 0) {
        <table class="tabla">
          <thead>
            <tr>
              <th>Código</th>
              <th>Cuenta contable</th>
              <th>Tercero</th>
              <th class="num">Débito</th>
              <th class="num">Crédito</th>
            </tr>
          </thead>
          <tbody>
            @for (x of m.movimientos; track $index) {
              <tr>
                <td class="codigo">{{ x.cuenta }}</td>
                <td>{{ x.nombreCuenta }}</td>
                <td>
                  @if (x.idTercero) {
                    <a [href]="'/v/terceros/' + x.idTercero" target="_blank" rel="noopener">{{
                      x.tercero
                    }}</a>
                  }
                </td>
                <td class="num">{{ pesos(x.debito) }}</td>
                <td class="num">{{ pesos(x.credito) }}</td>
              </tr>
            }
          </tbody>
          <tfoot>
            <tr>
              <th colspan="3">Total</th>
              <th class="num">{{ pesos(m.totalDebito) }}</th>
              <th class="num">{{ pesos(m.totalCredito) }}</th>
            </tr>
          </tfoot>
        </table>
        @if (m.totalDebito !== m.totalCredito) {
          <p class="aviso error"><mat-icon>balance</mat-icon> El asiento no está cuadrado.</p>
        }
      }
    }
  `,
  styles: `
    .aviso {
      display: flex;
      align-items: flex-start;
      gap: 0.6rem;
      padding: 0.7rem 1rem;
      margin: 0 0 0.75rem;
      background: var(--mat-sys-surface-container-high);
    }
    .aviso.info {
      background: color-mix(in srgb, var(--mat-sys-tertiary) 10%, var(--mat-sys-surface));
    }
    .aviso.ok {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .aviso.alerta {
      color: #7a4a00;
      background: color-mix(in srgb, #9a5b00 12%, transparent);
    }
    .aviso.error {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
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
    }
    .tabla thead th,
    .tabla tfoot th {
      background: var(--mat-sys-surface-container-high);
    }
    .tabla tbody tr:nth-child(even) {
      background: var(--mat-sys-surface-container-lowest);
    }
    .num {
      text-align: right !important;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .codigo {
      font-variant-numeric: tabular-nums;
    }
  `,
})
export class PestanaMovimientosFactura implements OnInit {
  private readonly api = inject(FacturasApi);
  readonly idFactura = input.required<number>();
  protected readonly m = signal<MovimientosFactura | null>(null);
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly pesos = pesosContables;

  async ngOnInit(): Promise<void> {
    this.cargando.set(true);
    try {
      this.m.set(await this.api.movimientosContables(this.idFactura()));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }
}
