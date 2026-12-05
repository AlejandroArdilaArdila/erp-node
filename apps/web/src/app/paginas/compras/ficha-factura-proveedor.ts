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
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import { confirmar } from '../../nucleo/confirmacion';
import { DocumentosFicha, EventosFicha, horaAmPm } from '../../nucleo/pestanas-ficha';
import { ResumenFicha } from '../../nucleo/resumen-ficha';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';
import {
  type CabeceraFacturaProveedor,
  ComprasApi,
  ESTADOS_FACTURA_PROVEEDOR,
  type FichaFacturaProveedor,
  TIPOS_DOLIBARR,
  TIPOS_FACTURA_PROVEEDOR,
} from './compras-api';
import { type DatosCabeceraFactura, DialogoCabeceraFactura } from './dialogos-factura-proveedor';
import { PestanaMovimientosFacturaProveedor } from './movimientos-factura-proveedor';

type PestanaFactura = 'factura' | 'movimientos' | 'dian' | 'documentos' | 'eventos';

/**
 * Ficha de una factura de proveedor en consulta (custom/integros/fourn/card.php en lectura):
 * resumen y cabecera fijos (proveedor, fechas, condiciones, almacén e importes con lo pagado),
 * líneas con el precio de la compra anterior, totales con retenciones e impuestos, comprobantes
 * de egreso que la pagan, descuentos aplicados, documentos relacionados, DIAN (documento soporte o
 * RADIAN), asiento registrado, documentos y eventos.
 */
@Component({
  selector: 'erp-ficha-factura-proveedor',
  imports: [
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    MatTabsModule,
    MatTooltipModule,
    DocumentosFicha,
    EventosFicha,
    ResumenFicha,
    PestanaMovimientosFacturaProveedor,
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
    @if (eliminadaRef(); as r) {
      <p>La factura {{ r }} fue eliminada.</p>
    }
    @if (f(); as f) {
      <erp-resumen-ficha
        [titulo]="tipos[f.tipo] + ' ' + f.ref"
        [detalle]="'Creada por ' + (f.usuario ?? '—') + ' el ' + fecha(f.creada)"
        icono="request_page"
        [inactivo]="f.estado === 'abandonada' || f.estado === 'borrador'"
      >
        <span class="chip" [attr.data-estado]="f.estado">{{ estados[f.estado] }}</span>
        @if (f.soporte; as s) {
          <span class="chip" [attr.data-dian]="s.estado">DIAN: {{ estadoDian[s.estado] }}</span>
        }
        @if (f.radian) {
          <span class="chip" data-dian="aceptado">En RADIAN</span>
        }
        @if (f.acciones.editar || f.acciones.eliminar) {
          <div acciones style="display: flex; gap: 0.5rem">
            @if (f.acciones.editar) {
              <button mat-stroked-button (click)="editarCabecera(f)" [disabled]="ocupado()">
                <mat-icon>edit</mat-icon> Editar
              </button>
            }
            @if (f.acciones.eliminar) {
              <button
                mat-stroked-button
                style="color: var(--mat-sys-error)"
                (click)="eliminar(f)"
                [disabled]="ocupado()"
              >
                <mat-icon>delete</mat-icon> Eliminar
              </button>
            }
          </div>
        }
      </erp-resumen-ficha>

      <div class="cabecera">
        <div class="izquierda">
          <div class="proveedor">
            @if (f.idTercero) {
              <a [href]="'/v/terceros/' + f.idTercero" target="_blank" rel="noopener">{{
                f.tercero
              }}</a>
            } @else {
              <span>{{ f.tercero ?? '—' }}</span>
            }
            @if (f.documento) {
              <small>NIT {{ f.documento }}</small>
            }
            @if (f.refProveedor) {
              <small>· Ref. proveedor <strong>{{ f.refProveedor }}</strong></small>
            }
          </div>
          <!-- Solo los datos con valor, en una fila: la ficha ocupa menos alto. -->
          <dl class="datos">
            @if (f.fecha) {
              <div>
                <dt>Fecha</dt>
                <dd>{{ fecha(f.fecha) }}</dd>
              </div>
            }
            @if (f.vencimiento) {
              <div>
                <dt>Vence</dt>
                <dd [class.negativo]="vencida(f)">{{ fecha(f.vencimiento) }}</dd>
              </div>
            }
            @if (f.condicionPago || f.modoPago) {
              <div>
                <dt>Pago</dt>
                <dd>{{ f.condicionPago ?? '' }}{{ f.condicionPago && f.modoPago ? ' · ' : '' }}{{ f.modoPago ?? '' }}</dd>
              </div>
            }
            @if (f.cuentaBancaria) {
              <div>
                <dt>Cuenta</dt>
                <dd>{{ f.cuentaBancaria }}</dd>
              </div>
            }
            @if (f.almacen) {
              <div>
                <dt>Almacén</dt>
                <dd>{{ f.almacen }}</dd>
              </div>
            }
            @if (f.centroCostos) {
              <div>
                <dt>Centro de costos</dt>
                <dd>{{ f.centroCostos }}</dd>
              </div>
            }
            @if (f.proyecto) {
              <div>
                <dt>Proyecto</dt>
                <dd>{{ f.proyectoRef }} {{ f.proyecto }}</dd>
              </div>
            }
            @if (f.moneda && f.tasaMoneda && +f.tasaMoneda !== 1) {
              <div>
                <dt>Moneda</dt>
                <dd>{{ f.moneda }} · TRM {{ numero(f.tasaMoneda) }}</dd>
              </div>
            }
            @if (f.facturaOrigen) {
              <div>
                <dt>Factura origen</dt>
                <dd>
                  <a
                    [href]="'/v/facturas-proveedor/' + f.idFacturaOrigen"
                    target="_blank"
                    rel="noopener"
                    >{{ f.facturaOrigen }}</a
                  >
                </dd>
              </div>
            }
            @if (f.etiqueta) {
              <div>
                <dt>Etiqueta</dt>
                <dd>{{ f.etiqueta }}</dd>
              </div>
            }
          </dl>
          <!-- Pestañas dentro del resumen (sin fila propia): más alto para el contenido. -->
          <nav mat-tab-nav-bar mat-stretch-tabs="false" class="pestanas" [tabPanel]="panel">
            @for (p of pestanas(); track p.id) {
              <button
                type="button"
                mat-tab-link
                [active]="pestana() === p.id"
                (click)="pestana.set(p.id)"
              >
                {{ p.texto }}
              </button>
            }
          </nav>
        </div>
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

      <mat-tab-nav-panel #panel class="panel">
        @switch (pestana()) {
        @case ('factura') {
          <table class="tabla">
            <thead>
              <tr>
                <th>Producto</th>
                <th class="num">Cant.</th>
                <th class="num">Precio</th>
                <th class="num">Desc.</th>
                <th class="num">IVA %</th>
                <th class="num">Total</th>
              </tr>
            </thead>
            <tbody>
              @for (l of f.lineas; track l.id) {
                <tr>
                  <td>
                    @if (l.ref && l.idProducto) {
                      <a [href]="'/v/productos/' + l.idProducto" target="_blank" rel="noopener"
                        ><strong>{{ l.ref }}</strong></a
                      >
                    }
                    {{ l.nombre ?? l.descripcion }}
                    @if (l.regalo) {
                      <span class="chip">Regalo</span>
                    }
                    @if (l.centroCostos) {
                      <span class="pista">Centro de costos: {{ l.centroCostos }}</span>
                    }
                  </td>
                  <td class="num">{{ numero(l.cantidad) }}</td>
                  <td class="num">
                    {{ pesos(l.precio) }}
                    @if (l.precioAnterior; as pa) {
                      <span
                        class="pista"
                        [matTooltip]="'Precio unitario de la compra anterior: ' + pesos(pa)"
                        >Antes {{ pesos(pa) }}</span
                      >
                    }
                  </td>
                  <td class="num">
                    {{
                      l.descuentoMonto
                        ? pesos(l.descuentoMonto)
                        : +l.descuento
                          ? numero(l.descuento) + ' %'
                          : ''
                    }}
                  </td>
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
              @if (+f.inc) {
                <dt>INC</dt>
                <dd class="moneda">{{ pesos(f.inc) }}</dd>
              }
              @for (x of extrasValor(f); track x.etiqueta) {
                <dt>{{ x.etiqueta }}</dt>
                <dd class="moneda">{{ x.resta ? '−' : '' }}{{ pesos(x.valor) }}</dd>
              }
              <dt class="fuerte">Total</dt>
              <dd class="fuerte moneda">{{ pesos(f.total) }}</dd>
            </dl>
          </div>

          <h3>Pagos (comprobantes de egreso)</h3>
          @if (f.egresos.length === 0 && f.creditos.length === 0) {
            <p class="vacio">Sin pagos registrados.</p>
          } @else {
            <table class="tabla">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Comprobante</th>
                  <th>Estado</th>
                  <th>Medio de pago</th>
                  <th class="num">Valor</th>
                </tr>
              </thead>
              <tbody>
                @for (e of f.egresos; track e.id) {
                  <tr [class.anulado]="e.estado === 'anulado'">
                    <td>{{ fecha(e.fecha) }}</td>
                    <td>
                      {{ e.ref }}
                      @if (e.observacion) {
                        <span class="pista">{{ e.observacion }}</span>
                      }
                    </td>
                    <td>
                      <span class="chip" [attr.data-dian]="e.estado">{{
                        estadoEgreso[e.estado]
                      }}</span>
                    </td>
                    <td>{{ e.medios }}</td>
                    <td class="num">
                      {{ pesos(e.valor) }}
                      @if (e.totalEgreso !== e.valor) {
                        <span class="pista">de {{ pesos(e.totalEgreso) }}</span>
                      }
                    </td>
                  </tr>
                }
                @for (c of f.creditos; track c.id) {
                  <tr>
                    <td></td>
                    <td colspan="3">
                      {{ c.descripcion ?? 'Descuento aplicado' }}
                      @if (c.origen) {
                        (<a
                          [href]="'/v/facturas-proveedor/' + c.idOrigen"
                          target="_blank"
                          rel="noopener"
                          >{{ c.origen }}</a
                        >)
                      }
                    </td>
                    <td class="num">{{ pesos(c.valor) }}</td>
                  </tr>
                }
              </tbody>
            </table>
            @if (hayNoValidados(f)) {
              <p class="vacio">Solo los egresos validados cuentan como pagado.</p>
            }
          }

          @if (f.relacionadas.length > 0 || f.ordenes.length > 0) {
            <h3>Documentos relacionados</h3>
            <ul class="relacionadas">
              @for (o of f.ordenes; track o.id) {
                <li>
                  Orden de compra {{ o.ref }} del {{ fecha(o.fecha) }} por {{ pesos(o.total) }}
                </li>
              }
              @for (r of f.relacionadas; track r.id) {
                <li>
                  {{ tiposDolibarr[r.tipo] ?? 'Factura' }}
                  <a [href]="'/v/facturas-proveedor/' + r.id" target="_blank" rel="noopener">{{
                    r.ref
                  }}</a>
                  del {{ fecha(r.fecha) }} por {{ pesos(r.total) }}
                </li>
              }
            </ul>
          }

          <h3>Información</h3>
          <dl class="info">
            <dt>Creada por</dt>
            <dd>{{ f.usuario ?? '—' }} · {{ fecha(f.creada) }}</dd>
            @if (f.validada) {
              <dt>Validada</dt>
              <dd>{{ fecha(f.validada) }}{{ f.validadaPor ? ' por ' + f.validadaPor : '' }}</dd>
            }
            @if (f.cierre) {
              <dt>Cerrada</dt>
              <dd>{{ fecha(f.cierre) }}</dd>
            }
            @if (f.flete) {
              <dt>Flete</dt>
              <dd>{{ pesos(f.flete) }}</dd>
            }
            @if (f.ciiu) {
              <dt>CIIU aplicado</dt>
              <dd>{{ f.ciiu }}</dd>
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
        }
        @case ('movimientos') {
            <erp-movimientos-factura-proveedor [idFactura]="f.id" />
        }
        @case ('dian') {
            @if (f.soporte; as d) {
              <div class="dian" [attr.data-dian]="d.estado">
                <mat-icon>{{
                  d.estado === 'aceptado'
                    ? 'verified'
                    : d.estado === 'rechazado'
                      ? 'cancel'
                      : 'schedule'
                }}</mat-icon>
                <div>
                  <strong>Documento soporte {{ estadoDian[d.estado].toLowerCase() }}</strong>
                  @if (d.mensaje || d.descripcion) {
                    <span>{{ d.mensaje ?? d.descripcion }}</span>
                  }
                </div>
              </div>
              <dl class="info">
                <dt>CUDS</dt>
                <dd class="codigo">{{ d.cufe ?? '—' }}</dd>
                @if (d.archivo) {
                  <dt>Archivo</dt>
                  <dd>{{ d.archivo }}</dd>
                }
                <dt>Registrado</dt>
                <dd>{{ fecha(d.fecha) }}</dd>
              </dl>
            } @else if (f.tipo === 'soporte') {
              <p class="vacio">El documento soporte todavía no se ha enviado a la DIAN.</p>
            } @else {
              @if (f.radian; as r) {
                <div class="dian" data-dian="aceptado">
                  <mat-icon>verified</mat-icon>
                  <div>
                    <strong>La factura está en el listado de la DIAN (RADIAN)</strong>
                    <span
                      >{{ r.prefijo }}{{ r.folio }} de {{ r.emisor }} del {{ fecha(r.fecha) }} por
                      {{ pesos(r.total) }}</span
                    >
                  </div>
                </div>
                <dl class="info">
                  <dt>CUFE</dt>
                  <dd class="codigo">{{ r.cufe }}</dd>
                  <dt>Estado DIAN</dt>
                  <dd>{{ r.estadoDian }}</dd>
                  @if (r.revisado) {
                    <dt>Marcado</dt>
                    <dd>No se causa{{ r.motivoRevision ? ': ' + r.motivoRevision : '' }}</dd>
                  }
                </dl>
              } @else {
                <p class="vacio">
                  No se encontró en el listado de la DIAN (RADIAN) cargado, ni por CUFE ni por NIT y
                  número.
                </p>
              }
              @if (f.cufe && !f.radian) {
                <dl class="info">
                  <dt>CUFE registrado</dt>
                  <dd class="codigo">{{ f.cufe }}</dd>
                </dl>
              }
            }
        }
        @case ('documentos') {
            <erp-documentos-ficha [base]="'/api/web/compras/facturas/' + f.id" />
        }
        @case ('eventos') {
            <erp-eventos-ficha [base]="'/api/web/compras/facturas/' + f.id" />
        }
        }
      </mat-tab-nav-panel>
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
    .chip[data-dian='aceptado'],
    .chip[data-dian='validado'] {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .chip[data-estado='pendiente'],
    .chip[data-estado='parcial'],
    .chip[data-dian='pendiente'],
    .chip[data-dian='borrador'] {
      color: #7a4a00;
      background: color-mix(in srgb, #9a5b00 14%, transparent);
    }
    .chip[data-dian='rechazado'],
    .chip[data-dian='anulado'],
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
    .izquierda {
      display: flex;
      flex-direction: column;
      min-width: 0;
      padding: 0.6rem 1rem 0;
      background: var(--mat-sys-surface-container-low);
    }
    .proveedor {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 0.25rem 0.5rem;
      font: var(--mat-sys-title-medium);
    }
    .proveedor small {
      font: var(--mat-sys-body-small);
      color: var(--mat-sys-on-surface-variant);
    }
    .proveedor small strong {
      color: var(--mat-sys-on-surface);
    }
    .datos {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem 1.5rem;
      margin: 0.35rem 0 0;
    }
    .datos > div {
      display: flex;
      align-items: baseline;
      gap: 0.35rem;
    }
    .anulado td {
      color: var(--mat-sys-on-surface-variant);
      text-decoration: line-through;
    }
    .pista {
      display: block;
      font-size: 0.78rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .datos dt {
      font-size: 0.78rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .datos dd {
      margin: 0;
      font-weight: 500;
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
    .pestanas {
      margin-top: auto;
      padding-top: 0.25rem;
      --mat-tab-divider-height: 0;
      --mat-tab-container-height: 40px;
      background: transparent;
    }
    .pestanas .mat-mdc-tab-link {
      flex-grow: 0;
    }
    /* El contenido de la pestaña ocupa el resto del alto y se desplaza él solo. */
    .panel {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-height: 0;
      overflow: auto;
      padding: 0.75rem 0 1rem;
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
    .dian[data-dian='aceptado'] {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .dian[data-dian='rechazado'] {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .dian[data-dian='pendiente'] {
      color: #7a4a00;
      background: color-mix(in srgb, #9a5b00 14%, transparent);
    }
  `,
})
export class FichaFacturaProveedorComponente {
  private readonly api = inject(ComprasApi);
  protected readonly sesion = inject(SesionService);
  readonly id = input.required<number>();
  /** Título para el panel ("ref · proveedor"). */
  readonly cargada = output<string>();
  /** La cabecera cambió (para recargar el listado). */
  readonly cambiada = output<void>();
  /** El borrador se eliminó. */
  readonly eliminada = output<void>();
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  protected readonly ocupado = signal(false);
  /** Ref. del borrador recién eliminado (la ficha queda vacía). */
  protected readonly eliminadaRef = signal<string | null>(null);

  protected readonly tipos = TIPOS_FACTURA_PROVEEDOR;
  protected readonly tiposDolibarr = TIPOS_DOLIBARR;
  protected readonly estados = ESTADOS_FACTURA_PROVEEDOR;
  protected readonly estadoDian: Record<string, string> = {
    aceptado: 'Aceptado',
    rechazado: 'Rechazado',
    pendiente: 'Pendiente',
  };
  protected readonly estadoEgreso: Record<string, string> = {
    validado: 'Validado',
    borrador: 'Borrador',
    anulado: 'Anulado',
  };
  protected readonly pesos = formatoPesos;
  protected readonly f = signal<FichaFacturaProveedor | null>(null);
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly pestana = signal<PestanaFactura>('factura');

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => {
        this.pestana.set('factura');
        void this.cargar(id);
      });
    });
  }

  protected async editarCabecera(f: FichaFacturaProveedor): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    let edicion;
    try {
      edicion = await this.api.edicion(f.id);
    } catch (e) {
      this.error.set(mensajeDeError(e));
      return;
    } finally {
      this.ocupado.set(false);
    }
    const { valores, ...opciones } = edicion;
    const cambios = await firstValueFrom(
      this.dialogo
        .open<DialogoCabeceraFactura, DatosCabeceraFactura, Partial<CabeceraFacturaProveedor>>(
          DialogoCabeceraFactura,
          { data: { ref: f.ref, opciones, valores }, width: '46rem', maxWidth: '95vw' },
        )
        .afterClosed(),
    );
    if (!cambios || Object.keys(cambios).length === 0) return;
    this.ocupado.set(true);
    try {
      await this.api.editar(f.id, cambios);
      this.aviso.open('Cabecera guardada.', 'Cerrar', { duration: 5000 });
      this.cambiada.emit();
      await this.cargar(f.id);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async eliminar(f: FichaFacturaProveedor): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar la factura',
      mensaje: `¿Eliminar el borrador ${f.ref}${f.refProveedor ? ` (${f.refProveedor})` : ''} de ${f.tercero ?? 'este proveedor'}? No se puede deshacer.`,
      aceptar: 'Eliminar',
      peligro: true,
      icono: 'delete',
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await this.api.borrar(f.id);
      this.aviso.open(`${f.ref} eliminada.`, 'Cerrar', { duration: 5000 });
      this.f.set(null);
      this.eliminadaRef.set(f.ref);
      this.eliminada.emit();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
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

  /**
   * Impuestos especiales y retenciones con valor. Las retenciones ya están descontadas del total
   * (total_ttc de integros es neto de retenciones): se muestran restando.
   */
  protected extrasValor(
    f: FichaFacturaProveedor,
  ): Array<{ etiqueta: string; valor: string; resta: boolean }> {
    const i = f.impuestos;
    const r = f.retenciones;
    return (
      [
        ['Impuesto al consumo', i.impuestoConsumo, false],
        ['INC bolsas', i.incBolsas, false],
        ['ICUI', i.icui, false],
        ['IBUA', i.ibua, false],
        ['ICL', i.icl, false],
        ['ADV', i.adv, false],
        ['Otros impuestos', i.otros, false],
        ['Retefuente', r.retefuente, true],
        ['ReteIVA', r.reteiva, true],
        ['ReteICA', r.reteica, true],
      ] as const
    )
      .filter(([, v]) => v !== null)
      .map(([etiqueta, valor, resta]) => ({ etiqueta, valor: valor ?? '0', resta }));
  }

  protected hayNoValidados(f: FichaFacturaProveedor): boolean {
    return f.egresos.some((e) => e.estado !== 'validado');
  }

  protected pestanas(): Array<{ id: PestanaFactura; texto: string }> {
    return [
      { id: 'factura', texto: 'Factura' },
      { id: 'movimientos', texto: 'Movimientos contables' },
      { id: 'dian', texto: 'DIAN' },
      { id: 'documentos', texto: 'Documentos' },
      ...(this.sesion.tiene('agenda.myactions.read')
        ? [{ id: 'eventos' as const, texto: 'Eventos' }]
        : []),
    ];
  }

  /** Venció y aún debe algo. */
  protected vencida(f: FichaFacturaProveedor): boolean {
    if (!f.vencimiento || !(Number(f.pendiente) > 0)) return false;
    const h = new Date();
    const hoy = `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}-${String(h.getDate()).padStart(2, '0')}`;
    return f.vencimiento.slice(0, 10) < hoy;
  }

  /** Porcentaje pagado (0–100) para la barra de la cabecera. */
  protected avance(f: FichaFacturaProveedor): number {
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
