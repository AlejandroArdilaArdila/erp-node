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
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { confirmar } from '../../nucleo/confirmacion';
import { ResumenFicha } from '../../nucleo/resumen-ficha';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { type DatosDialogoLinea, DialogoLineaListaMateriales } from './dialogo-linea-lista-materiales';
import {
  type AccionEstadoLista,
  FabricacionApi,
  type FichaListaMateriales as Ficha,
  type LineaListaMateriales,
  type OpcionesListaMateriales,
} from './fabricacion-api';
import { FormularioListaMateriales } from './formulario-lista-materiales';
import { LineasListaMateriales } from './lineas-lista-materiales';
import {
  textoAviso,
  textoCalculo,
  textoDuracion,
  textoEstado,
  textoOrigen,
  textoProducto,
  textoTipo,
} from './textos-lista-materiales';

/** Confirmación y aviso de cada cambio de estado (bom_card.php). */
const ACCIONES: Record<
  AccionEstadoLista,
  { boton: string; icono: string; mensaje: string; hecho: string }
> = {
  validar: {
    boton: 'Validar',
    icono: 'check_circle',
    mensaje:
      'La lista recibe su referencia definitiva y queda disponible para las órdenes de fabricación. Para cambiarla después hay que volverla a borrador.',
    hecho: 'Lista validada',
  },
  borrador: {
    boton: 'Volver a borrador',
    icono: 'edit_note',
    mensaje: 'La lista vuelve a borrador para modificarla. Conserva su referencia.',
    hecho: 'La lista volvió a borrador',
  },
  desactivar: {
    boton: 'Desactivar',
    icono: 'block',
    mensaje:
      'La lista queda cancelada: no se ofrece para nuevas órdenes de fabricación. Se puede reabrir.',
    hecho: 'Lista desactivada',
  },
  reabrir: {
    boton: 'Reabrir',
    icono: 'restart_alt',
    mensaje: 'La lista vuelve a estar validada.',
    hecho: 'Lista reabierta',
  },
};

/**
 * Ficha de una lista de materiales (reemplaza bom/bom_card.php y su versión de integros): resumen,
 * datos de la lista y pestañas Productos, Servicios y Costo. El costo es el del ERP clásico
 * (Bom::calculateCosts), calculado en el servidor. Con bom.write: crear (`id` = 'nuevo'), modificar
 * la cabecera y las líneas en borrador, validar, volver a borrador, desactivar, reabrir y clonar;
 * eliminar con bom.delete o, en borrador, con bom.write.
 */
@Component({
  selector: 'erp-ficha-lista-materiales',
  imports: [
    LineasListaMateriales,
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    MatTabsModule,
    MatTooltipModule,
    FormularioListaMateriales,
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
        @if (!lista() && !esNuevo()) {
          <button mat-button (click)="cargar()">Reintentar</button>
        }
      </p>
    }
    @if (esNuevo()) {
      @if (opciones(); as o) {
        <erp-formulario-lista-materiales
          [opciones]="o"
          (guardado)="creadaNueva($event)"
          (cancelado)="cancelado.emit()"
        />
      }
    } @else if (lista(); as l) {
      <erp-resumen-ficha
        [titulo]="l.etiqueta || l.ref"
        [detalle]="'Ref. ' + l.ref + ' · ' + tipo(l.tipo)"
        icono="account_tree"
        [inactivo]="l.estado === 9"
      >
        <span class="chip" [class.activo]="l.estado === 1">{{ estado(l.estado) }}</span>
        @if (!l.existeProducto && l.idProducto !== null) {
          <span class="chip peligro">Producto no encontrado</span>
        }
      </erp-resumen-ficha>

      @if (puedeEscribir() || puedeEliminar() || puedeCrearOrden()) {
        <div class="acciones">
          @if (puedeEscribir()) {
            @if (l.estado === 0) {
              <button
                mat-stroked-button
                (click)="editando.set(true)"
                [disabled]="ocupado() || editando() || !opciones()"
              >
                <mat-icon>edit</mat-icon> Modificar
              </button>
              <span
                [matTooltip]="
                  !opciones()?.numeracionDisponible
                    ? 'La numeración de listas configurada no es la estándar: valide en el ERP clásico.'
                    : l.productos.length + l.servicios.length === 0
                      ? 'Agregue al menos una línea antes de validar.'
                      : ''
                "
              >
                <button
                  mat-flat-button
                  (click)="cambiarEstado(l, 'validar')"
                  [disabled]="
                    ocupado() ||
                    !opciones()?.numeracionDisponible ||
                    l.productos.length + l.servicios.length === 0
                  "
                >
                  <mat-icon>check_circle</mat-icon> Validar
                </button>
              </span>
            } @else if (l.estado === 1) {
              <button mat-stroked-button (click)="cambiarEstado(l, 'borrador')" [disabled]="ocupado()">
                <mat-icon>edit_note</mat-icon> Volver a borrador
              </button>
              <button
                mat-stroked-button
                (click)="cambiarEstado(l, 'desactivar')"
                [disabled]="ocupado()"
              >
                <mat-icon>block</mat-icon> Desactivar
              </button>
            } @else if (l.estado === 9) {
              <button mat-stroked-button (click)="cambiarEstado(l, 'reabrir')" [disabled]="ocupado()">
                <mat-icon>restart_alt</mat-icon> Reabrir
              </button>
            }
            <button mat-stroked-button (click)="clonar(l)" [disabled]="ocupado()">
              <mat-icon>content_copy</mat-icon> Clonar
            </button>
          }
          @if (puedeCrearOrden() && l.estado === 1) {
            <button mat-stroked-button (click)="crearOrden(l)" [disabled]="ocupado()">
              <mat-icon>factory</mat-icon> Crear orden de fabricación
            </button>
          }
          @if (puedeEliminar()) {
            <button mat-stroked-button class="peligro" (click)="eliminar(l)" [disabled]="ocupado()">
              <mat-icon>delete</mat-icon> Eliminar
            </button>
          }
        </div>
      }

      @if (editando() && opciones(); as o) {
        <section class="edicion">
          <h3>Modificar la lista</h3>
          <erp-formulario-lista-materiales
            [lista]="l"
            [opciones]="o"
            (guardado)="guardada($event)"
            (cancelado)="editando.set(false)"
          />
        </section>
      }

      <mat-tab-group
        mat-stretch-tabs="false"
        animationDuration="150ms"
        class="pestanas"
        [selectedIndex]="pestana()"
        (selectedIndexChange)="pestana.set($event)"
      >
        <mat-tab [label]="'Productos (' + l.productos.length + ')'">
          <dl class="info">
            <dt>Producto a fabricar</dt>
            <dd [class.huerfano]="!l.existeProducto && l.idProducto !== null">
              {{ producto(l) || '—' }}
            </dd>
            <dt>Cantidad a fabricar</dt>
            <dd>{{ numero(l.cantidad) }}</dd>
            @if (l.eficiencia !== null) {
              <dt>Eficiencia</dt>
              <dd>{{ numero(l.eficiencia) }}</dd>
            }
            <dt>Bodega</dt>
            <dd>{{ l.bodega ?? '—' }}</dd>
            @if (l.duracion !== null) {
              <dt>Duración estimada</dt>
              <dd>{{ duracion(l.duracion) }}</dd>
            }
            @if (l.descripcion) {
              <dt>Descripción</dt>
              <dd class="descripcion">{{ l.descripcion }}</dd>
            }
            <dt>Creada</dt>
            <dd>{{ fecha(l.creado) }}{{ l.creadoPor ? ' · ' + l.creadoPor : '' }}</dd>
            @if (l.validado) {
              <dt>Validada</dt>
              <dd>{{ fecha(l.validado) }}{{ l.validadoPor ? ' · ' + l.validadoPor : '' }}</dd>
            }
          </dl>
          @if (editable()) {
            <div class="agregar">
              <button mat-stroked-button (click)="linea(l, false)" [disabled]="ocupado()">
                <mat-icon>add</mat-icon> Agregar producto
              </button>
            </div>
            <erp-lineas-lista-materiales
              [lineas]="l.productos"
              [editable]="true"
              (editar)="linea(l, false, $event)"
              (eliminar)="eliminarLinea(l, $event)"
            />
          } @else {
            <erp-lineas-lista-materiales [lineas]="l.productos" />
          }
        </mat-tab>
        <mat-tab [label]="'Servicios (' + l.servicios.length + ')'">
          <ng-template matTabContent>
            @if (editable()) {
              <div class="agregar">
                <button mat-stroked-button (click)="linea(l, true)" [disabled]="ocupado()">
                  <mat-icon>add</mat-icon> Agregar servicio
                </button>
              </div>
              <erp-lineas-lista-materiales
                [lineas]="l.servicios"
                [servicios]="true"
                [editable]="true"
                (editar)="linea(l, true, $event)"
                (eliminar)="eliminarLinea(l, $event)"
              />
            } @else {
              <erp-lineas-lista-materiales [lineas]="l.servicios" [servicios]="true" />
            }
          </ng-template>
        </mat-tab>
        <mat-tab label="Costo">
          <ng-template matTabContent>
            <div class="costo">
              <div class="cifra">
                <span>Costo total</span>
                <strong>{{ dinero(l.costo.total, l.costo.decimalesTotal) }}</strong>
              </div>
              <div class="cifra">
                <span>Costo por unidad fabricada</span>
                <strong>{{ dinero(l.costo.unitario, l.costo.decimalesUnitario) }}</strong>
              </div>
            </div>
            <p class="ayuda">
              Como en el ERP clásico: cada producto a su precio de costo (o precio medio ponderado;
              si es 0, el menor precio de proveedor) por la cantidad y dividido por la eficiencia;
              una lista hija, a su costo por unidad. Cada servicio por sus horas
              @if (l.costo.puestosActivos) {
                por la tarifa del puesto de trabajo o,
              }
              sin puesto, proporcional a la duración del servicio. Total con
              {{ l.costo.decimalesTotal }} decimales; costo por unidad con
              {{ l.costo.decimalesUnitario }}.
            </p>
            @if (conAvisos().length > 0) {
              <ul class="avisos">
                @for (a of conAvisos(); track a.id) {
                  <li>
                    <mat-icon>warning</mat-icon>
                    <span
                      ><strong>{{ producto(a) }}:</strong>
                      @for (t of a.avisos; track t) {
                        {{ textoAviso(t) }}
                      }
                    </span>
                  </li>
                }
              </ul>
            }
            <table class="desglose">
              <thead>
                <tr>
                  <th>Línea</th>
                  <th>Costo unitario</th>
                  <th>Cálculo</th>
                  <th class="num">Costo</th>
                </tr>
              </thead>
              <tbody>
                @for (x of todas(); track x.id) {
                  <tr>
                    <td [class.huerfano]="!x.existeProducto">{{ producto(x) }}</td>
                    <td>
                      {{ dinero(x.costoUnitario, 2) }}
                      <small>{{ origen(x.origenCosto) }}</small>
                    </td>
                    <td>
                      {{ calculo(x) }}
                      @if (x.costoSublista !== null) {
                        <small>Lista hija: {{ dinero(x.costoSublista, 2) }} por unidad</small>
                      }
                    </td>
                    <td class="num">{{ dinero(x.costoTotal, 2) }}</td>
                  </tr>
                }
              </tbody>
              <tfoot>
                <tr>
                  <td colspan="3">Total</td>
                  <td class="num">{{ dinero(l.costo.total, l.costo.decimalesTotal) }}</td>
                </tr>
              </tfoot>
            </table>
          </ng-template>
        </mat-tab>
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
    .agregar {
      display: flex;
      justify-content: flex-end;
      margin-bottom: 0.5rem;
    }
    .descripcion {
      white-space: pre-line;
    }
    .pestanas {
      margin-top: -0.5rem;
    }
    .pestanas ::ng-deep .mat-mdc-tab-body-content {
      padding-top: 1rem;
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
    .huerfano {
      color: var(--mat-sys-error);
      font-style: italic;
    }
    .costo {
      display: flex;
      flex-wrap: wrap;
      gap: 1rem;
      margin-bottom: 0.75rem;
    }
    .cifra {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
      padding: 0.75rem 1rem;
      min-width: 14rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container);
    }
    .cifra span {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.875rem;
    }
    .cifra strong {
      font-size: 1.4rem;
      font-variant-numeric: tabular-nums;
    }
    .ayuda {
      margin: 0 0 0.75rem;
      font-size: 0.875rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .avisos {
      list-style: none;
      margin: 0 0 0.75rem;
      padding: 0.6rem 0.9rem;
      color: #7a4a00;
      background: color-mix(in srgb, #9a5b00 12%, transparent);
    }
    .avisos li {
      display: flex;
      gap: 0.5rem;
      align-items: flex-start;
      font-size: 0.875rem;
    }
    .avisos mat-icon {
      font-size: 1.1rem;
      width: 1.1rem;
      height: 1.1rem;
    }
    .desglose {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
    }
    .desglose th,
    .desglose td {
      padding: 0.4rem 0.6rem;
      border: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
      vertical-align: top;
    }
    .desglose th {
      background: var(--mat-sys-surface-container-high);
    }
    .desglose small {
      display: block;
      color: var(--mat-sys-on-surface-variant);
    }
    .desglose tfoot td {
      font-weight: 600;
      background: var(--mat-sys-surface-container-high);
    }
    .num {
      text-align: right !important;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
  `,
})
export class FichaListaMateriales {
  private readonly api = inject(FabricacionApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  private readonly router = inject(Router);

  /** Número de la lista o 'nuevo'. */
  readonly id = input.required<number | 'nuevo'>();
  /** La ficha se cargó o cambió (para el título del panel). */
  readonly cargada = output<Ficha>();
  /** Se guardó un cambio (para refrescar el listado). */
  readonly cambiado = output<Ficha>();
  /** Se creó una lista (nueva o clonada). */
  readonly creado = output<Ficha>();
  readonly eliminado = output<number>();
  /** Se canceló la creación. */
  readonly cancelado = output();

  protected readonly lista = signal<Ficha | null>(null);
  protected readonly opciones = signal<OpcionesListaMateriales | null>(null);
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly editando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly pestana = signal(0);
  private readonly formulario = viewChild(FormularioListaMateriales);

  protected readonly esNuevo = computed(() => this.id() === 'nuevo');
  protected readonly puedeEscribir = computed(() => this.sesion.tiene('bom.write'));
  /** Como bom_card.php: bom.delete, o bom.write con la lista en borrador. */
  protected readonly puedeEliminar = computed(
    () =>
      this.sesion.tiene('bom.delete') ||
      (this.puedeEscribir() && this.lista()?.estado === 0),
  );
  /** Órdenes de fabricación desde una lista validada (botón de bom_card.php). */
  protected readonly puedeCrearOrden = computed(() => this.sesion.tiene('mrp.write'));
  /** Líneas editables: borrador y permiso de escribir. */
  protected readonly editable = computed(
    () => this.puedeEscribir() && this.lista()?.estado === 0 && this.opciones() !== null,
  );
  protected readonly todas = computed(() => {
    const l = this.lista();
    return l ? [...l.productos, ...l.servicios].sort((a, b) => a.posicion - b.posicion) : [];
  });
  protected readonly conAvisos = computed(() => this.todas().filter((x) => x.avisos.length > 0));

  protected readonly estado = textoEstado;
  protected readonly tipo = textoTipo;
  protected readonly textoAviso = textoAviso;
  protected readonly origen = textoOrigen;
  protected readonly calculo = textoCalculo;
  protected readonly duracion = textoDuracion;

  constructor() {
    effect(() => {
      this.id();
      untracked(() => void this.cargar());
    });
  }

  /** Hay cambios sin guardar en la cabecera (para preguntar antes de cerrar el panel). */
  sucio(): boolean {
    return this.formulario()?.sucio() ?? false;
  }

  async cargar(): Promise<void> {
    const id = this.id();
    this.cargando.set(true);
    this.error.set(null);
    this.editando.set(false);
    if (id === 'nuevo') this.lista.set(null);
    try {
      const [opciones, l] = await Promise.all([
        this.puedeEscribir() && !this.opciones() ? this.api.opciones() : Promise.resolve(null),
        id === 'nuevo' ? Promise.resolve(null) : this.api.lista(id),
      ]);
      if (id !== this.id()) return;
      if (opciones) this.opciones.set(opciones);
      this.lista.set(l);
      if (l) this.cargada.emit(l);
    } catch (e) {
      if (id === this.id()) this.error.set(mensajeDeError(e));
    } finally {
      if (id === this.id()) this.cargando.set(false);
    }
  }

  protected creadaNueva(l: Ficha): void {
    this.aviso.open(`Lista ${l.ref} creada. Agregue sus productos y servicios.`, 'Cerrar', {
      duration: 4000,
    });
    this.creado.emit(l);
  }

  protected guardada(l: Ficha): void {
    this.editando.set(false);
    this.actualizada(l, 'Cambios guardados.');
  }

  protected async linea(
    l: Ficha,
    servicio: boolean,
    linea?: LineaListaMateriales,
  ): Promise<void> {
    const opciones = this.opciones();
    if (!opciones) return;
    const datos: DatosDialogoLinea = { lista: l, servicio, opciones, linea };
    const ref = this.dialogo.open<DialogoLineaListaMateriales, DatosDialogoLinea, Ficha>(
      DialogoLineaListaMateriales,
      { data: datos, autoFocus: 'first-tabbable', maxWidth: '40rem' },
    );
    const nueva = await firstValueFrom(ref.afterClosed());
    if (nueva) this.actualizada(nueva, linea ? 'Línea guardada.' : 'Línea agregada.');
  }

  protected async eliminarLinea(l: Ficha, linea: LineaListaMateriales): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar línea',
      mensaje: `Se quitará ${this.producto(linea)} de la lista ${l.ref}.`,
      aceptar: 'Eliminar',
      icono: 'delete',
      peligro: true,
    });
    if (!ok) return;
    await this.ejecutar(async () =>
      this.actualizada(await this.api.eliminarLinea(l.id, linea.id), 'Línea eliminada.'),
    );
  }

  protected async cambiarEstado(l: Ficha, accion: AccionEstadoLista): Promise<void> {
    const a = ACCIONES[accion];
    const ok = await confirmar(this.dialogo, {
      titulo: `${a.boton} ${l.ref}`,
      mensaje: a.mensaje,
      aceptar: a.boton,
      icono: a.icono,
    });
    if (!ok) return;
    await this.ejecutar(async () => {
      const nueva = await this.api.cambiarEstado(l.id, accion);
      this.editando.set(false);
      this.actualizada(nueva, accion === 'validar' ? `${a.hecho}: ${nueva.ref}.` : `${a.hecho}.`);
    });
  }

  protected async clonar(l: Ficha): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: `Clonar ${l.ref}`,
      mensaje:
        'Se creará una lista en borrador con los mismos datos y líneas, con la etiqueta "Copia de …".',
      aceptar: 'Clonar',
      icono: 'content_copy',
    });
    if (!ok) return;
    await this.ejecutar(async () => {
      const copia = await this.api.clonar(l.id);
      this.aviso.open(`Lista ${l.ref} clonada en ${copia.ref}.`, 'Cerrar', { duration: 4000 });
      this.creado.emit(copia);
    });
  }

  protected async eliminar(l: Ficha): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: `Eliminar ${l.ref}`,
      mensaje:
        'Se borrarán la lista, sus líneas y sus documentos. No se puede si otra lista la usa como lista hija o si tiene órdenes de fabricación. Esta acción no se puede deshacer.',
      aceptar: 'Eliminar',
      icono: 'delete',
      peligro: true,
    });
    if (!ok) return;
    await this.ejecutar(async () => {
      await this.api.eliminar(l.id);
      this.aviso.open(`Lista ${l.ref} eliminada.`, 'Cerrar', { duration: 4000 });
      this.eliminado.emit(l.id);
    });
  }

  /** Abre Órdenes de fabricación con una orden nueva de esta lista. */
  protected crearOrden(l: Ficha): void {
    void this.router.navigate(['/m/ordenes-fabricacion'], {
      queryParams: { ficha: 'nuevo', lista: l.id },
    });
  }

  private actualizada(l: Ficha, mensaje: string): void {
    this.lista.set(l);
    this.aviso.open(mensaje, 'Cerrar', { duration: 3000 });
    this.cambiado.emit(l);
    this.cargada.emit(l);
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

  protected producto(x: Ficha | LineaListaMateriales): string {
    return textoProducto(x.refProducto, x.nombreProducto, x.idProducto);
  }

  protected numero(t: string): string {
    const n = Number(t);
    return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 8 }) : t;
  }

  protected dinero(t: string, decimales: number): string {
    const n = Number(t);
    return Number.isFinite(n)
      ? n.toLocaleString('es-CO', {
          minimumFractionDigits: Math.min(decimales, 2),
          maximumFractionDigits: decimales,
        })
      : t;
  }

  protected fecha(t: string | null): string {
    if (!t) return '—';
    const f = new Date(t.replace(' ', 'T'));
    return Number.isNaN(f.getTime())
      ? t
      : f.toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' });
  }
}
