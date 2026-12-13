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
  viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import { confirmar } from '../../nucleo/confirmacion';
import { ResumenFicha } from '../../nucleo/resumen-ficha';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import {
  type DatosDialogoLineaOrden,
  DialogoLineaOrdenFabricacion,
} from './dialogo-linea-orden-fabricacion';
import {
  type AccionEstadoOrden,
  type FichaOrdenFabricacion as Ficha,
  type LineaOrden,
  type MovimientoOrden,
  type OpcionesOrdenFabricacion,
  OrdenesFabricacionApi,
} from './fabricacion-api';
import { FormularioOrdenFabricacion } from './formulario-orden-fabricacion';
import { PanelProduccionOrden } from './panel-produccion-orden';
import { textoProducto, textoTipo } from './textos-lista-materiales';
import {
  esCantidadCero,
  numeroLegible,
  textoAvance,
  textoEstadoOrden,
  textoOrigenLinea,
} from './textos-orden-fabricacion';

/** Confirmación y aviso de cada cambio de estado (mo_card.php). */
const ACCIONES: Record<
  AccionEstadoOrden,
  { boton: string; icono: string; mensaje: string; hecho: string }
> = {
  validar: {
    boton: 'Validar',
    icono: 'check_circle',
    mensaje:
      'La orden recibe su referencia definitiva y queda lista para consumir y producir. Para cambiarla después hay que volverla a borrador.',
    hecho: 'Orden validada',
  },
  borrador: {
    boton: 'Volver a borrador',
    icono: 'edit_note',
    mensaje:
      'La orden vuelve a borrador para modificarla. Conserva su referencia. No se puede si ya tiene consumos o producción.',
    hecho: 'La orden volvió a borrador',
  },
  cancelar: {
    boton: 'Cancelar orden',
    icono: 'block',
    mensaje:
      'La orden queda cancelada. Lo ya consumido o producido no se devuelve al stock (para eso use «Cancelar y devolver el stock»). Se puede reabrir.',
    hecho: 'Orden cancelada',
  },
  reabrir: {
    boton: 'Reabrir',
    icono: 'restart_alt',
    mensaje:
      'La orden vuelve a estar validada (o en curso, si ya tiene consumos o producción).',
    hecho: 'Orden reabierta',
  },
};

/**
 * Ficha de una orden de fabricación (reemplaza mrp/mo_card.php y la consulta de
 * mo_production.php): resumen, datos de la orden y pestañas A consumir, A producir y Movimientos,
 * con lo ya consumido y producido. Con mrp.write: crear (`id` = 'nuevo') desde una lista de
 * materiales, modificar la cabecera y las líneas en borrador, regenerar las líneas, validar,
 * volver a borrador, cancelar, reabrir y clonar; eliminar con mrp.delete o, en borrador, con
 * mrp.write. Fase 4b, con la orden validada o en curso: pestaña Consumir y producir (mueve stock),
 * agregar líneas, cerrar y cancelar devolviendo el stock con mrp.write; anular un consumo o una
 * producción (papelera en Movimientos) y eliminar líneas sin registros con mrp.delete.
 */
@Component({
  selector: 'erp-ficha-orden-fabricacion',
  imports: [
    NgTemplateOutlet,
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    MatTabsModule,
    MatTooltipModule,
    FormularioOrdenFabricacion,
    PanelProduccionOrden,
    ResumenFicha,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'ficha-fija' },
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert">
        <mat-icon>error</mat-icon> {{ e }}
        @if (!orden() && !esNuevo()) {
          <button mat-button (click)="cargar()">Reintentar</button>
        }
      </p>
    }
    @if (esNuevo()) {
      @if (opciones(); as o) {
        @if (o.listas.length === 0) {
          <p class="aviso">
            <mat-icon>info</mat-icon> No hay listas de materiales validadas: valide una lista para
            crear órdenes de fabricación.
          </p>
        }
        <erp-formulario-orden-fabricacion
          [opciones]="o"
          [listaInicial]="listaInicial()"
          (guardado)="creadaNueva($event)"
          (cancelado)="cancelado.emit()"
        />
      }
    } @else if (orden(); as o) {
      <erp-resumen-ficha
        [titulo]="o.etiqueta || o.ref"
        [detalle]="'Ref. ' + o.ref + ' · ' + tipo(o.tipo)"
        icono="factory"
        [inactivo]="o.estado === 9"
      >
        <span class="chip" [class.activo]="o.estado === 1 || o.estado === 2">{{
          estado(o.estado)
        }}</span>
        @if (!o.existeProducto && o.idProducto !== null) {
          <span class="chip peligro">Producto no encontrado</span>
        }
      </erp-resumen-ficha>

      @if (puedeEscribir() || puedeEliminar()) {
        <div class="acciones">
          @if (puedeEscribir()) {
            @if (o.estado === 0) {
              <button
                mat-stroked-button
                (click)="editando.set(true)"
                [disabled]="ocupado() || editando() || !opciones()"
              >
                <mat-icon>edit</mat-icon> Modificar
              </button>
              @if (o.idLista) {
                <button
                  mat-stroked-button
                  (click)="regenerar(o)"
                  [disabled]="ocupado() || o.tieneMovimientos"
                  matTooltip="Borra las líneas y las genera de nuevo desde la lista de materiales"
                >
                  <mat-icon>autorenew</mat-icon> Regenerar líneas
                </button>
              }
              <span
                [matTooltip]="
                  !opciones()?.numeracionDisponible
                    ? 'La numeración de órdenes configurada no es la estándar: valide en el ERP clásico.'
                    : o.aConsumir.length + o.aProducir.length === 0
                      ? 'Agregue al menos una línea antes de validar.'
                      : ''
                "
              >
                <button
                  mat-flat-button
                  (click)="cambiarEstado(o, 'validar')"
                  [disabled]="
                    ocupado() ||
                    !opciones()?.numeracionDisponible ||
                    o.aConsumir.length + o.aProducir.length === 0
                  "
                >
                  <mat-icon>check_circle</mat-icon> Validar
                </button>
              </span>
            }
            @if (o.estado === 1) {
              <span
                [matTooltip]="
                  o.tieneMovimientos ? 'La orden ya tiene consumos o producción.' : ''
                "
              >
                <button
                  mat-stroked-button
                  (click)="cambiarEstado(o, 'borrador')"
                  [disabled]="ocupado() || o.tieneMovimientos"
                >
                  <mat-icon>edit_note</mat-icon> Volver a borrador
                </button>
              </span>
            }
            @if (o.estado === 1 || o.estado === 2) {
              <span
                [matTooltip]="
                  produjo(o) ? '' : 'Registre primero la producción en Consumir y producir.'
                "
              >
                <button
                  mat-stroked-button
                  (click)="cerrar(o)"
                  [disabled]="ocupado() || !produjo(o)"
                >
                  <mat-icon>task_alt</mat-icon> Cerrar
                </button>
              </span>
              <button
                mat-stroked-button
                (click)="cambiarEstado(o, 'cancelar')"
                [disabled]="ocupado()"
              >
                <mat-icon>block</mat-icon> Cancelar orden
              </button>
              @if (o.tieneMovimientos) {
                <button
                  mat-stroked-button
                  class="peligro"
                  (click)="cancelarDevolviendo(o)"
                  [disabled]="ocupado()"
                  matTooltip="Cancela la orden y devuelve al stock lo consumido y saca lo producido"
                >
                  <mat-icon>undo</mat-icon> Cancelar y devolver el stock
                </button>
              }
            }
            @if (o.estado === 3 || o.estado === 9) {
              <button mat-stroked-button (click)="cambiarEstado(o, 'reabrir')" [disabled]="ocupado()">
                <mat-icon>restart_alt</mat-icon> Reabrir
              </button>
            }
            <button mat-stroked-button (click)="clonar(o)" [disabled]="ocupado()">
              <mat-icon>content_copy</mat-icon> Clonar
            </button>
          }
          @if (puedeEliminar()) {
            <span
              [matTooltip]="
                o.tieneMovimientos
                  ? 'Tiene consumos o producción que movieron el stock: cancélela en su lugar.'
                  : ''
              "
            >
              <button
                mat-stroked-button
                class="peligro"
                (click)="eliminar(o)"
                [disabled]="ocupado() || o.tieneMovimientos"
              >
                <mat-icon>delete</mat-icon> Eliminar
              </button>
            </span>
          }
        </div>
      }

      @if (editando() && opciones(); as op) {
        <section class="edicion">
          <h3>Modificar la orden</h3>
          <erp-formulario-orden-fabricacion
            [orden]="o"
            [opciones]="op"
            (guardado)="guardada($event)"
            (cancelado)="editando.set(false)"
          />
        </section>
      }

      <dl class="info">
        <dt>{{ o.tipo === 1 ? 'Producto a desmontar' : 'Producto a fabricar' }}</dt>
        <dd [class.huerfano]="!o.existeProducto && o.idProducto !== null">
          {{ producto(o) || '—' }}
        </dd>
        <dt>Cantidad</dt>
        <dd>{{ numero(o.cantidad) }}</dd>
        <dt>Lista de materiales</dt>
        <dd>
          {{ o.refLista ? o.refLista + (o.etiquetaLista ? ' · ' + o.etiquetaLista : '') : '—' }}
        </dd>
        <dt>Bodega</dt>
        <dd>{{ o.bodega ?? '—' }}</dd>
        @if (o.tercero) {
          <dt>Tercero</dt>
          <dd>{{ o.tercero }}</dd>
        }
        @if (o.proyecto) {
          <dt>Proyecto</dt>
          <dd>{{ o.proyecto }}</dd>
        }
        @if (o.refOrdenPadre) {
          <dt>Orden padre</dt>
          <dd>{{ o.refOrdenPadre }}</dd>
        }
        <dt>Inicio previsto</dt>
        <dd>{{ fecha(o.inicioPrevisto) }}</dd>
        <dt>Fin previsto</dt>
        <dd>{{ fecha(o.finPrevisto) }}</dd>
        @if (o.notaPublica) {
          <dt>Nota pública</dt>
          <dd class="nota">{{ o.notaPublica }}</dd>
        }
        @if (o.notaPrivada) {
          <dt>Nota privada</dt>
          <dd class="nota">{{ o.notaPrivada }}</dd>
        }
        <dt>Creada</dt>
        <dd>{{ fecha(o.creado) }}{{ o.creadoPor ? ' · ' + o.creadoPor : '' }}</dd>
        @if (o.validado) {
          <dt>Validada</dt>
          <dd>{{ fecha(o.validado) }}{{ o.validadoPor ? ' · ' + o.validadoPor : '' }}</dd>
        }
      </dl>

      <mat-tab-group
        mat-stretch-tabs="false"
        animationDuration="150ms"
        class="pestanas"
        [selectedIndex]="pestana()"
        (selectedIndexChange)="pestana.set($event)"
      >
        @if (enProduccion()) {
          <mat-tab label="Consumir y producir">
            <ng-template matTabContent>
              <erp-panel-produccion-orden
                [id]="o.id"
                [version]="o"
                (producido)="producida($event)"
              />
            </ng-template>
          </mat-tab>
        }
        <mat-tab [label]="'A consumir (' + o.aConsumir.length + ')'">
          <ng-container
            *ngTemplateOutlet="tabla; context: { $implicit: o.aConsumir, rol: 'toconsume' }"
          />
        </mat-tab>
        <mat-tab [label]="'A producir (' + o.aProducir.length + ')'">
          <ng-template matTabContent>
            <ng-container
              *ngTemplateOutlet="tabla; context: { $implicit: o.aProducir, rol: 'toproduce' }"
            />
          </ng-template>
        </mat-tab>
        <mat-tab [label]="'Movimientos (' + o.movimientos.length + ')'">
          <ng-template matTabContent>
            @if (o.movimientos.length === 0) {
              <p class="vacio">Sin consumos ni producción registrados.</p>
            } @else {
              <table class="lineas">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Tipo</th>
                    <th>Producto</th>
                    <th class="num">Cantidad</th>
                    <th>Bodega</th>
                    <th>Lote</th>
                    <th>Usuario</th>
                    @if (puedeAnular()) {
                      <th class="acciones-linea"></th>
                    }
                  </tr>
                </thead>
                <tbody>
                  @for (m of o.movimientos; track m.id) {
                    <tr>
                      <td>{{ fecha(m.fecha) }}</td>
                      <td>{{ m.rol === 'consumed' ? 'Consumo' : 'Producción' }}</td>
                      <td>{{ productoMov(m) }}</td>
                      <td class="num">{{ numero(m.cantidad) }}</td>
                      <td>{{ m.bodega ?? '—' }}</td>
                      <td>{{ m.lote ?? '—' }}</td>
                      <td>{{ m.usuario ?? '—' }}</td>
                      @if (puedeAnular()) {
                        <td class="acciones-linea">
                          <button
                            mat-icon-button
                            (click)="anular(o, m)"
                            [disabled]="ocupado()"
                            [attr.aria-label]="
                              (m.rol === 'consumed' ? 'Anular consumo de ' : 'Anular producción de ') +
                              productoMov(m)
                            "
                            [matTooltip]="
                              m.rol === 'consumed'
                                ? 'Anular el consumo (devuelve el stock)'
                                : 'Anular la producción (saca el stock)'
                            "
                          >
                            <mat-icon>delete</mat-icon>
                          </button>
                        </td>
                      }
                    </tr>
                  }
                </tbody>
              </table>
            }
          </ng-template>
        </mat-tab>
      </mat-tab-group>

      <ng-template #tabla let-lineas let-rol="rol">
        @if (editable() || (enProduccion() && opciones())) {
          <div class="agregar">
            <button mat-stroked-button (click)="linea(o, rol)" [disabled]="ocupado()">
              <mat-icon>add</mat-icon> Agregar línea
            </button>
          </div>
        }
        @if (lineas.length === 0) {
          <p class="vacio">Sin líneas.</p>
        } @else {
          <table class="lineas">
            <thead>
              <tr>
                <th>Producto</th>
                <th class="num">Cantidad</th>
                <th class="num">{{ rol === 'toproduce' ? 'Producido' : 'Consumido' }}</th>
                <th>Unidad</th>
                @if (rol === 'toproduce') {
                  <th>Bodega</th>
                }
                <th>Puesto</th>
                <th>Notas</th>
                @if (editable() || borraEnProduccion()) {
                  <th class="acciones-linea"></th>
                }
              </tr>
            </thead>
            <tbody>
              @for (l of lineas; track l.id) {
                <tr>
                  <td [class.huerfano]="!l.existeProducto">
                    {{ productoLinea(l) }}
                    <small>{{ origen(l.origen) }}</small>
                  </td>
                  <td class="num">{{ numero(l.cantidad) }}</td>
                  <td class="num" [matTooltip]="avance(l)">{{ numero(l.hecho) }}</td>
                  <td>{{ l.unidad ?? '—' }}</td>
                  @if (rol === 'toproduce') {
                    <td>{{ l.bodega ?? '—' }}</td>
                  }
                  <td>{{ l.puesto ?? '—' }}</td>
                  <td class="notas">
                    @if (l.cantidadCongelada) {
                      <span class="etiqueta">Cantidad fija</span>
                    }
                    @if (l.sinMovimientoStock) {
                      <span class="etiqueta">Sin stock</span>
                    }
                  </td>
                  @if (editable()) {
                    <td class="acciones-linea">
                      <button
                        mat-icon-button
                        (click)="linea(o, rol, l)"
                        [disabled]="ocupado()"
                        aria-label="Editar línea"
                        matTooltip="Editar"
                      >
                        <mat-icon>edit</mat-icon>
                      </button>
                      <button
                        mat-icon-button
                        (click)="eliminarLinea(o, l)"
                        [disabled]="ocupado() || l.hecho !== '0'"
                        aria-label="Eliminar línea"
                        matTooltip="Eliminar"
                      >
                        <mat-icon>delete</mat-icon>
                      </button>
                    </td>
                  } @else if (borraEnProduccion()) {
                    <td class="acciones-linea">
                      @if (esCantidadCero(l.hecho) && (rol === 'toconsume' || l.origen === 'libre')) {
                        <button
                          mat-icon-button
                          (click)="eliminarLinea(o, l)"
                          [disabled]="ocupado()"
                          aria-label="Eliminar línea"
                          matTooltip="Eliminar"
                        >
                          <mat-icon>delete</mat-icon>
                        </button>
                      }
                    </td>
                  }
                </tr>
              }
            </tbody>
          </table>
        }
      </ng-template>
    }
  `,
  styles: `
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .aviso {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      margin: 0 0 1rem;
      padding: 0.5rem 0.75rem;
      font-size: 0.875rem;
      color: var(--mat-sys-on-surface-variant);
      background: var(--mat-sys-surface-container);
    }
    .acciones {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-bottom: 1rem;
    }
    button.peligro {
      color: var(--mat-sys-error);
    }
    .edicion {
      margin-bottom: 1rem;
      padding: 0.75rem 1rem 0;
      border: 1px solid var(--mat-sys-outline-variant);
    }
    .edicion h3 {
      margin: 0 0 0.75rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .info {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.25rem 1rem;
      margin: 0 0 1rem;
      font-size: 0.875rem;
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
    .huerfano {
      color: var(--mat-sys-error);
      font-style: italic;
    }
    .pestanas ::ng-deep .mat-mdc-tab-body-content {
      padding-top: 1rem;
    }
    .agregar {
      display: flex;
      justify-content: flex-end;
      margin-bottom: 0.5rem;
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.875rem;
    }
    .lineas {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
    }
    .lineas th,
    .lineas td {
      padding: 0.35rem 0.6rem;
      border: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
      vertical-align: middle;
    }
    .lineas th {
      background: var(--mat-sys-surface-container-high);
    }
    .lineas small {
      display: block;
      color: var(--mat-sys-on-surface-variant);
    }
    .num {
      text-align: right !important;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .etiqueta {
      display: inline-block;
      margin: 0 0.25rem 0.1rem 0;
      padding: 0 0.4rem;
      font-size: 0.75rem;
      border: 1px solid var(--mat-sys-outline-variant);
    }
    .acciones-linea {
      width: 6rem;
      white-space: nowrap;
    }
  `,
})
export class FichaOrdenFabricacion {
  private readonly api = inject(OrdenesFabricacionApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);

  /** Número de la orden o 'nuevo'. */
  readonly id = input.required<number | 'nuevo'>();
  /** Lista con la que empieza una orden nueva. */
  readonly listaInicial = input<number | null>(null);
  readonly cargada = output<Ficha>();
  readonly cambiado = output<Ficha>();
  /** Se creó una orden (nueva o clonada). */
  readonly creado = output<Ficha>();
  readonly eliminado = output<number>();
  readonly cancelado = output();

  protected readonly orden = signal<Ficha | null>(null);
  protected readonly opciones = signal<OpcionesOrdenFabricacion | null>(null);
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly editando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly pestana = signal(0);
  private readonly formulario = viewChild(FormularioOrdenFabricacion);

  protected readonly esNuevo = computed(() => this.id() === 'nuevo');
  protected readonly puedeEscribir = computed(() => this.sesion.tiene('mrp.write'));
  /** Como mo_card.php: mrp.delete, o mrp.write con la orden en borrador. */
  protected readonly puedeEliminar = computed(
    () =>
      this.sesion.tiene('mrp.delete') || (this.puedeEscribir() && this.orden()?.estado === 0),
  );
  protected readonly editable = computed(
    () => this.puedeEscribir() && this.orden()?.estado === 0 && this.opciones() !== null,
  );

  /** Validada o en curso con mrp.write: se consume, produce y agregan líneas (fase 4b). */
  protected readonly enProduccion = computed(() => {
    const e = this.orden()?.estado;
    return this.puedeEscribir() && (e === 1 || e === 2);
  });
  /** Papelera de consumos y producción, y eliminar líneas desde la producción: mrp.delete. */
  protected readonly puedeAnular = computed(() => this.sesion.tiene('mrp.delete'));
  protected readonly borraEnProduccion = computed(() => {
    const e = this.orden()?.estado;
    return this.puedeAnular() && (e === 1 || e === 2);
  });
  protected readonly esCantidadCero = esCantidadCero;

  protected readonly estado = textoEstadoOrden;
  protected readonly tipo = textoTipo;
  protected readonly origen = textoOrigenLinea;
  protected readonly avance = textoAvance;
  protected readonly numero = numeroLegible;

  constructor() {
    effect(() => {
      this.id();
      untracked(() => void this.cargar());
    });
  }

  /** Hay cambios sin guardar en la cabecera. */
  sucio(): boolean {
    return this.formulario()?.sucio() ?? false;
  }

  async cargar(): Promise<void> {
    const id = this.id();
    this.cargando.set(true);
    this.error.set(null);
    this.editando.set(false);
    if (id === 'nuevo') this.orden.set(null);
    try {
      const [opciones, o] = await Promise.all([
        this.puedeEscribir() && !this.opciones() ? this.api.opciones() : Promise.resolve(null),
        id === 'nuevo' ? Promise.resolve(null) : this.api.orden(id),
      ]);
      if (id !== this.id()) return;
      if (opciones) this.opciones.set(opciones);
      this.orden.set(o);
      if (o) this.cargada.emit(o);
    } catch (e) {
      if (id === this.id()) this.error.set(mensajeDeError(e));
    } finally {
      if (id === this.id()) this.cargando.set(false);
    }
  }

  protected creadaNueva(o: Ficha): void {
    this.aviso.open(`Orden ${o.ref} creada en borrador.`, 'Cerrar', { duration: 4000 });
    this.creado.emit(o);
  }

  protected guardada(o: Ficha): void {
    this.editando.set(false);
    this.actualizada(o, 'Cambios guardados.');
  }

  protected async linea(
    o: Ficha,
    rol: 'toconsume' | 'toproduce',
    linea?: LineaOrden,
  ): Promise<void> {
    const opciones = this.opciones();
    if (!opciones) return;
    const datos: DatosDialogoLineaOrden = {
      orden: o,
      rol,
      opciones,
      linea,
      enProduccion: o.estado === 1 || o.estado === 2,
    };
    const ref = this.dialogo.open<DialogoLineaOrdenFabricacion, DatosDialogoLineaOrden, Ficha>(
      DialogoLineaOrdenFabricacion,
      { data: datos, autoFocus: 'first-tabbable', maxWidth: '36rem' },
    );
    const nueva = await firstValueFrom(ref.afterClosed());
    if (nueva) this.actualizada(nueva, linea ? 'Línea guardada.' : 'Línea agregada.');
  }

  protected async eliminarLinea(o: Ficha, l: LineaOrden): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar línea',
      mensaje: `Se quitará ${this.productoLinea(l)} de la orden ${o.ref}.`,
      aceptar: 'Eliminar',
      icono: 'delete',
      peligro: true,
    });
    if (!ok) return;
    await this.ejecutar(async () =>
      this.actualizada(
        o.estado === 0
          ? await this.api.eliminarLinea(o.id, l.id)
          : await this.api.eliminarLineaProduccion(o.id, l.id),
        'Línea eliminada.',
      ),
    );
  }

  /** Ya hay producción registrada (el clásico solo deja cerrar así). */
  protected produjo(o: Ficha): boolean {
    return o.movimientos.some((m) => m.rol === 'produced' && !esCantidadCero(m.cantidad));
  }

  /** El panel registró consumos o producción (ya avisó): solo se actualiza la ficha. */
  protected producida(o: Ficha): void {
    this.orden.set(o);
    this.cambiado.emit(o);
    this.cargada.emit(o);
  }

  protected async anular(o: Ficha, m: MovimientoOrden): Promise<void> {
    const consumo = m.rol === 'consumed';
    const ok = await confirmar(this.dialogo, {
      titulo: consumo ? 'Anular consumo' : 'Anular producción',
      mensaje: consumo
        ? `Se devolverán ${numeroLegible(m.cantidad)} de ${this.productoMov(m)} a la bodega ${m.bodega ?? ''} con un movimiento de entrada y se borrará el consumo.`
        : `Se sacarán ${numeroLegible(m.cantidad)} de ${this.productoMov(m)} de la bodega ${m.bodega ?? ''} con un movimiento de salida y se borrará la producción.`,
      aceptar: 'Anular',
      icono: 'delete',
      peligro: true,
    });
    if (!ok) return;
    await this.ejecutar(async () =>
      this.actualizada(
        await this.api.anular(o.id, m.id),
        consumo ? 'Consumo anulado: el stock volvió a la bodega.' : 'Producción anulada.',
      ),
    );
  }

  protected async cerrar(o: Ficha): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: `Cerrar ${o.ref}`,
      mensaje:
        'La orden queda producida aunque no se hayan alcanzado todas las cantidades. Se puede reabrir.',
      aceptar: 'Cerrar',
      icono: 'task_alt',
    });
    if (!ok) return;
    await this.ejecutar(async () =>
      this.actualizada(await this.api.cerrar(o.id), 'La orden quedó producida.'),
    );
  }

  protected async cancelarDevolviendo(o: Ficha): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: `Cancelar ${o.ref} y devolver el stock`,
      mensaje:
        'Cada consumo vuelve a su bodega (entrada) y cada producción sale de la suya (salida), sin cambiar el costo promedio. Se borran esos registros y la orden queda cancelada.',
      aceptar: 'Cancelar y devolver',
      icono: 'undo',
      peligro: true,
    });
    if (!ok) return;
    await this.ejecutar(async () =>
      this.actualizada(await this.api.cancelarDevolviendo(o.id), 'Orden cancelada; el stock se devolvió.'),
    );
  }

  protected async regenerar(o: Ficha): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: `Regenerar líneas de ${o.ref}`,
      mensaje:
        'Se borrarán todas las líneas (también las agregadas a mano) y se generarán de nuevo desde la lista de materiales con la cantidad de la orden.',
      aceptar: 'Regenerar',
      icono: 'autorenew',
    });
    if (!ok) return;
    await this.ejecutar(async () =>
      this.actualizada(await this.api.regenerar(o.id), 'Líneas generadas de nuevo.'),
    );
  }

  protected async cambiarEstado(o: Ficha, accion: AccionEstadoOrden): Promise<void> {
    const a = ACCIONES[accion];
    const ok = await confirmar(this.dialogo, {
      titulo: `${a.boton} ${o.ref}`,
      mensaje: a.mensaje,
      aceptar: a.boton,
      icono: a.icono,
      peligro: accion === 'cancelar',
    });
    if (!ok) return;
    await this.ejecutar(async () => {
      const nueva = await this.api.cambiarEstado(o.id, accion);
      this.editando.set(false);
      this.actualizada(nueva, accion === 'validar' ? `${a.hecho}: ${nueva.ref}.` : `${a.hecho}.`);
    });
  }

  protected async clonar(o: Ficha): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: `Clonar ${o.ref}`,
      mensaje:
        'Se creará una orden en borrador con los mismos datos y líneas a consumir y a producir (sin lo ya consumido ni producido), con la etiqueta "Copia de …".',
      aceptar: 'Clonar',
      icono: 'content_copy',
    });
    if (!ok) return;
    await this.ejecutar(async () => {
      const copia = await this.api.clonar(o.id);
      this.aviso.open(`Orden ${o.ref} clonada en ${copia.ref}.`, 'Cerrar', { duration: 4000 });
      this.creado.emit(copia);
    });
  }

  protected async eliminar(o: Ficha): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: `Eliminar ${o.ref}`,
      mensaje:
        'Se borrarán la orden, sus líneas y sus documentos. Esta acción no se puede deshacer.',
      aceptar: 'Eliminar',
      icono: 'delete',
      peligro: true,
    });
    if (!ok) return;
    await this.ejecutar(async () => {
      await this.api.eliminar(o.id);
      this.aviso.open(`Orden ${o.ref} eliminada.`, 'Cerrar', { duration: 4000 });
      this.eliminado.emit(o.id);
    });
  }

  private actualizada(o: Ficha, mensaje: string): void {
    this.orden.set(o);
    this.aviso.open(mensaje, 'Cerrar', { duration: 3000 });
    this.cambiado.emit(o);
    this.cargada.emit(o);
  }

  private async ejecutar(trabajo: () => Promise<void>): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await trabajo();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected producto(o: Ficha): string {
    return textoProducto(o.refProducto, o.nombreProducto, o.idProducto);
  }

  protected productoLinea(l: LineaOrden): string {
    return textoProducto(l.refProducto, l.nombreProducto, l.idProducto);
  }

  protected productoMov(m: MovimientoOrden): string {
    return textoProducto(m.refProducto, m.nombreProducto, m.idProducto);
  }

  protected fecha(t: string | null): string {
    if (!t) return '—';
    const f = new Date(t.replace(' ', 'T'));
    return Number.isNaN(f.getTime())
      ? t
      : f.toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' });
  }
}
