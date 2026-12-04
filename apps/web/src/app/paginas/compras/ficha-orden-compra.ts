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
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';
import { DocumentosFicha, EventosFicha, horaAmPm } from '../../nucleo/pestanas-ficha';
import { ResumenFicha } from '../../nucleo/resumen-ficha';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';
import {
  ESTADOS_FACTURA_PROVEEDOR,
  ESTADOS_ORDEN_COMPRA,
  ESTADOS_ORDEN_DOLIBARR,
  type FichaOrdenCompra,
  OrdenesCompraApi,
} from './compras-api';

/**
 * Ficha de una orden de compra en consulta (custom/integros/fourn/commande/card.php en lectura):
 * resumen y cabecera fijos (proveedor, fechas, almacenes, importes con lo recibido y lo
 * facturado), líneas con lo pedido y lo recibido y las precomandas de clientes que cubren,
 * recepciones, facturas, órdenes de venta de origen, aprobaciones e historial, documentos y eventos.
 */
@Component({
  selector: 'erp-ficha-orden-compra',
  imports: [
    MatIconModule,
    MatProgressBarModule,
    MatTabsModule,
    MatTooltipModule,
    DocumentosFicha,
    EventosFicha,
    ResumenFicha,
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
    @if (o(); as o) {
      <erp-resumen-ficha
        [titulo]="'Orden de compra ' + o.ref"
        [detalle]="'Creada por ' + (o.usuario ?? '—') + ' el ' + fecha(o.creada)"
        icono="shopping_bag"
        [inactivo]="o.estado === 'cancelada' || o.estado === 'rechazada' || o.estado === 'borrador'"
      >
        <span class="chip" [attr.data-estado]="o.estado">{{ estados[o.estado] }}</span>
        @if (o.facturada) {
          <span class="chip" data-estado="pagada">Facturada</span>
        }
      </erp-resumen-ficha>

      <div class="cabecera">
        <dl class="datos">
          <div class="cliente">
            <dt>Proveedor</dt>
            <dd>
              @if (o.idTercero) {
                <a [href]="'/v/terceros/' + o.idTercero" target="_blank" rel="noopener">{{
                  o.tercero
                }}</a>
              } @else {
                {{ o.tercero ?? '—' }}
              }
              @if (o.documento) {
                <small>NIT {{ o.documento }}</small>
              }
            </dd>
          </div>
          <div>
            <dt>Fecha del pedido</dt>
            <dd>{{ fecha(o.fecha) }}</dd>
          </div>
          <div>
            <dt>Entrega prevista</dt>
            <dd [class.negativo]="atrasada(o)">{{ fecha(o.entrega) }}</dd>
          </div>
          @if (o.refProveedor) {
            <div>
              <dt>Ref. proveedor</dt>
              <dd>{{ o.refProveedor }}</dd>
            </div>
          }
          <div>
            <dt>Condición de pago</dt>
            <dd>{{ o.condicionPago ?? '—' }}</dd>
          </div>
          @if (o.modoPago) {
            <div>
              <dt>Modo de pago</dt>
              <dd>{{ o.modoPago }}</dd>
            </div>
          }
          @if (o.metodoPedido) {
            <div>
              <dt>Pedido por</dt>
              <dd>{{ o.metodoPedido }}</dd>
            </div>
          }
          @if (o.almacen) {
            <div>
              <dt>Almacén de compra</dt>
              <dd>{{ o.almacen }}</dd>
            </div>
          }
          @if (o.almacenDestino) {
            <div>
              <dt>Almacén destino</dt>
              <dd>{{ o.almacenDestino }}</dd>
            </div>
          }
          @if (o.centroCostos) {
            <div>
              <dt>Centro de costos</dt>
              <dd>{{ o.centroCostos }}</dd>
            </div>
          }
          @if (o.proyecto) {
            <div>
              <dt>Proyecto</dt>
              <dd>{{ o.proyectoRef }} {{ o.proyecto }}</dd>
            </div>
          }
          @if (o.moneda && o.tasaMoneda && +o.tasaMoneda !== 1) {
            <div>
              <dt>Moneda</dt>
              <dd>{{ o.moneda }} · TRM {{ numero(o.tasaMoneda) }}</dd>
            </div>
          }
        </dl>
        <div class="importes">
          <div class="total">
            <span>Total</span><strong class="moneda">{{ pesos(o.total) }}</strong>
          </div>
          <div class="fila-importe">
            <span>Facturado</span><strong class="moneda">{{ pesos(o.facturado) }}</strong>
          </div>
          <div class="fila-importe">
            <span>Recibido</span><strong>{{ o.recepcion }} %</strong>
          </div>
          <div
            class="barra"
            role="progressbar"
            [attr.aria-valuenow]="o.recepcion"
            aria-valuemin="0"
            aria-valuemax="100"
            [attr.aria-label]="'Recibido ' + o.recepcion + ' %'"
          >
            <span [style.width.%]="o.recepcion"></span>
          </div>
        </div>
      </div>

      <mat-tab-group mat-stretch-tabs="false" animationDuration="150ms" class="pestanas">
        <mat-tab label="Orden">
          <table class="tabla">
            <thead>
              <tr>
                <th>Producto</th>
                <th class="num">Pedido</th>
                <th class="num">Recibido</th>
                <th class="num">Precio</th>
                <th class="num">Desc. %</th>
                <th class="num">IVA %</th>
                <th class="num">Total</th>
              </tr>
            </thead>
            <tbody>
              @for (l of o.lineas; track l.id) {
                <tr>
                  <td>
                    @if (l.ref && l.idProducto) {
                      <a [href]="'/v/productos/' + l.idProducto" target="_blank" rel="noopener"
                        ><strong>{{ l.ref }}</strong></a
                      >
                    }
                    {{ l.nombre ?? l.descripcion }}
                    @for (p of l.precomandas; track $index) {
                      <span class="pista"
                        >Precomanda {{ p.ref }}{{ p.cliente ? ' · ' + p.cliente : '' }}:
                        {{ numero(p.cantidad) }}</span
                      >
                    }
                  </td>
                  <td class="num">{{ numero(l.cantidad) }}</td>
                  <td class="num">
                    @if (!l.servicio) {
                      <span
                        [class.completa]="+l.recibido >= +l.cantidad"
                        [class.falta]="+l.recibido > 0 && +l.recibido < +l.cantidad"
                        >{{ numero(l.recibido) }}</span
                      >
                    }
                  </td>
                  <td class="num">{{ pesos(l.precio) }}</td>
                  <td class="num">{{ +l.descuento ? numero(l.descuento) : '' }}</td>
                  <td class="num">{{ numero(l.iva) }}</td>
                  <td class="num">{{ pesos(l.total) }}</td>
                </tr>
              } @empty {
                <tr>
                  <td colspan="7" class="vacio">Sin líneas.</td>
                </tr>
              }
            </tbody>
          </table>

          <div class="totales">
            <dl>
              <dt>Subtotal</dt>
              <dd class="moneda">{{ pesos(o.subtotal) }}</dd>
              <dt>IVA</dt>
              <dd class="moneda">{{ pesos(o.iva) }}</dd>
              <dt class="fuerte">Total</dt>
              <dd class="fuerte moneda">{{ pesos(o.total) }}</dd>
            </dl>
          </div>

          <h3>Recepciones</h3>
          @if (o.recepciones.length === 0) {
            <p class="vacio">Sin mercancía recibida.</p>
          } @else {
            <table class="tabla">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Recepción</th>
                  <th>Estado</th>
                  <th>Bodega</th>
                  <th>Usuario</th>
                  <th class="num">Unidades</th>
                </tr>
              </thead>
              <tbody>
                @for (r of o.recepciones; track r.id) {
                  <tr>
                    <td>{{ fecha(r.fecha) }}</td>
                    <td>{{ r.ref }}</td>
                    <td>
                      <span class="chip" [attr.data-estado]="r.estado">{{
                        estadoRecepcion[r.estado]
                      }}</span>
                    </td>
                    <td>{{ r.bodegas }}</td>
                    <td>{{ r.usuario }}</td>
                    <td class="num">{{ numero(r.cantidad) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          }

          <h3>Facturas</h3>
          @if (o.facturas.length === 0) {
            <p class="vacio">Todavía no se ha facturado.</p>
          } @else {
            <table class="tabla">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Factura</th>
                  <th>Ref. proveedor</th>
                  <th>Estado</th>
                  <th class="num">Total</th>
                </tr>
              </thead>
              <tbody>
                @for (f of o.facturas; track f.id) {
                  <tr>
                    <td>{{ fecha(f.fecha) }}</td>
                    <td>
                      <a [href]="'/v/facturas-proveedor/' + f.id" target="_blank" rel="noopener">{{
                        f.ref
                      }}</a>
                    </td>
                    <td>{{ f.refProveedor }}</td>
                    <td>
                      <span class="chip" [attr.data-estado]="f.estado">{{
                        estadosFactura[f.estado]
                      }}</span>
                    </td>
                    <td class="num">{{ pesos(f.total) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          }

          @if (o.ordenesVenta.length > 0) {
            <h3>Órdenes de venta de origen</h3>
            <ul class="relacionadas">
              @for (v of o.ordenesVenta; track v.id) {
                <li>
                  {{ v.ref }}{{ v.cliente ? ' de ' + v.cliente : '' }} del {{ fecha(v.fecha) }} por
                  {{ pesos(v.total) }}
                </li>
              }
            </ul>
          }

          <h3>Información</h3>
          <dl class="info">
            <dt>Creada por</dt>
            <dd>{{ o.usuario ?? '—' }} · {{ fecha(o.creada) }}</dd>
            @if (o.validada) {
              <dt>Validada</dt>
              <dd>{{ fecha(o.validada) }}{{ o.validadaPor ? ' por ' + o.validadaPor : '' }}</dd>
            }
            @if (o.aprobada) {
              <dt>Aprobada</dt>
              <dd>{{ fecha(o.aprobada) }}{{ o.aprobadaPor ? ' por ' + o.aprobadaPor : '' }}</dd>
            }
            @if (o.aprobada2) {
              <dt>Segunda aprobación</dt>
              <dd>{{ fecha(o.aprobada2) }}{{ o.aprobada2Por ? ' por ' + o.aprobada2Por : '' }}</dd>
            }
            @if (o.recibidaEl) {
              <dt>Recibida</dt>
              <dd>{{ fecha(o.recibidaEl) }}</dd>
            }
            @if (o.notaPublica) {
              <dt>Nota pública</dt>
              <dd class="nota">{{ sinHtml(o.notaPublica) }}</dd>
            }
            @if (o.notaPrivada) {
              <dt>Nota privada</dt>
              <dd class="nota">{{ sinHtml(o.notaPrivada) }}</dd>
            }
          </dl>
        </mat-tab>

        <mat-tab label="Historial">
          <ng-template matTabContent>
            @if (o.historial.length === 0) {
              <p class="vacio">Sin cambios de estado registrados.</p>
            } @else {
              <table class="tabla">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Estado</th>
                    <th>Usuario</th>
                    <th>Comentario</th>
                  </tr>
                </thead>
                <tbody>
                  @for (h of o.historial; track h.id) {
                    <tr>
                      <td>{{ fecha(h.fecha) }}</td>
                      <td>{{ estadosDolibarr[h.estadoDolibarr] ?? h.estadoDolibarr }}</td>
                      <td>{{ h.usuario }}</td>
                      <td>{{ h.comentario }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            }
          </ng-template>
        </mat-tab>

        <mat-tab label="Documentos">
          <ng-template matTabContent>
            <erp-documentos-ficha [base]="'/api/web/compras/ordenes/' + o.id" />
          </ng-template>
        </mat-tab>

        @if (sesion.tiene('agenda.myactions.read')) {
          <mat-tab label="Eventos">
            <ng-template matTabContent>
              <erp-eventos-ficha [base]="'/api/web/compras/ordenes/' + o.id" />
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
    .chip[data-estado='recibida'],
    .chip[data-estado='aprobada'],
    .chip[data-estado='cerrada'] {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .chip[data-estado='pendiente'],
    .chip[data-estado='parcial'],
    .chip[data-estado='validada'],
    .chip[data-estado='pedida'],
    .chip[data-estado='recibida_parcial'],
    .chip[data-estado='pendiente'] {
      color: #7a4a00;
      background: color-mix(in srgb, #9a5b00 14%, transparent);
    }
    .chip[data-estado='abandonada'],
    .chip[data-estado='cancelada'],
    .chip[data-estado='rechazada'] {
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
    .pista {
      display: block;
      font-size: 0.78rem;
      color: var(--mat-sys-on-surface-variant);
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
    .completa {
      color: var(--erp-exito);
      font-weight: 600;
    }
    .falta {
      color: #7a4a00;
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
  `,
})
export class FichaOrdenCompraComponente {
  private readonly api = inject(OrdenesCompraApi);
  protected readonly sesion = inject(SesionService);
  readonly id = input.required<number>();
  /** Título para el panel ("ref · proveedor"). */
  readonly cargada = output<string>();

  protected readonly estados = ESTADOS_ORDEN_COMPRA;
  protected readonly estadosDolibarr = ESTADOS_ORDEN_DOLIBARR;
  protected readonly estadosFactura: Record<string, string> = ESTADOS_FACTURA_PROVEEDOR;
  protected readonly estadoRecepcion: Record<string, string> = {
    borrador: 'Borrador',
    validada: 'Validada',
    cerrada: 'Cerrada',
  };
  protected readonly pesos = formatoPesos;
  protected readonly o = signal<FichaOrdenCompra | null>(null);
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
      const o = await this.api.ficha(id);
      this.o.set(o);
      this.cargada.emit(`${o.ref} · ${o.tercero ?? ''}`);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  /** Pedida o aprobada, sin recibir del todo y con la entrega prevista ya pasada. */
  protected atrasada(o: FichaOrdenCompra): boolean {
    if (!o.entrega || !['aprobada', 'pedida', 'recibida_parcial'].includes(o.estado)) return false;
    const hoy = new Date();
    const local = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
    return o.entrega < local;
  }

  protected numero(t: string): string {
    const n = Number(t);
    return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 4 }) : t;
  }

  protected fecha(t: string | null): string {
    if (!t) return '—';
    const [d, h] = t.split(' ');
    const [a, m, dia] = (d ?? '').split('-');
    return `${dia}/${m}/${a}${h && h !== '00:00:00' ? ` ${horaAmPm(h)}` : ''}`;
  }

  protected sinHtml(t: string): string {
    return t
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .trim();
  }
}
