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
import { type MatTabChangeEvent, MatTabsModule } from '@angular/material/tabs';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';
import { FormularioPromocionComponente } from './formulario-promocion';
import {
  type AuditoriaPromocion,
  CLIENTES_PROMOCION,
  type CompraPromocion,
  detallesDeError,
  ESTADOS_PROMOCION,
  type FichaPromocion,
  PromocionesApi,
  PROVEEDORES_PROMOCION,
  TIPOS_DESCUENTO,
  TIPOS_PROMOCION,
} from './promociones-api';

/**
 * Ficha de una promoción (los pasos del asistente de integros en lectura y sus ventanas de
 * productos, clientes que compraron y auditoría) con lanzar, suspender y eliminar (etapa 2) y
 * editar los parámetros (etapa 3). Los pasos 2 a 5 siguen en Dolibarr.
 */
@Component({
  selector: 'erp-ficha-promocion',
  imports: [
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    MatTabsModule,
    FormularioPromocionComponente,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (p(); as p) {
      <div class="resumen">
        <strong>{{ p.codigo }} · {{ p.descripcion }}</strong>
        <span class="chips">
          <span class="chip" [attr.data-estado]="p.estado">{{ estados[p.estado] }}</span>
          <span class="chip">{{ tipos[p.tipo] ?? 'Tipo ' + p.tipo }}</span>
          <span class="chip">Prioridad {{ p.prioridad }}</span>
        </span>
      </div>
      @if (acciones(p); as a) {
        @if ((a.lanzar || a.suspender || a.eliminar || a.editar) && !editando()) {
          <div class="acciones">
            @if (a.editar) {
              <button mat-stroked-button (click)="editando.set(true)" [disabled]="ocupado()">
                <mat-icon>edit</mat-icon> Editar
              </button>
            }
            @if (a.lanzar) {
              <button mat-flat-button (click)="lanzar(p)" [disabled]="ocupado()">
                <mat-icon>rocket_launch</mat-icon> Lanzar
              </button>
            }
            @if (a.suspender) {
              <button mat-stroked-button (click)="suspender(p)" [disabled]="ocupado()">
                <mat-icon>pause_circle</mat-icon> Suspender
              </button>
            }
            @if (a.eliminar) {
              <button mat-button class="peligro" (click)="eliminar(p)" [disabled]="ocupado()">
                <mat-icon>delete</mat-icon> Eliminar
              </button>
            }
          </div>
        }
      }

      @if (editando()) {
        <erp-formulario-promocion
          [promocion]="p"
          (guardada)="editada()"
          (cancelar)="editando.set(false)"
        />
      } @else {
      <div class="cifras">
        <div>
          <span>Inicio</span><strong>{{ fecha(p.inicio) }}</strong>
        </div>
        <div>
          <span>Fin</span><strong>{{ fecha(p.fin) }}</strong>
        </div>
        <div>
          <span>Productos</span><strong>{{ p.productos + p.productosDescuento }}</strong>
        </div>
        <div>
          <span>Clientes que compraron</span><strong>{{ p.compradores }}</strong>
        </div>
      </div>

      <mat-tab-group
        mat-stretch-tabs="false"
        animationDuration="150ms"
        class="pestanas"
        (selectedTabChange)="pestana($event)"
      >
        <mat-tab label="Promoción">
          <h3>Descuento</h3>
          <dl class="info">
            @if (p.tipoDescuento) {
              <dt>Tipo de descuento</dt>
              <dd>{{ tiposDescuento[p.tipoDescuento] ?? p.tipoDescuento }}</dd>
            }
            @if (p.tipo === 1 || p.tipo === 2) {
              @if (p.tipoDescuento !== 4) {
                <dt>{{ p.tipoDescuento === 2 ? 'Unidades de regalo' : 'Descuento' }}</dt>
                <dd>{{ valorDescuento(p) }}</dd>
              }
            }
            @if (p.cantidadCompra) {
              <dt>Cantidad a comprar</dt>
              <dd>{{ p.cantidadCompra }}</dd>
            }
            @if (p.valorMinimoCompra && +p.valorMinimoCompra > 0) {
              <dt>Valor mínimo de compra</dt>
              <dd>{{ pesos(p.valorMinimoCompra) }}</dd>
            }
            @if (p.cantidadMinimaProductos) {
              <dt>Cantidad mínima de productos</dt>
              <dd>{{ p.cantidadMinimaProductos }}</dd>
            }
            @if (p.cantidadMaximaProductos) {
              <dt>Cantidad máxima de productos</dt>
              <dd>{{ p.cantidadMaximaProductos }}</dd>
            }
            <dt>Precios</dt>
            <dd>{{ precios(p) }}</dd>
            <dt>Opciones</dt>
            <dd>{{ opciones(p) }}</dd>
            @if (p.mensajeTirilla) {
              <dt>Mensaje en la tirilla</dt>
              <dd class="nota">{{ p.mensajeTirilla }}</dd>
            }
          </dl>

          <h3>A quién aplica</h3>
          <dl class="info">
            <dt>Clientes</dt>
            <dd>
              {{ clientes[p.clientes] ?? p.clientes }}
              @if (p.clientes === 2) {
                : {{ nombres(p.categoriasClientes) }}
              }
            </dd>
            <dt>Proveedores</dt>
            <dd>
              {{ proveedores[p.proveedores] ?? p.proveedores }}
              @if (p.proveedores === 2) {
                : {{ nombres(p.categoriasProveedores) }}
              }
            </dd>
            <dt>Almacenes</dt>
            <dd>
              @if (p.almacenes === 2) {
                {{ nombres(p.almacenesElegidos) }}
              } @else {
                Todos los almacenes
              }
            </dd>
          </dl>
          @if (p.clientes === 3) {
            <h4>Clientes elegidos ({{ p.clientesElegidos.length }})</h4>
            <ul class="lista">
              @for (c of p.clientesElegidos; track c.id) {
                <li>
                  <a [href]="'/v/terceros/' + c.id" target="_blank" rel="noopener">{{
                    c.nombre
                  }}</a>
                  {{ c.documento ? '· ' + c.documento : '' }}
                </li>
              } @empty {
                <li class="vacio">Ninguno: la promoción no se puede lanzar así.</li>
              }
            </ul>
          }
          @if (p.proveedores === 3) {
            <h4>Proveedores elegidos ({{ p.proveedoresElegidos.length }})</h4>
            <ul class="lista">
              @for (c of p.proveedoresElegidos; track c.id) {
                <li>
                  <a [href]="'/v/terceros/' + c.id" target="_blank" rel="noopener">{{
                    c.nombre
                  }}</a>
                  {{ c.documento ? '· ' + c.documento : '' }}
                </li>
              } @empty {
                <li class="vacio">Ninguno: la promoción no se puede lanzar así.</li>
              }
            </ul>
          }
        </mat-tab>

        <mat-tab [label]="'Productos (' + (p.productos + p.productosDescuento) + ')'">
          <p class="ayuda">
            Ventas en la vigencia de la promoción (facturas validadas o pagadas creadas entre el
            inicio y el fin; las notas crédito restan). Utilidad con el último costo de compra.
          </p>
          @if (p.lineas.length > 0 || p.lineasDescuento.length === 0) {
            <h3>{{ p.tipo === 4 ? 'Productos que se compran (paso 4)' : 'Productos' }}</h3>
            <div class="desliza">
              <table class="tabla">
                <thead>
                  <tr>
                    <th>Producto</th>
                    <th class="num">Precio</th>
                    @if (p.tipo === 3) {
                      <th class="num">Compra</th>
                      <th>Regalo</th>
                    }
                    @if (p.tipoDescuento === 4) {
                      <th class="num">Descuento</th>
                    }
                    <th class="num">Costo</th>
                    <th class="num">Unidades</th>
                    <th class="num">Vendido</th>
                    <th class="num">Facturas</th>
                    <th class="num">Utilidad</th>
                  </tr>
                </thead>
                <tbody>
                  @for (l of p.lineas; track l.idProducto) {
                    <tr>
                      <td>
                        <a [href]="'/v/productos/' + l.idProducto" target="_blank" rel="noopener"
                          ><strong>{{ l.ref }}</strong></a
                        >
                        {{ l.nombre }}
                      </td>
                      <td class="num">{{ pesos(l.precio) }}</td>
                      @if (p.tipo === 3) {
                        <td class="num">{{ l.cantidadCompra ?? '—' }}</td>
                        <td>
                          @for (r of l.regalos; track r.idProducto) {
                            <div>
                              {{ r.cantidad }} × {{ r.nombre }}
                              <span class="tenue">({{ numero(r.regaladas) }} regaladas)</span>
                            </div>
                          } @empty {
                            <span class="negativo">Sin regalo</span>
                          }
                        </td>
                      }
                      @if (p.tipoDescuento === 4) {
                        <td class="num">{{ l.descuento ? pesos(l.descuento) : '—' }}</td>
                      }
                      <td class="num">{{ pesos(l.costo) }}</td>
                      <td class="num">{{ numero(l.ventas.unidades) }}</td>
                      <td class="num">{{ pesos(l.ventas.totalSinImpuestos) }}</td>
                      <td class="num">{{ l.ventas.facturas }}</td>
                      <td class="num" [class.negativo]="+l.ventas.utilidad < 0">
                        {{ pesos(l.ventas.utilidad) }}
                      </td>
                    </tr>
                  } @empty {
                    <tr>
                      <td colspan="9" class="vacio">Sin productos.</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
          @if (p.lineasDescuento.length > 0) {
            <h3>Productos con descuento (paso 5)</h3>
            <div class="desliza">
              <table class="tabla">
                <thead>
                  <tr>
                    <th>Producto</th>
                    <th class="num">Precio</th>
                    <th class="num">Descuento</th>
                    <th class="num">Cant. mín.</th>
                    <th class="num">Cant. máx.</th>
                    <th>Pack</th>
                    <th class="num">Costo</th>
                    <th class="num">Unidades</th>
                    <th class="num">Vendido</th>
                    <th class="num">Utilidad</th>
                  </tr>
                </thead>
                <tbody>
                  @for (l of p.lineasDescuento; track l.idProducto) {
                    <tr>
                      <td>
                        <a [href]="'/v/productos/' + l.idProducto" target="_blank" rel="noopener"
                          ><strong>{{ l.ref }}</strong></a
                        >
                        {{ l.nombre }}
                      </td>
                      <td class="num">{{ pesos(l.precio) }}</td>
                      <td class="num" [class.negativo]="!l.descuento">
                        {{
                          l.descuento
                            ? l.tipoDescuento === 2
                              ? pesos(l.descuento)
                              : numero(l.descuento) + ' %'
                            : 'Sin descuento'
                        }}
                      </td>
                      <td class="num">{{ l.cantidadMinima ? numero(l.cantidadMinima) : '—' }}</td>
                      <td class="num">{{ l.cantidadMaxima ? numero(l.cantidadMaxima) : '—' }}</td>
                      <td>{{ l.aplicaPack ? 'Sí' : 'No' }}</td>
                      <td class="num">{{ pesos(l.costo) }}</td>
                      <td class="num">{{ numero(l.ventas.unidades) }}</td>
                      <td class="num">{{ pesos(l.ventas.totalSinImpuestos) }}</td>
                      <td class="num" [class.negativo]="+l.ventas.utilidad < 0">
                        {{ pesos(l.ventas.utilidad) }}
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </mat-tab>

        <mat-tab [label]="'Compras (' + p.compradores + ' clientes)'">
          @if (compras(); as c) {
            @if (!c.completo) {
              <p class="ayuda">Se muestran las 1.000 compras más recientes.</p>
            }
            <div class="desliza">
              <table class="tabla">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Factura</th>
                    <th>Cliente</th>
                    <th>Producto</th>
                    <th class="num">Cant.</th>
                    <th class="num">Sin impuestos</th>
                    <th class="num">Total</th>
                  </tr>
                </thead>
                <tbody>
                  @for (x of c.compras; track $index) {
                    <tr>
                      <td>{{ fecha(x.fecha) }}</td>
                      <td>
                        <a [href]="'/v/facturas/' + x.idFactura" target="_blank" rel="noopener">{{
                          x.factura
                        }}</a>
                      </td>
                      <td>
                        <a [href]="'/v/terceros/' + x.idTercero" target="_blank" rel="noopener">{{
                          x.tercero
                        }}</a>
                        {{ x.documento ? '· ' + x.documento : '' }}
                      </td>
                      <td>
                        <strong>{{ x.ref }}</strong> {{ x.producto }}
                      </td>
                      <td class="num">{{ numero(x.cantidad) }}</td>
                      <td class="num">{{ pesos(x.totalSinImpuestos) }}</td>
                      <td class="num">{{ pesos(x.total) }}</td>
                    </tr>
                  } @empty {
                    <tr>
                      <td colspan="7" class="vacio">
                        Nadie ha comprado estos productos en la vigencia.
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          } @else {
            <mat-progress-bar mode="indeterminate" />
          }
        </mat-tab>

        <mat-tab label="Auditoría">
          @if (auditoria(); as a) {
            <h3>Promoción</h3>
            <div class="desliza">
              <table class="tabla">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Usuario</th>
                    <th>Acción</th>
                    <th>Campo</th>
                    <th>Antes</th>
                    <th>Después</th>
                  </tr>
                </thead>
                <tbody>
                  @for (x of a.promocion; track $index) {
                    <tr>
                      <td>{{ x.fecha }}</td>
                      <td>{{ x.usuario }}</td>
                      <td>{{ x.accion }}</td>
                      <td>{{ x.campo }}</td>
                      <td>{{ x.antes }}</td>
                      <td>{{ x.despues }}</td>
                    </tr>
                  } @empty {
                    <tr>
                      <td colspan="6" class="vacio">Sin cambios registrados.</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <h3>Clientes, proveedores, categorías y almacenes</h3>
            <div class="desliza">
              <table class="tabla">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Usuario</th>
                    <th>Tipo</th>
                    <th>Nombre</th>
                    <th>Acción</th>
                    <th>Detalle</th>
                  </tr>
                </thead>
                <tbody>
                  @for (x of a.terceros; track x.id) {
                    <tr>
                      <td>{{ x.fecha }}</td>
                      <td>{{ x.usuario }}</td>
                      <td>{{ x.tipo }}</td>
                      <td>{{ x.nombre }} {{ x.documento ? '· ' + x.documento : '' }}</td>
                      <td>{{ x.accion }}</td>
                      <td>{{ x.detalle }}</td>
                    </tr>
                  } @empty {
                    <tr>
                      <td colspan="6" class="vacio">Sin cambios registrados.</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <h3>Productos</h3>
            <div class="desliza">
              <table class="tabla">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Usuario</th>
                    <th>Producto</th>
                    <th>Acción</th>
                    <th>Campo</th>
                    <th>Antes</th>
                    <th>Después</th>
                  </tr>
                </thead>
                <tbody>
                  @for (x of a.productos; track x.id) {
                    <tr>
                      <td>{{ x.fecha }}</td>
                      <td>{{ x.usuario }}</td>
                      <td>
                        <strong>{{ x.ref }}</strong> {{ x.producto }}
                      </td>
                      <td>{{ x.accion }}</td>
                      <td>{{ x.campo }}</td>
                      <td>{{ x.antes }}</td>
                      <td>{{ x.despues }}</td>
                    </tr>
                  } @empty {
                    <tr>
                      <td colspan="7" class="vacio">Sin cambios registrados.</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          } @else {
            <mat-progress-bar mode="indeterminate" />
          }
        </mat-tab>
      </mat-tab-group>
      }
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
    .resumen {
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
      margin-bottom: 0.75rem;
    }
    .acciones {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin: 0.25rem 0 1rem;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 0.4rem;
    }
    .chip {
      padding: 0.1rem 0.55rem;
      font-size: 0.78rem;
      font-weight: 600;
      color: var(--mat-sys-on-surface-variant);
      background: var(--mat-sys-surface-container-high);
    }
    .chip[data-estado='activa'] {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .chip[data-estado='suspendida'] {
      color: #7a4a00;
      background: color-mix(in srgb, #9a5b00 14%, transparent);
    }
    .chip[data-estado='expirada'] {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .cifras {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem 1.75rem;
      padding: 0.6rem 1rem;
      margin-bottom: 0.5rem;
      background: var(--mat-sys-surface-container-low);
    }
    .cifras > div {
      display: flex;
      flex-direction: column;
    }
    .cifras span {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .cifras strong {
      font: var(--mat-sys-title-medium);
      font-variant-numeric: tabular-nums;
    }
    .pestanas ::ng-deep .mat-mdc-tab-body-content {
      padding-top: 1rem;
      overflow: visible;
    }
    h3 {
      margin: 1.25rem 0 0.5rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    h3:first-child {
      margin-top: 0;
    }
    h4 {
      margin: 1rem 0 0.3rem;
      font-size: 0.9rem;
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
    .lista {
      margin: 0;
      padding-left: 1.2rem;
      font-size: 0.9rem;
    }
    .ayuda {
      margin: 0 0 0.5rem;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .desliza {
      overflow-x: auto;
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
      vertical-align: top;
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
    .vacio,
    .tenue {
      color: var(--mat-sys-on-surface-variant);
    }
    .negativo {
      color: var(--mat-sys-error);
    }
  `,
})
export class FichaPromocionComponente {
  private readonly api = inject(PromocionesApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  readonly id = input.required<number>();
  /** Título para el panel ("código · descripción"). */
  readonly cargada = output<string>();
  /** Se lanzó o suspendió (para refrescar el listado). */
  readonly cambiada = output<number>();
  readonly eliminada = output<number>();
  protected readonly ocupado = signal(false);
  protected readonly editando = signal(false);

  protected readonly tipos = TIPOS_PROMOCION;
  protected readonly tiposDescuento = TIPOS_DESCUENTO;
  protected readonly clientes = CLIENTES_PROMOCION;
  protected readonly proveedores = PROVEEDORES_PROMOCION;
  protected readonly estados = ESTADOS_PROMOCION;
  protected readonly pesos = formatoPesos;

  protected readonly p = signal<FichaPromocion | null>(null);
  protected readonly compras = signal<{ compras: CompraPromocion[]; completo: boolean } | null>(
    null,
  );
  protected readonly auditoria = signal<AuditoriaPromocion | null>(null);
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.cargar(id));
    });
  }

  /** Parámetros guardados: se vuelve a la ficha con los datos nuevos y se avisa al listado. */
  protected editada(): void {
    this.editando.set(false);
    void this.cargar(this.id());
    this.cambiada.emit(this.id());
  }

  private async cargar(id: number): Promise<void> {
    this.editando.set(false);
    this.cargando.set(true);
    this.error.set(null);
    this.compras.set(null);
    this.auditoria.set(null);
    try {
      const p = await this.api.ficha(id);
      this.p.set(p);
      this.cargada.emit(`${p.codigo ?? ''} · ${p.descripcion ?? ''}`);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  /**
   * Botones según el estado y los permisos, como la grilla de integros: en edición o suspendida se
   * lanza (y se elimina si nadie ha comprado); activa se suspende; vencida, nada.
   */
  protected acciones(p: FichaPromocion) {
    const estado = this.sesion.tiene('integros.estadoPromociones.write');
    const inactiva = p.estado === 'edicion' || p.estado === 'suspendida';
    return {
      lanzar: estado && inactiva,
      suspender: estado && p.estado === 'activa',
      eliminar: this.sesion.tiene('integros.promociones.delete') && inactiva && p.compradores === 0,
      // integros no edita una activa (hay que suspenderla primero).
      editar: this.sesion.tiene('integros.promociones.write') && p.estado !== 'activa',
    };
  }

  protected async lanzar(p: FichaPromocion): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: `Lanzar ${p.codigo ?? ''}`,
      mensaje:
        'La promoción quedará activa y los POS la aplicarán de inmediato. Antes se revisa que esté completa y que sus productos no estén en otra promoción activa con fechas que se crucen.',
      aceptar: 'Lanzar',
      icono: 'rocket_launch',
    });
    if (ok)
      await this.cambiar(
        p,
        () => this.api.lanzar(p.id),
        'Promoción lanzada.',
        'No se puede lanzar',
      );
  }

  protected async suspender(p: FichaPromocion): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: `Suspender ${p.codigo ?? ''}`,
      mensaje: 'Los POS dejarán de aplicarla de inmediato. Puede volver a lanzarla después.',
      aceptar: 'Suspender',
      icono: 'pause_circle',
      peligro: true,
    });
    if (ok)
      await this.cambiar(
        p,
        () => this.api.suspender(p.id),
        'Promoción suspendida.',
        'No se puede suspender',
      );
  }

  protected async eliminar(p: FichaPromocion): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: `Eliminar ${p.codigo ?? ''}`,
      mensaje:
        'Se borrarán la promoción, sus productos, regalos, clientes, proveedores y almacenes. El historial de cambios de productos y terceros se conserva. No se puede deshacer.',
      aceptar: 'Eliminar',
      icono: 'delete',
      peligro: true,
    });
    if (!ok) return;
    this.ocupado.set(true);
    try {
      await this.api.eliminar(p.id);
      this.aviso.open('Promoción eliminada.', 'Cerrar', { duration: 3000 });
      this.eliminada.emit(p.id);
    } catch (e) {
      await this.mostrarError('No se puede eliminar', e);
    } finally {
      this.ocupado.set(false);
    }
  }

  private async cambiar(
    p: FichaPromocion,
    accion: () => Promise<void>,
    exito: string,
    tituloError: string,
  ): Promise<void> {
    this.ocupado.set(true);
    try {
      await accion();
      this.aviso.open(exito, 'Cerrar', { duration: 3000 });
      await this.cargar(p.id);
      this.cambiada.emit(p.id);
    } catch (e) {
      await this.mostrarError(tituloError, e);
    } finally {
      this.ocupado.set(false);
    }
  }

  /** El motivo de la API y, si vienen, los productos afectados. */
  private async mostrarError(titulo: string, e: unknown): Promise<void> {
    await confirmar(this.dialogo, {
      titulo,
      mensaje: mensajeDeError(e),
      detalles: detallesDeError(e),
      icono: 'error',
      aceptar: 'Entendido',
      cancelar: null,
    });
  }

  /** Compras y auditoría se piden al abrir su pestaña. */
  protected async pestana(e: MatTabChangeEvent): Promise<void> {
    const id = this.id();
    try {
      if (e.index === 2 && !this.compras()) this.compras.set(await this.api.compras(id));
      if (e.index === 3 && !this.auditoria()) this.auditoria.set(await this.api.auditoria(id));
    } catch (err) {
      this.error.set(mensajeDeError(err));
    }
  }

  protected valorDescuento(p: FichaPromocion): string {
    if (!p.descuento) return '—';
    if (p.tipoDescuento === 2) return this.numero(p.descuento);
    if (p.tipoDescuento === 3) {
      return `${this.pesos(p.descuento)} ${p.descuentoConIva ? 'con IVA' : 'sin IVA'}`;
    }
    return `${this.numero(p.descuento)} % ${p.descuentoConIva ? 'sobre el precio con IVA' : 'sobre el precio sin IVA'}`;
  }

  protected precios(p: FichaPromocion): string {
    if (p.todosLosPrecios || p.nivelesPrecio.length === 0) return 'Todos los niveles de precio';
    return p.nivelesPrecio.map((x) => `Precio ${x}`).join(', ');
  }

  protected opciones(p: FichaPromocion): string {
    const o = [
      p.soloPromocion ? 'Solo promoción' : null,
      p.validarCosto ? 'Valida que no se venda por debajo del costo' : null,
      p.descuentoNoSumaMinimo ? 'Los productos con descuento no suman al mínimo' : null,
    ].filter((x): x is string => x !== null);
    return o.length > 0 ? o.join(' · ') : 'Ninguna';
  }

  protected nombres(l: Array<{ nombre: string | null }>): string {
    return l.length === 0 ? 'ninguna elegida' : l.map((x) => x.nombre ?? '—').join(', ');
  }

  protected numero(t: string): string {
    const n = Number(t);
    return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 4 }) : t;
  }

  protected fecha(t: string | null): string {
    if (!t) return '—';
    const [d, h] = t.split(' ');
    const [a, m, dia] = (d ?? '').split('-');
    return `${dia}/${m}/${a}${h ? ` ${h.slice(0, 5)}` : ''}`;
  }
}
