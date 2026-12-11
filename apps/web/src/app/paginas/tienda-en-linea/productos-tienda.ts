import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  type OnInit,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { aFecha, CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import {
  ESTADOS_PRODUCTO_TIENDA,
  type EstadoTienda,
  ORDENABLES_PRODUCTO_TIENDA,
  type ProductoTiendaFila,
  type ResumenEnvioTienda,
  TiendaApi,
} from './tienda-api';

type FechaCampo =
  | 'fechaDatos'
  | 'fechaPrecio'
  | 'fechaImagen'
  | 'fechaStock'
  | 'fechaEnvio'
  | 'fechaError';
type Fila = Omit<ProductoTiendaFila, FechaCampo> & { [K in FechaCampo]: Date | null } & {
  estado: string;
};

/** El estado principal de la fila (el filtro del servidor usa las condiciones del ERP actual). */
function estadoDe(f: ProductoTiendaFila): string {
  if (f.excluido) return 'excluidos';
  if (f.tipoError) return 'errores';
  if (f.ultimaAccion === 'omitido') return 'omitidos';
  if (f.datos || f.precio || f.imagen || f.stock) return 'pendientes';
  return f.idTienda === null ? 'sinvincular' : 'aldia';
}
const aFila = (f: ProductoTiendaFila): Fila => ({
  ...f,
  estado: estadoDe(f),
  fechaDatos: aFecha(f.fechaDatos),
  fechaPrecio: aFecha(f.fechaPrecio),
  fechaImagen: aFecha(f.fechaImagen),
  fechaStock: aFecha(f.fechaStock),
  fechaEnvio: aFecha(f.fechaEnvio),
  fechaError: aFecha(f.fechaError),
});

/**
 * Tienda en línea · Productos a sincronizar (reemplaza custom/integrosecommerce/productos.php salvo
 * el envío inmediato): resumen de la cola, grilla del servidor con el estado de cada parte (datos,
 * precio, imagen, stock), marcar como pendientes, encolar todos y excluir / incluir de la
 * sincronización automática. El envío lo hace la tarea programada del ERP actual.
 */
@Component({
  selector: 'erp-productos-tienda',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    DatePipe,
    DecimalPipe,
    FiltroColumnaComponente,
    GridModule,
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>storefront</mat-icon> Productos a sincronizar</h1>
      @if (estado(); as e) {
        <span class="sincronizacion" [attr.data-estado]="e.sincronizacion">{{
          e.sincronizacion === 'activa'
            ? 'Sincronización activa'
            : e.sincronizacion === 'pausa'
              ? 'En pausa'
              : 'Sincronización deshabilitada'
        }}</span>
        <div class="tarjetas" aria-label="Cola de la tienda">
          <div class="tarjeta"><span>Con E-Commerce</span><strong>{{ e.publicados | number }}</strong></div>
          <div class="tarjeta"><span>En la tienda</span><strong>{{ e.enTienda | number }}</strong></div>
          <div class="tarjeta" [matTooltip]="detallePendientes()">
            <span>Pendientes</span><strong>{{ e.pendientes | number }}</strong>
          </div>
          <div class="tarjeta" [class.alerta]="e.errores > 0">
            <span>Con error de datos</span><strong>{{ e.errores | number }}</strong>
          </div>
          <div class="tarjeta"><span>Esperando reintento</span><strong>{{ e.red | number }}</strong></div>
          <div class="tarjeta"><span>Excluidos</span><strong>{{ e.excluidos | number }}</strong></div>
        </div>
      }
      @if (puedeSincronizar()) {
        <button
          mat-stroked-button
          erpAtajo="O"
          [disabled]="ocupado()"
          (click)="encolarTodos()"
          matTooltip="Marca como pendientes todos los productos con E-Commerce (datos, precio, imágenes y stock): primera sincronización o reenvío completo"
        >
          <mat-icon>playlist_add</mat-icon> Encolar todos
        </button>
        <button
          mat-flat-button
          erpAtajo="A"
          [disabled]="ocupado()"
          (click)="enviarPendientes()"
          matTooltip="Envía ya a la tienda todo lo pendiente (máximo unos 100 segundos; lo que falte sigue en la cola)"
        >
          <mat-icon>cloud_upload</mat-icon> Enviar pendientes ahora
        </button>
      }
    </header>
    <p class="nota">
      <mat-icon>info</mat-icon>
      Los pendientes se envían a la tienda automáticamente cada pocos minutos;
      «Enviar pendientes ahora» los envía de inmediato.
      @if (estado()?.ultimaEjecucion; as u) {
        Última ejecución: {{ aFecha(u.fecha) | date: 'dd/MM/yyyy hh:mm a' }}, {{ u.total }} productos
        (creados {{ u.creados }}, actualizados {{ u.actualizados }}, retirados {{ u.retirados }},
        errores {{ u.errores }}).
      }
    </p>
    @if (resumen(); as r) {
      <div class="resumen" role="status" [class.con-error]="r.error || r.errores > 0">
        <mat-icon>{{ r.error ? 'cloud_off' : r.errores > 0 ? 'warning' : 'cloud_done' }}</mat-icon>
        <div>
          @if (r.error) {
            <strong>{{ r.error }}</strong>
          } @else {
            <strong>
              {{ r.total }} productos: creados {{ r.creados }}, actualizados {{ r.actualizados }},
              retirados {{ r.retirados }}, omitidos {{ r.omitidos }}, errores {{ r.errores }}.
            </strong>
          }
          @if (r.detalle.length > 0) {
            <ul>
              @for (d of r.detalle.slice(0, 20); track $index) {
                <li>{{ d }}</li>
              }
              @if (r.detalle.length > 20) {
                <li>… y {{ r.detalle.length - 20 }} más.</li>
              }
            </ul>
          }
        </div>
        <button mat-icon-button erpAtajo="X" matTooltip="Cerrar el resultado" (click)="resumen.set(null)">
          <mat-icon>close</mat-icon>
        </button>
      </div>
    }
    @if (c.error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <!-- La grilla se crea con el estado ya leído: la columna Stock depende de los campos que se
         envían y Syncfusion desalinea encabezado y celdas si [visible] cambia después. -->
    @if (estado()) {
    <div class="contenedor-grilla" [class.cargando]="c.cargando()">
      <ejs-grid
        #grilla
        erpVistaGrilla="tienda-productos"
        #vista="vistaGrilla"
        [dataSource]="c.datos()"
        locale="es"
        height="100%"
        [allowPaging]="true"
        [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 200, 500] }"
        [allowSorting]="true"
        [allowMultiSorting]="false"
        [allowFiltering]="true"
        [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
        [allowResizing]="true"
        [allowReordering]="true"
        [showColumnChooser]="true"
        [selectionSettings]="{ type: 'Multiple', checkboxOnly: true, persistSelection: true }"
        gridLines="Both"
        [enableHover]="true"
        (dataStateChange)="c.cargar($event)"
        [urlFila]="urlFila"
        (rowSelected)="contarSeleccion()"
        (rowDeselected)="contarSeleccion()"
        (dataBound)="contarSeleccion()"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="c.filtros.filtros().size"
            [exportable]="false"
            (recargar)="recargar()"
            (quitarFiltros)="c.filtros.limpiar()"
          >
            @if (puedeSincronizar()) {
              <span class="seleccion">{{ seleccionados() }} seleccionados</span>
              <button
                mat-button
                erpAtajo="P"
                [disabled]="seleccionados() === 0 || ocupado()"
                (click)="marcarPendientes()"
                matTooltip="Datos, precio, imágenes y stock quedan pendientes de enviar"
              >
                <mat-icon>sync</mat-icon> Marcar pendientes
              </button>
              <button
                mat-button
                erpAtajo="N"
                [disabled]="seleccionados() === 0 || ocupado()"
                (click)="enviar(false)"
                matTooltip="Envía ya los productos elegidos (máximo 200)"
              >
                <mat-icon>send</mat-icon> Enviar ahora
              </button>
              <button
                mat-button
                erpAtajo="M"
                [disabled]="seleccionados() === 0 || ocupado()"
                (click)="enviar(true)"
                matTooltip="Envía ya los productos elegidos con todas sus imágenes, aunque no hayan cambiado"
              >
                <mat-icon>photo_library</mat-icon> Reenviar imágenes
              </button>
              <button
                mat-button
                erpAtajo="E"
                [disabled]="seleccionados() === 0 || ocupado()"
                (click)="excluir(true)"
                matTooltip="La tarea programada no los enviará"
              >
                <mat-icon>block</mat-icon> Excluir
              </button>
              <button
                mat-button
                erpAtajo="I"
                [disabled]="seleccionados() === 0 || ocupado()"
                (click)="excluir(false)"
              >
                <mat-icon>check_circle</mat-icon> Incluir de nuevo
              </button>
            }
          </erp-barra-grilla>
        </ng-template>
        <e-columns>
          <e-column type="checkbox" width="50" [visible]="puedeSincronizar()" />
          <e-column field="id" [isPrimaryKey]="true" headerText="Id" width="90" textAlign="Right" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="id" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="ref" headerText="Referencia" width="150">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ref" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="nombre" headerText="Nombre" width="280">
            <ng-template #template let-fila>
              {{ fila.nombre }}
              @if (!fila.ecommerce) {
                <span class="marca">sin E-Commerce</span>
              }
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="estado" headerText="Estado" width="140" textAlign="Center" [allowSorting]="false">
            <ng-template #template let-fila>
              <span class="estado" [attr.data-estado]="fila.estado">{{ nombreEstado(fila.estado) }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="estado" tipo="lista" [filtros]="c.filtros" [opciones]="opcionesEstado" />
            </ng-template>
          </e-column>
          <e-column field="datos" headerText="Datos" width="150" textAlign="Center">
            <ng-template #template let-fila>
              @if (fila.enCola) {
                <span class="parte" [class.pendiente]="fila.datos">{{ fila.datos ? 'Pendiente' : 'Enviado' }}</span>
                @if (fila.fechaDatos; as f) {
                  <small>{{ f | date: 'dd/MM/yy hh:mm a' }}</small>
                }
              } @else {
                <span class="vacio">—</span>
              }
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="datos" tipo="lista" [filtros]="c.filtros" [opciones]="opcionesParte" />
            </ng-template>
          </e-column>
          <e-column field="precio" headerText="Precio" width="150" textAlign="Center">
            <ng-template #template let-fila>
              @if (fila.enCola) {
                <span class="parte" [class.pendiente]="fila.precio">{{ fila.precio ? 'Pendiente' : 'Enviado' }}</span>
                @if (fila.fechaPrecio; as f) {
                  <small>{{ f | date: 'dd/MM/yy hh:mm a' }}</small>
                }
              } @else {
                <span class="vacio">—</span>
              }
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="precio" tipo="lista" [filtros]="c.filtros" [opciones]="opcionesParte" />
            </ng-template>
          </e-column>
          <e-column field="imagen" headerText="Imagen" width="150" textAlign="Center">
            <ng-template #template let-fila>
              @if (fila.enCola) {
                <span class="parte" [class.pendiente]="fila.imagen">{{ fila.imagen ? 'Pendiente' : 'Enviado' }}</span>
                @if (fila.fechaImagen; as f) {
                  <small>{{ f | date: 'dd/MM/yy hh:mm a' }}</small>
                }
              } @else {
                <span class="vacio">—</span>
              }
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="imagen" tipo="lista" [filtros]="c.filtros" [opciones]="opcionesParte" />
            </ng-template>
          </e-column>
          <e-column field="stock" headerText="Stock" width="150" textAlign="Center" [visible]="conStock()">
            <ng-template #template let-fila>
              @if (fila.enCola) {
                <span class="parte" [class.pendiente]="fila.stock">{{ fila.stock ? 'Pendiente' : 'Enviado' }}</span>
                @if (fila.fechaStock; as f) {
                  <small>{{ f | date: 'dd/MM/yy hh:mm a' }}</small>
                }
              } @else {
                <span class="vacio">—</span>
              }
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="stock" tipo="lista" [filtros]="c.filtros" [opciones]="opcionesParte" />
            </ng-template>
          </e-column>
          <e-column field="idTienda" headerText="En la tienda" width="210" textAlign="Center">
            <ng-template #template let-fila>
              @if (fila.idTienda !== null) {
                <span class="estado" data-estado="aldia">{{ fila.ultimaAccion ?? 'vinculado' }}</span>
                <small
                  >id {{ fila.idTienda }} · {{ fila.fechaEnvio | date: 'dd/MM/yy hh:mm a' }}
                  @if (estado()?.sitio; as s) {
                    <a
                      class="enlace"
                      [href]="s + '/buscar?q=' + encodeURIComponent(fila.nombre ?? '')"
                      target="_blank"
                      rel="noopener"
                      (click)="$event.stopPropagation()"
                      matTooltip="Buscar en la tienda"
                      ><mat-icon>open_in_new</mat-icon></a
                    >
                  }
                </small>
              } @else {
                <span class="vacio">Sin vincular</span>
              }
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="idTienda" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="error" headerText="Error de sincronización" width="320" [allowSorting]="false">
            <ng-template #template let-fila>
              @if (fila.tipoError) {
                <span class="error-fila" [class.red]="fila.tipoError === 'red'">{{ fila.error }}</span>
                <small
                  >{{
                    fila.tipoError === 'red' ? 'Se reintenta solo' : 'Se reintenta al corregir el producto'
                  }}
                  · {{ fila.fechaError | date: 'dd/MM/yy hh:mm a' }}</small
                >
              } @else if (fila.ultimaAccion === 'omitido' && fila.error) {
                <small>{{ fila.error }}</small>
              }
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="error" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="intentos" headerText="Intentos" width="100" textAlign="Right" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="intentos" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="excluido" headerText="Excluido" width="110" textAlign="Center">
            <ng-template #template let-fila>{{ fila.excluido ? 'Sí' : 'No' }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="excluido" tipo="lista" [filtros]="c.filtros" [opciones]="siNo" />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
      min-height: 26rem;
    }
    .cabecera {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.75rem;
    }
    h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.5rem;
    }
    h1 mat-icon {
      color: var(--mat-sys-primary);
    }
    .sincronizacion {
      padding: 0.15rem 0.6rem;
      font-size: 0.8rem;
      background: var(--mat-sys-surface-variant);
      color: var(--mat-sys-on-surface-variant);
    }
    .sincronizacion[data-estado='activa'] {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .sincronizacion[data-estado='pausa'] {
      color: #7a4a00;
      background: color-mix(in srgb, #9a5b00 14%, transparent);
    }
    .tarjetas {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-left: auto;
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      padding: 0.35rem 0.75rem;
      min-width: 6rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
    }
    .tarjeta.alerta {
      border-color: var(--mat-sys-error);
    }
    .tarjeta span {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .tarjeta strong {
      font-size: 1.05rem;
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .nota {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .nota mat-icon {
      font-size: 1.1rem;
      width: 1.1rem;
      height: 1.1rem;
      flex: none;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .contenedor-grilla {
      flex: 1;
      min-height: 0;
      transition: opacity 0.15s;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
    .resumen {
      display: flex;
      gap: 8px;
      align-items: flex-start;
      padding: 8px 12px;
      margin: 0 0 8px;
      border-left: 4px solid var(--mat-sys-primary);
      background: var(--mat-sys-surface-container);
    }
    .resumen.con-error {
      border-left-color: var(--mat-sys-error);
    }
    .resumen > div {
      flex: 1;
    }
    .resumen ul {
      margin: 4px 0 0;
      padding-left: 18px;
      max-height: 140px;
      overflow: auto;
      font-size: 0.85rem;
    }
    .seleccion {
      margin-right: 0.5rem;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .estado,
    .parte,
    .marca {
      padding: 0.1rem 0.5rem;
      font-size: 0.8rem;
      white-space: nowrap;
      background: var(--mat-sys-surface-variant);
      color: var(--mat-sys-on-surface-variant);
    }
    .marca {
      margin-left: 0.25rem;
      font-size: 0.7rem;
    }
    .estado[data-estado='aldia'],
    .parte:not(.pendiente) {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .estado[data-estado='pendientes'],
    .parte.pendiente {
      color: #7a4a00;
      background: color-mix(in srgb, #9a5b00 14%, transparent);
    }
    .estado[data-estado='errores'] {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    small {
      display: block;
      font-size: 0.72rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
    .error-fila {
      display: block;
      white-space: normal;
      color: var(--mat-sys-error);
      font-size: 0.8rem;
    }
    .error-fila.red {
      color: #7a4a00;
    }
    .enlace mat-icon {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
      vertical-align: middle;
    }
  `,
})
export class ProductosTienda implements OnInit {
  private readonly api = inject(TiendaApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  private readonly grilla = viewChild<GridComponent>('grilla');

  protected readonly aFecha = aFecha;
  protected readonly encodeURIComponent = encodeURIComponent;
  protected readonly opcionesEstado = Object.entries(ESTADOS_PRODUCTO_TIENDA).map(
    ([valor, texto]) => ({ valor, texto }),
  );
  protected readonly opcionesParte = [
    { valor: 'Pendiente', texto: 'Pendiente' },
    { valor: 'Enviado', texto: 'Enviado' },
  ];
  protected readonly siNo = [
    { valor: 'Sí', texto: 'Sí' },
    { valor: 'No', texto: 'No' },
  ];
  protected readonly c = new CargadorGrilla<ProductoTiendaFila, Fila>(
    (q) => this.api.consultar(q),
    aFila,
    ORDENABLES_PRODUCTO_TIENDA,
  );
  protected readonly estado = signal<EstadoTienda | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly seleccionados = signal(0);
  protected readonly resumen = signal<ResumenEnvioTienda | null>(null);
  protected readonly puedeSincronizar = computed(() =>
    this.sesion.tiene('integrosecommerce.sync'),
  );
  /** La columna Stock solo si el stock está entre los campos que se envían (como el ERP actual). */
  protected readonly conStock = computed(() => (this.estado()?.campos ?? []).includes('stock'));
  protected readonly detallePendientes = computed(() => {
    const e = this.estado();
    return e
      ? `Datos ${e.datos}, precio ${e.precio}, imagen ${e.imagen}, stock ${e.stock}`
      : '';
  });

  constructor() {
    inject(Syncfusion).preparar();
    // Como el ERP actual: se abre en "Pendientes".
    this.c.filtros.poner('estado', { tipo: 'lista', valores: ['pendientes'] });
    let primera = true;
    effect(() => {
      this.c.filtros.filtros();
      if (primera) {
        primera = false;
        return;
      }
      untracked(() => this.c.volverAPrimeraPagina(this.grilla()));
    });
  }

  ngOnInit(): void {
    void this.cargarEstado().then(() => this.c.cargar());
  }

  protected async recargar(): Promise<void> {
    await Promise.all([this.c.cargar(), this.cargarEstado()]);
  }

  private async cargarEstado(): Promise<void> {
    try {
      this.estado.set(await this.api.estado());
    } catch (e) {
      this.c.error.set(mensajeDeError(e));
    }
  }

  protected nombreEstado(e: string): string {
    return ESTADOS_PRODUCTO_TIENDA[e] ?? e;
  }

  /** Doble clic: el producto en una pestaña independiente. */
  protected readonly urlFila = (f: Fila): string | null => '/v/productos/' + f.id;

  protected contarSeleccion(): void {
    this.seleccionados.set(this.grilla()?.getSelectedRecords().length ?? 0);
  }

  private ids(): number[] {
    return ((this.grilla()?.getSelectedRecords() ?? []) as Fila[]).map((f) => f.id);
  }

  private async ejecutar(accion: () => Promise<{ productos: number }>, texto: string) {
    this.ocupado.set(true);
    try {
      const r = await accion();
      this.aviso.open(`${r.productos} productos ${texto}.`, 'Cerrar', { duration: 4000 });
      this.grilla()?.clearSelection();
      await this.recargar();
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 6000 });
    } finally {
      this.ocupado.set(false);
    }
  }

  protected marcarPendientes(): Promise<void> {
    const ids = this.ids();
    return this.ejecutar(() => this.api.marcarPendientes(ids), 'marcados como pendientes');
  }

  protected excluir(excluir: boolean): Promise<void> {
    const ids = this.ids();
    return this.ejecutar(
      () => this.api.excluir(ids, excluir),
      excluir ? 'excluidos de la sincronización automática' : 'incluidos de nuevo',
    );
  }

  private async enviarYMostrar(envio: () => Promise<ResumenEnvioTienda>): Promise<void> {
    this.ocupado.set(true);
    this.resumen.set(null);
    try {
      this.resumen.set(await envio());
      this.grilla()?.clearSelection();
      await this.recargar();
    } catch (e) {
      // 409: ya hay un envío en curso (la tarea automática u otra persona).
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 6000 });
    } finally {
      this.ocupado.set(false);
    }
  }

  protected enviarPendientes(): Promise<void> {
    return this.enviarYMostrar(() => this.api.enviarPendientes());
  }

  protected enviar(forzar: boolean): Promise<void> {
    const ids = this.ids();
    if (ids.length > 200) {
      this.aviso.open('Elija máximo 200 productos para enviar ahora.', 'Cerrar', { duration: 5000 });
      return Promise.resolve();
    }
    return this.enviarYMostrar(() => this.api.enviar(ids, forzar));
  }

  protected async encolarTodos(): Promise<void> {
    const n = this.estado()?.publicados ?? 0;
    const ok = await confirmar(this.dialogo, {
      titulo: 'Encolar todos los productos de E-Commerce',
      mensaje: `Se marcarán como pendientes los ${n} productos con "E-Commerce" = sí (datos, precio, imágenes y stock). Úselo para la primera sincronización o para forzar un reenvío completo.`,
      aceptar: 'Encolar todos',
      icono: 'playlist_add',
    });
    if (!ok) return;
    await this.ejecutar(() => this.api.encolarTodos(), 'quedaron pendientes');
  }
}
