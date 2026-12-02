import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSnackBar } from '@angular/material/snack-bar';
import { DocumentosFicha, EventosFicha, horaAmPm } from '../../nucleo/pestanas-ficha';
import { ResumenFicha } from '../../nucleo/resumen-ficha';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';
import {
  ESTADOS_DIAN,
  ESTADOS_FACTURA,
  FacturasApi,
  type FichaFactura,
  TIPOS_FACTURA,
  TIPOS_FACTURACION,
} from './facturas-api';
import { PestanaCostosFactura } from './costos-factura';
import { PestanaMovimientosFactura } from './movimientos-factura';
import { RegistrarPago } from './registrar-pago';

/**
 * Ficha de una factura de venta en consulta (la ficha de integros, compta/facture/card.php, en
 * lectura): resumen y cabecera fijos (cliente, fechas, condiciones e importes con lo pagado),
 * líneas, totales con retenciones e impuestos, pagos, notas crédito, movimientos contables,
 * costos y utilidad, estado DIAN, PDF, documentos y eventos.
 */
@Component({
  selector: 'erp-ficha-factura',
  imports: [
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    MatTabsModule,
    MatTooltipModule,
    DocumentosFicha,
    EventosFicha,
    RegistrarPago,
    ResumenFicha,
    PestanaMovimientosFactura,
    PestanaCostosFactura,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'ficha-fija' },
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (f(); as f) {
      <erp-resumen-ficha
        [titulo]="(tipos[f.tipo] ?? 'Factura') + ' ' + f.ref"
        [detalle]="
          (f.tipoFacturacion ? (facturacion[f.tipoFacturacion] ?? f.tipoFacturacion) + ' · ' : '') +
          'Creada por ' +
          (f.usuario ?? '—') +
          ' el ' +
          fecha(f.creada)
        "
        icono="receipt_long"
        [inactivo]="f.estado === 'abandonada' || f.estado === 'borrador'"
      >
        <span class="chip" [attr.data-estado]="f.estado">{{ estados[f.estado] }}</span>
        <span class="chip" [attr.data-dian]="f.estadoDian">DIAN: {{ dian[f.estadoDian] }}</span>
        @if (f.extras.errorContable) {
          <span class="chip" data-dian="rechazada">Sin contabilizar</span>
        }
        <ng-container acciones>
          @if (f.estado !== 'borrador') {
            <a
              mat-flat-button
              [href]="'/api/web/facturas/' + f.id + '/pdf'"
              target="_blank"
              rel="noopener"
            >
              <mat-icon>picture_as_pdf</mat-icon> PDF
            </a>
          }
        </ng-container>
      </erp-resumen-ficha>

      <div class="cabecera">
        <dl class="datos">
          <div class="cliente">
            <dt>Cliente</dt>
            <dd>
              @if (f.idTercero) {
                <a [href]="'/v/terceros/' + f.idTercero" target="_blank" rel="noopener">{{
                  f.tercero
                }}</a>
              } @else {
                {{ f.tercero ?? '—' }}
              }
              @if (f.documento) {
                <small>{{ f.documento }}</small>
              }
            </dd>
          </div>
          <div>
            <dt>Fecha</dt>
            <dd>{{ fecha(f.fecha) }}</dd>
          </div>
          <div>
            <dt>Vence</dt>
            <dd>{{ fecha(f.vencimiento) }}</dd>
          </div>
          <div>
            <dt>Condición de pago</dt>
            <dd>{{ f.condicionPago ?? '—' }}</dd>
          </div>
          <div>
            <dt>Modo de pago</dt>
            <dd>{{ f.modoPago ?? f.extras.metodoPago ?? '—' }}</dd>
          </div>
          @if (f.refCliente) {
            <div>
              <dt>Ref. cliente</dt>
              <dd>{{ f.refCliente }}</dd>
            </div>
          }
          @if (f.facturaOrigen) {
            <div>
              <dt>Factura origen</dt>
              <dd>
                <a [href]="'/v/facturas/' + f.idFacturaOrigen" target="_blank" rel="noopener">{{
                  f.facturaOrigen
                }}</a>
              </dd>
            </div>
          }
        </dl>
        <div class="importes">
          <div class="total">
            <span>Total</span><strong class="moneda">{{ pesos(f.total) }}</strong>
          </div>
          <div class="fila-importe">
            <span>Pagado</span><strong class="moneda">{{ pesos(f.pagado) }}</strong>
          </div>
          <div class="fila-importe">
            <span>Pendiente</span
            ><strong class="moneda" [class.negativo]="+f.pendiente > 0">{{
              pesos(f.pendiente)
            }}</strong>
          </div>
          <div
            class="barra"
            role="progressbar"
            [attr.aria-valuenow]="avance(f)"
            aria-valuemin="0"
            aria-valuemax="100"
            [attr.aria-label]="'Pagado ' + avance(f) + ' %'"
          >
            <span [style.width.%]="avance(f)"></span>
          </div>
        </div>
      </div>

      <mat-tab-group mat-stretch-tabs="false" animationDuration="150ms" class="pestanas">
        <mat-tab label="Factura">
          <table class="tabla">
            <thead>
              <tr>
                <th>Producto</th>
                <th class="num">Cant.</th>
                <th class="num">Precio</th>
                <th class="num">Desc. %</th>
                <th class="num">IVA %</th>
                <th class="num">Total</th>
              </tr>
            </thead>
            <tbody>
              @for (l of f.lineas; track l.id) {
                <tr>
                  <td>
                    @if (l.ref) {
                      <a [href]="'/v/productos/' + l.idProducto" target="_blank" rel="noopener"
                        ><strong>{{ l.ref }}</strong></a
                      >
                    }
                    {{ l.nombre ?? l.descripcion }}
                  </td>
                  <td class="num">{{ numero(l.cantidad) }}</td>
                  <td class="num">{{ pesos(l.precio) }}</td>
                  <td class="num">{{ +l.descuento ? numero(l.descuento) : '' }}</td>
                  <td class="num">{{ numero(l.iva) }}</td>
                  <td class="num">{{ pesos(l.total) }}</td>
                </tr>
              } @empty {
                <tr>
                  <td colspan="6" class="vacio">Sin líneas.</td>
                </tr>
              }
            </tbody>
          </table>

          <div class="totales">
            <dl>
              <dt>Subtotal</dt>
              <dd class="moneda">{{ pesos(f.subtotal) }}</dd>
              <dt>IVA</dt>
              <dd class="moneda">{{ pesos(f.iva) }}</dd>
              @for (x of extrasValor(f); track x.etiqueta) {
                <dt>{{ x.etiqueta }}</dt>
                <dd class="moneda">{{ pesos(x.valor) }}</dd>
              }
              <dt class="fuerte">Total</dt>
              <dd class="fuerte moneda">{{ pesos(f.total) }}</dd>
            </dl>
          </div>

          <h3>Pagos</h3>
          @if (puedePagar(f) && !pagando()) {
            <button mat-stroked-button (click)="pagando.set(true)">
              <mat-icon>payments</mat-icon> Registrar pago
            </button>
          }
          @if (pagando()) {
            <erp-registrar-pago
              [idTercero]="f.idTercero"
              [idFactura]="f.id"
              (registrado)="pagado($event)"
              (cancelar)="pagando.set(false)"
            />
          }
          @if (f.pagos.length === 0 && f.creditos.length === 0) {
            <p class="vacio">Sin pagos registrados.</p>
          } @else {
            <table class="tabla">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Ref.</th>
                  <th>Modo</th>
                  <th>Cuenta</th>
                  <th class="num">Valor</th>
                </tr>
              </thead>
              <tbody>
                @for (p of f.pagos; track p.id) {
                  <tr>
                    <td>{{ fecha(p.fecha) }}</td>
                    <td>{{ p.ref }}{{ p.numero ? ' · ' + p.numero : '' }}</td>
                    <td>{{ p.modo }}</td>
                    <td>{{ p.cuenta }}</td>
                    <td class="num">{{ pesos(p.valor) }}</td>
                  </tr>
                }
                @for (c of f.creditos; track c.id) {
                  <tr>
                    <td></td>
                    <td colspan="3">
                      {{ c.descripcion ?? 'Crédito aplicado'
                      }}{{ c.origen ? ' (' + c.origen + ')' : '' }}
                    </td>
                    <td class="num">{{ pesos(c.valor) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          }

          @if (f.relacionadas.length > 0 || f.facturaOrigen) {
            <h3>Documentos relacionados</h3>
            <ul class="relacionadas">
              @if (f.facturaOrigen) {
                <li>
                  Hecha sobre la factura
                  <a [href]="'/v/facturas/' + f.idFacturaOrigen" target="_blank" rel="noopener">{{
                    f.facturaOrigen
                  }}</a>
                </li>
              }
              @for (r of f.relacionadas; track r.id) {
                <li>
                  {{ tipos[r.tipo] ?? 'Factura' }}
                  <a [href]="'/v/facturas/' + r.id" target="_blank" rel="noopener">{{ r.ref }}</a>
                  del {{ fecha(r.fecha) }} por {{ pesos(r.total) }}
                </li>
              }
            </ul>
          }

          <h3>Información</h3>
          <dl class="info">
            @if (f.extras.ordenCompra) {
              <dt>Observación OC</dt>
              <dd>{{ f.extras.ordenCompra }}</dd>
            }
            <dt>Creada por</dt>
            <dd>{{ f.usuario ?? '—' }} · {{ fecha(f.creada) }}</dd>
            @if (f.validada) {
              <dt>Validada</dt>
              <dd>{{ fecha(f.validada) }}{{ f.validadaPor ? ' por ' + f.validadaPor : '' }}</dd>
            }
            @if (f.extras.comprobanteValidado) {
              <dt>Comprobante contable</dt>
              <dd>Validado el {{ fecha(f.extras.comprobanteValidado) }}</dd>
            }
            @if (f.extras.errorContable) {
              <dt>Error contable</dt>
              <dd class="negativo">{{ f.extras.errorContable }}</dd>
            }
            @if (f.extras.notaFacturacion) {
              <dt>Nota de facturación</dt>
              <dd>{{ f.extras.notaFacturacion }}</dd>
            }
            @if (f.notaPublica) {
              <dt>Nota pública</dt>
              <dd class="nota">{{ sinHtml(f.notaPublica) }}</dd>
            }
            @if (f.notaPrivada) {
              <dt>Nota privada</dt>
              <dd class="nota">{{ sinHtml(f.notaPrivada) }}</dd>
            }
          </dl>
        </mat-tab>

        <mat-tab label="Movimientos contables">
          <ng-template matTabContent>
            <erp-movimientos-factura [idFactura]="f.id" />
          </ng-template>
        </mat-tab>

        @if (sesion.tiene('integros.costosfactura.read')) {
          <mat-tab label="Costos y utilidad">
            <ng-template matTabContent>
              <erp-costos-factura [idFactura]="f.id" />
            </ng-template>
          </mat-tab>
        }

        <mat-tab label="DIAN">
          <ng-template matTabContent>
            @if (f.dian; as d) {
              <div class="dian" [attr.data-dian]="d.estado">
                <mat-icon>{{
                  d.estado === 'aceptada'
                    ? 'verified'
                    : d.estado === 'rechazada'
                      ? 'cancel'
                      : 'schedule'
                }}</mat-icon>
                <div>
                  <strong>{{ dian[d.estado] }}{{ d.pos ? ' (documento POS)' : '' }}</strong>
                  @if (d.mensaje || d.descripcion) {
                    <span>{{ d.mensaje ?? d.descripcion }}</span>
                  }
                </div>
              </div>
              <dl class="info">
                <dt>{{ f.tipo === 2 ? 'CUDE' : 'CUFE' }}</dt>
                <dd class="codigo">{{ d.cufe ?? '—' }}</dd>
                @if (d.archivo) {
                  <dt>Archivo</dt>
                  <dd>{{ d.archivo }}</dd>
                }
                <dt>Registrada</dt>
                <dd>{{ fecha(d.fecha) }}</dd>
                @if (d.qr) {
                  <dt>Consulta</dt>
                  <dd>
                    <a [href]="d.qr" target="_blank" rel="noopener"
                      >Ver en el catálogo de la DIAN</a
                    >
                  </dd>
                }
              </dl>
            } @else {
              <p class="vacio">Esta factura no tiene envío a la DIAN.</p>
            }
          </ng-template>
        </mat-tab>

        <mat-tab label="Documentos">
          <ng-template matTabContent>
            <erp-documentos-ficha [base]="'/api/web/facturas/' + f.id" />
          </ng-template>
        </mat-tab>

        @if (sesion.tiene('agenda.myactions.read')) {
          <mat-tab label="Eventos">
            <ng-template matTabContent>
              <erp-eventos-ficha [base]="'/api/web/facturas/' + f.id" />
            </ng-template>
          </mat-tab>
        }
      </mat-tab-group>
    }
  `,
  styles: `
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .chip {
      padding: 0.1rem 0.55rem;
      font-size: 0.78rem;
      font-weight: 600;
      color: var(--mat-sys-on-surface-variant);
      background: var(--mat-sys-surface-container-high);
    }
    .chip[data-estado='pagada'],
    .chip[data-dian='aceptada'] {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .chip[data-estado='pendiente'],
    .chip[data-estado='parcial'],
    .chip[data-dian='pendiente'] {
      color: #7a4a00;
      background: color-mix(in srgb, #9a5b00 14%, transparent);
    }
    .chip[data-dian='rechazada'],
    .chip[data-estado='abandonada'] {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .cabecera {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(15rem, 20rem);
      gap: 1px;
      flex: none;
      margin-bottom: 0.5rem;
      background: color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    @media (max-width: 700px) {
      .cabecera {
        grid-template-columns: 1fr;
      }
    }
    .datos {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(9.5rem, 1fr));
      gap: 0.6rem 1.25rem;
      margin: 0;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-surface-container-low);
    }
    .datos .cliente {
      grid-column: 1 / -1;
    }
    .datos dt {
      font-size: 0.78rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .datos dd {
      margin: 0.1rem 0 0;
      font-weight: 500;
    }
    .datos .cliente dd {
      font: var(--mat-sys-title-small);
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 0.5rem;
    }
    .datos small {
      font-weight: 400;
      color: var(--mat-sys-on-surface-variant);
    }
    .importes {
      display: flex;
      flex-direction: column;
      gap: 0.3rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-surface);
      font-variant-numeric: tabular-nums;
    }
    .importes span {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .importes .total {
      display: flex;
      flex-direction: column;
      padding-bottom: 0.3rem;
      border-bottom: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .importes .total strong {
      font: var(--mat-sys-headline-small);
      color: var(--mat-sys-primary);
    }
    .fila-importe {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
    }
    .barra {
      height: 0.35rem;
      margin-top: 0.2rem;
      background: var(--mat-sys-surface-container-highest);
    }
    .barra span {
      display: block;
      height: 100%;
      background: var(--mat-sys-primary);
    }
    .pestanas ::ng-deep .mat-mdc-tab-body-content {
      padding-top: 1rem;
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
      padding: 0.35rem 0.6rem;
      border: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
    }
    .tabla thead th {
      background: var(--mat-sys-surface-container-high);
    }
    .tabla tbody tr:nth-child(even) {
      background: var(--mat-sys-surface-container-lowest);
    }
    .num {
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .totales {
      display: flex;
      justify-content: flex-end;
      margin-top: 0.5rem;
    }
    .totales dl {
      display: grid;
      grid-template-columns: auto auto;
      gap: 0.2rem 1.5rem;
      margin: 0;
      font-variant-numeric: tabular-nums;
    }
    .totales dd {
      margin: 0;
      text-align: right;
    }
    .fuerte {
      font-weight: 700;
    }
    .info {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.3rem 1rem;
      margin: 0;
      font-size: 0.9rem;
    }
    .info dt {
      color: var(--mat-sys-on-surface-variant);
    }
    .info dd {
      margin: 0;
    }
    .nota {
      white-space: pre-line;
    }
    .codigo {
      font-family: monospace;
      word-break: break-all;
    }
    .relacionadas {
      margin: 0;
      padding-left: 1.2rem;
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
    .negativo {
      color: var(--mat-sys-error);
    }
    .dian {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      padding: 0.75rem 1rem;
      margin-bottom: 1rem;
      background: var(--mat-sys-surface-container-high);
    }
    .dian div {
      display: flex;
      flex-direction: column;
    }
    .dian[data-dian='aceptada'] {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .dian[data-dian='rechazada'] {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .dian[data-dian='pendiente'] {
      color: #7a4a00;
      background: color-mix(in srgb, #9a5b00 14%, transparent);
    }
  `,
})
export class FichaFacturaComponente {
  private readonly api = inject(FacturasApi);
  protected readonly sesion = inject(SesionService);
  readonly id = input.required<number>();
  /** Título para el panel ("ref · tercero"). */
  readonly cargada = output<string>();

  protected readonly tipos = TIPOS_FACTURA;
  protected readonly facturacion = TIPOS_FACTURACION;
  protected readonly estados = ESTADOS_FACTURA;
  protected readonly dian = ESTADOS_DIAN;
  protected readonly pesos = formatoPesos;
  protected readonly f = signal<FichaFactura | null>(null);
  protected readonly pagando = signal(false);
  private readonly aviso = inject(MatSnackBar);
  /** Se registró un pago (para refrescar el listado). */
  readonly pago = output<void>();
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);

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
      const f = await this.api.ficha(id);
      this.f.set(f);
      this.cargada.emit(`${f.ref} · ${f.tercero ?? ''}`);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected puedePagar(f: FichaFactura): boolean {
    return (
      (f.estado === 'pendiente' || f.estado === 'parcial') &&
      (f.tipo === 0 || f.tipo === 1) &&
      this.sesion.tiene('facture.paiement')
    );
  }

  protected async pagado(r: {
    refPago: string;
    refRecibo: string;
    avisos: string[];
  }): Promise<void> {
    this.pagando.set(false);
    this.aviso.open(
      [`Pago ${r.refPago} registrado (recibo ${r.refRecibo}).`, ...r.avisos].join(' '),
      'Cerrar',
      { duration: 8000 },
    );
    await this.cargar(this.id());
    this.pago.emit();
  }

  /** Retenciones e impuestos especiales con valor (los demás no se muestran). */
  protected extrasValor(f: FichaFactura): Array<{ etiqueta: string; valor: string }> {
    const x = f.extras;
    return (
      [
        ['Impuesto al consumo', x.impuestoConsumo],
        ['ICUI', x.icui],
        ['IBUA', x.ibua],
        ['ICL', x.icl],
        ['ADV', x.adv],
        ['Otros impuestos', x.otrosImpuestos],
        ['Retefuente', x.retefuente],
        ['ReteIVA', x.reteiva],
        ['ReteICA', x.reteica],
        ['Autorretención', x.autorretencion],
      ] as const
    )
      .filter(([, v]) => v !== null)
      .map(([etiqueta, valor]) => ({ etiqueta, valor: valor ?? '0' }));
  }

  /** Porcentaje pagado (0–100) para la barra de la cabecera. */
  protected avance(f: FichaFactura): number {
    const total = Math.abs(Number(f.total));
    if (!total) return 0;
    return Math.max(0, Math.min(100, Math.round((Math.abs(Number(f.pagado)) / total) * 100)));
  }

  protected numero(t: string): string {
    const n = Number(t);
    return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 4 }) : t;
  }

  protected fecha(t: string | null): string {
    if (!t) return '—';
    const [d, h] = t.split(' ');
    const [a, m, dia] = (d ?? '').split('-');
    return `${dia}/${m}/${a}${h ? ` ${horaAmPm(h)}` : ''}`;
  }

  protected sinHtml(t: string): string {
    return t
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .trim();
  }
}
