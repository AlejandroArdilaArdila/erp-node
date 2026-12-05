import { CdkConnectedOverlay, CdkOverlayOrigin, type ConnectedPosition } from '@angular/cdk/overlay';
import { ChangeDetectionStrategy, Component, input, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { fechaHora } from '../../nucleo/pestanas-ficha';
import type { ResumenPago } from './facturas-api';

const pesos = (v: string | number) =>
  Number(v).toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Celda "Método de pago" del listado de facturas (como el de integros): en lugar del JSON que guarda
 * el POS, cómo empezó la venta y, al pasar el mouse por el ícono de información, una tarjeta con los
 * métodos de la venta, el efectivo recibido y el cambio, los pagos aplicados y, si hubo crédito,
 * cuánto se ha pagado y cuánto falta.
 */
@Component({
  selector: 'erp-metodos-pago-celda',
  imports: [CdkConnectedOverlay, CdkOverlayOrigin, MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (resumen(); as r) {
      <span class="celda">
        <mat-icon class="banco">account_balance</mat-icon>
        <span class="nombres">{{ r.principal ?? 'No seleccionado' }}</span>
        @if (r.credito; as c) {
          @if (+c.pendiente > 0) {
            <mat-icon class="alerta" matTooltip="Crédito con saldo pendiente">warning</mat-icon>
          } @else {
            <mat-icon class="saldado" matTooltip="Crédito saldado">check_circle</mat-icon>
          }
        }
        @if (r.venta.length > 0 || r.pagos.length > 0 || r.credito) {
          <mat-icon
            class="info"
            cdkOverlayOrigin
            #origen="cdkOverlayOrigin"
            (mouseenter)="abierto.set(true)"
            (mouseleave)="abierto.set(false)"
            (click)="$event.stopPropagation(); abierto.set(!abierto())"
            aria-label="Detalle de los métodos de pago"
            >info</mat-icon
          >
          <ng-template
            cdkConnectedOverlay
            [cdkConnectedOverlayOrigin]="origen"
            [cdkConnectedOverlayOpen]="abierto()"
            [cdkConnectedOverlayPositions]="posiciones"
          >
            <div class="tarjeta" role="tooltip">
              @if (r.venta.length > 0) {
                <h4><mat-icon>receipt_long</mat-icon> Métodos de venta</h4>
                @for (m of r.venta; track $index) {
                  <div class="linea">
                    <span class="punto"></span><strong>{{ m.metodo }}</strong>
                    <span class="valor">{{ pesos(m.valor) }}</span>
                  </div>
                }
                @if (r.efectivo; as e) {
                  <div class="linea sub">
                    <span>Recibido en efectivo</span><span class="valor">{{ pesos(e.recibido) }}</span>
                  </div>
                  <div class="linea sub">
                    <span>Cambio entregado</span><span class="valor">{{ pesos(e.cambio) }}</span>
                  </div>
                }
              }
              @if (r.pagos.length > 0) {
                <h4><mat-icon>payments</mat-icon> Pagos aplicados</h4>
                @for (p of r.pagos; track $index) {
                  <div class="linea">
                    <span class="punto"></span><strong>{{ p.metodo }}</strong>
                    <span class="valor">{{ pesos(p.valor) }}</span>
                  </div>
                  @if (p.fecha) {
                    <div class="fecha">{{ fechaHora(p.fecha) }}</div>
                  }
                }
              }
              @if (r.credito; as c) {
                <h4>
                  <mat-icon>request_quote</mat-icon>
                  {{ +c.pendiente > 0 ? 'Crédito pendiente' : 'Crédito saldado' }}
                </h4>
                <div class="linea sub">
                  <span>Solicitado</span><span class="valor">{{ pesos(c.solicitado) }}</span>
                </div>
                <div class="linea sub">
                  <span>Pagado</span><span class="valor">{{ pesos(c.pagado) }}</span>
                </div>
                <div class="linea sub">
                  <span>Pendiente</span><span class="valor">{{ pesos(c.pendiente) }}</span>
                </div>
              }
            </div>
          </ng-template>
        }
      </span>
    }
  `,
  styles: `
    .celda {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      max-width: 100%;
    }
    .nombres {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-weight: 600;
    }
    mat-icon {
      flex: none;
      font-size: 17px;
      width: 17px;
      height: 17px;
    }
    .banco {
      color: var(--mat-sys-tertiary);
    }
    .alerta {
      color: var(--mat-sys-error);
    }
    .saldado {
      color: #2e7d32;
    }
    .info {
      color: var(--mat-sys-primary);
      cursor: help;
    }
    .tarjeta {
      min-width: 17rem;
      max-width: 22rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-surface);
      color: var(--mat-sys-on-surface);
      border: 2px solid var(--mat-sys-outline);
      box-shadow: var(--mat-sys-level3);
      font-size: 0.875rem;
    }
    h4 {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0.25rem 0 0.5rem;
      font-size: 0.8rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-tertiary);
    }
    h4:not(:first-child) {
      margin-top: 0.75rem;
    }
    .linea {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.15rem 0;
    }
    .punto {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--mat-sys-tertiary);
      flex: none;
    }
    .valor {
      margin-left: auto;
      padding-left: 1rem;
      font-variant-numeric: tabular-nums;
      color: #2e7d32;
      white-space: nowrap;
    }
    .sub {
      padding-left: 1rem;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .sub .valor {
      color: inherit;
    }
    .fecha {
      padding-left: 1.2rem;
      font-size: 0.78rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.8rem;
    }
  `,
})
export class MetodosPagoCelda {
  readonly resumen = input<ResumenPago | undefined>(undefined);

  protected readonly abierto = signal(false);
  protected readonly pesos = pesos;
  protected readonly fechaHora = fechaHora;
  protected readonly posiciones: ConnectedPosition[] = [
    { originX: 'end', originY: 'center', overlayX: 'start', overlayY: 'center', offsetX: 8 },
    { originX: 'start', originY: 'center', overlayX: 'end', overlayY: 'center', offsetX: -8 },
  ];
}
