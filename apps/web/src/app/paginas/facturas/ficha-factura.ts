import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  forwardRef,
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
import {
  FilterService,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { DocumentosFicha, EventosFicha, horaAmPm } from '../../nucleo/pestanas-ficha';
import { ResumenFicha } from '../../nucleo/resumen-ficha';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { formatoPesos } from '../terceros/formato-tercero';
import {
  ESTADOS_DIAN,
  ESTADOS_FACTURA,
  FacturasApi,
  type FichaFactura,
  TIPOS_FACTURA,
  tipoDocumentoVenta,
  TIPOS_FACTURACION,
} from './facturas-api';
import { PestanaCostosFactura } from './costos-factura';
import { type DocumentoRelacionado, DocumentosRelacionados } from './documentos-relacionados';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { PestanaMovimientosFactura } from './movimientos-factura';
import { RegistrarPago } from './registrar-pago';
import { NotaCreditoFactura } from './nota-credito-factura';
import type { PestanaTitulo } from '../../nucleo/pestanas-titulo';
import { Atajo } from '../../nucleo/atajos/atajo';
import type { NotaCreditoRegistrada, PagoRegistrado } from './facturas-api';
import { FichaRecibo } from '../recibos/ficha-recibo';
import { RecibosApi, type ReciboDeFactura } from '../recibos/recibos-api';
import { CeldaProducto } from '../../nucleo/celda-producto';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { MetodosPagoCelda } from './metodos-pago-celda';
import type { EnvioDianFactura } from './facturas-api';

export type PestanaFacturaVenta =
  | 'factura'
  | 'informacion'
  | 'movimientos'
  | 'costos'
  | 'dian'
  | 'documentos'
  | 'eventos';

/** Línea de la grilla: el texto del producto y los números solo para ordenar y filtrar. */
type FilaLinea = FichaFactura['lineas'][number] & {
  producto: string;
  cantidadN: number;
  precioN: number;
  descuentoN: number;
  ivaN: number;
  totalN: number;
};

/** Pago o crédito aplicado (fila de la grilla de pagos). */
interface FilaPago {
  clave: string;
  fecha: string | null;
  fechaIso: string | null;
  referencia: string;
  modo: string;
  cuenta: string;
  valor: string;
  valorN: number;
  /** Recibo de caja del pago (con el permiso de recibos). */
  idRecibo: number | null;
  recibo: string | null;
}

/** Impuestos especiales de las líneas (columna solo si alguna línea lo tiene). */
const IMPUESTOS_LINEA = [
  ['impuestoConsumo', 'Imp. consumo'],
  ['icui', 'ICUI'],
  ['ibua', 'IBUA'],
  ['icl', 'ICL'],
  ['adv', 'ADV'],
  ['otrosImpuestos', 'Otros imp.'],
] as const;

/**
 * Ficha de una factura de venta en consulta (la ficha de integros, compta/facture/card.php, en
 * lectura): resumen y cabecera fijos (cliente, fechas, condiciones e importes con lo pagado),
 * líneas, totales con retenciones e impuestos, pagos, notas crédito, movimientos contables,
 * costos y utilidad, estado DIAN, PDF, documentos y eventos.
 *
 * Las líneas y los pagos (con los créditos aplicados) van en grillas con filtros por columna,
 * exportar y vista (claves `factura-lineas` y `factura-pagos`); los totales, bajo cada grilla.
 */

@Component({
  selector: 'erp-ficha-factura',
  imports: [
    CeldaProducto,
    BarraGrilla,
    ClicFila,
    DocumentosRelacionados,
    FiltroColumnaComponente,
    GridModule,
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    MatTabsModule,
    MatTooltipModule,
    VistaGrilla,
    DocumentosFicha,
    EventosFicha,
    RegistrarPago,
    MetodosPagoCelda,
    PanelLateral,
    NotaCreditoFactura,
    FichaRecibo,
    forwardRef(() => FichaFacturaComponente),
    Atajo,
    ResumenFicha,
    PestanaMovimientosFactura,
    PestanaCostosFactura,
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
    @if (f(); as f) {
      <!-- La factura; con la nota crédito abierta en su pestaña queda oculta (conserva su estado). -->
      <div class="vista-factura" [class.oculta]="vista() !== 'factura'">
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
        [tipoDocumento]="tipoDoc(f.tipo)"
        [inactivo]="f.estado === 'abandonada' || f.estado === 'borrador'"
      >
        <span class="chip" [attr.data-estado]="f.estado">{{ estados[f.estado] }}</span>
        <span class="chip" [attr.data-dian]="f.estadoDian">DIAN: {{ dian[f.estadoDian] }}</span>
        @if (f.extras.errorContable) {
          <span class="chip" data-dian="rechazada">Sin contabilizar</span>
        }
        <ng-container acciones>
          @if (puedeNotaCredito(f)) {
            <button
              mat-stroked-button
              erpAtajo="D"
              [erpAtajoEtiqueta]="notaAbierta() ? 'Ir a la nota crédito' : 'Nota crédito de la factura'"
              (click)="abrirNota()"
            >
              <mat-icon>undo</mat-icon> Nota crédito
            </button>
          }
          @if (puedePagar(f)) {
            <button
              mat-stroked-button
              erpAtajo="P"
              [erpAtajoEtiqueta]="pagoAbierto() ? 'Ir al pago' : 'Registrar pago (recibo de caja)'"
              (click)="abrirPago()"
            >
              <mat-icon>payments</mat-icon> Registrar pago
            </button>
          }
          @if (f.estado !== 'borrador') {
            <a
              mat-flat-button
              [href]="'/api/web/facturas/' + f.id + '/pdf'"
              target="_blank"
              rel="noopener"
            >
              <mat-icon>picture_as_pdf</mat-icon> PDF
            </a>
            @if (f.estadoDian !== 'sin') {
              <a
                mat-stroked-button
                [href]="'/api/web/facturas/' + f.id + '/zip'"
                download
                erpAtajo="Z"
                erpAtajoEtiqueta="Descargar el ZIP de la DIAN"
              >
                <mat-icon>folder_zip</mat-icon> ZIP
              </a>
            }
          }
        </ng-container>
      </erp-resumen-ficha>

      <div class="cabecera">
        <div class="izquierda">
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
            <dt>Pago debido en</dt>
            <dd>{{ fecha(f.vencimiento) }}</dd>
          </div>
          <div>
            <dt>Condición de pago</dt>
            <dd>{{ f.condicionPago ?? '—' }}</dd>
          </div>
          <div>
            <dt>Método de pago</dt>
            <dd>
              @if (f.resumenPago) {
                <erp-metodos-pago-celda [resumen]="f.resumenPago" />
              } @else {
                {{ f.modoPago ?? '—' }}
              }
            </dd>
          </div>
          @if (f.resumenPago?.efectivo; as e) {
            <div>
              <dt>Efectivo recibido</dt>
              <dd>{{ pesos(e.recibido) }}</dd>
            </div>
            <div>
              <dt>Regreso</dt>
              <dd>{{ pesos(e.cambio) }}</dd>
            </div>
          }
          @if (f.cuentaBancaria) {
            <div>
              <dt>Cuenta bancaria</dt>
              <dd>{{ f.cuentaBancaria }}</dd>
            </div>
          }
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
          @for (o of f.otrosDatos ?? []; track o.etiqueta) {
            <div>
              <dt>{{ o.etiqueta }}</dt>
              <dd>
                {{ o.tipo === 'fecha' ? fecha(o.valor) : o.tipo === 'numero' ? numero(o.valor) : o.valor }}
              </dd>
            </div>
          }
          @if (f.extras.notaFacturacion) {
            <div class="ancho">
              <dt>Nota de la factura</dt>
              <dd class="nota">{{ f.extras.notaFacturacion }}</dd>
            </div>
          }
        </dl>
        <!-- Pestañas dentro del resumen (sin fila propia), como en la ficha de compra. -->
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
            <!-- Ítems a la altura visible del panel: la grilla tiene su propio desplazamiento. -->
            <div class="zona-lineas">
            <div class="grilla-lineas">
            <ejs-grid
              erpVistaGrilla="factura-lineas"
              #vistaLineas="vistaGrilla"
              [dataSource]="lineasVista()"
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
                  [vista]="vistaLineas"
                  [filtrosActivos]="filtrosLineas.filtros().size"
                  [exportable]="true"
                  [ocupado]="cargando()"
                  (excel)="exportarLineas(vistaLineas, 'excel')"
                  (csv)="exportarLineas(vistaLineas, 'csv')"
                  (recargar)="recargar()"
                  (quitarFiltros)="filtrosLineas.limpiar()"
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
                    />
                  </ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="producto" tipo="texto" [filtros]="filtrosLineas" />
                  </ng-template>
                </e-column>
                <e-column
                  field="cantidadN"
                  headerText="Cant."
                  width="100"
                  textAlign="Right"
                  type="number"
                >
                  <ng-template #template let-l>{{ numero(l.cantidad) }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="cantidadN" tipo="numero" [filtros]="filtrosLineas" />
                  </ng-template>
                </e-column>
                <e-column
                  field="precioN"
                  headerText="Precio"
                  width="140"
                  textAlign="Right"
                  type="number"
                >
                  <ng-template #template let-l>{{ pesos(l.precio) }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="precioN" tipo="numero" [filtros]="filtrosLineas" />
                  </ng-template>
                </e-column>
                <e-column
                  field="descuentoN"
                  headerText="Desc. %"
                  width="100"
                  textAlign="Right"
                  type="number"
                >
                  <ng-template #template let-l>{{
                    +l.descuento ? numero(l.descuento) : ''
                  }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna
                      campo="descuentoN"
                      tipo="numero"
                      [filtros]="filtrosLineas"
                    />
                  </ng-template>
                </e-column>
                <e-column
                  field="ivaN"
                  headerText="IVA %"
                  width="90"
                  textAlign="Right"
                  type="number"
                >
                  <ng-template #template let-l>{{ numero(l.iva) }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="ivaN" tipo="numero" [filtros]="filtrosLineas" />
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
                    <ng-template #template let-l>{{ l[c[0]] ? pesos(l[c[0]]) : '' }}</ng-template>
                  </e-column>
                }
                <e-column
                  field="totalN"
                  headerText="Total"
                  width="150"
                  textAlign="Right"
                  type="number"
                >
                  <ng-template #template let-l>{{ pesos(l.total) }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="totalN" tipo="numero" [filtros]="filtrosLineas" />
                  </ng-template>
                </e-column>
              </e-columns>
            </ejs-grid>
            </div>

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
            </div>

          }
          @case ('informacion') {
            <h3 class="primero">Pagos y créditos</h3>
            @if (f.pagos.length === 0 && f.creditos.length === 0) {
              <p class="vacio">Sin pagos registrados.</p>
            } @else {
              <!-- Pocos registros: grilla sin barra, filtros ni exportar. -->
              <ejs-grid
                [dataSource]="pagosVista()"
                locale="es"
                [allowSorting]="true"
                [allowResizing]="true"
                gridLines="Both"
                [enableHover]="true"
              >
                <e-columns>
                  <e-column field="fechaIso" headerText="Fecha" width="150">
                    <ng-template #template let-p>{{ p.fecha ? fecha(p.fecha) : '' }}</ng-template>
                  </e-column>
                  <e-column field="referencia" headerText="Ref." width="240" />
                  <e-column field="recibo" headerText="Recibo de caja" width="170">
                    <ng-template #template let-p>
                      @if (p.idRecibo) {
                        <a
                          href=""
                          class="enlace"
                          (click)="$event.preventDefault(); verRecibo(p.idRecibo)"
                          [title]="'Abrir el recibo de caja ' + p.recibo"
                          >{{ p.recibo }}</a
                        >
                      }
                    </ng-template>
                  </e-column>
                  <e-column field="modo" headerText="Modo" width="140" />
                  <e-column field="cuenta" headerText="Cuenta" width="180" />
                  <e-column
                    field="valorN"
                    headerText="Valor"
                    width="150"
                    textAlign="Right"
                    type="number"
                  >
                    <ng-template #template let-p>{{ pesos(p.valor) }}</ng-template>
                  </e-column>
                </e-columns>
              </ejs-grid>
              <div class="totales">
                <dl>
                  <dt class="fuerte">Total pagos y créditos</dt>
                  <dd class="fuerte moneda">{{ pesos(totalPagos()) }}</dd>
                </dl>
              </div>
            }

            @if (f.relacionadas.length > 0 || f.facturaOrigen) {
              <h3>Documentos relacionados</h3>
              <erp-documentos-relacionados clave="factura-relacionadas" [documentos]="relacionadas()" />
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
            <erp-movimientos-factura [idFactura]="f.id" />
          }
          @case ('costos') {
            <erp-costos-factura [idFactura]="f.id" />
          }
          @case ('dian') {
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
            <h3>Envíos a la DIAN</h3>
            @if (enviosDian() === null) {
              <mat-progress-bar mode="indeterminate" />
            } @else if (enviosDian()!.length === 0) {
              <p class="vacio">Sin envíos registrados.</p>
            } @else {
              <ejs-grid
                [dataSource]="enviosDian()!"
                locale="es"
                [allowSorting]="true"
                [allowResizing]="true"
                gridLines="Both"
                [enableHover]="true"
              >
                <e-columns>
                  <e-column field="fecha" headerText="Fecha" width="160">
                    <ng-template #template let-e>{{ fecha(e.fecha) }}</ng-template>
                  </e-column>
                  <e-column field="documento" headerText="Documento" width="190" />
                  <e-column field="aprobado" headerText="Resultado" width="150">
                    <ng-template #template let-e>
                      <span class="chip" [attr.data-dian]="e.aprobado ? 'aceptada' : 'rechazada'">{{
                        e.aprobado ? 'Aprobado' : 'Rechazado'
                      }}</span>
                    </ng-template>
                  </e-column>
                  <e-column headerText="Respuesta" width="380">
                    <ng-template #template let-e>
                      {{ resumenEnvio(e) }}
                    </ng-template>
                  </e-column>
                  <e-column headerText="" width="130" textAlign="Center">
                    <ng-template #template let-e>
                      <button mat-button type="button" (click)="verEnvio(f.id, e.id)">
                        <mat-icon>visibility</mat-icon> Detalle
                      </button>
                    </ng-template>
                  </e-column>
                </e-columns>
              </ejs-grid>
            }
          }
          @case ('documentos') {
            <erp-documentos-ficha [base]="'/api/web/facturas/' + f.id" />
          }
          @case ('eventos') {
            <erp-eventos-ficha [base]="'/api/web/facturas/' + f.id" />
          }
        }
      </mat-tab-nav-panel>
      </div>
      <!-- Documentos en pestañas junto al título: los que se crean (se conservan al cambiar de
           pestaña) y los ya creados (notas crédito y recibos de caja), solo el que se mira. -->
      @if (notaAbierta()) {
        <erp-nota-credito-factura
          [class.oculta]="vista() !== 'nota-nueva'"
          [idFactura]="f.id"
          [refFactura]="f.ref"
          (creada)="notaCreada($event)"
          (cancelar)="cerrarNota()"
        />
      }
      @if (pagoAbierto()) {
        <div class="vista-doc vista-pago" [class.oculta]="vista() !== 'pago-nuevo'">
          <header class="encabezado-pago">
            <mat-icon>payments</mat-icon>
            <div>
              <span class="tipo">Recibo de caja</span>
              <strong>Pago de la factura {{ f.ref }}</strong>
            </div>
          </header>
          <erp-registrar-pago
            [idTercero]="f.idTercero"
            [idFactura]="f.id"
            (registrado)="pagado($event)"
            (cancelar)="cerrarPago()"
          />
        </div>
      }
      @if (documentoVisto(); as d) {
        <div class="vista-doc documento">
          @if (d.tipo === 'nota') {
            <erp-ficha-factura [id]="d.id" />
          } @else {
            <erp-ficha-recibo [id]="d.id" [enPanel]="true" (cambiado)="cargarRecibos(f.id)" />
          }
        </div>
      }
      @if (envioVisto(); as e) {
        <erp-panel-lateral
          [titulo]="'Respuesta de la DIAN · ' + e.documento"
          [subtitulo]="fecha(e.fecha)"
          (cerrar)="envioVisto.set(null)"
        >
          <div class="envio">
            <div class="dian" [attr.data-dian]="e.aprobado ? 'aceptada' : 'rechazada'">
              <mat-icon>{{ e.aprobado ? 'verified' : 'cancel' }}</mat-icon>
              <div>
                <strong>{{ e.aprobado ? 'Documento aprobado' : 'Documento rechazado' }}</strong>
                @if (e.detalle.descripcion) {
                  <span>{{ e.detalle.descripcion }}</span>
                }
              </div>
            </div>
            <dl class="info">
              @if (e.detalle.valido !== null) {
                <dt>Válido (IsValid)</dt>
                <dd>{{ e.detalle.valido ? 'Sí' : 'No' }}</dd>
              }
              @if (e.detalle.codigo) {
                <dt>Código de estado</dt>
                <dd>{{ e.detalle.codigo }}</dd>
              }
              @if (e.detalle.mensaje) {
                <dt>Mensaje</dt>
                <dd>{{ e.detalle.mensaje }}</dd>
              }
              @if (e.detalle.clave) {
                <dt>{{ f.tipo === 2 ? 'CUDE' : 'CUFE' }}</dt>
                <dd class="codigo">{{ e.detalle.clave }}</dd>
              }
              @if (e.detalle.archivo) {
                <dt>Archivo</dt>
                <dd>{{ e.detalle.archivo }}</dd>
              }
            </dl>
            @if (e.detalle.errores.length > 0) {
              <h3>Reglas y notificaciones</h3>
              <ul class="errores">
                @for (x of e.detalle.errores; track $index) {
                  <li>{{ x }}</li>
                }
              </ul>
            }
            @if (e.texto) {
              <h3>{{ e.detalle.esXml ? 'Respuesta completa (XML)' : 'Respuesta del facturador' }}</h3>
              <pre class="crudo">{{ e.detalle.esXml ? xmlLegible(e.texto) : e.texto }}</pre>
            }
          </div>
        </erp-panel-lateral>
      }
    }
  `,
  styles: `
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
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
    /* Ítems y totales llenan lo visible del panel; pagos e información siguen debajo. */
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
    .chip {
      padding: 0.1rem 0.55rem;
      font-size: 0.78rem;
      font-weight: 600;
      color: var(--mat-sys-on-surface-variant);
      background: var(--mat-sys-surface-container-high);
    }
    .chip[data-estado='pagada'],
    .chip[data-dian='aceptada'] {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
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
    .izquierda {
      display: flex;
      flex-direction: column;
      min-width: 0;
      padding: 0.6rem 1rem 0;
      background: var(--mat-sys-surface-container-low);
    }
    .datos {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(9.5rem, 1fr));
      gap: 0.6rem 1.25rem;
      margin: 0;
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
    .conteo {
      font-size: 0.85rem;
      font-weight: 500;
      color: var(--mat-sys-on-surface-variant);
      white-space: nowrap;
    }
    .datos .ancho {
      grid-column: 1 / -1;
    }
    .enlace {
      color: var(--mat-sys-primary);
    }
    .envio {
      padding: 0.75rem 1rem;
    }
    .errores {
      margin: 0;
      padding-left: 1.2rem;
      font-size: 0.9rem;
    }
    .crudo {
      max-height: 24rem;
      overflow: auto;
      padding: 0.6rem;
      font-size: 0.78rem;
      white-space: pre-wrap;
      word-break: break-all;
      background: var(--mat-sys-surface-container);
    }
    .dian[data-dian='aceptada'] {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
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
  protected readonly tipoDoc = tipoDocumentoVenta;
  protected readonly facturacion = TIPOS_FACTURACION;
  protected readonly estados = ESTADOS_FACTURA;
  protected readonly dian = ESTADOS_DIAN;
  protected readonly pesos = formatoPesos;
  protected readonly f = signal<FichaFactura | null>(null);
  /** Nota crédito en creación: va en su propia pestaña, junto al título del panel. */
  readonly notaAbierta = signal(false);
  /** Pago (recibo de caja) en creación, también en su pestaña. */
  readonly pagoAbierto = signal(false);
  /**
   * Lo que se ve a todo el espacio de la ficha: la factura, un documento en creación
   * ('nota-nueva', 'pago-nuevo') o uno ya creado ('nota-<id>', 'recibo-<id>').
   */
  readonly vista = signal<string>('factura');
  /** Recibos de caja que abonan la factura (con el permiso de recibos). */
  protected readonly recibos = signal<ReciboDeFactura[]>([]);
  /** Pestañas junto al título para el panel lateral o la ventana (ver PestanasTitulo). */
  readonly pestanasTitulo = computed<PestanaTitulo[]>(() => {
    const f = this.f();
    return [
      ...(this.notaAbierta()
        ? [{ id: 'nota-nueva', texto: 'Nota crédito', icono: 'undo', cerrable: true }]
        : []),
      ...(this.pagoAbierto()
        ? [{ id: 'pago-nuevo', texto: 'Registrar pago', icono: 'payments', cerrable: true }]
        : []),
      ...(f?.relacionadas ?? [])
        .filter((r) => r.tipo === 2)
        .map((r) => ({
          id: `nota-${r.id}`,
          texto: r.ref,
          icono: 'undo',
          ayuda: `Nota crédito ${r.ref}`,
          tono: 'documento' as const,
        })),
      ...this.recibos().map((r) => ({
        id: `recibo-${r.id}`,
        texto: r.ref,
        icono: 'payments',
        ayuda: `Recibo de caja ${r.ref}`,
        tono: 'documento' as const,
      })),
    ];
  });
  readonly pestanaActiva = computed(() => (this.vista() === 'factura' ? null : this.vista()));
  /** Nota o recibo ya creado que se está mirando. */
  protected readonly documentoVisto = computed(() => {
    const m = /^(nota|recibo)-(\d+)$/.exec(this.vista());
    return m ? { tipo: m[1] as 'nota' | 'recibo', id: Number(m[2]) } : null;
  });
  private readonly recibosApi = inject(RecibosApi);
  private readonly aviso = inject(MatSnackBar);
  /** Se registró un pago (para refrescar el listado). */
  readonly pago = output<void>();
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly filtrosLineas = new FiltrosGrilla();
  /** Envíos a la DIAN (se piden al abrir la pestaña DIAN); null mientras cargan. */
  protected readonly enviosDian = signal<EnvioDianFactura[] | null>(null);
  /** Envío abierto en el panel con la respuesta completa. */
  protected readonly envioVisto = signal<EnvioDianFactura | null>(null);
  protected readonly pestana = signal<PestanaFacturaVenta>('factura');

  /** Líneas para la grilla: texto del producto y números solo para ordenar y filtrar. */
  protected readonly lineasVista = computed<FilaLinea[]>(() =>
    (this.f()?.lineas ?? [])
      .map((l) => ({
        ...l,
        producto: [l.ref, l.nombre ?? l.descripcion, l.codigoBarras].filter(Boolean).join(' '),
        cantidadN: Number(l.cantidad),
        precioN: Number(l.precio),
        descuentoN: Number(l.descuento),
        ivaN: Number(l.iva),
        totalN: Number(l.total),
        ...Object.fromEntries(IMPUESTOS_LINEA.map(([k]) => [`${k}N`, Number(l[k] ?? 0)])),
      }))
      .filter((l) => this.filtrosLineas.cumple(l as unknown as Record<string, unknown>)),
  );

  /** Impuestos especiales que tiene alguna línea: una columna por cada uno. */
  protected readonly impuestosLineas = computed(() => {
    const lineas = this.f()?.lineas ?? [];
    return IMPUESTOS_LINEA.filter(([k]) => lineas.some((l) => l[k] !== null && l[k] !== undefined));
  });

  /** Pagos y créditos aplicados en una sola grilla; cada pago con su recibo de caja. */
  protected readonly pagosVista = computed<FilaPago[]>(() => {
    const f = this.f();
    if (!f) return [];
    const recibos = new Map(this.recibos().map((r) => [r.idPago, r]));
    const pagos: FilaPago[] = f.pagos.map((p) => ({
      clave: `p${p.id}`,
      fecha: p.fecha,
      fechaIso: p.fecha ? p.fecha.slice(0, 10) : null,
      referencia: `${p.ref ?? ''}${p.numero ? ' · ' + p.numero : ''}`,
      modo: p.modo ?? '',
      cuenta: p.cuenta ?? '',
      valor: p.valor,
      valorN: Number(p.valor),
      idRecibo: recibos.get(p.id)?.id ?? null,
      recibo: recibos.get(p.id)?.ref ?? null,
    }));
    const creditos: FilaPago[] = f.creditos.map((c) => ({
      clave: `c${c.id}`,
      fecha: null,
      fechaIso: null,
      referencia: `${c.descripcion ?? 'Crédito aplicado'}${c.origen ? ' (' + c.origen + ')' : ''}`,
      modo: '',
      cuenta: '',
      valor: c.valor,
      valorN: Number(c.valor),
      idRecibo: null,
      recibo: null,
    }));
    return [...pagos, ...creditos];
  });

  /** Doble clic o Ctrl+Enter en una línea: abre su producto. */
  protected readonly urlProducto = (l: FilaLinea): string | null =>
    l.idProducto ? `/v/productos/${l.idProducto}` : null;

  /** Factura origen y documentos hechos sobre esta (notas crédito, reemplazos…). */
  protected readonly relacionadas = computed<DocumentoRelacionado[]>(() => {
    const f = this.f();
    if (!f) return [];
    return [
      ...(f.facturaOrigen
        ? [
            {
              clave: 'origen',
              documento: 'Factura origen',
              ref: f.facturaOrigen,
              url: f.idFacturaOrigen ? `/v/facturas/${f.idFacturaOrigen}` : null,
              fecha: null,
              total: null,
            },
          ]
        : []),
      ...f.relacionadas.map((r) => ({
        clave: `f${r.id}`,
        documento: this.tipos[r.tipo] ?? 'Factura',
        ref: r.ref,
        url: `/v/facturas/${r.id}`,
        fecha: r.fecha,
        total: r.total,
      })),
    ];
  });

  /** Suma de los pagos visibles en centavos enteros (sin errores de coma flotante). */
  protected readonly totalPagos = computed(() =>
    (this.pagosVista().reduce((s, p) => s + Math.round(Number(p.valor) * 100), 0) / 100).toFixed(2),
  );

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      const id = this.id();
      untracked(() => {
        this.pestana.set('factura');
        this.notaAbierta.set(false);
        this.pagoAbierto.set(false);
        this.vista.set('factura');
        this.recibos.set([]);
        this.enviosDian.set(null);
        this.envioVisto.set(null);
        void this.cargar(id);
      });
    });
    effect(() => {
      if (this.pestana() !== 'dian') return;
      const id = this.id();
      untracked(() => {
        if (this.enviosDian() === null) void this.cargarEnvios(id);
      });
    });
  }

  private async cargarEnvios(id: number): Promise<void> {
    try {
      const e = await this.api.enviosDian(id);
      if (this.id() === id) this.enviosDian.set(e);
    } catch (e) {
      this.enviosDian.set([]);
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    }
  }

  /** Detalle de un envío en el panel lateral (con la respuesta completa). */
  protected async verEnvio(id: number, envio: number): Promise<void> {
    try {
      this.envioVisto.set(await this.api.envioDian(id, envio));
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    }
  }

  /** Lo esencial de la respuesta en una línea. */
  protected resumenEnvio(e: EnvioDianFactura): string {
    const d = e.detalle;
    const partes = [d.codigo ? `[${d.codigo}]` : '', d.descripcion ?? d.mensaje ?? ''];
    if (d.errores.length > 0) partes.push(`(${d.errores.length} regla(s) o notificación(es))`);
    return partes.filter(Boolean).join(' ') || '—';
  }

  /** XML con una etiqueta por línea y sangría, para leer la respuesta de la DIAN. */
  protected xmlLegible(xml: string): string {
    let nivel = 0;
    return xml
      .replace(/>\s*</g, '>\n<')
      .split('\n')
      .map((linea) => {
        const cierra = /^<\//.test(linea);
        const abreYCierra = /^<[^!?/][^>]*>.*<\/[^>]+>$/.test(linea) || /\/>$/.test(linea);
        if (cierra) nivel = Math.max(0, nivel - 1);
        const salida = '  '.repeat(nivel) + linea;
        if (!cierra && !abreYCierra && /^<[^!?]/.test(linea)) nivel++;
        return salida;
      })
      .join('\n');
  }

  /** El recibo de caja de un pago, en su pestaña junto al título. */
  protected verRecibo(idRecibo: number): void {
    this.vista.set(`recibo-${idRecibo}`);
  }

  /** «35 productos en esta factura» a la izquierda de la barra de las líneas. */
  protected conteoLineas(f: FichaFactura): string {
    const n = f.lineas.length;
    const doc = f.tipo === 2 ? 'nota' : 'factura';
    return `${n.toLocaleString('es-CO')} ${n === 1 ? 'producto' : 'productos'} en esta ${doc}`;
  }

  private async cargar(id: number): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const f = await this.api.ficha(id);
      this.f.set(f);
      void this.cargarRecibos(id);
      this.cargada.emit(`${f.ref} · ${f.tercero ?? ''}`);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  /** Recibos de la factura para sus pestañas (sin el permiso de recibos, ninguno). */
  async cargarRecibos(id: number): Promise<void> {
    if (!this.sesion.tiene('integros.recibos.write')) return;
    try {
      const r = await this.recibosApi.deFactura(id);
      if (this.id() === id) this.recibos.set(r);
    } catch {
      // Sin recibos: los pagos quedan sin enlace a su recibo.
    }
  }

  protected recargar(): void {
    void this.cargar(this.id());
  }

  protected exportarLineas(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(formato, this.lineasVista(), 'factura-lineas');
  }

  /** Pestañas de la cabecera; Costos y Eventos según los permisos. */
  protected pestanas(): Array<{ id: PestanaFacturaVenta; texto: string }> {
    return [
      { id: 'factura', texto: 'Factura' },
      { id: 'informacion', texto: 'Pagos e información' },
      { id: 'movimientos', texto: 'Movimientos contables' },
      ...(this.sesion.tiene('integros.costosfactura.read')
        ? [{ id: 'costos' as const, texto: 'Costos y utilidad' }]
        : []),
      { id: 'dian', texto: 'DIAN' },
      { id: 'documentos', texto: 'Documentos' },
      ...(this.sesion.tiene('agenda.myactions.read')
        ? [{ id: 'eventos' as const, texto: 'Eventos' }]
        : []),
    ];
  }

  protected puedeNotaCredito(f: FichaFactura): boolean {
    return (
      f.tipo === 0 &&
      (f.estado === 'pendiente' || f.estado === 'parcial' || f.estado === 'pagada') &&
      this.sesion.tiene('facture.creer')
    );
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
  }

  cerrarNota(): void {
    this.notaAbierta.set(false);
    if (this.vista() === 'nota-nueva') this.vista.set('factura');
  }

  cerrarPago(): void {
    this.pagoAbierto.set(false);
    if (this.vista() === 'pago-nuevo') this.vista.set('factura');
  }

  /** Creada la nota, su pestaña pasa a mostrarla (ya validada) para consultarla. */
  protected async notaCreada(r: NotaCreditoRegistrada): Promise<void> {
    this.cerrarNota();
    this.aviso.open([`Nota crédito ${r.ref} creada.`, ...r.avisos].join(' '), 'Cerrar', {
      duration: 10000,
    });
    await this.cargar(this.id());
    this.vista.set(`nota-${r.idNota}`);
    this.pago.emit();
  }

  protected puedePagar(f: FichaFactura): boolean {
    return (
      (f.estado === 'pendiente' || f.estado === 'parcial') &&
      (f.tipo === 0 || f.tipo === 1) &&
      this.sesion.tiene('facture.paiement')
    );
  }

  /** Registrado el pago, su pestaña pasa a mostrar el recibo de caja creado. */
  protected async pagado(r: PagoRegistrado): Promise<void> {
    this.cerrarPago();
    this.aviso.open(
      [`Pago ${r.refPago} registrado (recibo ${r.refRecibo}).`, ...r.avisos].join(' '),
      'Cerrar',
      { duration: 8000 },
    );
    await this.cargar(this.id());
    await this.cargarRecibos(this.id());
    this.vista.set(`recibo-${r.idRecibo}`);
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
