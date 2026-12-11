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
  PageService,
  type RowDataBoundEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { firstValueFrom } from 'rxjs';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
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
  type CabeceraFacturaProveedor,
  type CambiosLineaFactura,
  ComprasApi,
  ESTADOS_FACTURA_PROVEEDOR,
  type FichaFacturaProveedor,
  type LineaNuevaFactura,
  type ProductoCompra,
  TIPOS_DOLIBARR,
  TIPOS_FACTURA_PROVEEDOR,
  tipoDocumentoCompra,
} from './compras-api';
import {
  type DatosCabeceraFactura,
  type DatosLineaFactura,
  DialogoCabeceraFactura,
  DialogoLineaFactura,
  type DatosMotivoCierre,
  DialogoAnularNota,
} from './dialogos-factura-proveedor';
import { decimalCorto } from './numeros-compra';
import { PestanaMovimientosFacturaProveedor } from './movimientos-factura-proveedor';
import { PedidoLineaOrden } from './pedido-linea-orden';
import { PagoEgresoProveedor } from './pago-egreso-proveedor';
import { NotaCreditoProveedor, type NotaProveedorCreada } from './nota-credito-proveedor';
import { FichaEgreso } from '../egresos/ficha-egreso';
import { EnviosDian } from '../facturas/envios-dian';
import { type PestanaTitulo, PestanasTitulo } from '../../nucleo/pestanas-titulo';
import { Atajo } from '../../nucleo/atajos/atajo';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import {
  type DocumentoRelacionado,
  DocumentosRelacionados,
} from '../facturas/documentos-relacionados';
import type { EgresoRegistrado, ResolucionSoporte } from './compras-api';
import { type DatosValidarSoporte, ValidarDocumentoSoporte } from './validar-documento-soporte';
import { EnviarCorreo } from '../correo/enviar-correo';
import { CeldaProducto } from '../../nucleo/celda-producto';

export type PestanaFactura =
  'factura' | 'informacion' | 'productos' | 'movimientos' | 'dian' | 'documentos' | 'eventos';
type Linea = FichaFacturaProveedor['lineas'][number];

/** "el documento soporte" o "la nota de ajuste", para los mensajes. */
const nombreSoporte = (f: { tipo: string }): string =>
  f.tipo === 'nota_ajuste' ? 'la nota de ajuste' : 'el documento soporte';
/**
 * Ficha de una factura de proveedor en consulta (custom/integros/fourn/card.php en lectura):
 * resumen y cabecera fijos (proveedor, fechas, condiciones, almacén e importes con lo pagado),
 * líneas con el precio de la compra anterior, totales con retenciones e impuestos, comprobantes
 * de egreso que la pagan, descuentos aplicados, documentos relacionados, DIAN (documento soporte o
 * RADIAN), asiento registrado, documentos y eventos.
 *
 * Pestañas junto al título (como la factura de venta): D abre la nota crédito (o de ajuste) y P el
 * pago con comprobante de egreso, cada uno en su pestaña ámbar que ocupa todo el espacio y conserva
 * lo escrito al cambiar de pestaña; creada la nota (en borrador) o registrado el egreso, la pestaña
 * pasa a mostrarlo. Las notas crédito y los egresos existentes van como pestañas de consulta. F
 * vuelve a la factura. En la pestaña Factura la grilla de productos es lo único que se desplaza;
 * pagos, documentos relacionados e información van en «Pagos e información».
 *
 * Teclas: U anular el último egreso validado (los demás con su botón Anular en la tabla de pagos);
 * X anular la factura con nota crédito (en una nota crédito, anularla); V validar el borrador
 * (factura, nota crédito o documento soporte); B abandonar la factura (borra su asiento); E
 * reabrir la abandonada; T transmitir el documento soporte a la DIAN; I su PDF y C enviarlo por
 * correo.
 *
 * Líneas y pagos son grillas con filtros por columna, exportar y vista (claves
 * `compras-ficha-factura-lineas` y `compras-ficha-factura-pagos`); en los pagos los descuentos
 * aplicados (notas crédito) van como filas sin estado. Las letras de la ficha (C, T) ganan a las
 * de la barra de la grilla.
 */

/** Impuestos especiales de las líneas (columna solo si alguna línea lo tiene). */
const IMPUESTOS_LINEA = [
  ['impuestoConsumo', 'Imp. consumo'],
  ['icui', 'ICUI'],
  ['ibua', 'IBUA'],
  ['icl', 'ICL'],
  ['adv', 'ADV'],
  ['otrosImpuestos', 'Otros imp.'],
] as const;

@Component({
  selector: 'erp-ficha-factura-proveedor',
  imports: [
    CeldaProducto,
    EnviarCorreo,
    BarraGrilla,
    ClicFila,
    DocumentosRelacionados,
    FiltroColumnaComponente,
    GridModule,
    VistaGrilla,
    FormsModule,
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
    ResumenFicha,
    PestanaMovimientosFacturaProveedor,
    PedidoLineaOrden,
    PagoEgresoProveedor,
    NotaCreditoProveedor,
    FichaEgreso,
    EnviosDian,
    forwardRef(() => FichaFacturaProveedorComponente),
    PestanasTitulo,
    Atajo,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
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
      <!-- Dentro de otra ficha (la nota en su pestaña) no hay panel que muestre sus pestañas. -->
      @if (anidada() && pestanasTitulo().length > 0) {
        <erp-pestanas-titulo
          class="pestanas-propias"
          [titulo]="tipos[f.tipo] + ' ' + f.ref"
          [pestanas]="pestanasTitulo()"
          [activa]="pestanaActiva()"
          (elegir)="elegirPestana($event)"
          (cerrarPestana)="cerrarPestana($event)"
        />
      }
      <!-- La factura; con otra pestaña del título abierta queda oculta (conserva su estado). -->
      <div class="vista-factura" [class.oculta]="vista() !== 'factura'">
        <erp-resumen-ficha
          [titulo]="tipos[f.tipo] + ' ' + f.ref"
          [detalle]="'Creada por ' + (f.usuario ?? '—') + ' el ' + fecha(f.creada)"
          icono="request_page"
          [tipoDocumento]="tipoDoc(f.tipo)"
          [inactivo]="f.estado === 'abandonada' || f.estado === 'borrador'"
        >
          <span class="chip" [attr.data-estado]="f.estado">{{ estados[f.estado] }}</span>
          @if (f.soporte; as s) {
            <span class="chip" [attr.data-dian]="s.estado">DIAN: {{ estadoDian[s.estado] }}</span>
          }
          @if (f.radian) {
            <span class="chip" data-dian="aceptado">En RADIAN</span>
          }
          @if (
            f.acciones.editar ||
            f.acciones.eliminar ||
            f.acciones.validar ||
            f.acciones.enviarDian ||
            f.acciones.pagar ||
            f.acciones.notaCredito ||
            f.acciones.anularConNota ||
            f.acciones.anularNota ||
            f.acciones.abandonar ||
            f.acciones.reabrir ||
            f.tipo === 'soporte' ||
            f.tipo === 'nota_ajuste' ||
            verCambiosPrecio(f)
          ) {
            <div acciones style="display: flex; gap: 0.5rem">
              @if (verCambiosPrecio(f)) {
                <a
                  mat-stroked-button
                  erpAtajo="R"
                  erpAtajoEtiqueta="Cambios de precio de esta compra"
                  [href]="'/m/precios?factura=' + f.id"
                  target="_blank"
                  rel="noopener"
                >
                  <mat-icon>price_change</mat-icon> Cambios de precio
                </a>
              }
              @if (f.tipo === 'soporte' || f.tipo === 'nota_ajuste') {
                <a
                  mat-stroked-button
                  erpAtajo="I"
                  erpAtajoEtiqueta="PDF del documento (imprimir)"
                  [href]="'/api/web/compras/facturas/' + f.id + '/pdf-soporte'"
                  target="_blank"
                  rel="noopener"
                >
                  <mat-icon>picture_as_pdf</mat-icon> PDF
                </a>
                @if (f.estado !== 'borrador' && f.estado !== 'abandonada') {
                  <button
                    mat-stroked-button
                    erpAtajo="C"
                    [erpAtajoEtiqueta]="
                      correoAbierto() ? 'Ir al correo' : 'Enviar el documento por correo'
                    "
                    (click)="abrirCorreo()"
                    [disabled]="ocupado()"
                  >
                    <mat-icon>forward_to_inbox</mat-icon> Correo
                  </button>
                }
              }
              @if (f.acciones.notaCredito) {
                <button
                  mat-stroked-button
                  erpAtajo="D"
                  [erpAtajoEtiqueta]="
                    notaAbierta()
                      ? 'Ir a la nota'
                      : f.tipo === 'soporte'
                        ? 'Nota de ajuste del documento soporte'
                        : 'Nota crédito de la factura'
                  "
                  (click)="abrirNota()"
                  [disabled]="ocupado()"
                >
                  <mat-icon>undo</mat-icon>
                  {{ f.tipo === 'soporte' ? 'Nota de ajuste' : 'Nota crédito' }}
                </button>
              }
              @if (f.acciones.anularConNota) {
                <button
                  mat-stroked-button
                  erpAtajo="X"
                  erpAtajoEtiqueta="Anular con nota crédito"
                  (click)="anularConNota(f)"
                  [disabled]="ocupado()"
                >
                  <mat-icon>cancel</mat-icon> Anular con nota crédito
                </button>
              }
              @if (f.acciones.anularNota) {
                <button
                  mat-stroked-button
                  style="color: var(--mat-sys-error)"
                  erpAtajo="X"
                  erpAtajoEtiqueta="Anular la nota crédito"
                  (click)="anularNota(f)"
                  [disabled]="ocupado()"
                >
                  <mat-icon>cancel</mat-icon> Anular nota crédito
                </button>
              }
              @if (f.acciones.abandonar) {
                <button
                  mat-stroked-button
                  erpAtajo="B"
                  erpAtajoEtiqueta="Abandonar la factura"
                  (click)="abandonar(f)"
                  [disabled]="ocupado()"
                >
                  <mat-icon>block</mat-icon> Abandonar
                </button>
              }
              @if (f.acciones.reabrir) {
                <button
                  mat-flat-button
                  erpAtajo="E"
                  erpAtajoEtiqueta="Reabrir la factura"
                  (click)="reabrir(f)"
                  [disabled]="ocupado()"
                >
                  <mat-icon>restore</mat-icon> Reabrir
                </button>
              }
              @if (f.acciones.pagar) {
                <button
                  mat-flat-button
                  erpAtajo="P"
                  [erpAtajoEtiqueta]="
                    pagoAbierto() ? 'Ir al pago' : 'Pagar con comprobante de egreso'
                  "
                  (click)="abrirPago()"
                  [disabled]="ocupado()"
                >
                  <mat-icon>payments</mat-icon> Pagar
                </button>
              }
              @if (f.acciones.validar) {
                <button
                  mat-flat-button
                  erpAtajo="V"
                  erpAtajoEtiqueta="Validar"
                  (click)="validar(f)"
                  [disabled]="ocupado()"
                >
                  <mat-icon>check_circle</mat-icon> Validar
                </button>
              }
              @if (f.acciones.enviarDian) {
                <button
                  mat-flat-button
                  erpAtajo="T"
                  erpAtajoEtiqueta="Transmitir el documento a la DIAN"
                  (click)="enviarDian(f)"
                  [disabled]="ocupado()"
                >
                  <mat-icon>send</mat-icon> Enviar a la DIAN
                </button>
              }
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
                <small
                  >· Ref. proveedor <strong>{{ f.refProveedor }}</strong></small
                >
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
                  <dt>Pago debido en</dt>
                  <dd [class.negativo]="vencida(f)">{{ fecha(f.vencimiento) }}</dd>
                </div>
              }
              @if (f.condicionPago || f.modoPago) {
                <div>
                  <dt>Pago</dt>
                  <dd>
                    {{ f.condicionPago ?? '' }}{{ f.condicionPago && f.modoPago ? ' · ' : ''
                    }}{{ f.modoPago ?? '' }}
                  </dd>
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
              @if (totalConLoEscrito(); as v) {
                <small
                  class="virtual moneda"
                  matTooltip="Total aproximado con IVA si se guarda lo escrito en la grilla de productos"
                  >Con lo escrito: {{ pesos(v + '') }}</small
                >
              }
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
              <!-- Productos y totales llenan lo visible: la grilla es lo único que se desplaza. -->
              <div class="zona-lineas">
                @if (f.acciones.lineas) {
                  <div class="agregar">
                    <mat-form-field class="buscador">
                      <mat-label>Agregar producto</mat-label>
                      <mat-icon matIconPrefix>add</mat-icon>
                      <input
                        matInput
                        [ngModel]="buscar()"
                        (ngModelChange)="buscarProductos($event, f.id)"
                        [matAutocomplete]="autoProducto"
                        [disabled]="ocupado()"
                        placeholder="Referencia, nombre, código de barras o ref. del proveedor"
                        autocomplete="off"
                      />
                      <mat-autocomplete
                        #autoProducto="matAutocomplete"
                        [displayWith]="sinTexto"
                        (optionSelected)="agregarProducto(f, $event)"
                      >
                        @for (p of candidatos(); track p.id) {
                          <mat-option [value]="p">
                            <span class="opcion">
                              <span>{{ p.ref }} · {{ p.nombre }}</span>
                              <small>
                                @if (p.tarifa; as t) {
                                  Lista del proveedor: {{ pesos(t.precio)
                                  }}{{ +t.descuento ? ' − ' + numero(t.descuento) + ' %' : '' }}
                                } @else {
                                  Sin precio del proveedor
                                }
                                · IVA {{ numero(p.iva) }} %
                              </small>
                            </span>
                          </mat-option>
                        } @empty {
                          @if (buscar().trim().length >= 2) {
                            <mat-option disabled
                              >Sin productos para comprar con ese texto</mat-option
                            >
                          }
                        }
                      </mat-autocomplete>
                    </mat-form-field>
                    <button mat-stroked-button (click)="agregarLibre(f)" [disabled]="ocupado()">
                      <mat-icon>notes</mat-icon> Línea libre
                    </button>
                    <button
                      mat-stroked-button
                      (click)="recalcularRetenciones(f)"
                      [disabled]="ocupado()"
                      matTooltip="Vuelve a calcular retefuente, reteIVA y reteICA con la configuración actual del proveedor"
                    >
                      <mat-icon>calculate</mat-icon> Recalcular retenciones
                    </button>
                  </div>
                }
                <div class="grilla-lineas">
                  <ejs-grid
                    erpVistaGrilla="compras-ficha-factura-lineas"
                    #vistaL="vistaGrilla"
                    [dataSource]="filasLineas()"
                    locale="es"
                    height="100%"
                    [allowPaging]="f.lineas.length > 500"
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
                    [urlFila]="urlProducto"
                  >
                    <ng-template #toolbarTemplate>
                      <erp-barra-grilla
                        [vista]="vistaL"
                        [filtrosActivos]="filtrosL.filtros().size"
                        [exportable]="true"
                        [ocupado]="ocupado()"
                        (excel)="exportarLineas(vistaL, 'excel')"
                        (csv)="exportarLineas(vistaL, 'csv')"
                        (recargar)="recargarFicha()"
                        (quitarFiltros)="filtrosL.limpiar()"
                      >
                        <span class="conteo">{{ conteoLineas(f) }}</span>
                      </erp-barra-grilla>
                    </ng-template>
                    <e-columns>
                      <e-column field="producto" headerText="Producto" width="320">
                        <ng-template #template let-l>
                          <erp-celda-producto
                            [nombre]="l.nombre ?? l.descripcion"
                            [ref]="l.ref"
                            [idProducto]="l.idProducto"
                            [codigoBarras]="l.codigoBarras"
                          >
                            @if (l.regalo) {
                              <span class="chip">Regalo</span>
                            }
                            @if (l.centroCostos) {
                              <span class="pista">Centro de costos: {{ l.centroCostos }}</span>
                            }
                          </erp-celda-producto>
                        </ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna campo="producto" tipo="texto" [filtros]="filtrosL" />
                        </ng-template>
                      </e-column>
                      <e-column
                        field="cantidadN"
                        headerText="Cant."
                        width="90"
                        textAlign="Right"
                        type="number"
                      >
                        <ng-template #template let-l>{{ numero(l.cantidad) }}</ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna
                            campo="cantidadN"
                            tipo="numero"
                            [filtros]="filtrosL"
                          />
                        </ng-template>
                      </e-column>
                      <e-column
                        field="precioN"
                        headerText="Precio"
                        width="150"
                        textAlign="Right"
                        type="number"
                      >
                        <ng-template #template let-l>
                          {{ pesos(l.precio) }}
                          @if (l.precioAnterior; as pa) {
                            <span
                              class="pista"
                              [matTooltip]="'Precio unitario de la compra anterior: ' + pesos(pa)"
                              >Antes {{ pesos(pa) }}</span
                            >
                          }
                        </ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna campo="precioN" tipo="numero" [filtros]="filtrosL" />
                        </ng-template>
                      </e-column>
                      <e-column
                        field="descuentoTexto"
                        headerText="Desc."
                        width="110"
                        textAlign="Right"
                      >
                        <ng-template #template let-l>
                          {{
                            l.descuentoMonto
                              ? pesos(l.descuentoMonto)
                              : +l.descuento
                                ? numero(l.descuento) + ' %'
                                : ''
                          }}
                        </ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna
                            campo="descuentoTexto"
                            tipo="texto"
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
                        <ng-template #template let-l>{{ numero(l.iva) }}</ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna campo="ivaN" tipo="numero" [filtros]="filtrosL" />
                        </ng-template>
                      </e-column>
                      @for (c of impuestosLineas(); track c[0]) {
                        <e-column
                          [field]="c[0] + 'N'"
                          [headerText]="c[1]"
                          [allowFiltering]="false"
                          width="120"
                          textAlign="Right"
                          type="number"
                        >
                          <ng-template #template let-l>{{
                            l[c[0]] ? pesos(l[c[0]]) : ''
                          }}</ng-template>
                        </e-column>
                      }
                      <e-column
                        field="totalN"
                        headerText="Total"
                        width="140"
                        textAlign="Right"
                        type="number"
                      >
                        <ng-template #template let-l>{{ pesos(l.total) }}</ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna campo="totalN" tipo="numero" [filtros]="filtrosL" />
                        </ng-template>
                      </e-column>
                      @if (f.acciones.lineas) {
                        <e-column
                          field="acciones"
                          headerText="Acciones"
                          width="110"
                          textAlign="Center"
                          [allowFiltering]="false"
                          [allowSorting]="false"
                        >
                          <ng-template #template let-l>
                            <button
                              mat-icon-button
                              (click)="editarLinea(f, l.original)"
                              (keydown)="$event.stopPropagation()"
                              [disabled]="ocupado()"
                              [attr.aria-label]="'Cambiar ' + (l.ref ?? 'la línea')"
                              matTooltip="Cambiar"
                            >
                              <mat-icon>edit</mat-icon>
                            </button>
                            <button
                              mat-icon-button
                              (click)="quitarLinea(f, l.original)"
                              (keydown)="$event.stopPropagation()"
                              [disabled]="ocupado()"
                              [attr.aria-label]="'Quitar ' + (l.ref ?? 'la línea')"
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
              </div>
            }
            @case ('informacion') {
              <h3 class="primero">Pagos (comprobantes de egreso)</h3>
              @if (f.egresos.length === 0 && f.creditos.length === 0) {
                <p class="vacio">Sin pagos registrados.</p>
              } @else {
                <!-- Pocos registros: grilla sin barra, filtros ni exportar. -->
                <ejs-grid
                  [dataSource]="filasPagos()"
                  locale="es"
                  [allowSorting]="true"
                  [allowResizing]="true"
                  gridLines="Both"
                  [enableHover]="true"
                  (rowDataBound)="marcarAnulado($event)"
                >
                  <e-columns>
                    <e-column field="fecha" headerText="Fecha" width="150">
                      <ng-template #template let-p>{{
                        p.egreso ? fecha(p.fecha) : ''
                      }}</ng-template>
                    </e-column>
                    <e-column field="comprobante" headerText="Comprobante" width="260">
                      <ng-template #template let-p>
                        @if (p.egreso; as e) {
                          <a
                            href=""
                            class="enlace"
                            (click)="$event.preventDefault(); verEgreso(e.id)"
                            [title]="'Abrir el comprobante de egreso ' + e.ref"
                            >{{ e.ref }}</a
                          >
                          @if (e.observacion) {
                            <span class="pista">{{ e.observacion }}</span>
                          }
                        } @else if (p.credito; as c) {
                          {{ c.descripcion ?? 'Descuento aplicado' }}
                          @if (c.origen) {
                            (<a
                              [href]="'/v/facturas-proveedor/' + c.idOrigen"
                              target="_blank"
                              rel="noopener"
                              >{{ c.origen }}</a
                            >)
                          }
                        }
                      </ng-template>
                    </e-column>
                    <e-column field="estado" headerText="Estado" width="120">
                      <ng-template #template let-p>
                        @if (p.egreso; as e) {
                          <span class="chip" [attr.data-dian]="e.estado">{{
                            estadoEgreso[e.estado]
                          }}</span>
                        }
                      </ng-template>
                    </e-column>
                    <e-column field="medios" headerText="Medio de pago" width="180"> </e-column>
                    <e-column
                      field="valorN"
                      headerText="Valor"
                      width="160"
                      textAlign="Right"
                      type="number"
                    >
                      <ng-template #template let-p>
                        {{ pesos(p.valor) }}
                        @if (p.egreso && p.egreso.totalEgreso !== p.egreso.valor) {
                          <span class="pista">de {{ pesos(p.egreso.totalEgreso) }}</span>
                        }
                      </ng-template>
                    </e-column>
                    @if (f.acciones.anularEgreso) {
                      <e-column
                        field="acciones"
                        headerText="Anular"
                        width="130"
                        textAlign="Center"
                        [allowFiltering]="false"
                        [allowSorting]="false"
                      >
                        <ng-template #template let-p>
                          @if (p.egreso?.estado === 'validado') {
                            @if (p.egreso.id === ultimoEgresoValidado(f)) {
                              <button
                                mat-stroked-button
                                style="color: var(--mat-sys-error)"
                                erpAtajo="U"
                                erpAtajoEtiqueta="Anular el último comprobante de egreso"
                                (click)="anularEgreso(f, p.egreso)"
                                (keydown)="$event.stopPropagation()"
                                [disabled]="ocupado()"
                              >
                                <mat-icon>block</mat-icon> Anular
                              </button>
                            } @else {
                              <button
                                mat-stroked-button
                                style="color: var(--mat-sys-error)"
                                (click)="anularEgreso(f, p.egreso)"
                                (keydown)="$event.stopPropagation()"
                                [disabled]="ocupado()"
                              >
                                <mat-icon>block</mat-icon> Anular
                              </button>
                            }
                          }
                        </ng-template>
                      </e-column>
                    }
                  </e-columns>
                </ejs-grid>
                @if (hayNoValidados(f)) {
                  <p class="vacio">Solo los egresos validados cuentan como pagado.</p>
                }
              }

              @if (f.relacionadas.length > 0 || f.ordenes.length > 0) {
                <h3>Documentos relacionados</h3>
                <erp-documentos-relacionados
                  clave="compras-ficha-factura-relacionadas"
                  [documentos]="relacionadas()"
                />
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
            @case ('productos') {
              <erp-pedido-linea-orden
                documento="factura"
                [id]="f.id"
                [idProveedor]="f.idTercero"
                (guardado)="alGuardarGrilla(f.id)"
                (totalVirtual)="totalVirtual.set($event)"
              />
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
                    <strong
                      >{{ f.tipo === 'nota_ajuste' ? 'Nota de ajuste' : 'Documento soporte' }}
                      {{ estadoDian[d.estado].toLowerCase() }}</strong
                    >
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
                <erp-envios-dian [base]="'/api/web/compras/facturas/' + f.id" clave="CUDS" />
              } @else if (f.tipo === 'soporte' || f.tipo === 'nota_ajuste') {
                <p class="vacio">
                  {{ f.tipo === 'nota_ajuste' ? 'La nota de ajuste' : 'El documento soporte' }}
                  todavía no se ha enviado a la DIAN.
                </p>
                <erp-envios-dian [base]="'/api/web/compras/facturas/' + f.id" clave="CUDS" />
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
                    No se encontró en el listado de la DIAN (RADIAN) cargado, ni por CUFE ni por NIT
                    y número.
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
      </div>
      <!-- Documentos en pestañas junto al título: los que se crean (se conservan al cambiar de
           pestaña) y los ya creados (notas crédito y comprobantes de egreso), solo el que se mira. -->
      @if (notaAbierta()) {
        <erp-nota-credito-proveedor
          [class.oculta]="vista() !== 'nota-nueva'"
          [idFactura]="f.id"
          [refFactura]="f.ref"
          (creada)="notaCreada($event)"
          (cancelar)="cerrarNota()"
        />
      }
      @if (correoAbierto()) {
        <div class="vista-doc vista-correo" [class.oculta]="vista() !== 'correo-nuevo'">
          <erp-enviar-correo
            [incrustado]="true"
            [url]="'/api/web/compras/facturas/' + f.id + '/correo'"
            [documento]="nombreDocumento(f)"
            (cerrar)="cerrarCorreo()"
            (enviado)="alEnviarCorreo()"
          />
        </div>
      }
      @if (pagoAbierto() && f.idTercero) {
        <div class="vista-doc vista-pago" [class.oculta]="vista() !== 'pago-nuevo'">
          <header class="encabezado-pago">
            <mat-icon>payments</mat-icon>
            <div>
              <span class="tipo">Comprobante de egreso</span>
              <strong>Pago de la factura {{ f.ref }}</strong>
            </div>
          </header>
          <erp-pago-egreso-proveedor
            [idProveedor]="f.idTercero"
            [idFactura]="f.id"
            (registrado)="alPagar(f.id, $event)"
            (cancelar)="cerrarPago()"
          />
        </div>
      }
      @if (documentoVisto(); as d) {
        <div class="vista-doc documento">
          @if (d.tipo === 'nota') {
            <erp-ficha-factura-proveedor
              [id]="d.id"
              [anidada]="true"
              (cambiada)="alCambiarNota(f.id)"
            />
          } @else {
            <erp-ficha-egreso [id]="d.id" (cambiado)="alCambiarEgreso(f.id)" />
          }
        </div>
      }
    }
  `,
  styles: `
    .vista-factura {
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
    }
    .vista-doc.documento {
      padding: 0.5rem 0;
    }
    .vista-correo {
      display: flex;
      flex-direction: column;
      min-height: 0;
      overflow: auto;
    }
    .vista-pago {
      padding: 0.75rem 1rem;
      background: var(--erp-nota-fondo);
      border-top: 3px solid var(--erp-nota);
    }
    .vista-pago ::ng-deep .pago {
      margin: 0;
      padding: 0;
      border: 0;
    }
    /* El encabezado de la pestaña ya dice qué es. */
    .vista-pago ::ng-deep .pago > h3 {
      display: none;
    }
    .encabezado-pago {
      display: flex;
      align-items: center;
      gap: 0.6rem;
      margin-bottom: 0.5rem;
      color: var(--erp-nota);
    }
    .encabezado-pago div {
      display: flex;
      flex-direction: column;
    }
    .encabezado-pago .tipo {
      font-size: 0.75rem;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    h3.primero {
      margin-top: 0;
    }
    .pestanas-propias {
      flex: none;
      margin-bottom: 0.5rem;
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
    .agregar {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 0 0.75rem;
    }
    .agregar .buscador {
      flex: 1 1 24rem;
    }
    .opcion small {
      display: block;
      color: var(--mat-sys-on-surface-variant);
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .conteo {
      font-size: 0.85rem;
      font-weight: 500;
      color: var(--mat-sys-on-surface-variant);
      white-space: nowrap;
    }
    .enlace {
      color: var(--mat-sys-primary);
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
    ejs-grid ::ng-deep tr.anulado td.e-rowcell {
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
    /* Las grillas y bloques no se encogen: el panel se desplaza. */
    .panel > * {
      flex-shrink: 0;
    }
    h3 {
      margin: 1.25rem 0 0.5rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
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
  /** Pestaña al abrir (la factura recién creada abre la grilla de productos). */
  readonly pestanaInicial = input<PestanaFactura | null>(null);
  /** Va dentro de otra ficha (la nota en su pestaña): muestra ella misma sus pestañas. */
  readonly anidada = input(false);
  /** Título para el panel ("ref · proveedor"). */
  readonly cargada = output<string>();
  /** La cabecera cambió (para recargar el listado). */
  readonly cambiada = output<void>();
  /** El borrador se eliminó. */
  readonly eliminada = output<void>();
  /** Abrir otra factura (la nota de anulación recién creada). */
  readonly abrir = output<number>();
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  protected readonly ocupado = signal(false);
  /** Nota crédito (o de ajuste) en creación: va en su propia pestaña, junto al título. */
  readonly notaAbierta = signal(false);
  /** Pago con comprobante de egreso en creación, también en su pestaña. */
  readonly pagoAbierto = signal(false);
  /** Correo del documento soporte en preparación, también en su pestaña. */
  readonly correoAbierto = signal(false);
  /**
   * Lo que se ve a todo el espacio de la ficha: la factura, un documento en creación
   * ('nota-nueva', 'pago-nuevo') o uno ya creado ('nota-<id>', 'egreso-<id>').
   */
  readonly vista = signal<string>('factura');
  /** Pestañas junto al título para el panel lateral o la ventana (ver PestanasTitulo). */
  readonly pestanasTitulo = computed<PestanaTitulo[]>(() => {
    const f = this.f();
    const nota = f?.tipo === 'soporte' ? 'Nota de ajuste' : 'Nota crédito';
    return [
      ...(this.notaAbierta()
        ? [{ id: 'nota-nueva', texto: nota, icono: 'undo', cerrable: true }]
        : []),
      ...(this.pagoAbierto()
        ? [{ id: 'pago-nuevo', texto: 'Pagar', icono: 'payments', cerrable: true }]
        : []),
      ...(this.correoAbierto()
        ? [{ id: 'correo-nuevo', texto: 'Correo', icono: 'forward_to_inbox', cerrable: true }]
        : []),
      // Las notas crédito de la factura (tipo 2 de Dolibarr); en una nota, su factura no.
      ...(f?.relacionadas ?? [])
        .filter((r) => r.tipo === 2)
        .map((r) => ({
          id: `nota-${r.id}`,
          texto: r.ref,
          icono: 'undo',
          ayuda: `${this.tiposDolibarr[r.tipo] ?? 'Nota crédito'} ${r.ref}`,
          tono: 'documento' as const,
        })),
      ...(f?.egresos ?? []).map((e) => ({
        id: `egreso-${e.id}`,
        texto: e.ref,
        icono: 'payments',
        ayuda: `Comprobante de egreso ${e.ref}${e.estado === 'anulado' ? ' (anulado)' : ''}`,
        tono: 'documento' as const,
      })),
    ];
  });
  readonly pestanaActiva = computed(() => (this.vista() === 'factura' ? null : this.vista()));
  /** Nota o egreso ya creado que se está mirando. */
  protected readonly documentoVisto = computed(() => {
    const m = /^(nota|egreso)-(\d+)$/.exec(this.vista());
    return m ? { tipo: m[1] as 'nota' | 'egreso', id: Number(m[2]) } : null;
  });
  /** Ref. del borrador recién eliminado (la ficha queda vacía). */
  protected readonly eliminadaRef = signal<string | null>(null);

  protected readonly tipos = TIPOS_FACTURA_PROVEEDOR;
  protected readonly tipoDoc = tipoDocumentoCompra;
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

  /** Compra validada: sus propuestas de precio de venta en Precios › Cambios de precio. */
  protected verCambiosPrecio(f: FichaFacturaProveedor): boolean {
    return (
      (f.tipo === 'factura' || f.tipo === 'soporte' || f.tipo === 'reemplazo') &&
      f.estado !== 'borrador' &&
      f.estado !== 'abandonada' &&
      this.sesion.tiene('precios.price.read')
    );
  }
  protected readonly opcionesEgreso: OpcionFiltro[] = [
    ...Object.entries(this.estadoEgreso).map(([valor, texto]) => ({ valor, texto })),
    { valor: '', texto: 'Descuento aplicado' },
  ];
  // Grillas de líneas y pagos: montos como número solo para ordenar y filtrar.
  protected readonly filtrosL = new FiltrosGrilla();
  /** Doble clic o Ctrl+Enter en una línea: abre su producto. */
  protected readonly urlProducto = (l: { idProducto: number | null }): string | null =>
    l.idProducto ? `/v/productos/${l.idProducto}` : null;

  /** Órdenes de compra de la factura y documentos hechos sobre ella (notas crédito…). */
  protected readonly relacionadas = computed<DocumentoRelacionado[]>(() => {
    const f = this.f();
    if (!f) return [];
    return [
      ...f.ordenes.map((o) => ({
        clave: `o${o.id}`,
        documento: 'Orden de compra',
        ref: o.ref,
        url: `/v/ordenes-compra/${o.id}`,
        fecha: o.fecha,
        total: o.total,
      })),
      ...f.relacionadas.map((r) => ({
        clave: `f${r.id}`,
        documento: this.tiposDolibarr[r.tipo] ?? 'Factura',
        ref: r.ref,
        url: `/v/facturas-proveedor/${r.id}`,
        fecha: r.fecha,
        total: r.total,
      })),
    ];
  });

  protected readonly filasLineas = computed(() =>
    (this.f()?.lineas ?? [])
      .map((l) => ({
        ...l,
        producto: [l.ref, l.nombre ?? l.descripcion, l.codigoBarras].filter(Boolean).join(' '),
        cantidadN: Number(l.cantidad),
        precioN: Number(l.precio),
        descuentoTexto: l.descuentoMonto
          ? this.pesos(l.descuentoMonto)
          : +l.descuento
            ? `${this.numero(l.descuento)} %`
            : '',
        ivaN: Number(l.iva),
        totalN: Number(l.total),
        ...Object.fromEntries(IMPUESTOS_LINEA.map(([k]) => [`${k}N`, Number(l[k] ?? 0)])),
        original: l,
      }))
      .filter((l) => this.filtrosL.cumple(l as unknown as Record<string, unknown>)),
  );
  /** Pagos: los egresos y, después, los descuentos aplicados (notas crédito y anticipos). */
  protected readonly filasPagos = computed(() => {
    const f = this.f();
    if (!f) return [];
    return [
      ...f.egresos.map((e) => ({
        clave: `e${e.id}`,
        fecha: e.fecha,
        comprobante: `${e.ref} ${e.observacion ?? ''}`.trim(),
        estado: e.estado as string,
        medios: e.medios ?? '',
        valor: e.valor,
        valorN: Number(e.valor),
        egreso: e,
        credito: null,
      })),
      ...f.creditos.map((c) => ({
        clave: `c${c.id}`,
        fecha: null,
        comprobante: `${c.descripcion ?? 'Descuento aplicado'} ${c.origen ?? ''}`.trim(),
        estado: '',
        medios: '',
        valor: c.valor,
        valorN: Number(c.valor),
        egreso: null,
        credito: c,
      })),
    ];
  });

  /** Impuestos especiales que tiene alguna línea: una columna por cada uno. */
  protected readonly impuestosLineas = computed(() => {
    const lineas = this.f()?.lineas ?? [];
    return IMPUESTOS_LINEA.filter(([k]) => lineas.some((l) => l[k] !== null && l[k] !== undefined));
  });

  /** «35 productos en esta factura» a la izquierda de la barra de las líneas. */
  protected conteoLineas(f: FichaFacturaProveedor): string {
    const n = f.lineas.length;
    const doc =
      f.tipo === 'soporte'
        ? 'este documento'
        : f.tipo === 'nota_ajuste'
          ? 'esta nota'
          : f.tipo === 'nota_credito'
            ? 'esta nota'
            : 'esta factura';
    return `${n.toLocaleString('es-CO')} ${n === 1 ? 'producto' : 'productos'} en ${doc}`;
  }

  /** El comprobante de egreso de un pago, en su pestaña junto al título. */
  protected verEgreso(id: number): void {
    this.vista.set(`egreso-${id}`);
  }
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly pestana = signal<PestanaFactura>('factura');
  /** Total con lo escrito sin guardar en la grilla de productos (gris bajo el Total). */
  protected readonly totalVirtual = signal<number | null>(null);
  /** Fuera de la grilla lo escrito sin guardar ya se perdió: no se muestra. */
  protected readonly totalConLoEscrito = computed(() =>
    this.pestana() === 'productos' ? this.totalVirtual() : null,
  );

  constructor() {
    // Licencia y estilos de Syncfusion antes de crear las grillas (la ventana /v/ no pasa por el
    // listado, que era quien los cargaba).
    inject(Syncfusion).preparar();
    inject(DestroyRef).onDestroy(() => clearTimeout(this.espera));
    effect(() => {
      const id = this.id();
      untracked(() => {
        this.pestana.set(this.pestanaInicial() ?? 'factura');
        this.notaAbierta.set(false);
        this.pagoAbierto.set(false);
        this.correoAbierto.set(false);
        this.vista.set('factura');
        this.totalVirtual.set(null);
        void this.cargar(id);
      });
    });
  }

  /** La grilla guardó: totales y líneas nuevas en la ficha y en el listado. */
  protected async alGuardarGrilla(id: number): Promise<void> {
    this.totalVirtual.set(null);
    this.cambiada.emit();
    await this.cargar(id);
  }

  protected abrirNota(): void {
    this.notaAbierta.set(true);
    this.vista.set('nota-nueva');
  }

  protected abrirPago(): void {
    this.pagoAbierto.set(true);
    this.vista.set('pago-nuevo');
  }

  /** Pestaña elegida junto al título: `null` es la factura. */
  elegirPestana(id: string | null): void {
    this.vista.set(id !== null && this.pestanasTitulo().some((p) => p.id === id) ? id : 'factura');
  }

  /** La × de una pestaña: solo las de documentos en creación se cierran. */
  cerrarPestana(id: string): void {
    if (id === 'nota-nueva') this.cerrarNota();
    if (id === 'pago-nuevo') this.cerrarPago();
    if (id === 'correo-nuevo') this.cerrarCorreo();
  }

  protected abrirCorreo(): void {
    this.correoAbierto.set(true);
    this.vista.set('correo-nuevo');
  }

  cerrarCorreo(): void {
    this.correoAbierto.set(false);
    if (this.vista() === 'correo-nuevo') this.vista.set('factura');
  }

  /** El correo quedó en la cola: su pestaña sigue abierta con el historial del documento. */
  protected alEnviarCorreo(): void {
    this.cambiada.emit();
  }

  protected nombreDocumento(f: FichaFacturaProveedor): string {
    return `${nombreSoporte(f)} ${f.ref}`;
  }

  cerrarNota(): void {
    this.notaAbierta.set(false);
    if (this.vista() === 'nota-nueva') this.vista.set('factura');
  }

  cerrarPago(): void {
    this.pagoAbierto.set(false);
    if (this.vista() === 'pago-nuevo') this.vista.set('factura');
  }

  /** Creada la nota (en borrador), su pestaña pasa a mostrarla para revisarla y validarla. */
  protected async notaCreada(r: NotaProveedorCreada): Promise<void> {
    this.cerrarNota();
    this.aviso.open(
      `${r.soporte ? 'Nota de ajuste' : 'Nota crédito'} ${r.ref} creada en borrador.`,
      'Cerrar',
      { duration: 5000 },
    );
    this.cambiada.emit();
    await this.cargar(this.id());
    this.vista.set(`nota-${r.id}`);
  }

  /** La nota abierta en su pestaña cambió (validada, anulada…): la factura se recarga. */
  protected async alCambiarNota(id: number): Promise<void> {
    this.cambiada.emit();
    await this.cargar(id);
  }

  /** Se anuló el egreso abierto en su pestaña: la factura vuelve a quedar pendiente. */
  protected async alCambiarEgreso(id: number): Promise<void> {
    this.cambiada.emit();
    await this.cargar(id);
  }

  /**
   * "Anular" de integros: la nota crédito de anulación en borrador por lo que falta devolver; se
   * abre para revisarla y validarla (al validarla se cruza con la factura por lo pendiente).
   */
  protected async anularConNota(f: FichaFacturaProveedor): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Anular la factura con nota crédito',
      mensaje: `¿Anular ${f.ref}${f.refProveedor ? ` (${f.refProveedor})` : ''}? Se crea una nota crédito en borrador por lo que falta devolver de la factura. La factura y sus asientos no se tocan: al validar la nota, esta revierte la compra y se cruza con la factura por lo que tenga pendiente.`,
      aceptar: 'Crear la nota de anulación',
      peligro: true,
      icono: 'cancel',
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.anularConNota(f.id);
      this.aviso.open(
        `Nota crédito ${r.ref} creada en borrador ${r.parcial ? 'por lo que faltaba devolver' : 'por el total'}. Valídela para cruzarla con la factura.`,
        'Cerrar',
        { duration: 8000 },
      );
      this.cambiada.emit();
      this.abrir.emit(r.id);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  /** Abandonar ("Abandonar" de integros): el motivo en un diálogo; se borra su asiento. */
  protected async abandonar(f: FichaFacturaProveedor): Promise<void> {
    const d = await firstValueFrom(
      this.dialogo
        .open<
          DialogoAnularNota,
          DatosMotivoCierre,
          { motivo: 'badsupplier' | 'abandon'; comentario: string }
        >(DialogoAnularNota, {
          data: {
            ref: f.ref,
            titulo: `Abandonar la factura ${f.ref}`,
            ayuda:
              'Se borra su asiento contable y la factura queda abandonada (sin pagos, egresos ni notas crédito). "Reabrir" la valida de nuevo. Si ya tuvo movimiento, use "Anular con nota crédito".',
            boton: 'Abandonar',
          },
          width: '36rem',
          maxWidth: '95vw',
        })
        .afterClosed(),
    );
    if (!d) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.abandonar(f.id, d);
      this.aviso.open(`Factura ${r.ref} abandonada: se borró su asiento.`, 'Cerrar', {
        duration: 6000,
      });
      this.cambiada.emit();
      await this.cargar(f.id);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  /** Reabrir la factura abandonada: se valida de nuevo (asiento, retenciones). */
  protected async reabrir(f: FichaFacturaProveedor): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Reabrir la factura',
      mensaje: `¿Reabrir ${f.ref}? Se valida de nuevo, como la primera vez: retenciones y asiento con la fecha de la factura (y se elimina la nota crédito de anulación que siga en borrador). Los pagos que se desvincularon al anularla no se recuperan.`,
      aceptar: 'Reabrir',
      icono: 'restore',
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.reabrir(f.id);
      const avisos = r.avisos.length > 0 ? ` Aviso: ${r.avisos.join(' ')}` : '';
      this.aviso.open(`Factura ${r.ref} reabierta y validada.${avisos}`, 'Cerrar', {
        duration: 8000,
      });
      this.cambiada.emit();
      await this.cargar(f.id);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  /** Anular la nota crédito: el motivo en un diálogo; el asiento contrario queda con fecha de hoy. */
  protected async anularNota(f: FichaFacturaProveedor): Promise<void> {
    const d = await firstValueFrom(
      this.dialogo
        .open<
          DialogoAnularNota,
          { ref: string },
          { motivo: 'badsupplier' | 'abandon'; comentario: string }
        >(DialogoAnularNota, { data: { ref: f.ref }, width: '36rem', maxWidth: '95vw' })
        .afterClosed(),
    );
    if (!d) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.anularNota(f.id, d);
      this.aviso.open(`Nota crédito ${r.ref} anulada.`, 'Cerrar', { duration: 6000 });
      this.cambiada.emit();
      await this.cargar(f.id);
    } catch (e) {
      const msg = mensajeDeError(e);
      // El intento bloqueado queda en la nota privada: se recarga para verlo (sin perder el error).
      await this.cargar(f.id);
      this.error.set(msg);
    } finally {
      this.ocupado.set(false);
    }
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
    const { valores, ciius, ...opciones } = edicion;
    const cambios = await firstValueFrom(
      this.dialogo
        .open<DialogoCabeceraFactura, DatosCabeceraFactura, Partial<CabeceraFacturaProveedor>>(
          DialogoCabeceraFactura,
          { data: { ref: f.ref, opciones, valores, ciius }, width: '46rem', maxWidth: '95vw' },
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

  // ── Líneas y retenciones (borrador) ──

  protected readonly buscar = signal('');
  protected readonly candidatos = signal<ProductoCompra[]>([]);
  protected readonly sinTexto = () => '';
  private espera: ReturnType<typeof setTimeout> | undefined;
  private peticion = 0;

  protected buscarProductos(texto: string | ProductoCompra, id: number): void {
    if (typeof texto !== 'string') return;
    this.buscar.set(texto);
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.pedirProductos(texto.trim(), id), 250);
  }

  private async pedirProductos(texto: string, id: number): Promise<void> {
    const numero = ++this.peticion;
    if (texto.length < 2) {
      this.candidatos.set([]);
      return;
    }
    try {
      const r = await this.api.productos(id, texto);
      if (numero === this.peticion) this.candidatos.set(r);
    } catch (e) {
      if (numero === this.peticion) this.error.set(mensajeDeError(e));
    }
  }

  private dialogoLinea<T>(datos: DatosLineaFactura): Promise<T | undefined> {
    return firstValueFrom(
      this.dialogo
        .open<DialogoLineaFactura, DatosLineaFactura, T>(DialogoLineaFactura, { data: datos })
        .afterClosed(),
    );
  }

  protected async agregarProducto(
    f: FichaFacturaProveedor,
    e: MatAutocompleteSelectedEvent,
  ): Promise<void> {
    const p = e.option.value as ProductoCompra;
    this.buscar.set('');
    this.candidatos.set([]);
    const l = await this.dialogoLinea<Omit<LineaNuevaFactura, 'idProducto'>>({
      titulo: `${p.ref} · ${p.nombre}`,
      nueva: true,
      libre: false,
      cantidad: '1',
      precio: p.tarifa ? decimalCorto(p.tarifa.precio) : '',
      descuento: p.tarifa && +p.tarifa.descuento ? decimalCorto(p.tarifa.descuento) : '',
      iva: decimalCorto(p.iva),
      descripcion: '',
      precioLista: p.tarifa ? this.pesos(p.tarifa.precio) : null,
    });
    if (!l) return;
    await this.ejecutarLinea(f, () => this.api.agregarLinea(f.id, { idProducto: p.id, ...l }));
  }

  protected async agregarLibre(f: FichaFacturaProveedor): Promise<void> {
    const l = await this.dialogoLinea<Omit<LineaNuevaFactura, 'idProducto'>>({
      titulo: 'Línea libre',
      nueva: true,
      libre: true,
      cantidad: '1',
      precio: '',
      descuento: '',
      iva: '0',
      descripcion: '',
    });
    if (!l) return;
    await this.ejecutarLinea(f, () => this.api.agregarLinea(f.id, { idProducto: null, ...l }));
  }

  protected async editarLinea(f: FichaFacturaProveedor, x: Linea): Promise<void> {
    const c = await this.dialogoLinea<CambiosLineaFactura>({
      titulo: x.ref ? `${x.ref} · ${x.nombre ?? ''}` : 'Línea libre',
      nueva: false,
      libre: !x.idProducto,
      cantidad: decimalCorto(x.cantidad),
      // En la nota crédito el precio se guarda negativo y se escribe en positivo.
      precio: decimalCorto(
        f.tipo === 'nota_credito' || f.tipo === 'nota_ajuste'
          ? x.precio.replace(/^-/, '')
          : x.precio,
      ),
      descuento: +x.descuento ? decimalCorto(x.descuento) : '',
      iva: decimalCorto(x.iva),
      descripcion: x.descripcion ?? '',
    });
    if (!c || Object.keys(c).length === 0) return;
    await this.ejecutarLinea(f, () => this.api.editarLinea(f.id, x.id, c));
  }

  protected async quitarLinea(f: FichaFacturaProveedor, x: Linea): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Quitar la línea',
      mensaje: `¿Quitar ${x.ref ?? x.nombre ?? x.descripcion ?? 'la línea'} de ${f.ref}?`,
      aceptar: 'Quitar',
      peligro: true,
    });
    if (!ok) return;
    await this.ejecutarLinea(f, () => this.api.quitarLinea(f.id, x.id), 'Línea quitada.');
  }

  protected async recalcularRetenciones(f: FichaFacturaProveedor): Promise<void> {
    await this.ejecutarLinea(
      f,
      () => this.api.recalcularRetenciones(f.id),
      'Retenciones recalculadas.',
    );
  }

  /** Guarda, recarga la ficha (totales y retenciones nuevos) y avisa al listado. */
  private async ejecutarLinea(
    f: FichaFacturaProveedor,
    accion: () => Promise<unknown>,
    aviso?: string,
  ): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await accion();
      if (aviso) this.aviso.open(aviso, 'Cerrar', { duration: 5000 });
      this.cambiada.emit();
      await this.cargar(f.id);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  /**
   * Validar: asigna el consecutivo, actualiza precios de proveedor y costos, deja las propuestas
   * de precio, recalcula las retenciones y registra el asiento contable. Si algo no pasa, no queda
   * nada hecho y se muestra el motivo.
   */
  protected async validar(f: FichaFacturaProveedor): Promise<void> {
    if (f.tipo === 'soporte' || f.tipo === 'nota_ajuste') return this.validarSoporte(f);
    const nota = f.tipo === 'nota_credito';
    const ok = await confirmar(this.dialogo, {
      titulo: nota ? 'Validar la nota crédito' : 'Validar la factura',
      mensaje: nota
        ? `¿Validar ${f.ref}${f.refProveedor ? ` (${f.refProveedor})` : ''} de ${f.tercero ?? 'este proveedor'} por ${this.pesos(f.total)}? Se asigna el consecutivo (SA) y se registra el asiento contable de la nota (no cambia precios de compra ni inventario).`
        : `¿Validar ${f.ref}${f.refProveedor ? ` (${f.refProveedor})` : ''} de ${f.tercero ?? 'este proveedor'} por ${this.pesos(f.total)}? Se asigna el consecutivo, se actualizan los precios de compra y se registra el asiento contable.`,
      aceptar: 'Validar',
      icono: 'check_circle',
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.validar(f.id);
      const avisos = r.avisos.length > 0 ? ` Aviso: ${r.avisos.join(' ')}` : '';
      this.aviso.open(
        `${nota ? 'Nota crédito' : 'Factura'} ${r.ref} validada.${avisos}`,
        'Cerrar',
        { duration: 8000 },
      );
      this.cambiada.emit();
      await this.cargar(f.id);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  /**
   * Enviar ya el documento soporte a la DIAN (si nunca se armó o fue rechazado, se arma de nuevo).
   * La respuesta de la DIAN queda en la pestaña DIAN.
   */
  protected async enviarDian(f: FichaFacturaProveedor): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Enviar a la DIAN',
      mensaje: `¿Enviar ahora ${nombreSoporte(f)} ${f.ref} a la DIAN?${f.soporte?.estado === 'rechazado' ? ' Fue rechazado: se prepara de nuevo con la fecha de hoy.' : ''}`,
      aceptar: 'Enviar',
      icono: 'send',
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.enviarDian(f.id);
      this.aviso.open(
        r.aceptado
          ? `La DIAN aceptó ${nombreSoporte(f)} ${f.ref}.`
          : `${r.resultado}: ${r.mensaje}`,
        'Cerrar',
        { duration: 10000 },
      );
      this.cambiada.emit();
      await this.cargar(f.id);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  /**
   * Validar un documento soporte: se elige la resolución de la DIAN (con la ref que dará cada una);
   * sin ninguna vigente no se puede (la empresa no está habilitada o la resolución venció).
   */
  private async validarSoporte(f: FichaFacturaProveedor): Promise<void> {
    this.error.set(null);
    let resoluciones: ResolucionSoporte[];
    try {
      resoluciones = await this.api.resolucionesSoporte(f.id);
    } catch (e) {
      this.error.set(mensajeDeError(e));
      return;
    }
    if (resoluciones.length === 0) {
      this.error.set(
        f.tipo === 'nota_ajuste'
          ? 'No hay una resolución de notas de ajuste del documento soporte activa y vigente para asignar el consecutivo. Configure una en Facturación electrónica > Documento soporte.'
          : 'No hay una resolución de documento soporte activa y vigente para asignar el consecutivo. Configure una en Facturación electrónica > Documento soporte.',
      );
      return;
    }
    const idResolucion = await firstValueFrom(
      this.dialogo
        .open<ValidarDocumentoSoporte, DatosValidarSoporte, number>(ValidarDocumentoSoporte, {
          data: {
            mensaje: `¿Validar ${f.ref}${f.refProveedor ? ` (${f.refProveedor})` : ''} de ${f.tercero ?? 'este proveedor'} por ${this.pesos(f.total)}?`,
            resoluciones,
            nota: f.tipo === 'nota_ajuste',
          },
          width: '32rem',
        })
        .afterClosed(),
    );
    if (!idResolucion) return;
    this.ocupado.set(true);
    try {
      const r = await this.api.validar(f.id, idResolucion);
      const avisos = r.avisos.length > 0 ? ` Aviso: ${r.avisos.join(' ')}` : '';
      const dian = r.dian?.listo ? ' Quedó listo para enviarse a la DIAN.' : '';
      const nombre = f.tipo === 'nota_ajuste' ? 'Nota de ajuste' : 'Documento soporte';
      const genero = f.tipo === 'nota_ajuste' ? 'validada' : 'validado';
      this.aviso.open(`${nombre} ${r.ref} ${genero}.${dian}${avisos}`, 'Cerrar', {
        duration: 10000,
      });
      this.cambiada.emit();
      await this.cargar(f.id);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  /** Registrado el pago, su pestaña pasa a mostrar el comprobante de egreso creado. */
  protected async alPagar(id: number, r: EgresoRegistrado): Promise<void> {
    this.cerrarPago();
    const pagadas = r.pagadas.length;
    this.aviso.open(
      `Comprobante de egreso ${r.ref} registrado.${pagadas > 0 ? ` ${pagadas === 1 ? 'Una factura quedó pagada' : `${pagadas} facturas quedaron pagadas`}.` : ''}`,
      'Cerrar',
      { duration: 8000 },
    );
    this.cambiada.emit();
    await this.cargar(id);
    if (this.f()?.egresos.some((e) => e.id === r.idEgreso)) this.vista.set(`egreso-${r.idEgreso}`);
  }

  /** El egreso validado más reciente: lleva la letra U. */
  protected ultimoEgresoValidado(f: FichaFacturaProveedor): number | null {
    return f.egresos.filter((e) => e.estado === 'validado').at(-1)?.id ?? null;
  }

  /**
   * Anular un comprobante de egreso (api_contabilidad anularPago): quita el dinero del banco y el
   * asiento (o registra el contrario si el mes está cerrado) y la factura vuelve a quedar pendiente.
   */
  protected async anularEgreso(
    f: FichaFacturaProveedor,
    e: FichaFacturaProveedor['egresos'][number],
  ): Promise<void> {
    const otras =
      e.totalEgreso !== e.valor
        ? ' El egreso paga también otras facturas: todas vuelven a quedar pendientes.'
        : '';
    const ok = await confirmar(this.dialogo, {
      titulo: 'Anular el comprobante de egreso',
      mensaje: `¿Anular ${e.ref} por ${this.pesos(e.totalEgreso)}? Se quita la salida de dinero del banco y su asiento contable, y ${f.ref} vuelve a quedar pendiente de pago.${otras}`,
      aceptar: 'Anular',
      peligro: true,
      icono: 'block',
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.anularEgreso(e.id);
      this.aviso.open(`${r.ref}: ${r.mensaje}`, 'Cerrar', { duration: 8000 });
      this.cambiada.emit();
      await this.cargar(f.id);
    } catch (err) {
      this.error.set(mensajeDeError(err));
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

  /** Botón Recargar de las grillas: la ficha de nuevo. */
  protected recargarFicha(): void {
    const f = this.f();
    if (f) void this.cargar(f.id);
  }

  /** Egreso anulado: la fila tachada. */
  protected marcarAnulado(e: RowDataBoundEventArgs): void {
    if ((e.data as { estado?: string } | undefined)?.estado === 'anulado') {
      e.row?.classList.add('anulado');
    }
  }

  protected exportarLineas(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filasLineas().map(({ original: _o, ...l }) => l),
      `factura-proveedor-${this.f()?.ref ?? ''}-lineas`,
    );
  }

  private async cargar(id: number): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const f = await this.api.ficha(id);
      if (this.f()?.id !== f.id) {
        this.notaAbierta.set(false);
        this.pagoAbierto.set(false);
        this.correoAbierto.set(false);
        this.vista.set('factura');
      }
      this.f.set(f);
      // La grilla solo existe en borrador editable.
      if (!this.pestanas().some((p) => p.id === this.pestana())) this.pestana.set('factura');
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
      { id: 'informacion', texto: 'Pagos e información' },
      // La grilla por línea es de facturas (la nota crédito cambia sus líneas en la tabla).
      ...(this.f()?.acciones.lineas &&
      this.f()?.tipo !== 'nota_credito' &&
      this.f()?.tipo !== 'nota_ajuste'
        ? [{ id: 'productos' as const, texto: 'Productos por línea' }]
        : []),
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
