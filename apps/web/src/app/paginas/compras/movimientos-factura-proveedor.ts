import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { ComprasApi, type MovimientoFacturaProveedor } from './compras-api';

const pesos = (v: string) =>
  `$${Number(v).toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Pestaña Movimientos contables de la factura de proveedor: el asiento que quedó registrado en el
 * libro de integros (integros lo recalcula al vuelo con las plantillas; aquí se ve lo real).
 */
@Component({
  selector: 'erp-movimientos-factura-proveedor',
  imports: [MatIconModule, MatProgressBarModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="aviso error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (movimientos(); as m) {
      @if (m.length === 0) {
        <p class="aviso info">
          <mat-icon>info</mat-icon> La factura no tiene asiento registrado en contabilidad.
        </p>
      } @else {
        <p class="aviso ok"><mat-icon>verified</mat-icon> Asiento registrado en contabilidad.</p>
        <table class="tabla">
          <thead>
            <tr>
              <th>Comprobante</th>
              <th>Cuenta</th>
              <th>Detalle</th>
              <th>Tercero</th>
              <th>Centro de costos</th>
              <th class="num">Débito</th>
              <th class="num">Crédito</th>
            </tr>
          </thead>
          <tbody>
            @for (x of m; track x.id) {
              <tr>
                <td>{{ x.diario }} {{ x.comprobante }}</td>
                <td>
                  <strong>{{ x.cuenta }}</strong> {{ x.nombreCuenta }}
                </td>
                <td>{{ x.detalle }}</td>
                <td>{{ x.tercero }}</td>
                <td>{{ x.centroCostos }}</td>
                <td class="num">{{ +x.debito ? pesos(x.debito) : '' }}</td>
                <td class="num">{{ +x.credito ? pesos(x.credito) : '' }}</td>
              </tr>
            }
          </tbody>
          <tfoot>
            <tr>
              <th colspan="5">Totales</th>
              <th class="num">{{ pesos(totales().debito) }}</th>
              <th class="num">{{ pesos(totales().credito) }}</th>
            </tr>
          </tfoot>
        </table>
      }
    }
  `,
  styles: `
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.6rem 0.9rem;
      margin: 0 0 0.75rem;
      background: var(--mat-sys-surface-container-high);
    }
    .aviso.ok {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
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
      padding: 0.35rem 0.6rem;
      border: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
    }
    .tabla thead th,
    .tabla tfoot th {
      background: var(--mat-sys-surface-container-high);
    }
    .num {
      text-align: right !important;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
  `,
})
export class PestanaMovimientosFacturaProveedor implements OnInit {
  private readonly api = inject(ComprasApi);
  readonly idFactura = input.required<number>();
  protected readonly pesos = pesos;
  protected readonly movimientos = signal<MovimientoFacturaProveedor[] | null>(null);
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);
  /** Sumas en centavos enteros (sin errores de coma flotante). */
  protected readonly totales = computed(() => {
    const centavos = (v: string) => Math.round(Number(v) * 100);
    let d = 0;
    let c = 0;
    for (const x of this.movimientos() ?? []) {
      d += centavos(x.debito);
      c += centavos(x.credito);
    }
    return { debito: (d / 100).toFixed(2), credito: (c / 100).toFixed(2) };
  });

  async ngOnInit(): Promise<void> {
    this.cargando.set(true);
    try {
      this.movimientos.set(await this.api.movimientos(this.idFactura()));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }
}
