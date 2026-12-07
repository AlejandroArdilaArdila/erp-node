import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  type OnInit,
  output,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import {
  FilterService,
  GridModule,
  type RowDataBoundEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { InputMoneda } from '../../nucleo/moneda/input-moneda';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';
import {
  ComprasApi,
  type EgresoRegistrado,
  type FacturaPendienteEgreso,
  type OpcionesPagoEgreso,
} from './compras-api';
import {
  type AnticipoAAplicar,
  anticipoValido,
  diasParaVencer,
  type EstadoVencimiento,
  estadoVencimiento,
  type FacturaAPagar,
  type MedioDePago,
  pagoListo,
  porRepartir,
  textoCentavos,
  totalAnticipos,
  totalAPagar,
  totalMedios,
  valorValido,
} from './pago-egreso-logica';

type Anticipo = AnticipoAAplicar & { ref: string; fecha: string | null };
/** Nota crédito del proveedor: resta del pago como un anticipo (saldo, valor aplicado). */
type Nota = Anticipo & { refProveedor: string | null; origen: string | null };

type Linea = FacturaAPagar &
  Pick<FacturaPendienteEgreso, 'ref' | 'refProveedor' | 'vencimiento' | 'descuentoOrden'> & {
    /** Color del vencimiento frente a hoy (null: sin fecha). */
    estadoVence: EstadoVencimiento | null;
    /** "Vencida hace 3 días", "Vence hoy", "Vence en 2 días" (null: al día o sin fecha). */
    textoVence: string | null;
    /** Descuento por pronto pago escrito (antes de IVA). */
    descuento: string;
    /** Lo que el descuento le baja a la factura, calculado por el servidor (null: sin calcular). */
    ajuste: string | null;
  };

/**
 * Pagar facturas de proveedor con comprobante de egreso (custom/integros/src/contabilidad/
 * egresos_form.php: guardar y validar en un paso). Facturas pendientes del proveedor con lo que se
 * paga de cada una, de qué cuentas sale el dinero (una o varias), fecha y observación. Queda el
 * egreso validado con su consecutivo, su asiento, la salida de cada cuenta y las facturas saldadas
 * como pagadas.
 *
 * Descuento por pronto pago (si hay cuenta configurada): se escribe antes de IVA; el servidor dice
 * cuánto le baja a la factura con IVA y retenciones y el valor a pagar queda en lo que la salda.
 *
 * Anticipos del proveedor con saldo: se aplican escribiendo el valor o con "Usar" (lo que alcance para
 * lo que falta); si cubren todo, no sale dinero de los bancos.
 *
 * Notas crédito del proveedor con saldo (integros las lista con las facturas, en negativo): restan del
 * pago igual que los anticipos (valor o "Usar"); si cubren todo, no sale dinero de los bancos.
 *
 * Descuento global de la orden de compra (informativo en la orden, no cambia el costo): se avisa
 * arriba y "Aplicar" lo escribe como descuento por pronto pago (subtotal × %) y lo calcula.
 *
 * Vencimiento: verde al día, naranja si faltan 5 días o menos, rojo (y la fila resaltada) si vence
 * hoy o ya venció. Valores con máscara de moneda (erpMoneda).
 *
 * Teclado: G registra (también Ctrl+S), M agrega otro medio de pago, K va a la cuenta, A a los
 * anticipos, N a las notas crédito, S aplica el descuento de la orden, H a la fecha, O a las
 * observaciones, L al valor a pagar, J al descuento, R usa el primer anticipo, W la primera nota
 * crédito, Y quita el último medio de pago, Q o Esc cancela; Enter en un valor o descuento
 * pasa al siguiente; flechas arriba/abajo recorren la columna e izquierda/derecha alternan
 * descuento y valor a pagar. Escribir un valor a pagar marca la factura y borrarlo la desmarca.
 * Al abrir, el foco queda en el valor a pagar. Toque de Shift muestra las letras; no chocan con
 * las de la ficha de la factura.
 *
 * Facturas, anticipos, notas crédito y medios de pago son grillas (claves
 * `compras-pago-egreso-facturas`, `-anticipos`, `-notas` y `-medios`) con exportar y vista; las
 * tres primeras con filtros por columna (los medios son solo casillas). Las filas de la grilla no
 * cambian al escribir (las casillas leen `lineas`, `anticipos`, `notas` y `medios` por índice),
 * así no se repintan ni pierden el foco. Las flechas siguen el orden en pantalla (con el orden o
 * los filtros de la grilla). Las letras de la barra de la grilla (F filtrar, C columnas, T vista)
 * ceden ante las de la ficha cuando coinciden.
 */
@Component({
  selector: 'erp-pago-egreso-proveedor',
  imports: [
    Atajo,
    BarraGrilla,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    InputMoneda,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown)': 'teclado($event)' },
  template: `
    <section class="pago" aria-label="Pagar con comprobante de egreso">
      <h3>Pagar con comprobante de egreso</h3>
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      @if (op(); as o) {
        @if (o.motivo) {
          <p class="aviso"><mat-icon>info</mat-icon> {{ o.motivo }}</p>
        } @else if (lineas().length === 0) {
          <p class="aviso"><mat-icon>info</mat-icon> El proveedor no tiene facturas pendientes.</p>
        } @else {
          @for (l of conDescuentoOrden(); track l.id; let primero = $first) {
            <div class="descuento-orden" role="note">
              <mat-icon>sell</mat-icon>
              <div class="texto">
                <strong>
                  La factura {{ l.ref }} tiene un descuento de
                  @for (d of l.descuentoOrden!.ordenes; track d.ref; let ultimo = $last) {
                    {{ d.porcentaje }} % (orden {{ d.ref }}){{ ultimo ? '' : ', ' }}
                  }
                  que se debe aplicar en este egreso.
                </strong>
                <span>No afecta el precio de compra: se registra como descuento en el pago.</span>
                @for (d of l.descuentoOrden!.ordenes; track d.ref) {
                  @if (d.nota) {
                    <span class="pista nota">{{ d.ref }}: {{ d.nota }}</span>
                  }
                }
                @if (!o.descuento) {
                  <span class="mal-texto">
                    Falta configurar la cuenta del descuento recibido de proveedores en Integros ›
                    Configuración › Contabilidad.
                  </span>
                } @else if (!l.descuentoOrden!.sugerido) {
                  <span class="mal-texto">
                    Las órdenes tienen porcentajes distintos: escriba el descuento antes de IVA.
                  </span>
                } @else if (l.ajuste !== null && l.descuento === l.descuentoOrden!.sugerido) {
                  <span class="ok-texto">
                    <mat-icon inline>check_circle</mat-icon> Aplicado:
                    {{ pesos(l.descuento) }} antes de IVA (la factura baja {{ pesos(l.ajuste) }}).
                  </span>
                }
              </div>
              @if (o.descuento && l.descuentoOrden!.sugerido) {
                @if (primero) {
                  <button
                    mat-stroked-button
                    erpAtajo="S"
                    erpAtajoEtiqueta="Aplicar el descuento de la orden"
                    (click)="aplicarDescuentoOrden(l.id)"
                  >
                    Aplicar {{ pesos(l.descuentoOrden!.sugerido) }}
                  </button>
                } @else {
                  <button mat-stroked-button (click)="aplicarDescuentoOrden(l.id)">
                    Aplicar {{ pesos(l.descuentoOrden!.sugerido) }}
                  </button>
                }
              }
            </div>
          }

          <ejs-grid
            erpVistaGrilla="compras-pago-egreso-facturas"
            #vistaF="vistaGrilla"
            [dataSource]="filasF()"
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
            (rowDataBound)="marcarVencida($event)"
            (dataBound)="alPintarFacturas()"
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vistaF"
                [filtrosActivos]="filtrosF.filtros().size"
                [exportable]="true"
                [ocupado]="ocupado()"
                (excel)="exportarFacturas(vistaF, 'excel')"
                (csv)="exportarFacturas(vistaF, 'csv')"
                (recargar)="filtrosF.limpiar()"
                (quitarFiltros)="filtrosF.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column
                field="marcada"
                headerText="Pagar"
                width="70"
                textAlign="Center"
                [allowFiltering]="false"
                [allowSorting]="false"
              >
                <ng-template #template let-f>
                  <mat-checkbox
                    data-tabla="f"
                    data-col="c"
                    [attr.data-fila]="f.i"
                    [checked]="lineas()[f.i]?.marcada"
                    (change)="marcar(f.i, $event.checked); alMarcar(f.i, $event.checked)"
                    (keydown)="tecladoCelda($event)"
                    (click)="$event.stopPropagation()"
                    [attr.aria-label]="'Pagar ' + f.ref"
                  />
                </ng-template>
              </e-column>
              <e-column field="factura" headerText="Factura" width="220">
                <ng-template #template let-f>
                  {{ f.ref }}
                  @if (f.refProveedor) {
                    <span class="pista">{{ f.refProveedor }}</span>
                  }
                  @if (f.descuentoOrden) {
                    <span class="etiqueta-descuento">
                      <mat-icon inline>sell</mat-icon> Con descuento
                    </span>
                  }
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="factura" tipo="texto" [filtros]="filtrosF" />
                </ng-template>
              </e-column>
              <e-column field="vencimiento" headerText="Vence" width="200">
                <ng-template #template let-f>
                  @if (f.vencimiento) {
                    <span [class]="'vence ' + (f.estadoVence ?? '')">
                      {{ f.vencimiento }}
                    </span>
                    @if (f.textoVence) {
                      <span class="pista">{{ f.textoVence }}</span>
                    }
                  } @else {
                    —
                  }
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="vencimiento" tipo="fecha" [filtros]="filtrosF" />
                </ng-template>
              </e-column>
              <e-column
                field="pendienteN"
                headerText="Pendiente"
                width="140"
                textAlign="Right"
                type="number"
              >
                <ng-template #template let-f>{{ pesos(f.pendiente) }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="pendienteN" tipo="numero" [filtros]="filtrosF" />
                </ng-template>
              </e-column>
              @if (o.descuento) {
                <e-column
                  field="descuento"
                  headerText="Descuento (antes de IVA)"
                  width="190"
                  textAlign="Right"
                  [allowFiltering]="false"
                  [allowSorting]="false"
                >
                  <ng-template #template let-f>
                    @let l = lineas()[f.i];
                    <input
                      class="valor"
                      data-valor
                      data-tabla="f"
                      data-col="d"
                      [attr.data-fila]="f.i"
                      erpAtajo="J"
                      erpAtajoEtiqueta="Descuento (antes de IVA)"
                      erpMoneda
                      [class.mal]="l.marcada && !!l.descuento.trim() && l.ajuste === null"
                      [ngModel]="l.descuento"
                      (ngModelChange)="escribirDescuento(f.i, $event)"
                      (change)="calcularDescuento(f.i)"
                      (keydown)="tecladoCelda($event)"
                      (click)="$event.stopPropagation()"
                      [attr.aria-label]="'Descuento por pronto pago de ' + f.ref"
                    />
                    @if (l.ajuste) {
                      <span class="pista">baja {{ pesos(l.ajuste) }}</span>
                    }
                  </ng-template>
                </e-column>
              }
              <e-column
                field="valor"
                headerText="Valor a pagar"
                width="170"
                textAlign="Right"
                [allowFiltering]="false"
                [allowSorting]="false"
              >
                <ng-template #template let-f>
                  @let l = lineas()[f.i];
                  <input
                    class="valor"
                    data-valor
                    data-tabla="f"
                    data-col="v"
                    [attr.data-fila]="f.i"
                    erpAtajo="L"
                    erpAtajoEtiqueta="Valor a pagar"
                    erpMoneda
                    [class.mal]="l.marcada && !valida(l)"
                    [disabled]="l.ajuste !== null"
                    [ngModel]="l.valor"
                    (ngModelChange)="cambiarValor(f.i, $event)"
                    (keydown)="tecladoCelda($event)"
                    (click)="$event.stopPropagation()"
                    [attr.aria-label]="'Valor a pagar de ' + f.ref"
                  />
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
          <div class="total-fila">
            <span>Total a pagar</span>
            <strong>{{ pesos(total()) }}</strong>
          </div>

          @if (anticipos().length > 0) {
            <h4>Anticipos del proveedor</h4>
            <ejs-grid
              erpVistaGrilla="compras-pago-egreso-anticipos"
              #vistaA="vistaGrilla"
              [dataSource]="filasA()"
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
                  [vista]="vistaA"
                  [filtrosActivos]="filtrosA.filtros().size"
                  [exportable]="true"
                  [ocupado]="ocupado()"
                  (excel)="exportarAnticipos(vistaA, 'excel')"
                  (csv)="exportarAnticipos(vistaA, 'csv')"
                  (recargar)="filtrosA.limpiar()"
                  (quitarFiltros)="filtrosA.limpiar()"
                />
              </ng-template>
              <e-columns>
                <e-column field="ref" headerText="Anticipo" width="160">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="ref" tipo="texto" [filtros]="filtrosA" />
                  </ng-template>
                </e-column>
                <e-column field="fecha" headerText="Fecha" width="130">
                  <ng-template #template let-f>{{ f.fecha ?? '—' }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="filtrosA" />
                  </ng-template>
                </e-column>
                <e-column
                  field="saldoN"
                  headerText="Saldo"
                  width="140"
                  textAlign="Right"
                  type="number"
                >
                  <ng-template #template let-f>{{ pesos(f.saldo) }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="saldoN" tipo="numero" [filtros]="filtrosA" />
                  </ng-template>
                </e-column>
                <e-column
                  field="valor"
                  headerText="Aplicar"
                  width="230"
                  textAlign="Right"
                  [allowFiltering]="false"
                  [allowSorting]="false"
                >
                  <ng-template #template let-f>
                    @let a = anticipos()[f.i];
                    @if (f.i === 0) {
                      <input
                        class="valor"
                        data-valor
                        data-tabla="a"
                        data-col="v"
                        [attr.data-fila]="f.i"
                        erpMoneda
                        erpAtajo="A"
                        erpAtajoEtiqueta="Aplicar anticipos"
                        [class.mal]="!anticipoBien(a)"
                        [ngModel]="a.valor"
                        (ngModelChange)="cambiarAnticipo(f.i, $event)"
                        (dblclick)="usarAnticipo(f.i)"
                        (keydown)="tecladoCelda($event)"
                        (click)="$event.stopPropagation()"
                        [attr.aria-label]="'Aplicar del anticipo ' + f.ref"
                      />
                    } @else {
                      <input
                        class="valor"
                        data-valor
                        data-tabla="a"
                        data-col="v"
                        [attr.data-fila]="f.i"
                        erpMoneda
                        [class.mal]="!anticipoBien(a)"
                        [ngModel]="a.valor"
                        (ngModelChange)="cambiarAnticipo(f.i, $event)"
                        (dblclick)="usarAnticipo(f.i)"
                        (keydown)="tecladoCelda($event)"
                        (click)="$event.stopPropagation()"
                        [attr.aria-label]="'Aplicar del anticipo ' + f.ref"
                      />
                    }
                    <button
                      mat-button
                      type="button"
                      [erpAtajo]="f.i === 0 ? 'R' : ''"
                      erpAtajoEtiqueta="Usar el anticipo"
                      (click)="$event.stopPropagation(); usarAnticipo(f.i)"
                      (keydown)="tecladoCelda($event)"
                      [attr.aria-label]="'Usar el anticipo ' + f.ref"
                    >
                      Usar
                    </button>
                  </ng-template>
                </e-column>
              </e-columns>
            </ejs-grid>
          }

          @if (notas().length > 0) {
            <h4>Notas crédito del proveedor</h4>
            <ejs-grid
              erpVistaGrilla="compras-pago-egreso-notas"
              #vistaN="vistaGrilla"
              [dataSource]="filasN()"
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
                  [vista]="vistaN"
                  [filtrosActivos]="filtrosN.filtros().size"
                  [exportable]="true"
                  [ocupado]="ocupado()"
                  (excel)="exportarNotas(vistaN, 'excel')"
                  (csv)="exportarNotas(vistaN, 'csv')"
                  (recargar)="filtrosN.limpiar()"
                  (quitarFiltros)="filtrosN.limpiar()"
                />
              </ng-template>
              <e-columns>
                <e-column field="nota" headerText="Nota crédito" width="190">
                  <ng-template #template let-f>
                    {{ f.ref }}
                    @if (f.refProveedor) {
                      <span class="pista">{{ f.refProveedor }}</span>
                    }
                  </ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="nota" tipo="texto" [filtros]="filtrosN" />
                  </ng-template>
                </e-column>
                <e-column field="origen" headerText="Factura" width="150">
                  <ng-template #template let-f>{{ f.origen ?? '—' }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="origen" tipo="texto" [filtros]="filtrosN" />
                  </ng-template>
                </e-column>
                <e-column field="fecha" headerText="Fecha" width="130">
                  <ng-template #template let-f>{{ f.fecha ?? '—' }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="filtrosN" />
                  </ng-template>
                </e-column>
                <e-column
                  field="saldoN"
                  headerText="Saldo"
                  width="140"
                  textAlign="Right"
                  type="number"
                >
                  <ng-template #template let-f>{{ pesos(f.saldo) }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="saldoN" tipo="numero" [filtros]="filtrosN" />
                  </ng-template>
                </e-column>
                <e-column
                  field="valor"
                  headerText="Aplicar"
                  width="230"
                  textAlign="Right"
                  [allowFiltering]="false"
                  [allowSorting]="false"
                >
                  <ng-template #template let-f>
                    @let a = notas()[f.i];
                    @if (f.i === 0) {
                      <input
                        class="valor"
                        data-valor
                        data-tabla="n"
                        data-col="v"
                        [attr.data-fila]="f.i"
                        erpMoneda
                        erpAtajo="N"
                        erpAtajoEtiqueta="Aplicar notas crédito"
                        [class.mal]="!anticipoBien(a)"
                        [ngModel]="a.valor"
                        (ngModelChange)="cambiarNota(f.i, $event)"
                        (dblclick)="usarNota(f.i)"
                        (keydown)="tecladoCelda($event)"
                        (click)="$event.stopPropagation()"
                        [attr.aria-label]="'Aplicar de la nota crédito ' + f.ref"
                      />
                    } @else {
                      <input
                        class="valor"
                        data-valor
                        data-tabla="n"
                        data-col="v"
                        [attr.data-fila]="f.i"
                        erpMoneda
                        [class.mal]="!anticipoBien(a)"
                        [ngModel]="a.valor"
                        (ngModelChange)="cambiarNota(f.i, $event)"
                        (dblclick)="usarNota(f.i)"
                        (keydown)="tecladoCelda($event)"
                        (click)="$event.stopPropagation()"
                        [attr.aria-label]="'Aplicar de la nota crédito ' + f.ref"
                      />
                    }
                    <button
                      mat-button
                      type="button"
                      [erpAtajo]="f.i === 0 ? 'W' : ''"
                      erpAtajoEtiqueta="Usar la nota crédito"
                      (click)="$event.stopPropagation(); usarNota(f.i)"
                      (keydown)="tecladoCelda($event)"
                      [attr.aria-label]="'Usar la nota crédito ' + f.ref"
                    >
                      Usar
                    </button>
                  </ng-template>
                </e-column>
              </e-columns>
            </ejs-grid>
          }

          <div class="pie">
            <div class="medios">
              <h4>Sale el dinero de</h4>
              <ejs-grid
                erpVistaGrilla="compras-pago-egreso-medios"
                #vistaM="vistaGrilla"
                class="medios-grilla"
                [dataSource]="filasM()"
                locale="es"
                [allowResizing]="true"
                [allowReordering]="true"
                [showColumnChooser]="true"
                gridLines="Both"
                rowHeight="44"
              >
                <ng-template #toolbarTemplate>
                  <erp-barra-grilla
                    [vista]="vistaM"
                    [exportable]="true"
                    [ocupado]="ocupado()"
                    (excel)="exportarMedios(vistaM, 'excel')"
                    (csv)="exportarMedios(vistaM, 'csv')"
                    (recargar)="sincronizar()"
                  />
                </ng-template>
                <e-columns>
                  <e-column field="cuenta" headerText="Cuenta" width="260">
                    <ng-template #template let-f>
                      @let m = medios()[f.i];
                      @if (m) {
                        @if (f.i === 0) {
                          <mat-select
                            class="selector"
                            erpAtajo="K"
                            erpAtajoEtiqueta="Cuenta de donde sale el dinero"
                            placeholder="Elija la cuenta"
                            [class.mal]="m.idCuenta === null"
                            [ngModel]="m.idCuenta"
                            (ngModelChange)="cambiarCuenta(f.i, $event)"
                            (keydown)="tecladoCelda($event)"
                            (click)="$event.stopPropagation()"
                            [attr.aria-label]="'Cuenta del medio de pago ' + (f.i + 1)"
                          >
                            @for (c of o.cuentas; track c.id) {
                              <mat-option [value]="c.id" [disabled]="!c.conCuentaContable">
                                {{ c.nombre
                                }}{{ c.conCuentaContable ? '' : ' (sin cuenta contable)' }}
                              </mat-option>
                            }
                          </mat-select>
                        } @else {
                          <mat-select
                            class="selector"
                            placeholder="Elija la cuenta"
                            [class.mal]="m.idCuenta === null"
                            [ngModel]="m.idCuenta"
                            (ngModelChange)="cambiarCuenta(f.i, $event)"
                            (keydown)="tecladoCelda($event)"
                            (click)="$event.stopPropagation()"
                            [attr.aria-label]="'Cuenta del medio de pago ' + (f.i + 1)"
                          >
                            @for (c of o.cuentas; track c.id) {
                              <mat-option [value]="c.id" [disabled]="!c.conCuentaContable">
                                {{ c.nombre
                                }}{{ c.conCuentaContable ? '' : ' (sin cuenta contable)' }}
                              </mat-option>
                            }
                          </mat-select>
                        }
                      }
                    </ng-template>
                  </e-column>
                  <e-column field="valor" headerText="Valor" width="170" textAlign="Right">
                    <ng-template #template let-f>
                      @let m = medios()[f.i];
                      @if (m) {
                        <input
                          class="valor"
                          data-valor
                          data-tabla="m"
                          data-col="v"
                          [attr.data-fila]="f.i"
                          erpMoneda
                          [class.mal]="!m.valor.trim()"
                          [disabled]="medios().length === 1"
                          [ngModel]="m.valor"
                          (ngModelChange)="cambiarValorMedio(f.i, $event)"
                          (keydown)="tecladoCelda($event)"
                          (click)="$event.stopPropagation()"
                          [attr.aria-label]="'Valor del medio de pago ' + (f.i + 1)"
                        />
                      }
                    </ng-template>
                  </e-column>
                  <e-column field="quitar" headerText="Quitar" width="70" textAlign="Center">
                    <ng-template #template let-f>
                      @if (medios().length > 1 || conAnticipos()) {
                        <button
                          mat-icon-button
                          [erpAtajo]="f.i === medios().length - 1 ? 'Y' : ''"
                          erpAtajoEtiqueta="Quitar el último medio de pago"
                          (click)="$event.stopPropagation(); quitarMedio(f.i)"
                          (keydown)="tecladoCelda($event)"
                          [attr.aria-label]="'Quitar el medio de pago ' + (f.i + 1)"
                        >
                          <mat-icon>close</mat-icon>
                        </button>
                      }
                    </ng-template>
                  </e-column>
                </e-columns>
              </ejs-grid>
              @if (medios().length > 1) {
                <div class="total-fila">
                  <span>Total de los medios</span>
                  <strong>{{ pesos(texto(totalDeMedios())) }}</strong>
                </div>
              }
              <div class="fila-medios">
                <button
                  mat-stroked-button
                  erpAtajo="M"
                  erpAtajoEtiqueta="Otro medio de pago"
                  (click)="agregarMedio()"
                  [disabled]="medios().length >= o.cuentas.length || medios().length >= 10"
                >
                  <mat-icon>add</mat-icon> Otro medio de pago
                </button>
                @if (falta() !== 0) {
                  <span class="mal-texto">
                    {{ falta() > 0 ? 'Falta repartir' : 'Sobran' }}
                    {{ pesos(texto(falta() > 0 ? falta() : -falta())) }}
                  </span>
                }
              </div>
            </div>

            <div class="datos">
              <mat-form-field>
                <mat-label>Fecha del pago</mat-label>
                <input
                  matInput
                  type="date"
                  erpAtajo="H"
                  erpAtajoEtiqueta="Fecha del pago"
                  [ngModel]="fecha()"
                  (ngModelChange)="fecha.set($event)"
                />
              </mat-form-field>
              <mat-form-field>
                <mat-label>Observaciones</mat-label>
                <textarea
                  matInput
                  rows="3"
                  erpAtajo="O"
                  erpAtajoEtiqueta="Observaciones"
                  [ngModel]="observacion()"
                  (ngModelChange)="observacion.set($event)"
                  maxlength="2000"
                ></textarea>
              </mat-form-field>
            </div>
          </div>

          <div class="botones">
            <span class="teclas">
              Shift muestra las letras · G registrar (Ctrl+S) · L valor a pagar · J descuento · ↑↓
              filas · ←→ descuento/valor · Enter siguiente · Q o Esc cancelar
            </span>
            <button
              mat-button
              erpAtajo="Q"
              erpAtajoEtiqueta="Cancelar el pago (Esc)"
              (click)="cancelar.emit()"
            >
              Cancelar
            </button>
            <button
              mat-flat-button
              erpAtajo="G"
              erpAtajoEtiqueta="Registrar el pago (Ctrl+S)"
              (click)="registrar()"
              [disabled]="!listo() || ocupado()"
            >
              <mat-icon>payments</mat-icon> Registrar egreso de {{ pesos(total()) }}
            </button>
          </div>
        }
      }
    </section>
  `,
  styles: `
    .pago {
      margin: 1rem 0;
      padding: 0.75rem 1rem;
      border: 1px solid var(--mat-sys-primary);
    }
    h3 {
      margin: 0 0 0.5rem;
    }
    h4 {
      margin: 0.5rem 0;
    }
    .error,
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .error,
    .mal-texto {
      color: var(--mat-sys-error);
    }
    .aviso {
      color: #7a4a00;
    }
    .pista {
      margin-left: 0.4rem;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.8rem;
    }
    ejs-grid {
      margin-bottom: 0.75rem;
    }
    .total-fila {
      display: flex;
      justify-content: flex-end;
      gap: 1.5rem;
      margin: -0.75rem 0 0.75rem;
      padding: 0.35rem 0.6rem;
      background: var(--mat-sys-surface-container-high);
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }
    .num {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .valor {
      width: 9rem;
      padding: 0.25rem 0.4rem;
      border: 1px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface);
      color: inherit;
      font: inherit;
      text-align: right;
    }
    .valor.mal {
      border-color: var(--mat-sys-error);
    }
    .fila-medios {
      display: flex;
      align-items: center;
      gap: 0.75rem;
    }
    /* Medios de pago: cuenta y valor en la misma fila, compactos. */
    .medios-grilla .selector {
      width: 100%;
      box-sizing: border-box;
    }
    .medios-grilla button {
      --mat-icon-button-state-layer-size: 2rem;
      width: 2rem;
      height: 2rem;
      padding: 0.25rem;
    }
    .selector {
      display: block;
      padding: 0.25rem 0.4rem;
      border: 1px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface);
    }
    .selector.mal {
      border-color: var(--mat-sys-error);
    }
    .fila-medios {
      margin-bottom: 0.75rem;
    }
    /* Medios de pago a la izquierda; fecha y observaciones a la derecha (una columna si no cabe). */
    .pie {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(22rem, 1fr));
      gap: 0 2rem;
      align-items: start;
    }
    .datos {
      display: flex;
      flex-direction: column;
      padding-top: 2.25rem;
    }
    /* Vencimiento: verde al día, naranja a 5 días o menos, rojo vencida (hoy o antes). */
    .vence {
      padding: 0.05rem 0.4rem;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }
    .vence.al-dia {
      color: #1b5e20;
      background: #e8f5e9;
    }
    .vence.por-vencer {
      color: #8a4b00;
      background: #fff3e0;
    }
    .vence.vencida {
      color: #fff;
      background: var(--mat-sys-error);
    }
    ejs-grid ::ng-deep tr.v-vencida td.e-rowcell {
      background: color-mix(in srgb, var(--mat-sys-error) 8%, transparent);
    }
    .descuento-orden {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      margin-bottom: 0.75rem;
      padding: 0.6rem 0.8rem;
      border-left: 4px solid #8a4b00;
      background: #fff3e0;
      color: #4a2a00;
    }
    .descuento-orden .texto {
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 0.15rem;
    }
    .descuento-orden .nota {
      margin-left: 0;
      white-space: pre-line;
    }
    .etiqueta-descuento {
      margin-left: 0.4rem;
      padding: 0 0.35rem;
      font-size: 0.75rem;
      color: #8a4b00;
      background: #fff3e0;
    }
    .ok-texto {
      color: #1b5e20;
    }
    .botones {
      display: flex;
      justify-content: flex-end;
      align-items: center;
      gap: 0.5rem;
    }
    .teclas {
      flex: 1;
      font-size: 0.78rem;
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class PagoEgresoProveedor implements OnInit {
  private readonly api = inject(ComprasApi);
  private readonly elemento = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly idProveedor = input.required<number>();
  /** Factura desde la que se abre: queda marcada con su pendiente (null: desde el listado, ninguna). */
  readonly idFactura = input<number | null>(null);
  readonly registrado = output<EgresoRegistrado>();
  readonly cancelar = output<void>();

  protected readonly pesos = formatoPesos;
  protected readonly texto = textoCentavos;
  protected readonly op = signal<OpcionesPagoEgreso | null>(null);
  protected readonly lineas = signal<Linea[]>([]);
  protected readonly medios = signal<MedioDePago[]>([{ idCuenta: null, valor: '' }]);
  protected readonly fecha = signal(new Date().toLocaleDateString('sv-SE'));
  protected readonly observacion = signal('');
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly total = computed(() => textoCentavos(totalAPagar(this.lineas())));
  protected readonly anticipos = signal<Anticipo[]>([]);
  /** Facturas con descuento de la orden de compra: las marcadas primero. */
  protected readonly conDescuentoOrden = computed(() =>
    this.lineas()
      .filter((l) => l.descuentoOrden)
      .sort((a, b) => Number(b.marcada) - Number(a.marcada)),
  );
  protected readonly notas = signal<Nota[]>([]);
  protected readonly filtrosF = new FiltrosGrilla();
  protected readonly filtrosA = new FiltrosGrilla();
  protected readonly filtrosN = new FiltrosGrilla();
  /** Sube al cargar facturas, anticipos y notas: solo entonces cambian las filas de las grillas. */
  private readonly cargadas = signal(0);
  /** Factura cuyo valor a pagar recibe el foco cuando la grilla pinta sus filas (-1: ninguna). */
  private focoInicial = -1;
  /** Filas de las grillas: datos fijos y el índice `i` en la lista con lo escrito. */
  protected readonly filasF = computed(() => {
    this.cargadas();
    return untracked(() => this.lineas())
      .map((l, i) => ({
        i,
        id: l.id,
        ref: l.ref,
        refProveedor: l.refProveedor,
        factura: `${l.ref} ${l.refProveedor ?? ''}`.trim(),
        descuentoOrden: l.descuentoOrden,
        vencimiento: l.vencimiento,
        estadoVence: l.estadoVence,
        textoVence: l.textoVence,
        pendiente: l.pendiente,
        pendienteN: Number(l.pendiente),
      }))
      .filter((f) => this.filtrosF.cumple(f as unknown as Record<string, unknown>));
  });
  protected readonly filasA = computed(() => {
    this.cargadas();
    return untracked(() => this.anticipos())
      .map((a, i) => ({ i, ref: a.ref, fecha: a.fecha, saldo: a.saldo, saldoN: Number(a.saldo) }))
      .filter((f) => this.filtrosA.cumple(f as unknown as Record<string, unknown>));
  });
  protected readonly filasN = computed(() => {
    this.cargadas();
    return untracked(() => this.notas())
      .map((n, i) => ({
        i,
        ref: n.ref,
        refProveedor: n.refProveedor,
        nota: `${n.ref} ${n.refProveedor ?? ''}`.trim(),
        origen: n.origen,
        fecha: n.fecha,
        saldo: n.saldo,
        saldoN: Number(n.saldo),
      }))
      .filter((f) => this.filtrosN.cumple(f as unknown as Record<string, unknown>));
  });
  /** Cantidad de medios de pago: la grilla de medios solo se repinta al agregar o quitar. */
  private readonly cuantosMedios = computed(() => this.medios().length);
  protected readonly filasM = computed(() =>
    Array.from({ length: this.cuantosMedios() }, (_, i) => ({ i })),
  );
  /** Lo que no sale de los bancos: anticipos y notas crédito (cuentan igual en el cuadre). */
  private readonly creditos = computed(() => [...this.anticipos(), ...this.notas()]);
  protected readonly totalDeMedios = computed(() => totalMedios(this.medios()));
  protected readonly conAnticipos = computed(() => totalAnticipos(this.creditos()) > 0);
  protected readonly falta = computed(() =>
    porRepartir(this.lineas(), this.medios(), this.creditos()),
  );
  protected readonly listo = computed(
    () =>
      pagoListo(this.lineas(), this.medios(), this.fecha(), this.creditos()) &&
      // Un descuento escrito tiene que estar calculado (el valor queda en lo que salda la factura).
      this.lineas().every((l) => !l.marcada || !l.descuento.trim() || l.ajuste !== null),
  );

  async ngOnInit(): Promise<void> {
    try {
      const o = await this.api.opcionesPagoEgreso(this.idProveedor());
      this.op.set(o);
      this.fecha.set(o.hoy);
      this.lineas.set(
        o.facturas.map((f) => ({
          id: f.id,
          ref: f.ref,
          refProveedor: f.refProveedor,
          vencimiento: f.vencimiento,
          descuentoOrden: f.descuentoOrden ?? null,
          ...vence(f.vencimiento, o.hoy),
          pendiente: f.pendiente,
          marcada: f.id === this.idFactura(),
          valor: f.id === this.idFactura() ? f.pendiente : '',
          descuento: '',
          ajuste: null,
        })),
      );
      const primera = o.cuentas.find((c) => c.conCuentaContable);
      this.medios.set([{ idCuenta: primera?.id ?? null, valor: '' }]);
      this.anticipos.set(
        (o.anticipos ?? []).map((a) => ({
          id: a.id,
          ref: a.ref,
          fecha: a.fecha,
          saldo: a.saldo,
          valor: '',
        })),
      );
      this.notas.set(
        (o.notas ?? []).map((n) => ({
          id: n.id,
          ref: n.ref,
          refProveedor: n.refProveedor,
          origen: n.origen,
          fecha: n.fecha,
          saldo: n.saldo,
          valor: '',
        })),
      );
      this.sincronizar();
      // Foco en el valor a pagar de la factura desde la que se abrió (o de la primera marcada),
      // cuando la grilla pinte sus filas (alPintarFacturas).
      this.focoInicial = Math.max(
        0,
        this.lineas().findIndex((l) => l.marcada),
      );
      this.cargadas.update((n) => n + 1);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected valida(l: Linea): boolean {
    return valorValido(l);
  }

  /** Con un solo medio de pago, su valor es el total a pagar menos anticipos y notas aplicados. */
  protected sincronizar(): void {
    if (this.medios().length !== 1) return;
    const resto = totalAPagar(this.lineas()) - totalAnticipos(this.creditos());
    this.medios.update(([m]) => [{ ...m, valor: resto <= 0 ? '' : textoCentavos(resto) }]);
  }

  protected anticipoBien(a: Anticipo): boolean {
    return anticipoValido(a);
  }

  protected cambiarAnticipo(i: number, valor: string): void {
    this.anticipos.update((as) => as.map((a, j) => (j === i ? { ...a, valor } : a)));
    this.sincronizar();
  }

  /** "Usar": aplica lo que alcance del anticipo para lo que falta (sin pasar de su saldo). */
  protected usarAnticipo(i: number): void {
    const a = this.anticipos()[i];
    if (!a) return;
    const otros = totalAnticipos(this.creditos().filter((x) => x !== a));
    const falta = totalAPagar(this.lineas()) - otros;
    const saldo = Math.round(Number(a.saldo) * 100);
    const usar = Math.max(0, Math.min(saldo, falta));
    this.cambiarAnticipo(i, usar > 0 ? textoCentavos(usar) : '');
    // Si anticipos y notas cubren todo, no sale dinero de los bancos.
    if (totalAnticipos(this.creditos()) >= totalAPagar(this.lineas())) this.medios.set([]);
  }

  protected cambiarNota(i: number, valor: string): void {
    this.notas.update((ns) => ns.map((n, j) => (j === i ? { ...n, valor } : n)));
    this.sincronizar();
  }

  /** "Usar": aplica lo que alcance de la nota para lo que falta (sin pasar de su saldo). */
  protected usarNota(i: number): void {
    const n = this.notas()[i];
    if (!n) return;
    const otros = totalAnticipos(this.creditos().filter((x) => x !== n));
    const falta = totalAPagar(this.lineas()) - otros;
    const saldo = Math.round(Number(n.saldo) * 100);
    const usar = Math.max(0, Math.min(saldo, falta));
    this.cambiarNota(i, usar > 0 ? textoCentavos(usar) : '');
    if (totalAnticipos(this.creditos()) >= totalAPagar(this.lineas())) this.medios.set([]);
  }

  /** Marcar pone el pendiente (si no había valor); desmarcar borra valor y descuento. */
  protected marcar(i: number, si: boolean): void {
    this.lineas.update((ls) =>
      ls.map((l, j) =>
        j !== i
          ? l
          : si
            ? { ...l, marcada: true, valor: l.valor || l.pendiente }
            : { ...l, marcada: false, valor: '', descuento: '', ajuste: null },
      ),
    );
    this.sincronizar();
  }

  /** Al marcar una factura (clic o Espacio) el foco pasa a su valor a pagar. */
  protected alMarcar(i: number, si: boolean): void {
    if (si) setTimeout(() => this.enfocar('f', i, 'v'));
  }

  /** Celda de una tabla (f facturas, a anticipos, n notas, m medios) por fila y columna. */
  private celda(tabla: string, fila: number, col: string): HTMLElement | null {
    return this.elemento.nativeElement.querySelector<HTMLElement>(
      `[data-tabla="${tabla}"][data-fila="${fila}"][data-col="${col}"]`,
    );
  }

  /** Pone el foco en la celda si se puede (la casilla, en su input); true si lo logró. */
  private enfocar(tabla: string, fila: number, col: string): boolean {
    const el = this.celda(tabla, fila, col);
    const destino = el instanceof HTMLInputElement ? el : el?.querySelector('input');
    if (!destino || destino.disabled) return false;
    destino.focus();
    if (destino.type !== 'checkbox') destino.select();
    return true;
  }

  /** Pone el foco en una celda ya encontrada (la casilla, en su input); true si lo logró. */
  private enfocarCelda(el: HTMLElement | null | undefined): boolean {
    const destino = el instanceof HTMLInputElement ? el : el?.querySelector('input');
    if (!destino || destino.disabled) return false;
    destino.focus();
    if (destino.type !== 'checkbox') destino.select();
    return true;
  }

  /**
   * Flechas en las grillas: arriba/abajo, la misma columna en la fila de arriba o de abajo (en el
   * orden en pantalla); izquierda/derecha (en facturas), entre descuento y valor a pagar. El foco
   * queda siempre en las cajas.
   */
  private flechas(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
    const origen = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-tabla]');
    const tabla = origen?.dataset['tabla'];
    const col = origen?.dataset['col'];
    if (!origen || !tabla || !col) return false;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const paso = e.key === 'ArrowUp' ? -1 : 1;
      const columna = [
        ...this.elemento.nativeElement.querySelectorAll<HTMLElement>(
          `[data-tabla="${tabla}"][data-col="${col}"]`,
        ),
      ];
      for (let f = columna.indexOf(origen) + paso; f >= 0 && f < columna.length; f += paso) {
        if (this.enfocarCelda(columna[f])) return true;
      }
      return true;
    }
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && tabla === 'f') {
      const cols = ['d', 'v'];
      const paso = e.key === 'ArrowLeft' ? -1 : 1;
      const fila = origen.closest('tr');
      for (let c = cols.indexOf(col) + paso; c >= 0 && c < cols.length; c += paso) {
        const el = fila?.querySelector<HTMLElement>(`[data-tabla="f"][data-col="${cols[c]}"]`);
        if (this.enfocarCelda(el)) return true;
      }
      return true;
    }
    return false;
  }

  /**
   * Teclas dentro de una casilla de las grillas: no llegan a la grilla (Syncfusion usa flechas,
   * Enter y Tab para moverse entre sus celdas y se llevaría el foco); las atiende `teclado`.
   */
  protected tecladoCelda(e: KeyboardEvent): void {
    e.stopPropagation();
    this.teclado(e);
  }

  /** Factura vencida (hoy o antes): la fila resaltada. */
  protected marcarVencida(e: RowDataBoundEventArgs): void {
    const f = e.data as { estadoVence: EstadoVencimiento | null } | undefined;
    if (f?.estadoVence) e.row?.classList.add(`v-${f.estadoVence}`);
  }

  /** La primera vez que se pintan las facturas, el foco va al valor a pagar (ver ngOnInit). */
  protected alPintarFacturas(): void {
    const i = this.focoInicial;
    if (i < 0) return;
    this.focoInicial = -1;
    // Después de la grilla (que al pintar deja el foco en su primera fila).
    setTimeout(() => this.enfocar('f', i, 'v'));
  }

  private filasExportar<T extends { i: number }, F extends object>(
    filas: T[],
    datos: F[],
  ): Array<T & F> {
    return filas.map((f) => ({ ...f, ...(datos[f.i] as F) }));
  }

  protected exportarFacturas(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filasExportar(this.filasF(), this.lineas()).map(
        ({ i: _i, descuentoOrden: _d, ...f }) => ({ ...f, marcada: f.marcada ? 'Sí' : '' }),
      ),
      'pago-egreso-facturas',
    );
  }

  protected exportarAnticipos(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filasExportar(this.filasA(), this.anticipos()).map(({ i: _i, ...a }) => a),
      'pago-egreso-anticipos',
    );
  }

  protected exportarNotas(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filasExportar(this.filasN(), this.notas()).map(({ i: _i, ...n }) => n),
      'pago-egreso-notas',
    );
  }

  protected exportarMedios(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    const cuentas = this.op()?.cuentas ?? [];
    void vista.exportar(
      formato,
      this.medios().map((m) => ({
        cuenta: cuentas.find((c) => c.id === m.idCuenta)?.nombre ?? '',
        valor: m.valor,
      })),
      'pago-egreso-medios',
    );
  }

  /** Escribir un valor marca la factura; borrarlo la desmarca. */
  protected cambiarValor(i: number, valor: string): void {
    this.lineas.update((ls) =>
      ls.map((l, j) => (j === i ? { ...l, valor, marcada: valor.trim() !== '' } : l)),
    );
    this.sincronizar();
  }

  /** Escribe el descuento sugerido de la orden (marcando la factura) y lo calcula. */
  protected async aplicarDescuentoOrden(id: number): Promise<void> {
    const i = this.lineas().findIndex((l) => l.id === id);
    const sugerido = this.lineas()[i]?.descuentoOrden?.sugerido;
    if (i < 0 || !sugerido) return;
    if (!this.lineas()[i]?.marcada) this.marcar(i, true);
    this.escribirDescuento(i, sugerido);
    await this.calcularDescuento(i);
  }

  /** Cambiar el descuento invalida el cálculo anterior (se recalcula al salir del campo). */
  protected escribirDescuento(i: number, descuento: string): void {
    // Escribir un descuento marca la factura (el valor se calcula al salir del campo).
    this.lineas.update((ls) =>
      ls.map((l, j) =>
        j === i
          ? { ...l, descuento, ajuste: null, marcada: l.marcada || descuento.trim() !== '' }
          : l,
      ),
    );
  }

  /** El servidor calcula lo que baja el descuento; el valor a pagar queda en lo que salda la factura. */
  protected async calcularDescuento(i: number): Promise<void> {
    const l = this.lineas()[i];
    if (!l) return;
    const d = l.descuento.trim().replace(',', '.');
    if (d === '') {
      this.lineas.update((ls) =>
        ls.map((x, j) => (j === i ? { ...x, ajuste: null, valor: x.pendiente } : x)),
      );
      this.sincronizar();
      return;
    }
    this.error.set(null);
    try {
      const r = await this.api.descuentoPagoEgreso(l.id, d);
      this.lineas.update((ls) =>
        ls.map((x, j) =>
          // Si mientras tanto cambió el descuento, el cálculo ya no vale.
          j === i && x.descuento.trim().replace(',', '.') === d
            ? { ...x, ajuste: r.ajuste, valor: r.valor }
            : x,
        ),
      );
      this.sincronizar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected cambiarCuenta(i: number, idCuenta: number): void {
    this.medios.update((ms) => ms.map((m, j) => (j === i ? { ...m, idCuenta } : m)));
  }

  protected cambiarValorMedio(i: number, valor: string): void {
    this.medios.update((ms) => ms.map((m, j) => (j === i ? { ...m, valor } : m)));
  }

  /** Otro medio con lo que falta repartir y la primera cuenta que no esté elegida. */
  protected agregarMedio(): void {
    const usadas = new Set(this.medios().map((m) => m.idCuenta));
    const libre = this.op()?.cuentas.find((c) => c.conCuentaContable && !usadas.has(c.id));
    const falta = this.falta();
    this.medios.update((ms) => [
      ...ms,
      { idCuenta: libre?.id ?? null, valor: falta > 0 ? textoCentavos(falta) : '' },
    ]);
    setTimeout(() => {
      const valores =
        this.elemento.nativeElement.querySelectorAll<HTMLInputElement>('[data-valor]');
      valores[valores.length - 1]?.focus();
    });
  }

  protected quitarMedio(i: number): void {
    this.medios.update((ms) => ms.filter((_, j) => j !== i));
    this.sincronizar();
  }

  /** Ctrl+S registra, Esc cancela, Enter en un valor pasa al siguiente, flechas en las tablas. */
  protected teclado(e: KeyboardEvent): void {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void this.registrar();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      this.cancelar.emit();
      return;
    }
    if (e.key.startsWith('Arrow') && this.flechas(e)) {
      e.preventDefault();
      return;
    }
    const origen = e.target as HTMLElement | null;
    if (e.key === 'Enter' && origen?.hasAttribute('data-valor')) {
      e.preventDefault();
      const valores = [
        ...this.elemento.nativeElement.querySelectorAll<HTMLInputElement>('[data-valor]'),
      ].filter((x) => !x.disabled);
      valores[valores.indexOf(origen as HTMLInputElement) + 1]?.focus();
    }
  }

  protected async registrar(): Promise<void> {
    if (!this.listo() || this.ocupado()) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.pagarConEgreso({
        idProveedor: this.idProveedor(),
        facturas: this.lineas()
          .filter((l) => l.marcada)
          .map((l) => ({
            id: l.id,
            valor: l.valor.trim().replace(',', '.'),
            ...(l.ajuste !== null ? { descuento: l.descuento.trim().replace(',', '.') } : {}),
          }))
          // Las notas crédito van con las facturas: el servidor las resta.
          .concat(
            this.notas()
              .filter((n) => n.valor.trim() !== '')
              .map((n) => ({ id: n.id, valor: n.valor.trim().replace(',', '.') })),
          ),
        medios: this.medios().map((m) => ({
          idCuenta: m.idCuenta as number,
          valor: m.valor.trim().replace(',', '.'),
        })),
        anticipos: this.anticipos()
          .filter((a) => a.valor.trim() !== '')
          .map((a) => ({ id: a.id, valor: a.valor.trim().replace(',', '.') })),
        fecha: this.fecha(),
        observacion: this.observacion().trim(),
      });
      this.registrado.emit(r);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}

/** Color y texto del vencimiento frente a hoy. */
function vence(
  fecha: string | null,
  hoy: string,
): { estadoVence: EstadoVencimiento | null; textoVence: string | null } {
  const estado = estadoVencimiento(fecha, hoy);
  if (!fecha || estado === null || estado === 'al-dia')
    return { estadoVence: estado, textoVence: null };
  const dias = diasParaVencer(fecha, hoy);
  const plural = (n: number) => `${n} ${n === 1 ? 'día' : 'días'}`;
  return {
    estadoVence: estado,
    textoVence:
      dias === 0
        ? 'Vence hoy'
        : dias < 0
          ? `Vencida hace ${plural(-dias)}`
          : `Vence en ${plural(dias)}`,
  };
}
