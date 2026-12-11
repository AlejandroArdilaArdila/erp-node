import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  forwardRef,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  type MatAutocompleteSelectedEvent,
  MatAutocompleteModule,
} from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  GridModule,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { firstValueFrom } from 'rxjs';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { EnviarCorreo } from '../correo/enviar-correo';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { confirmar } from '../../nucleo/confirmacion';
import { DocumentosFicha, EventosFicha, horaAmPm } from '../../nucleo/pestanas-ficha';
import { ResumenFicha } from '../../nucleo/resumen-ficha';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { formatoPesos } from '../terceros/formato-tercero';
import {
  ESTADOS_FACTURA_PROVEEDOR,
  ESTADOS_ORDEN_COMPRA,
  ESTADOS_ORDEN_DOLIBARR,
  type CabeceraOrdenCompra,
  type ClasificacionRecibido,
  type FichaOrdenCompra,
  type LineaNuevaOrden,
  OrdenesCompraApi,
  type PedidoOrdenCompra,
  type ProductoCompra,
  type ResultadoOrdenCompra,
} from './compras-api';
import {
  type DatosCabeceraOrden,
  type DatosLineaOrden,
  DialogoCabeceraOrden,
  DialogoLineaOrden,
  DialogoMotivoRechazo,
} from './dialogos-orden-compra';
import {
  DialogoCancelarOrden,
  DialogoClasificarRecibido,
  type DatosPedirOrden,
  DialogoPedirOrden,
} from './dialogos-recepcion-orden';
import { decimalCorto } from './numeros-compra';
import { PedidoLineaOrden } from './pedido-linea-orden';
import { RecibirOrden } from './recibir-orden';
import { FacturaDesdeOrden, type FacturaOrdenCreada } from './factura-desde-orden';
import { FichaFacturaProveedorComponente } from './ficha-factura-proveedor';
import { Atajo } from '../../nucleo/atajos/atajo';
import { type PestanaTitulo } from '../../nucleo/pestanas-titulo';
import { CeldaProducto } from '../../nucleo/celda-producto';

type Linea = FichaOrdenCompra['lineas'][number];

/**
 * Ficha de una orden de compra (custom/integros/fourn/commande/card.php): resumen y cabecera fijos
 * (proveedor, fechas, almacenes, importes con lo recibido y lo facturado), líneas con lo pedido y
 * lo recibido y las precomandas de clientes que cubren, recepciones, facturas, órdenes de venta de
 * origen, aprobaciones e historial, documentos y eventos. En borrador se editan la cabecera y las
 * líneas; los botones (validar, aprobar, rechazar, volver a borrador, eliminar) son los que el
 * servidor permite según el estado y los permisos.
 *
 * Líneas, lo recibido, las recepciones de Dolibarr, las facturas y el historial son grillas con
 * filtros por columna, exportar y vista (claves `compras-ficha-orden-lineas`,
 * `compras-ficha-orden-recibido`, `compras-ficha-orden-recepciones`,
 * `compras-ficha-orden-facturas` y `compras-ficha-orden-historial`). Teclas de las grillas: F
 * filtrar, G ir a las filas, C columnas, T vista (con varias grillas en pantalla, las de la
 * primera).
 *
 * Pestañas junto al título (como las facturas): R abre la recepción y A la factura de proveedor
 * desde la orden, cada una en su pestaña ámbar que ocupa todo el espacio y conserva lo escrito al
 * cambiar de pestaña. Registrada la recepción se vuelve a la orden; creada la factura (en
 * borrador), su pestaña pasa a mostrarla. Las facturas de la orden van como pestañas de consulta.
 * En la pestaña Orden la grilla de productos es lo único que se desplaza; lo recibido, las
 * facturas y la información van en «Recepciones, facturas e información».
 */
type PestanaOrden = 'orden' | 'informacion' | 'pedir' | 'historial' | 'documentos' | 'eventos';

@Component({
  selector: 'erp-ficha-orden-compra',
  imports: [
    CeldaProducto,
    EnviarCorreo,
    BarraGrilla,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    VistaGrilla,
    MatAutocompleteModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatTabsModule,
    MatTooltipModule,
    DocumentosFicha,
    EventosFicha,
    PedidoLineaOrden,
    ResumenFicha,
    Atajo,
    RecibirOrden,
    FacturaDesdeOrden,
    forwardRef(() => FichaFacturaProveedorComponente),
  ],
  providers: [SortService, FilterService, ToolbarService],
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
      <!-- La orden; con otra pestaña del título abierta queda oculta (conserva su estado). -->
      <div class="vista-orden" [class.oculta]="vista() !== 'orden'">
        <erp-resumen-ficha
          [titulo]="'Orden de compra ' + o.ref"
          [detalle]="'Creada por ' + (o.usuario ?? '—') + ' el ' + fecha(o.creada)"
          icono="shopping_bag"
          [inactivo]="
            o.estado === 'cancelada' || o.estado === 'rechazada' || o.estado === 'borrador'
          "
        >
          <span class="chip" [attr.data-estado]="o.estado">{{ estados[o.estado] }}</span>
          @if (o.facturada) {
            <span class="chip" data-estado="pagada">Facturada</span>
          }
          <div acciones class="acciones">
            <a
              mat-stroked-button
              [href]="'/api/web/compras/ordenes/' + o.id + '/pdf'"
              target="_blank"
              rel="noopener"
              [matTooltip]="
                o.estado === 'borrador'
                  ? 'Vista previa para revisarla antes de validar'
                  : 'PDF de la orden'
              "
            >
              <mat-icon>picture_as_pdf</mat-icon> PDF
            </a>
            <!-- Validada en adelante (el borrador y la cancelada no se envían). -->
            @if (o.estadoDolibarr > 0) {
              <button
                mat-stroked-button
                erpAtajo="M"
                [erpAtajoEtiqueta]="correoAbierto() ? 'Ir al correo' : 'Enviar la orden por correo'"
                (click)="abrirCorreo()"
              >
                <mat-icon>forward_to_inbox</mat-icon> Enviar
              </button>
            }
            @if (o.acciones.editar || o.acciones.editarNotas) {
              <button mat-stroked-button (click)="editarCabecera(o)" [disabled]="ocupado()">
                <mat-icon>edit</mat-icon> Editar
              </button>
            }
            @if (o.acciones.validarYAprobar) {
              <button mat-flat-button (click)="validar(o, true)" [disabled]="ocupado()">
                <mat-icon>done_all</mat-icon> Validar y aprobar
              </button>
            }
            @if (o.acciones.validar && o.acciones.validarYAprobar) {
              <button mat-stroked-button (click)="validar(o, false)" [disabled]="ocupado()">
                <mat-icon>check</mat-icon> Solo validar
              </button>
            } @else if (o.acciones.validar) {
              <button mat-flat-button (click)="validar(o, false)" [disabled]="ocupado()">
                <mat-icon>check</mat-icon> Validar
              </button>
            }
            @if (o.acciones.aprobar) {
              <button mat-flat-button (click)="aprobar(o, 1)" [disabled]="ocupado()">
                <mat-icon>thumb_up</mat-icon> Aprobar
              </button>
            }
            @if (o.acciones.aprobar2) {
              <button mat-flat-button (click)="aprobar(o, 2)" [disabled]="ocupado()">
                <mat-icon>verified</mat-icon> Segunda aprobación
              </button>
            }
            @if (o.acciones.rechazar) {
              <button
                mat-stroked-button
                class="peligro"
                (click)="rechazar(o)"
                [disabled]="ocupado()"
              >
                <mat-icon>thumb_down</mat-icon> Rechazar
              </button>
            }
            @if (o.acciones.aBorrador) {
              <button mat-stroked-button (click)="aBorrador(o)" [disabled]="ocupado()">
                <mat-icon>undo</mat-icon> Volver a borrador
              </button>
            }
            @if (o.acciones.pedir) {
              <button mat-flat-button (click)="pedir(o)" [disabled]="ocupado()">
                <mat-icon>send</mat-icon> Pedir al proveedor
              </button>
            }
            @if (o.acciones.recibir) {
              <button
                mat-flat-button
                erpAtajo="R"
                [erpAtajoEtiqueta]="recepcionAbierta() ? 'Ir a la recepción' : 'Recibir productos'"
                (click)="abrirRecepcion()"
                [disabled]="ocupado()"
              >
                <mat-icon>inventory</mat-icon> Recibir
              </button>
            }
            @if (o.acciones.clasificarRecibido) {
              <button mat-stroked-button (click)="clasificarRecibido(o)" [disabled]="ocupado()">
                <mat-icon>fact_check</mat-icon> Clasificar recepción
              </button>
            }
            @if (o.acciones.crearFactura) {
              <button
                mat-flat-button
                erpAtajo="A"
                [erpAtajoEtiqueta]="
                  facturaAbierta() ? 'Ir a la factura' : 'Crear la factura de proveedor'
                "
                (click)="abrirFactura()"
                [disabled]="ocupado()"
              >
                <mat-icon>request_page</mat-icon> Crear factura
              </button>
            }
            @if (o.acciones.clasificarFacturada) {
              <button mat-stroked-button (click)="clasificarFacturada(o)" [disabled]="ocupado()">
                <mat-icon>receipt_long</mat-icon> Clasificar facturada
              </button>
            }
            @if (o.acciones.reabrir) {
              <button mat-stroked-button (click)="reabrir(o)" [disabled]="ocupado()">
                <mat-icon>lock_open</mat-icon> Reabrir
              </button>
            }
            @if (o.acciones.cancelar) {
              <button
                mat-stroked-button
                class="peligro"
                (click)="cancelar(o)"
                [disabled]="ocupado()"
              >
                <mat-icon>block</mat-icon> Cancelar
              </button>
            }
            @if (o.acciones.borrar) {
              <button mat-stroked-button class="peligro" (click)="borrar(o)" [disabled]="ocupado()">
                <mat-icon>delete</mat-icon> Eliminar
              </button>
            }
          </div>
        </erp-resumen-ficha>
        @if (o.acciones.dobleAprobacion && o.estado === 'validada' && o.aprobada && !o.aprobada2) {
          <p class="aviso">
            <mat-icon>info</mat-icon> Esta orden necesita una segunda aprobación de otro usuario.
          </p>
        }

        <div class="cabecera">
          <div class="izquierda">
            <div class="proveedor">
              @if (o.idTercero) {
                <a [href]="'/v/terceros/' + o.idTercero" target="_blank" rel="noopener">{{
                  o.tercero
                }}</a>
              } @else {
                <span>{{ o.tercero ?? '—' }}</span>
              }
              @if (o.documento) {
                <small>NIT {{ o.documento }}</small>
              }
              @if (o.refProveedor) {
                <small
                  >· Ref. proveedor <strong>{{ o.refProveedor }}</strong></small
                >
              }
            </div>
            <!-- Solo los datos con valor, en una fila: la ficha ocupa menos alto. -->
            <dl class="datos">
              @if (o.linea) {
                <div>
                  <dt>Línea</dt>
                  <dd>{{ o.codigoLinea ? o.codigoLinea + ' · ' : '' }}{{ o.linea }}</dd>
                </div>
              }
              @if (o.fecha) {
                <div>
                  <dt>Pedida</dt>
                  <dd>{{ fecha(o.fecha) }}</dd>
                </div>
              }
              @if (o.entrega) {
                <div>
                  <dt>Entrega</dt>
                  <dd [class.negativo]="atrasada(o)">{{ fecha(o.entrega) }}</dd>
                </div>
              }
              @if (o.condicionPago) {
                <div>
                  <dt>Pago</dt>
                  <dd>{{ o.condicionPago }}{{ o.modoPago ? ' · ' + o.modoPago : '' }}</dd>
                </div>
              } @else if (o.modoPago) {
                <div>
                  <dt>Pago</dt>
                  <dd>{{ o.modoPago }}</dd>
                </div>
              }
              @if (o.descuentoGlobal) {
                <div>
                  <dt>Desc. global</dt>
                  <dd matTooltip="Informativo: se aplica al hacer el egreso">
                    {{ numero(o.descuentoGlobal) }} %
                  </dd>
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
                  <dt>Almacén</dt>
                  <dd>{{ o.almacen }}</dd>
                </div>
              }
              @if (o.almacenDestino) {
                <div>
                  <dt>Destino</dt>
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
            <!-- Pestañas dentro del resumen (sin fila propia): más alto para el contenido. -->
            <nav mat-tab-nav-bar mat-stretch-tabs="false" class="pestanas" [tabPanel]="panel">
              @for (p of pestanas(o); track p.id) {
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
              <span>Total</span><strong class="moneda">{{ pesos(o.total) }}</strong>
              @if (totalConLoEscrito(); as v) {
                <small
                  class="virtual moneda"
                  matTooltip="Total aproximado con IVA si se guarda lo escrito en la pestaña de pedido"
                  >Con lo escrito: {{ pesos(v) }}</small
                >
              }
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

        <mat-tab-nav-panel #panel class="panel">
          @switch (pestana()) {
            @case ('orden') {
              <!-- Productos y totales llenan lo visible: la grilla es lo único que se desplaza. -->
              <div class="zona-lineas">
                @if (o.acciones.editar) {
                  <mat-form-field class="agregar">
                    <mat-label>Agregar producto</mat-label>
                    <mat-icon matIconPrefix>add</mat-icon>
                    <input
                      matInput
                      [ngModel]="buscar()"
                      (ngModelChange)="buscarProductos($event, o.idTercero)"
                      [matAutocomplete]="autoProducto"
                      [disabled]="ocupado()"
                      placeholder="Referencia, nombre, código de barras o ref. del proveedor"
                      autocomplete="off"
                    />
                    <mat-autocomplete
                      #autoProducto="matAutocomplete"
                      [displayWith]="sinTexto"
                      (optionSelected)="agregarLinea(o, $event)"
                    >
                      @for (p of candidatos(); track p.id) {
                        <mat-option [value]="p">
                          <span class="opcion">
                            <span>{{ p.ref }} · {{ p.nombre }}</span>
                            <small>
                              @if (p.tarifa; as t) {
                                Lista del proveedor: {{ pesos(t.precio)
                                }}{{ +t.descuento ? ' − ' + numero(t.descuento) + ' %' : ''
                                }}{{
                                  +t.cantidadMinima > 1 ? ' desde ' + numero(t.cantidadMinima) : ''
                                }}
                              } @else {
                                Sin precio del proveedor
                              }
                            </small>
                          </span>
                        </mat-option>
                      } @empty {
                        @if (buscar().trim().length >= 2) {
                          <mat-option disabled>Sin productos para comprar con ese texto</mat-option>
                        }
                      }
                    </mat-autocomplete>
                  </mat-form-field>
                }
                <div class="grilla-lineas">
                  <ejs-grid
                    erpVistaGrilla="compras-ficha-orden-lineas"
                    #vistaL="vistaGrilla"
                    [dataSource]="filasLineas()"
                    locale="es"
                    height="100%"
                    [allowPaging]="o.lineas.length > 500"
                    [pageSettings]="{ pageSize: 500, pageSizes: [100, 500, 1000] }"
                    [allowSorting]="true"
                    [allowFiltering]="true"
                    [filterSettings]="{
                      type: 'FilterBar',
                      showFilterBarOperator: false,
                      showFilterBarStatus: false,
                    }"
                    [allowResizing]="true"
                    [allowReordering]="true"
                    [showColumnChooser]="true"
                    gridLines="Both"
                    [enableHover]="true"
                  >
                    <ng-template #toolbarTemplate>
                      <erp-barra-grilla
                        [vista]="vistaL"
                        [filtrosActivos]="filtrosL.filtros().size"
                        [exportable]="true"
                        [ocupado]="ocupado()"
                        (excel)="exportarLineas(vistaL, 'excel')"
                        (csv)="exportarLineas(vistaL, 'csv')"
                        (recargar)="recargar()"
                        (quitarFiltros)="filtrosL.limpiar()"
                      />
                    </ng-template>
                    <e-columns>
                      <e-column field="producto" headerText="Producto" width="320">
                        <ng-template #template let-f>
                          <erp-celda-producto
                            [nombre]="f.nombre ?? f.descripcion"
                            [ref]="f.ref"
                            [idProducto]="f.idProducto"
                            [codigoBarras]="f.codigoBarras"
                          >
                            @for (p of f.precomandas; track $index) {
                              <span class="pista"
                                >Precomanda {{ p.ref }}{{ p.cliente ? ' · ' + p.cliente : '' }}:
                                {{ numero(p.cantidad) }}</span
                              >
                            }
                          </erp-celda-producto>
                        </ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna campo="producto" tipo="texto" [filtros]="filtrosL" />
                        </ng-template>
                      </e-column>
                      <e-column
                        field="cantidadN"
                        headerText="Pedido"
                        width="100"
                        textAlign="Right"
                        type="number"
                      >
                        <ng-template #template let-f>{{ numero(f.cantidad) }}</ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna
                            campo="cantidadN"
                            tipo="numero"
                            [filtros]="filtrosL"
                          />
                        </ng-template>
                      </e-column>
                      <e-column
                        field="recibidoN"
                        headerText="Recibido"
                        width="100"
                        textAlign="Right"
                        type="number"
                      >
                        <ng-template #template let-f>
                          @if (!f.servicio) {
                            <span
                              [class.completa]="+f.recibido >= +f.cantidad"
                              [class.falta]="+f.recibido > 0 && +f.recibido < +f.cantidad"
                              >{{ numero(f.recibido) }}</span
                            >
                          }
                        </ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna
                            campo="recibidoN"
                            tipo="numero"
                            [filtros]="filtrosL"
                          />
                        </ng-template>
                      </e-column>
                      <e-column
                        field="precioN"
                        headerText="Precio"
                        width="130"
                        textAlign="Right"
                        type="number"
                      >
                        <ng-template #template let-f>{{ pesos(f.precio) }}</ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna campo="precioN" tipo="numero" [filtros]="filtrosL" />
                        </ng-template>
                      </e-column>
                      <e-column
                        field="descuentoN"
                        headerText="Desc. %"
                        width="90"
                        textAlign="Right"
                        type="number"
                      >
                        <ng-template #template let-f>{{
                          +f.descuento ? numero(f.descuento) : ''
                        }}</ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna
                            campo="descuentoN"
                            tipo="numero"
                            [filtros]="filtrosL"
                          />
                        </ng-template>
                      </e-column>
                      <e-column
                        field="ivaN"
                        headerText="IVA %"
                        width="80"
                        textAlign="Right"
                        type="number"
                      >
                        <ng-template #template let-f>{{ numero(f.iva) }}</ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna campo="ivaN" tipo="numero" [filtros]="filtrosL" />
                        </ng-template>
                      </e-column>
                      <e-column
                        field="totalN"
                        headerText="Total"
                        width="140"
                        textAlign="Right"
                        type="number"
                      >
                        <ng-template #template let-f>{{ pesos(f.total) }}</ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna campo="totalN" tipo="numero" [filtros]="filtrosL" />
                        </ng-template>
                      </e-column>
                      @if (o.acciones.editar) {
                        <e-column
                          field="acciones"
                          headerText="Acciones"
                          width="110"
                          textAlign="Center"
                          [allowFiltering]="false"
                          [allowSorting]="false"
                        >
                          <ng-template #template let-f>
                            <button
                              mat-icon-button
                              (click)="editarLinea(o, f.original)"
                              (keydown)="$event.stopPropagation()"
                              [disabled]="ocupado()"
                              [attr.aria-label]="'Cambiar ' + (f.ref ?? 'la línea')"
                              matTooltip="Cambiar"
                            >
                              <mat-icon>edit</mat-icon>
                            </button>
                            <button
                              mat-icon-button
                              (click)="borrarLinea(o, f.original)"
                              (keydown)="$event.stopPropagation()"
                              [disabled]="ocupado()"
                              [attr.aria-label]="'Quitar ' + (f.ref ?? 'la línea')"
                              matTooltip="Quitar"
                            >
                              <mat-icon>close</mat-icon>
                            </button>
                          </ng-template>
                        </e-column>
                      }
                    </e-columns>
                  </ejs-grid>
                </div>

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
              </div>
            }
            @case ('informacion') {
              <h3 class="primero">Recibido</h3>
              @if (o.despachos.length === 0 && o.recepciones.length === 0) {
                <p class="vacio">Sin mercancía recibida.</p>
              }
              @if (o.despachos.length > 0) {
                <ejs-grid
                  erpVistaGrilla="compras-ficha-orden-recibido"
                  #vistaD="vistaGrilla"
                  [dataSource]="filasDespachos()"
                  locale="es"
                  [allowSorting]="true"
                  [allowFiltering]="true"
                  [filterSettings]="{
                    type: 'FilterBar',
                    showFilterBarOperator: false,
                    showFilterBarStatus: false,
                  }"
                  [allowResizing]="true"
                  [allowReordering]="true"
                  [showColumnChooser]="true"
                  gridLines="Both"
                  [enableHover]="true"
                >
                  <ng-template #toolbarTemplate>
                    <erp-barra-grilla
                      [vista]="vistaD"
                      [filtrosActivos]="filtrosD.filtros().size"
                      [exportable]="true"
                      [ocupado]="ocupado()"
                      (excel)="exportarDespachos(vistaD, 'excel')"
                      (csv)="exportarDespachos(vistaD, 'csv')"
                      (recargar)="recargar()"
                      (quitarFiltros)="filtrosD.limpiar()"
                    />
                  </ng-template>
                  <e-columns>
                    <e-column field="fecha" headerText="Fecha" width="150">
                      <ng-template #template let-f>{{ fecha(f.fecha) }}</ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="filtrosD" />
                      </ng-template>
                    </e-column>
                    <e-column field="producto" headerText="Producto" width="260">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="producto" tipo="texto" [filtros]="filtrosD" />
                      </ng-template>
                    </e-column>
                    <e-column field="bodega" headerText="Bodega" width="150">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="bodega" tipo="texto" [filtros]="filtrosD" />
                      </ng-template>
                    </e-column>
                    <e-column field="usuario" headerText="Usuario" width="130">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="usuario" tipo="texto" [filtros]="filtrosD" />
                      </ng-template>
                    </e-column>
                    <e-column field="comentario" headerText="Comentario" width="220">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="comentario" tipo="texto" [filtros]="filtrosD" />
                      </ng-template>
                    </e-column>
                    <e-column
                      field="cantidadN"
                      headerText="Unidades"
                      width="100"
                      textAlign="Right"
                      type="number"
                    >
                      <ng-template #template let-f>{{ numero(f.cantidad) }}</ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="cantidadN" tipo="numero" [filtros]="filtrosD" />
                      </ng-template>
                    </e-column>
                    @if (o.acciones.deshacerRecepcion) {
                      <e-column
                        field="acciones"
                        headerText="Deshacer"
                        width="90"
                        textAlign="Center"
                        [allowFiltering]="false"
                        [allowSorting]="false"
                      >
                        <ng-template #template let-f>
                          <button
                            mat-icon-button
                            (click)="deshacerRecepcion(o, f.original)"
                            (keydown)="$event.stopPropagation()"
                            [disabled]="ocupado()"
                            [attr.aria-label]="'Deshacer lo recibido de ' + (f.ref ?? '')"
                            matTooltip="Deshacer lo recibido"
                          >
                            <mat-icon>undo</mat-icon>
                          </button>
                        </ng-template>
                      </e-column>
                    }
                  </e-columns>
                </ejs-grid>
              }
              @if (o.recepciones.length > 0) {
                <h3>Recepciones del ERP clásico</h3>
                <ejs-grid
                  erpVistaGrilla="compras-ficha-orden-recepciones"
                  #vistaR="vistaGrilla"
                  [dataSource]="filasRecepciones()"
                  locale="es"
                  [allowSorting]="true"
                  [allowFiltering]="true"
                  [filterSettings]="{
                    type: 'FilterBar',
                    showFilterBarOperator: false,
                    showFilterBarStatus: false,
                  }"
                  [allowResizing]="true"
                  [allowReordering]="true"
                  [showColumnChooser]="true"
                  gridLines="Both"
                  [enableHover]="true"
                >
                  <ng-template #toolbarTemplate>
                    <erp-barra-grilla
                      [vista]="vistaR"
                      [filtrosActivos]="filtrosR.filtros().size"
                      [exportable]="true"
                      [ocupado]="ocupado()"
                      (excel)="exportarRecepciones(vistaR, 'excel')"
                      (csv)="exportarRecepciones(vistaR, 'csv')"
                      (recargar)="recargar()"
                      (quitarFiltros)="filtrosR.limpiar()"
                    />
                  </ng-template>
                  <e-columns>
                    <e-column field="fecha" headerText="Fecha" width="150">
                      <ng-template #template let-f>{{ fecha(f.fecha) }}</ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="filtrosR" />
                      </ng-template>
                    </e-column>
                    <e-column field="ref" headerText="Recepción" width="140">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="ref" tipo="texto" [filtros]="filtrosR" />
                      </ng-template>
                    </e-column>
                    <e-column field="estado" headerText="Estado" width="120">
                      <ng-template #template let-f
                        ><span class="chip" [attr.data-estado]="f.estado">{{
                          estadoRecepcion[f.estado]
                        }}</span></ng-template
                      >
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="estado"
                          tipo="lista"
                          [filtros]="filtrosR"
                          [opciones]="opcionesRecepcion"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="bodegas" headerText="Bodega" width="180">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="bodegas" tipo="texto" [filtros]="filtrosR" />
                      </ng-template>
                    </e-column>
                    <e-column field="usuario" headerText="Usuario" width="130">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="usuario" tipo="texto" [filtros]="filtrosR" />
                      </ng-template>
                    </e-column>
                    <e-column
                      field="cantidadN"
                      headerText="Unidades"
                      width="100"
                      textAlign="Right"
                      type="number"
                    >
                      <ng-template #template let-f>{{ numero(f.cantidad) }}</ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="cantidadN" tipo="numero" [filtros]="filtrosR" />
                      </ng-template>
                    </e-column>
                  </e-columns>
                </ejs-grid>
              }

              <h3>Facturas</h3>
              @if (o.facturas.length === 0) {
                <p class="vacio">Todavía no se ha facturado.</p>
              } @else {
                <ejs-grid
                  erpVistaGrilla="compras-ficha-orden-facturas"
                  #vistaF="vistaGrilla"
                  [dataSource]="filasFacturas()"
                  locale="es"
                  [allowSorting]="true"
                  [allowFiltering]="true"
                  [filterSettings]="{
                    type: 'FilterBar',
                    showFilterBarOperator: false,
                    showFilterBarStatus: false,
                  }"
                  [allowResizing]="true"
                  [allowReordering]="true"
                  [showColumnChooser]="true"
                  gridLines="Both"
                  [enableHover]="true"
                >
                  <ng-template #toolbarTemplate>
                    <erp-barra-grilla
                      [vista]="vistaF"
                      [filtrosActivos]="filtrosF.filtros().size"
                      [exportable]="true"
                      [ocupado]="ocupado()"
                      (excel)="exportarFacturas(vistaF, 'excel')"
                      (csv)="exportarFacturas(vistaF, 'csv')"
                      (recargar)="recargar()"
                      (quitarFiltros)="filtrosF.limpiar()"
                    />
                  </ng-template>
                  <e-columns>
                    <e-column field="fecha" headerText="Fecha" width="150">
                      <ng-template #template let-f>{{ fecha(f.fecha) }}</ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="filtrosF" />
                      </ng-template>
                    </e-column>
                    <e-column field="ref" headerText="Factura" width="150">
                      <ng-template #template let-f
                        ><a
                          [href]="'/v/facturas-proveedor/' + f.id"
                          target="_blank"
                          rel="noopener"
                          >{{ f.ref }}</a
                        ></ng-template
                      >
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="ref" tipo="texto" [filtros]="filtrosF" />
                      </ng-template>
                    </e-column>
                    <e-column field="refProveedor" headerText="Ref. proveedor" width="150">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="refProveedor"
                          tipo="texto"
                          [filtros]="filtrosF"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="estado" headerText="Estado" width="130">
                      <ng-template #template let-f
                        ><span class="chip" [attr.data-estado]="f.estado">{{
                          estadosFactura[f.estado]
                        }}</span></ng-template
                      >
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="estado"
                          tipo="lista"
                          [filtros]="filtrosF"
                          [opciones]="opcionesFactura"
                        />
                      </ng-template>
                    </e-column>
                    <e-column
                      field="totalN"
                      headerText="Total"
                      width="140"
                      textAlign="Right"
                      type="number"
                    >
                      <ng-template #template let-f>{{ pesos(f.total) }}</ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="totalN" tipo="numero" [filtros]="filtrosF" />
                      </ng-template>
                    </e-column>
                  </e-columns>
                </ejs-grid>
              }

              @if (o.ordenesVenta.length > 0) {
                <h3>Órdenes de venta de origen</h3>
                <ul class="relacionadas">
                  @for (v of o.ordenesVenta; track v.id) {
                    <li>
                      {{ v.ref }}{{ v.cliente ? ' de ' + v.cliente : '' }} del
                      {{ fecha(v.fecha) }} por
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
                  <dd>
                    {{ fecha(o.aprobada2) }}{{ o.aprobada2Por ? ' por ' + o.aprobada2Por : '' }}
                  </dd>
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
            }
            @case ('pedir') {
              <erp-pedido-linea-orden
                [id]="o.id"
                [idProveedor]="o.idTercero"
                (guardado)="recargar()"
                (totalVirtual)="totalVirtual.set($event)"
              />
            }
            @case ('historial') {
              @if (o.historial.length === 0) {
                <p class="vacio">Sin cambios de estado registrados.</p>
              } @else {
                <ejs-grid
                  erpVistaGrilla="compras-ficha-orden-historial"
                  #vistaH="vistaGrilla"
                  [dataSource]="filasHistorial()"
                  locale="es"
                  [allowSorting]="true"
                  [allowFiltering]="true"
                  [filterSettings]="{
                    type: 'FilterBar',
                    showFilterBarOperator: false,
                    showFilterBarStatus: false,
                  }"
                  [allowResizing]="true"
                  [allowReordering]="true"
                  [showColumnChooser]="true"
                  gridLines="Both"
                  [enableHover]="true"
                >
                  <ng-template #toolbarTemplate>
                    <erp-barra-grilla
                      [vista]="vistaH"
                      [filtrosActivos]="filtrosH.filtros().size"
                      [exportable]="true"
                      [ocupado]="ocupado()"
                      (excel)="exportarHistorial(vistaH, 'excel')"
                      (csv)="exportarHistorial(vistaH, 'csv')"
                      (recargar)="recargar()"
                      (quitarFiltros)="filtrosH.limpiar()"
                    />
                  </ng-template>
                  <e-columns>
                    <e-column field="fecha" headerText="Fecha" width="160">
                      <ng-template #template let-f>{{ fecha(f.fecha) }}</ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="filtrosH" />
                      </ng-template>
                    </e-column>
                    <e-column field="estadoTexto" headerText="Estado" width="180">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="estadoTexto" tipo="texto" [filtros]="filtrosH" />
                      </ng-template>
                    </e-column>
                    <e-column field="usuario" headerText="Usuario" width="150">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="usuario" tipo="texto" [filtros]="filtrosH" />
                      </ng-template>
                    </e-column>
                    <e-column field="comentario" headerText="Comentario" width="320">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="comentario" tipo="texto" [filtros]="filtrosH" />
                      </ng-template>
                    </e-column>
                  </e-columns>
                </ejs-grid>
              }
            }
            @case ('documentos') {
              <erp-documentos-ficha [base]="'/api/web/compras/ordenes/' + o.id" />
            }
            @case ('eventos') {
              <erp-eventos-ficha [base]="'/api/web/compras/ordenes/' + o.id" />
            }
          }
        </mat-tab-nav-panel>
      </div>
      <!-- Documentos en pestañas junto al título: los que se crean (se conservan al cambiar de
           pestaña) y las facturas de la orden, solo la que se mira. -->
      @if (recepcionAbierta()) {
        <erp-recibir-orden
          [class.oculta]="vista() !== 'recepcion-nueva'"
          [idOrden]="o.id"
          [refOrden]="o.ref"
          (recibido)="recibida($event)"
          (cancelar)="cerrarRecepcion()"
        />
      }
      @if (facturaAbierta()) {
        <erp-factura-desde-orden
          [class.oculta]="vista() !== 'factura-nueva'"
          [idOrden]="o.id"
          [refOrden]="o.ref"
          (creada)="facturaCreada($event)"
          (cancelar)="cerrarFactura()"
        />
      }
      @if (correoAbierto()) {
        <div class="vista-doc" [class.oculta]="vista() !== 'correo-nuevo'">
          <erp-enviar-correo
            [incrustado]="true"
            [url]="'/api/web/compras/ordenes/' + o.id + '/correo'"
            [documento]="'Orden de compra ' + o.ref"
            (cerrar)="cerrarCorreo()"
          />
        </div>
      }
      @if (facturaVista(); as idFactura) {
        <div class="vista-doc">
          <erp-ficha-factura-proveedor
            [id]="idFactura"
            [anidada]="true"
            (cambiada)="alCambiarFactura()"
          />
        </div>
      }
    }
  `,
  styles: `
    .error,
    .aviso {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .aviso {
      flex: none;
      margin: 0 0 0.5rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .acciones {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 0.5rem;
    }
    button.peligro {
      color: var(--mat-sys-error);
    }
    .agregar {
      width: 100%;
    }
    .opcion small {
      display: block;
      color: var(--mat-sys-on-surface-variant);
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
    .chip[data-estado='recibida_parcial'] {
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
    /* Una fila de "etiqueta valor" (solo los que tienen dato). */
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
    .datos dt {
      font-size: 0.78rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .datos dd {
      margin: 0;
      font-weight: 500;
    }
    /* Las pestañas al pie de la columna, sin la línea divisoria. */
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
    .importes .total .virtual {
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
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
    /* El contenido de la pestaña ocupa el resto del alto y se desplaza él solo. */
    .panel {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-height: 0;
      overflow: auto;
      padding: 0.75rem 0 1rem;
    }
    /* Las grillas y bloques no se encogen: el panel se desplaza. */
    .panel > * {
      flex-shrink: 0;
    }
    .vista-orden {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-height: 0;
    }
    .oculta {
      display: none !important;
    }
    /* Documento en su pestaña: ocupa la ficha y se desplaza solo. */
    .vista-doc {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-height: 0;
      overflow: auto;
      padding: 0.5rem 0;
    }
    h3.primero {
      margin-top: 0;
    }
    /* Productos y totales llenan lo visible del panel; la grilla se desplaza sola. */
    .zona-lineas {
      display: flex;
      flex-direction: column;
      height: 100%;
      min-height: 18rem;
    }
    .grilla-lineas {
      flex: 1;
      min-height: 0;
    }
    h3 {
      margin: 1.25rem 0 0.5rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .pista {
      display: block;
      font-size: 0.78rem;
      color: var(--mat-sys-on-surface-variant);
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
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  protected readonly sesion = inject(SesionService);
  readonly id = input.required<number>();
  /** Título para el panel ("ref · proveedor"). */
  readonly cargada = output<string>();
  /** Se cambió la orden (para refrescar el listado). */
  readonly cambiada = output<void>();
  /** Se eliminó la orden. */
  readonly eliminada = output<void>();

  protected readonly estados = ESTADOS_ORDEN_COMPRA;
  protected readonly estadosDolibarr = ESTADOS_ORDEN_DOLIBARR;
  protected readonly estadosFactura: Record<string, string> = ESTADOS_FACTURA_PROVEEDOR;
  protected readonly estadoRecepcion: Record<string, string> = {
    borrador: 'Borrador',
    validada: 'Validada',
    cerrada: 'Cerrada',
  };
  protected readonly pesos = (v: string | number) => formatoPesos(String(v));
  protected readonly opcionesRecepcion: OpcionFiltro[] = Object.entries(this.estadoRecepcion).map(
    ([valor, texto]) => ({ valor, texto }),
  );
  protected readonly opcionesFactura: OpcionFiltro[] = Object.entries(this.estadosFactura).map(
    ([valor, texto]) => ({ valor, texto }),
  );
  // Grillas de la pestaña Orden y del historial: montos como número solo para ordenar y filtrar.
  protected readonly filtrosL = new FiltrosGrilla();
  protected readonly filtrosD = new FiltrosGrilla();
  protected readonly filtrosR = new FiltrosGrilla();
  protected readonly filtrosF = new FiltrosGrilla();
  protected readonly filtrosH = new FiltrosGrilla();
  protected readonly filasLineas = computed(() =>
    (this.o()?.lineas ?? [])
      .map((l) => ({
        ...l,
        producto: [l.ref, l.nombre ?? l.descripcion, l.codigoBarras].filter(Boolean).join(' '),
        cantidadN: Number(l.cantidad),
        recibidoN: l.servicio ? null : Number(l.recibido),
        precioN: Number(l.precio),
        descuentoN: Number(l.descuento),
        ivaN: Number(l.iva),
        totalN: Number(l.total),
        original: l,
      }))
      .filter((l) => this.filtrosL.cumple(l as unknown as Record<string, unknown>)),
  );
  protected readonly filasDespachos = computed(() =>
    (this.o()?.despachos ?? [])
      .map((r) => ({
        ...r,
        producto: `${r.ref ?? ''} ${r.nombre ?? ''}`.trim(),
        cantidadN: Number(r.cantidad),
        original: r,
      }))
      .filter((r) => this.filtrosD.cumple(r as unknown as Record<string, unknown>)),
  );
  protected readonly filasRecepciones = computed(() =>
    (this.o()?.recepciones ?? [])
      .map((r) => ({ ...r, cantidadN: Number(r.cantidad) }))
      .filter((r) => this.filtrosR.cumple(r as unknown as Record<string, unknown>)),
  );
  protected readonly filasFacturas = computed(() =>
    (this.o()?.facturas ?? [])
      .map((f) => ({ ...f, totalN: Number(f.total) }))
      .filter((f) => this.filtrosF.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly filasHistorial = computed(() =>
    (this.o()?.historial ?? [])
      .map((h) => ({
        ...h,
        estadoTexto: this.estadosDolibarr[h.estadoDolibarr] ?? String(h.estadoDolibarr),
      }))
      .filter((h) => this.filtrosH.cumple(h as unknown as Record<string, unknown>)),
  );
  /** Total con lo escrito sin guardar en la pestaña de pedido (gris bajo el Total). */
  protected readonly totalVirtual = signal<number | null>(null);
  /** Fuera de la pestaña de pedido lo escrito sin guardar ya se perdió: no se muestra. */
  protected readonly totalConLoEscrito = computed(() =>
    this.pestana() === 'pedir' ? this.totalVirtual() : null,
  );
  protected readonly o = signal<FichaOrdenCompra | null>(null);
  /** Recepción en creación: va en su propia pestaña, junto al título del panel. */
  readonly recepcionAbierta = signal(false);
  /** Factura de proveedor desde la orden en creación, también en su pestaña. */
  readonly facturaAbierta = signal(false);
  /** Correo de la orden en preparación, también en su pestaña. */
  readonly correoAbierto = signal(false);
  /**
   * Lo que se ve a todo el espacio de la ficha: la orden, un documento en creación
   * ('recepcion-nueva', 'factura-nueva') o una factura de la orden ('factura-<id>').
   */
  readonly vista = signal<string>('orden');
  /** Pestañas junto al título para el panel lateral o la ventana (ver PestanasTitulo). */
  readonly pestanasTitulo = computed<PestanaTitulo[]>(() => [
    ...(this.recepcionAbierta()
      ? [{ id: 'recepcion-nueva', texto: 'Recibir', icono: 'inventory', cerrable: true }]
      : []),
    ...(this.facturaAbierta()
      ? [{ id: 'factura-nueva', texto: 'Crear factura', icono: 'request_page', cerrable: true }]
      : []),
    ...(this.correoAbierto()
      ? [{ id: 'correo-nuevo', texto: 'Correo', icono: 'forward_to_inbox', cerrable: true }]
      : []),
    ...(this.o()?.facturas ?? []).map((f) => ({
      id: `factura-${f.id}`,
      texto: f.ref,
      icono: 'request_page',
      ayuda: `Factura de proveedor ${f.ref}${f.refProveedor ? ` (${f.refProveedor})` : ''}`,
      tono: 'documento' as const,
    })),
  ]);
  readonly pestanaActiva = computed(() => (this.vista() === 'orden' ? null : this.vista()));
  /** Factura de la orden que se está mirando. */
  protected readonly facturaVista = computed(() => {
    const m = /^factura-(\d+)$/.exec(this.vista());
    return m ? Number(m[1]) : null;
  });
  protected readonly cargando = signal(false);
  protected readonly pestana = signal<PestanaOrden>('orden');

  /** Pestañas de la ficha (Pedir solo en borrador editable; Eventos con el permiso de agenda). */
  protected pestanas(o: FichaOrdenCompra): Array<{ id: PestanaOrden; texto: string }> {
    return [
      { id: 'orden' as const, texto: 'Orden' },
      { id: 'informacion' as const, texto: 'Recepciones, facturas e información' },
      ...(o.acciones.editar
        ? [{ id: 'pedir' as const, texto: o.idLinea ? 'Pedir por línea' : 'Pedir del proveedor' }]
        : []),
      { id: 'historial' as const, texto: 'Historial' },
      { id: 'documentos' as const, texto: 'Documentos' },
      ...(this.sesion.tiene('agenda.myactions.read')
        ? [{ id: 'eventos' as const, texto: 'Eventos' }]
        : []),
    ];
  }
  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly buscar = signal('');
  protected readonly candidatos = signal<ProductoCompra[]>([]);
  protected readonly sinTexto = () => '';
  private espera: ReturnType<typeof setTimeout> | undefined;
  private peticion = 0;

  constructor() {
    // Licencia y estilos de Syncfusion antes de crear las grillas (la ventana /v/ no pasa por el
    // listado, que era quien los cargaba).
    inject(Syncfusion).preparar();
    effect(() => {
      const id = this.id();
      untracked(() => {
        this.recepcionAbierta.set(false);
        this.facturaAbierta.set(false);
        this.correoAbierto.set(false);
        this.vista.set('orden');
        void this.cargar(id);
      });
    });
    inject(DestroyRef).onDestroy(() => clearTimeout(this.espera));
  }

  private async cargar(id: number, recarga = false): Promise<void> {
    this.cargando.set(true);
    if (!recarga) this.error.set(null);
    try {
      const o = await this.api.ficha(id);
      // Orden por línea recién creada (sin productos): abre en la grilla para pedir.
      if (!recarga)
        this.pestana.set(o.acciones.editar && o.idLinea && !o.lineas.length ? 'pedir' : 'orden');
      this.o.set(o);
      this.cargada.emit(`${o.ref} · ${o.tercero ?? ''}`);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  /** Tras guardar en la grilla de pedido: la ficha con las líneas y totales nuevos. */
  protected recargar(): void {
    const o = this.o();
    if (o) void this.cargar(o.id, true);
  }

  /** Corre una acción, avisa, recarga la ficha y avisa al listado; un error queda en la ficha. */
  private async ejecutar<T>(
    o: FichaOrdenCompra,
    accion: () => Promise<T>,
    mensaje?: string | ((r: T) => string),
  ): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await accion();
      const texto = typeof mensaje === 'function' ? mensaje(r) : mensaje;
      if (texto) this.aviso.open(texto, 'Cerrar', { duration: 5000 });
      this.cambiada.emit();
      await this.cargar(o.id, true);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  /** "PO2612-0001: aprobada." */
  private readonly estadoNuevo = (r: ResultadoOrdenCompra): string =>
    `${r.ref}: ${ESTADOS_ORDEN_COMPRA[r.estado].toLowerCase()}.`;

  protected async validar(o: FichaOrdenCompra, aprobar: boolean): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: aprobar ? 'Validar y aprobar' : 'Validar la orden',
      mensaje: aprobar
        ? `${o.ref} toma su número definitivo y queda aprobada, lista para pedir al proveedor.`
        : `${o.ref} toma su número definitivo y queda pendiente de aprobación. Ya no se cambian sus líneas.`,
      aceptar: aprobar ? 'Validar y aprobar' : 'Validar',
      icono: aprobar ? 'done_all' : 'check',
    });
    if (!ok) return;
    await this.ejecutar(o, () => this.api.validar(o.id, aprobar), this.estadoNuevo);
  }

  protected async aprobar(o: FichaOrdenCompra, nivel: 1 | 2): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: nivel === 2 ? 'Segunda aprobación' : 'Aprobar la orden',
      mensaje: `¿Aprobar ${o.ref} de ${o.tercero ?? 'este proveedor'} por ${this.pesos(o.total)}?`,
      aceptar: 'Aprobar',
      icono: nivel === 2 ? 'verified' : 'thumb_up',
    });
    if (!ok) return;
    await this.ejecutar(o, () => this.api.aprobar(o.id, nivel), this.estadoNuevo);
  }

  protected async rechazar(o: FichaOrdenCompra): Promise<void> {
    const motivo = await firstValueFrom(
      this.dialogo
        .open<DialogoMotivoRechazo, { ref: string }, string>(DialogoMotivoRechazo, {
          data: { ref: o.ref },
        })
        .afterClosed(),
    );
    if (motivo === undefined) return;
    await this.ejecutar(o, () => this.api.rechazar(o.id, motivo || null), `${o.ref} rechazada.`);
  }

  protected async aBorrador(o: FichaOrdenCompra): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Volver a borrador',
      mensaje: `${o.ref} vuelve a borrador (conserva su número) y pierde las aprobaciones.`,
      aceptar: 'Volver a borrador',
      icono: 'undo',
    });
    if (!ok) return;
    await this.ejecutar(o, () => this.api.aBorrador(o.id), `${o.ref} volvió a borrador.`);
  }

  protected async pedir(o: FichaOrdenCompra): Promise<void> {
    const metodos = await this.cargarAntes(() => this.api.metodosPedido());
    if (!metodos) return;
    const pedido = await firstValueFrom(
      this.dialogo
        .open<DialogoPedirOrden, DatosPedirOrden, PedidoOrdenCompra>(DialogoPedirOrden, {
          data: { ref: o.ref, proveedor: o.tercero, metodos },
        })
        .afterClosed(),
    );
    if (!pedido) return;
    await this.ejecutar(o, () => this.api.pedir(o.id, pedido), this.estadoNuevo);
  }

  protected abrirRecepcion(): void {
    this.recepcionAbierta.set(true);
    this.vista.set('recepcion-nueva');
  }

  protected abrirFactura(): void {
    this.facturaAbierta.set(true);
    this.vista.set('factura-nueva');
  }

  /** Pestaña elegida junto al título: `null` es la orden. */
  elegirPestana(id: string | null): void {
    this.vista.set(id !== null && this.pestanasTitulo().some((p) => p.id === id) ? id : 'orden');
  }

  /** La × de una pestaña: solo las de documentos en creación se cierran. */
  cerrarPestana(id: string): void {
    if (id === 'recepcion-nueva') this.cerrarRecepcion();
    if (id === 'factura-nueva') this.cerrarFactura();
    if (id === 'correo-nuevo') this.cerrarCorreo();
  }

  protected abrirCorreo(): void {
    this.correoAbierto.set(true);
    this.vista.set('correo-nuevo');
  }

  cerrarCorreo(): void {
    this.correoAbierto.set(false);
    if (this.vista() === 'correo-nuevo') this.vista.set('orden');
  }

  cerrarRecepcion(): void {
    this.recepcionAbierta.set(false);
    if (this.vista() === 'recepcion-nueva') this.vista.set('orden');
  }

  cerrarFactura(): void {
    this.facturaAbierta.set(false);
    if (this.vista() === 'factura-nueva') this.vista.set('orden');
  }

  /** Registrada la recepción, vuelve a la orden en «Recepciones, facturas e información». */
  protected async recibida(r: ResultadoOrdenCompra): Promise<void> {
    this.cerrarRecepcion();
    this.aviso.open(this.estadoNuevo(r), 'Cerrar', { duration: 5000 });
    this.pestana.set('informacion');
    this.cambiada.emit();
    await this.cargar(r.id, true);
  }

  /** Creada la factura (en borrador), su pestaña pasa a mostrarla para revisarla y validarla. */
  protected async facturaCreada(r: FacturaOrdenCreada): Promise<void> {
    this.cerrarFactura();
    this.aviso.open(`Factura ${r.ref} creada en borrador.`, 'Cerrar', { duration: 5000 });
    this.cambiada.emit();
    const o = this.o();
    if (o) await this.cargar(o.id, true);
    this.vista.set(`factura-${r.id}`);
  }

  /** La factura abierta en su pestaña cambió (validada, pagada…): la orden se recarga. */
  protected alCambiarFactura(): void {
    this.cambiada.emit();
    this.recargar();
  }

  protected async deshacerRecepcion(
    o: FichaOrdenCompra,
    r: FichaOrdenCompra['despachos'][number],
  ): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Deshacer lo recibido',
      mensaje: `Se quita la recepción de ${this.numero(r.cantidad)} de ${r.ref ?? 'este producto'}${r.bodega ? ` en ${r.bodega}` : ''}. Si entró al inventario, sale de esa bodega.`,
      aceptar: 'Deshacer',
      peligro: true,
      icono: 'undo',
    });
    if (!ok) return;
    await this.ejecutar(o, () => this.api.deshacerRecepcion(o.id, r.id), this.estadoNuevo);
  }

  protected async clasificarRecibido(o: FichaOrdenCompra): Promise<void> {
    const c = await firstValueFrom(
      this.dialogo
        .open<DialogoClasificarRecibido, { ref: string }, ClasificacionRecibido>(
          DialogoClasificarRecibido,
          { data: { ref: o.ref } },
        )
        .afterClosed(),
    );
    if (!c) return;
    await this.ejecutar(o, () => this.api.clasificarRecibido(o.id, c), this.estadoNuevo);
  }

  /** Factura de proveedor en borrador con lo recibido aún sin facturar (editable por línea). */
  protected async clasificarFacturada(o: FichaOrdenCompra): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Clasificar facturada',
      mensaje:
        o.facturas.length > 0
          ? `${o.ref} queda marcada como facturada.`
          : `${o.ref} no tiene facturas de proveedor vinculadas. ¿Marcarla como facturada de todos modos?`,
      aceptar: 'Clasificar facturada',
      icono: 'receipt_long',
    });
    if (!ok) return;
    await this.ejecutar(o, () => this.api.clasificarFacturada(o.id), `${o.ref}: facturada.`);
  }

  protected async reabrir(o: FichaOrdenCompra): Promise<void> {
    const destino: Record<number, string> = {
      3: 'aprobada (sin pedir)',
      4: 'pedida',
      5: 'recibida parcialmente',
      6: 'aprobada',
      7: 'pedida',
      9: 'validada',
    };
    const ok = await confirmar(this.dialogo, {
      titulo: 'Reabrir la orden',
      mensaje: `${o.ref} vuelve a ${destino[o.estadoDolibarr] ?? 'su estado anterior'}${o.facturada ? ' y deja de estar marcada como facturada' : ''}. Lo recibido se conserva.`,
      aceptar: 'Reabrir',
      icono: 'lock_open',
    });
    if (!ok) return;
    await this.ejecutar(o, () => this.api.reabrir(o.id), this.estadoNuevo);
  }

  protected async cancelar(o: FichaOrdenCompra): Promise<void> {
    const motivo = await firstValueFrom(
      this.dialogo
        .open<DialogoCancelarOrden, { ref: string }, string>(DialogoCancelarOrden, {
          data: { ref: o.ref },
        })
        .afterClosed(),
    );
    if (motivo === undefined) return;
    await this.ejecutar(o, () => this.api.cancelar(o.id, motivo || null), this.estadoNuevo);
  }

  /** Datos que necesita un diálogo antes de abrirlo; un error queda en la ficha. */
  private async cargarAntes<T>(carga: () => Promise<T>): Promise<T | null> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      return await carga();
    } catch (e) {
      this.error.set(mensajeDeError(e));
      return null;
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async borrar(o: FichaOrdenCompra): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar la orden',
      mensaje: `Se elimina ${o.ref} con sus líneas y documentos. No se puede deshacer.`,
      aceptar: 'Eliminar',
      peligro: true,
      icono: 'delete',
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await this.api.borrar(o.id);
      this.aviso.open(`${o.ref} eliminada.`, 'Cerrar', { duration: 5000 });
      this.eliminada.emit();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async editarCabecera(o: FichaOrdenCompra): Promise<void> {
    this.ocupado.set(true);
    let opciones;
    try {
      opciones = await this.api.opciones();
    } catch (e) {
      this.error.set(mensajeDeError(e));
      return;
    } finally {
      this.ocupado.set(false);
    }
    const cambios = await firstValueFrom(
      this.dialogo
        .open<DialogoCabeceraOrden, DatosCabeceraOrden, Partial<CabeceraOrdenCompra>>(
          DialogoCabeceraOrden,
          {
            data: {
              ref: o.ref,
              completa: o.acciones.editar,
              opciones,
              valores: {
                refProveedor: o.refProveedor,
                entrega: o.entrega,
                condicionPago: o.idCondicionPago,
                modoPago: o.idModoPago,
                notaPublica: o.notaPublica,
                notaPrivada: o.notaPrivada,
                idAlmacen: o.idAlmacen,
                descuentoGlobal: o.descuentoGlobal,
              },
            },
          },
        )
        .afterClosed(),
    );
    if (!cambios || Object.keys(cambios).length === 0) return;
    await this.ejecutar(o, () => this.api.editar(o.id, cambios), 'Cabecera guardada.');
  }

  protected buscarProductos(texto: string | ProductoCompra, proveedor: number): void {
    if (typeof texto !== 'string') return;
    this.buscar.set(texto);
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.pedirProductos(texto.trim(), proveedor), 250);
  }

  private async pedirProductos(texto: string, proveedor: number): Promise<void> {
    const numero = ++this.peticion;
    if (texto.length < 2) {
      this.candidatos.set([]);
      return;
    }
    try {
      const r = await this.api.productos(texto, proveedor);
      if (numero === this.peticion) this.candidatos.set(r);
    } catch (e) {
      if (numero === this.peticion) this.error.set(mensajeDeError(e));
    }
  }

  private dialogoLinea(datos: DatosLineaOrden) {
    return firstValueFrom(
      this.dialogo
        .open<DialogoLineaOrden, DatosLineaOrden, Omit<LineaNuevaOrden, 'idProducto'>>(
          DialogoLineaOrden,
          { data: datos },
        )
        .afterClosed(),
    );
  }

  protected async agregarLinea(
    o: FichaOrdenCompra,
    e: MatAutocompleteSelectedEvent,
  ): Promise<void> {
    const p = e.option.value as ProductoCompra;
    this.buscar.set('');
    this.candidatos.set([]);
    const minimo = Number(p.tarifa?.cantidadMinima ?? '1');
    const l = await this.dialogoLinea({
      titulo: `${p.ref} · ${p.nombre}`,
      cantidad: minimo > 1 ? String(minimo) : '1',
      precio: '',
      precioLista: p.tarifa ? this.numero(p.tarifa.precio) : null,
      descuento: '',
      iva: '',
      descripcion: '',
    });
    if (!l) return;
    await this.ejecutar(o, () => this.api.agregarLinea(o.id, { idProducto: p.id, ...l }));
  }

  protected async editarLinea(o: FichaOrdenCompra, x: Linea): Promise<void> {
    const l = await this.dialogoLinea({
      titulo: x.ref ? `${x.ref} · ${x.nombre ?? ''}` : (x.descripcion ?? 'Línea'),
      cantidad: decimalCorto(x.cantidad),
      precio: decimalCorto(x.precio),
      precioLista: null,
      descuento: decimalCorto(x.descuento),
      iva: decimalCorto(x.iva),
      descripcion: x.descripcion ?? '',
    });
    if (!l) return;
    await this.ejecutar(o, () => this.api.editarLinea(o.id, x.id, l));
  }

  protected async borrarLinea(o: FichaOrdenCompra, x: Linea): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Quitar la línea',
      mensaje: `¿Quitar ${x.ref ?? x.descripcion ?? 'la línea'} de ${o.ref}?`,
      aceptar: 'Quitar',
      peligro: true,
    });
    if (!ok) return;
    await this.ejecutar(o, () => this.api.borrarLinea(o.id, x.id));
  }

  /** Pedida o aprobada, sin recibir del todo y con la entrega prevista ya pasada. */
  protected atrasada(o: FichaOrdenCompra): boolean {
    if (!o.entrega || !['aprobada', 'pedida', 'recibida_parcial'].includes(o.estado)) return false;
    const hoy = new Date();
    const local = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
    return o.entrega < local;
  }

  private nombreExportar(parte: string): string {
    return `orden-compra-${this.o()?.ref ?? ''}-${parte}`;
  }

  protected exportarLineas(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filasLineas().map(({ original: _o, precomandas: _p, ...l }) => l),
      this.nombreExportar('lineas'),
    );
  }

  protected exportarDespachos(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filasDespachos().map(({ original: _o, ...r }) => r),
      this.nombreExportar('recibido'),
    );
  }

  protected exportarRecepciones(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filasRecepciones().map((r) => ({ ...r, estado: this.estadoRecepcion[r.estado] })),
      this.nombreExportar('recepciones'),
    );
  }

  protected exportarFacturas(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filasFacturas().map((f) => ({ ...f, estado: this.estadosFactura[f.estado] })),
      this.nombreExportar('facturas'),
    );
  }

  protected exportarHistorial(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(formato, this.filasHistorial(), this.nombreExportar('historial'));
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
