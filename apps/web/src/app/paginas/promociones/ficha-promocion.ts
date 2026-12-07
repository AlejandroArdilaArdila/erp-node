import { horaAmPm } from '../../nucleo/pestanas-ficha';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  type Signal,
  untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { firstValueFrom } from 'rxjs';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { Syncfusion } from '../../nucleo/syncfusion';
import { type DatosDuplicar, DialogoDuplicar } from './dialogo-duplicar';
import { descargarExcelPromocion } from './excel-promocion';
import { type MatTabChangeEvent, MatTabsModule } from '@angular/material/tabs';
import { EditorTercerosPromocion } from './editor-terceros-promocion';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';
import { EditorProductosPromocionComponente } from './editor-productos-promocion';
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

/** Grilla de la ficha con filas locales: los filtros de columna se aplican en el navegador. */
class GrillaLocal<T extends object> {
  readonly filtros = new FiltrosGrilla();
  readonly filas: Signal<T[]>;
  constructor(origen: () => T[]) {
    this.filas = computed(() =>
      origen().filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
    );
  }
}

const aNumero = (t: string | null) => (t === null || t === '' ? null : Number(t));

/**
 * Ficha de una promoción (los pasos del asistente de integros en lectura y sus ventanas de
 * productos, clientes que compraron y auditoría) con lanzar, suspender y eliminar (etapa 2) y la
 * configuración de una que no está activa: parámetros (etapa 3) y productos (pasos 4 y 5). Clientes,
 * proveedores y almacenes elegidos (pasos 2 y 3) siguen en Dolibarr.
 *
 * Productos, compras y auditoría son grillas (filtro por columna, ordenar, vista, exportar; atajos
 * de la grilla F, G, C, T, E, V, R y L); los vínculos de producto, factura y cliente abren su ficha
 * en otra pestaña.
 */
@Component({
  selector: 'erp-ficha-promocion',
  imports: [
    BarraGrilla,
    FiltroColumnaComponente,
    GridModule,
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    MatTabsModule,
    MatTooltipModule,
    FormularioPromocionComponente,
    EditorProductosPromocionComponente,
    EditorTercerosPromocion,
    VistaGrilla,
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
    @if (p(); as p) {
      <div class="cabecera">
        <div class="identidad">
          @if (conTitulo()) {
            <h2>{{ p.codigo }} · {{ p.descripcion }}</h2>
          }
          <span class="chips">
            <span class="chip estado" [attr.data-estado]="p.estado">{{ estados[p.estado] }}</span>
            <span class="chip">{{ tipos[p.tipo] ?? 'Tipo ' + p.tipo }}</span>
            <span class="chip">Prioridad {{ p.prioridad }}</span>
          </span>
        </div>
        @if (acciones(p); as a) {
          <div class="acciones">
            @if (editando()) {
              <button mat-flat-button (click)="terminar()" [disabled]="ocupado()">
                <mat-icon>check</mat-icon> Terminar edición
              </button>
            } @else {
              @if (a.editar) {
                <button mat-stroked-button (click)="editando.set(true)" [disabled]="ocupado()">
                  <mat-icon>tune</mat-icon> Editar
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
              @if (a.duplicar) {
                <button mat-stroked-button (click)="duplicar(p)" [disabled]="ocupado()">
                  <mat-icon>content_copy</mat-icon> Duplicar
                </button>
              }
              <button
                mat-stroked-button
                (click)="exportar(p)"
                [disabled]="ocupado()"
                matTooltip="Excel con todo: parámetros, a quién aplica, productos, ventas y auditoría (una pestaña cada uno)"
              >
                <mat-icon>table_view</mat-icon> Excel
              </button>
            }
          </div>
        }
      </div>
      @if (p.estado === 'activa' && sesion.tiene('integros.promociones.write')) {
        <p class="nota-estado">
          <mat-icon>info</mat-icon> Para cambiar los parámetros o los productos, suspenda primero la
          promoción.
        </p>
      }

      <div class="cifras">
        <div class="cifra" [attr.data-estado]="p.estado">
          <span class="etiqueta">Vigencia</span>
          <strong>{{ fecha(p.inicio) }} → {{ fecha(p.fin) }}</strong>
          <span class="detalle">{{ vigencia(p) }}</span>
        </div>
        <div class="cifra">
          <span class="etiqueta">Descuento</span>
          <strong>{{ resumenDescuento(p) }}</strong>
          <span class="detalle">{{ condicion(p) }}</span>
        </div>
        <div class="cifra">
          <span class="etiqueta">Productos</span>
          <strong>{{ p.productos + p.productosDescuento }}</strong>
          <span class="detalle">
            @if (p.tipo === 4) {
              {{ p.productos }} que se compran · {{ p.productosDescuento }} con descuento
            } @else {
              {{ precios(p) }}
            }
          </span>
        </div>
        <div class="cifra">
          <span class="etiqueta">Clientes que compraron</span>
          <strong>{{ p.compradores }}</strong>
          <span class="detalle">{{ clientes[p.clientes] ?? p.clientes }}</span>
        </div>
      </div>

      @if (editando()) {
        <mat-tab-group
          mat-stretch-tabs="false"
          animationDuration="150ms"
          class="pestanas configuracion"
          [(selectedIndex)]="pestanaEdicion"
        >
          <mat-tab>
            <ng-template mat-tab-label><mat-icon>tune</mat-icon> Parámetros</ng-template>
            <erp-formulario-promocion
              [promocion]="p"
              (guardada)="parametrosGuardados()"
              (cancelar)="terminar()"
            />
          </mat-tab>
          <mat-tab>
            <ng-template mat-tab-label><mat-icon>groups</mat-icon> Clientes</ng-template>
            <ng-template matTabContent>
              <erp-editor-terceros-promocion
                [promocion]="p"
                cual="clientes"
                (cambiada)="refrescar()"
              />
            </ng-template>
          </mat-tab>
          <mat-tab>
            <ng-template mat-tab-label><mat-icon>local_shipping</mat-icon> Proveedores</ng-template>
            <ng-template matTabContent>
              <erp-editor-terceros-promocion
                [promocion]="p"
                cual="proveedores"
                (cambiada)="refrescar()"
              />
            </ng-template>
          </mat-tab>
          <mat-tab>
            <ng-template mat-tab-label
              ><mat-icon>inventory_2</mat-icon>
              {{ p.tipo === 4 ? 'Productos que se compran' : 'Productos' }} ({{
                p.productos
              }})</ng-template
            >
            <p class="ayuda">{{ ayudaPaso4(p) }}</p>
            <erp-editor-productos-promocion [promocion]="p" [paso]="4" (cambiada)="refrescar()" />
          </mat-tab>
          @if (p.tipo === 4) {
            <mat-tab>
              <ng-template mat-tab-label
                ><mat-icon>sell</mat-icon> Productos con descuento ({{
                  p.productosDescuento
                }})</ng-template
              >
              <p class="ayuda">
                Productos que llevan el descuento cuando se cumple la condición de compra. Descuento
                en {{ p.tipoDescuento === 3 ? 'pesos por unidad' : 'porcentaje' }} (según los
                parámetros). Cant. mín.: unidades mínimas de ese producto; cant. máx.: unidades con
                descuento por venta (vacío = sin límite).
              </p>
              <erp-editor-productos-promocion [promocion]="p" [paso]="5" (cambiada)="refrescar()" />
            </mat-tab>
          }
        </mat-tab-group>
      } @else {
        <mat-tab-group
          mat-stretch-tabs="false"
          animationDuration="150ms"
          class="pestanas"
          (selectedTabChange)="pestana($event)"
        >
          <mat-tab label="Promoción">
            <div class="tarjetas">
              <section class="tarjeta">
                <h3><mat-icon>percent</mat-icon> Descuento</h3>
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
                    <dd class="moneda">{{ pesos(p.valorMinimoCompra) }}</dd>
                  }
                  @if (p.cantidadMinimaProductos) {
                    <dt>Cantidad mínima de productos</dt>
                    <dd>{{ p.cantidadMinimaProductos }}</dd>
                  }
                  @if (p.cantidadMaximaProductos) {
                    <dt>Cantidad máxima de productos</dt>
                    <dd>{{ p.cantidadMaximaProductos }}</dd>
                  }
                  <dt>IVA</dt>
                  <dd>
                    {{ p.descuentoConIva ? 'Sobre el precio con IVA' : 'Sobre el precio sin IVA' }}
                  </dd>
                </dl>
              </section>

              <section class="tarjeta">
                <h3><mat-icon>groups</mat-icon> A quién aplica</h3>
                <dl class="info">
                  <dt>Clientes</dt>
                  <dd>
                    {{ clientes[p.clientes] ?? p.clientes }}
                    @if (p.clientes === 2) {
                      <div class="tenue">{{ nombres(p.categoriasClientes) }}</div>
                    }
                  </dd>
                  <dt>Proveedores</dt>
                  <dd>
                    {{ proveedores[p.proveedores] ?? p.proveedores }}
                    @if (p.proveedores === 2) {
                      <div class="tenue">{{ nombres(p.categoriasProveedores) }}</div>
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
              </section>

              <section class="tarjeta">
                <h3><mat-icon>tune</mat-icon> Precios y opciones</h3>
                <dl class="info">
                  <dt>Precios</dt>
                  <dd>{{ precios(p) }}</dd>
                  <dt>Validar costo</dt>
                  <dd>{{ p.validarCosto ? 'Sí: no vende por debajo del costo' : 'No' }}</dd>
                  @if (p.tipo === 4) {
                    <dt>Solo promoción</dt>
                    <dd>{{ p.soloPromocion ? 'Sí' : 'No' }}</dd>
                    <dt>Descuento suma al mínimo</dt>
                    <dd>{{ p.descuentoNoSumaMinimo ? 'No' : 'Sí' }}</dd>
                  }
                </dl>
                @if (p.mensajeTirilla) {
                  <h4>Mensaje en la tirilla</h4>
                  <p class="nota">{{ p.mensajeTirilla }}</p>
                }
              </section>
            </div>
          </mat-tab>

          <mat-tab [label]="'Productos (' + (p.productos + p.productosDescuento) + ')'">
            <ng-template matTabContent>
              <p class="ayuda">
                Ventas en la vigencia de la promoción (facturas validadas o pagadas creadas entre el
                inicio y el fin; las notas crédito restan). Utilidad con el último costo de compra.
              </p>
              @if (p.lineas.length > 0 || p.lineasDescuento.length === 0) {
                <h3>{{ p.tipo === 4 ? 'Productos que se compran (paso 4)' : 'Productos' }}</h3>
                <ejs-grid
                  erpVistaGrilla="promocion-productos"
                  #vistaProductos="vistaGrilla"
                  [dataSource]="productos.filas()"
                  locale="es"
                  [allowPaging]="true"
                  [pageSettings]="{ pageSize: 50, pageSizes: [25, 50, 100, 500] }"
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
                      [vista]="vistaProductos"
                      [filtrosActivos]="productos.filtros.filtros().size"
                      [exportable]="true"
                      [ocupado]="cargando()"
                      (excel)="exportarProductos(vistaProductos, 'excel')"
                      (csv)="exportarProductos(vistaProductos, 'csv')"
                      (recargar)="recargar()"
                      (quitarFiltros)="productos.filtros.limpiar()"
                    />
                  </ng-template>
                  <e-columns>
                    <e-column field="busqueda" headerText="Producto" width="280">
                      <ng-template #template let-x
                        ><a [href]="'/v/productos/' + x.idProducto" target="_blank" rel="noopener"
                          ><strong>{{ x.ref }}</strong></a
                        >
                        {{ x.nombre }}</ng-template
                      >
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="busqueda"
                          tipo="texto"
                          [filtros]="productos.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column
                      field="precioN"
                      headerText="Precio"
                      width="120"
                      textAlign="Right"
                      type="number"
                    >
                      <ng-template #template let-x>{{ pesos(x.precio) }}</ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="precioN"
                          tipo="numero"
                          [filtros]="productos.filtros"
                        />
                      </ng-template>
                    </e-column>
                    @if (p.tipo === 3) {
                      <e-column
                        field="cantidadCompra"
                        headerText="Compra"
                        width="100"
                        textAlign="Right"
                        type="number"
                      >
                        <ng-template #template let-x>{{ x.cantidadCompra ?? '—' }}</ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna
                            campo="cantidadCompra"
                            tipo="numero"
                            [filtros]="productos.filtros"
                          />
                        </ng-template>
                      </e-column>
                    }
                    @if (p.tipo === 3) {
                      <e-column field="regalosTexto" headerText="Regalo" width="240">
                        <ng-template #template let-x>
                          @for (r of x.regalos; track r.idProducto) {
                            <div>
                              {{ r.cantidad }} × {{ r.nombre }}
                              <span class="tenue">({{ numero(r.regaladas) }} regaladas)</span>
                            </div>
                          } @empty {
                            <span class="negativo">Sin regalo</span>
                          }
                        </ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna
                            campo="regalosTexto"
                            tipo="texto"
                            [filtros]="productos.filtros"
                          />
                        </ng-template>
                      </e-column>
                    }
                    @if (p.tipoDescuento === 4) {
                      <e-column
                        field="descuentoN"
                        headerText="Descuento"
                        width="120"
                        textAlign="Right"
                        type="number"
                      >
                        <ng-template #template let-x>{{
                          x.descuento ? pesos(x.descuento) : '—'
                        }}</ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna
                            campo="descuentoN"
                            tipo="numero"
                            [filtros]="productos.filtros"
                          />
                        </ng-template>
                      </e-column>
                    }
                    <e-column
                      field="costoN"
                      headerText="Costo"
                      width="120"
                      textAlign="Right"
                      type="number"
                    >
                      <ng-template #template let-x>{{ pesos(x.costo) }}</ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="costoN"
                          tipo="numero"
                          [filtros]="productos.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column
                      field="unidadesN"
                      headerText="Unidades"
                      width="100"
                      textAlign="Right"
                      type="number"
                    >
                      <ng-template #template let-x>{{ numero(x.ventas.unidades) }}</ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="unidadesN"
                          tipo="numero"
                          [filtros]="productos.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column
                      field="vendidoN"
                      headerText="Vendido"
                      width="130"
                      textAlign="Right"
                      type="number"
                    >
                      <ng-template #template let-x>{{
                        pesos(x.ventas.totalSinImpuestos)
                      }}</ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="vendidoN"
                          tipo="numero"
                          [filtros]="productos.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column
                      field="facturas"
                      headerText="Facturas"
                      width="95"
                      textAlign="Right"
                      type="number"
                    >
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="facturas"
                          tipo="numero"
                          [filtros]="productos.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column
                      field="utilidadN"
                      headerText="Utilidad"
                      width="130"
                      textAlign="Right"
                      type="number"
                    >
                      <ng-template #template let-x
                        ><span [class.negativo]="x.utilidadN < 0">{{
                          pesos(x.ventas.utilidad)
                        }}</span></ng-template
                      >
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="utilidadN"
                          tipo="numero"
                          [filtros]="productos.filtros"
                        />
                      </ng-template>
                    </e-column>
                  </e-columns>
                </ejs-grid>
              }
              @if (p.lineasDescuento.length > 0) {
                <h3>Productos con descuento (paso 5)</h3>
                <ejs-grid
                  erpVistaGrilla="promocion-productos-descuento"
                  #vistaDescuento="vistaGrilla"
                  [dataSource]="productosDescuento.filas()"
                  locale="es"
                  [allowPaging]="true"
                  [pageSettings]="{ pageSize: 50, pageSizes: [25, 50, 100, 500] }"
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
                      [vista]="vistaDescuento"
                      [filtrosActivos]="productosDescuento.filtros.filtros().size"
                      [exportable]="true"
                      [ocupado]="cargando()"
                      (excel)="exportarDescuento(vistaDescuento, 'excel')"
                      (csv)="exportarDescuento(vistaDescuento, 'csv')"
                      (recargar)="recargar()"
                      (quitarFiltros)="productosDescuento.filtros.limpiar()"
                    />
                  </ng-template>
                  <e-columns>
                    <e-column field="busqueda" headerText="Producto" width="280">
                      <ng-template #template let-x
                        ><a [href]="'/v/productos/' + x.idProducto" target="_blank" rel="noopener"
                          ><strong>{{ x.ref }}</strong></a
                        >
                        {{ x.nombre }}</ng-template
                      >
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="busqueda"
                          tipo="texto"
                          [filtros]="productosDescuento.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column
                      field="precioN"
                      headerText="Precio"
                      width="120"
                      textAlign="Right"
                      type="number"
                    >
                      <ng-template #template let-x>{{ pesos(x.precio) }}</ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="precioN"
                          tipo="numero"
                          [filtros]="productosDescuento.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column
                      field="descuentoN"
                      headerText="Descuento"
                      width="130"
                      textAlign="Right"
                      type="number"
                    >
                      <ng-template #template let-x
                        ><span [class.negativo]="!x.descuento">{{
                          x.descuento
                            ? x.tipoDescuento === 2
                              ? pesos(x.descuento)
                              : numero(x.descuento) + ' %'
                            : 'Sin descuento'
                        }}</span></ng-template
                      >
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="descuentoN"
                          tipo="numero"
                          [filtros]="productosDescuento.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column
                      field="cantidadMinimaN"
                      headerText="Cant. mín."
                      width="100"
                      textAlign="Right"
                      type="number"
                    >
                      <ng-template #template let-x>{{
                        x.cantidadMinima ? numero(x.cantidadMinima) : '—'
                      }}</ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="cantidadMinimaN"
                          tipo="numero"
                          [filtros]="productosDescuento.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column
                      field="cantidadMaximaN"
                      headerText="Cant. máx."
                      width="100"
                      textAlign="Right"
                      type="number"
                    >
                      <ng-template #template let-x>{{
                        x.cantidadMaxima ? numero(x.cantidadMaxima) : '—'
                      }}</ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="cantidadMaximaN"
                          tipo="numero"
                          [filtros]="productosDescuento.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="pack" headerText="Pack" width="80">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="pack"
                          tipo="lista"
                          [filtros]="productosDescuento.filtros"
                          [opciones]="opcionesSiNo"
                        />
                      </ng-template>
                    </e-column>
                    <e-column
                      field="costoN"
                      headerText="Costo"
                      width="120"
                      textAlign="Right"
                      type="number"
                    >
                      <ng-template #template let-x>{{ pesos(x.costo) }}</ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="costoN"
                          tipo="numero"
                          [filtros]="productosDescuento.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column
                      field="unidadesN"
                      headerText="Unidades"
                      width="100"
                      textAlign="Right"
                      type="number"
                    >
                      <ng-template #template let-x>{{ numero(x.ventas.unidades) }}</ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="unidadesN"
                          tipo="numero"
                          [filtros]="productosDescuento.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column
                      field="vendidoN"
                      headerText="Vendido"
                      width="130"
                      textAlign="Right"
                      type="number"
                    >
                      <ng-template #template let-x>{{
                        pesos(x.ventas.totalSinImpuestos)
                      }}</ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="vendidoN"
                          tipo="numero"
                          [filtros]="productosDescuento.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column
                      field="utilidadN"
                      headerText="Utilidad"
                      width="130"
                      textAlign="Right"
                      type="number"
                    >
                      <ng-template #template let-x
                        ><span [class.negativo]="x.utilidadN < 0">{{
                          pesos(x.ventas.utilidad)
                        }}</span></ng-template
                      >
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="utilidadN"
                          tipo="numero"
                          [filtros]="productosDescuento.filtros"
                        />
                      </ng-template>
                    </e-column>
                  </e-columns>
                </ejs-grid>
              }
            </ng-template>
          </mat-tab>

          <mat-tab [label]="'Compras (' + p.compradores + ' clientes)'">
            <ng-template matTabContent>
              @if (comprasCargadas(); as c) {
                @if (!c.completo) {
                  <p class="ayuda">Se muestran las 1.000 compras más recientes.</p>
                }
                <ejs-grid
                  erpVistaGrilla="promocion-compras"
                  #vistaCompras="vistaGrilla"
                  [dataSource]="compras.filas()"
                  locale="es"
                  [allowPaging]="true"
                  [pageSettings]="{ pageSize: 50, pageSizes: [25, 50, 100, 500] }"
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
                      [vista]="vistaCompras"
                      [filtrosActivos]="compras.filtros.filtros().size"
                      [exportable]="true"
                      [ocupado]="cargando()"
                      (excel)="exportarCompras(vistaCompras, 'excel')"
                      (csv)="exportarCompras(vistaCompras, 'csv')"
                      (recargar)="recargarCompras()"
                      (quitarFiltros)="compras.filtros.limpiar()"
                    />
                  </ng-template>
                  <e-columns>
                    <e-column field="fecha" headerText="Fecha" width="165">
                      <ng-template #template let-x>{{ fecha(x.fecha) }}</ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="fecha"
                          tipo="fecha"
                          [filtros]="compras.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="factura" headerText="Factura" width="130">
                      <ng-template #template let-x
                        ><a [href]="'/v/facturas/' + x.idFactura" target="_blank" rel="noopener">{{
                          x.factura
                        }}</a></ng-template
                      >
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="factura"
                          tipo="texto"
                          [filtros]="compras.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="cliente" headerText="Cliente" width="240">
                      <ng-template #template let-x
                        ><a [href]="'/v/terceros/' + x.idTercero" target="_blank" rel="noopener">{{
                          x.tercero
                        }}</a>
                        {{ x.documento ? '· ' + x.documento : '' }}</ng-template
                      >
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="cliente"
                          tipo="texto"
                          [filtros]="compras.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="busqueda" headerText="Producto" width="240">
                      <ng-template #template let-x
                        ><strong>{{ x.ref }}</strong> {{ x.producto }}</ng-template
                      >
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="busqueda"
                          tipo="texto"
                          [filtros]="compras.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column
                      field="cantidadN"
                      headerText="Cant."
                      width="90"
                      textAlign="Right"
                      type="number"
                    >
                      <ng-template #template let-x>{{ numero(x.cantidad) }}</ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="cantidadN"
                          tipo="numero"
                          [filtros]="compras.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column
                      field="sinImpuestosN"
                      headerText="Sin impuestos"
                      width="130"
                      textAlign="Right"
                      type="number"
                    >
                      <ng-template #template let-x>{{ pesos(x.totalSinImpuestos) }}</ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="sinImpuestosN"
                          tipo="numero"
                          [filtros]="compras.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column
                      field="totalN"
                      headerText="Total"
                      width="130"
                      textAlign="Right"
                      type="number"
                    >
                      <ng-template #template let-x>{{ pesos(x.total) }}</ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="totalN"
                          tipo="numero"
                          [filtros]="compras.filtros"
                        />
                      </ng-template>
                    </e-column>
                  </e-columns>
                </ejs-grid>
              } @else {
                <mat-progress-bar mode="indeterminate" />
              }
            </ng-template>
          </mat-tab>

          <mat-tab label="Auditoría">
            <ng-template matTabContent>
              @if (auditoria()) {
                <h3>Promoción</h3>
                <ejs-grid
                  erpVistaGrilla="promocion-auditoria"
                  #vistaAuditoria="vistaGrilla"
                  [dataSource]="auditoriaPromocion.filas()"
                  locale="es"
                  [allowPaging]="true"
                  [pageSettings]="{ pageSize: 50, pageSizes: [25, 50, 100, 500] }"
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
                      [vista]="vistaAuditoria"
                      [filtrosActivos]="auditoriaPromocion.filtros.filtros().size"
                      [exportable]="true"
                      [ocupado]="cargando()"
                      (excel)="exportarAuditoria(vistaAuditoria, 'excel')"
                      (csv)="exportarAuditoria(vistaAuditoria, 'csv')"
                      (recargar)="recargarAuditoria()"
                      (quitarFiltros)="auditoriaPromocion.filtros.limpiar()"
                    />
                  </ng-template>
                  <e-columns>
                    <e-column field="fecha" headerText="Fecha" width="160">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="fecha"
                          tipo="texto"
                          [filtros]="auditoriaPromocion.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="usuario" headerText="Usuario" width="130">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="usuario"
                          tipo="texto"
                          [filtros]="auditoriaPromocion.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="accion" headerText="Acción" width="130">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="accion"
                          tipo="texto"
                          [filtros]="auditoriaPromocion.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="campo" headerText="Campo" width="150">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="campo"
                          tipo="texto"
                          [filtros]="auditoriaPromocion.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="antes" headerText="Antes" width="200">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="antes"
                          tipo="texto"
                          [filtros]="auditoriaPromocion.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="despues" headerText="Después" width="200">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="despues"
                          tipo="texto"
                          [filtros]="auditoriaPromocion.filtros"
                        />
                      </ng-template>
                    </e-column>
                  </e-columns>
                </ejs-grid>
                <h3>Clientes, proveedores, categorías y almacenes</h3>
                <ejs-grid
                  erpVistaGrilla="promocion-auditoria-terceros"
                  #vistaAudTerceros="vistaGrilla"
                  [dataSource]="auditoriaTerceros.filas()"
                  locale="es"
                  [allowPaging]="true"
                  [pageSettings]="{ pageSize: 50, pageSizes: [25, 50, 100, 500] }"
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
                      [vista]="vistaAudTerceros"
                      [filtrosActivos]="auditoriaTerceros.filtros.filtros().size"
                      [exportable]="true"
                      [ocupado]="cargando()"
                      (excel)="exportarAudTerceros(vistaAudTerceros, 'excel')"
                      (csv)="exportarAudTerceros(vistaAudTerceros, 'csv')"
                      (recargar)="recargarAuditoria()"
                      (quitarFiltros)="auditoriaTerceros.filtros.limpiar()"
                    />
                  </ng-template>
                  <e-columns>
                    <e-column field="fecha" headerText="Fecha" width="160">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="fecha"
                          tipo="texto"
                          [filtros]="auditoriaTerceros.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="usuario" headerText="Usuario" width="130">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="usuario"
                          tipo="texto"
                          [filtros]="auditoriaTerceros.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="tipo" headerText="Tipo" width="120">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="tipo"
                          tipo="texto"
                          [filtros]="auditoriaTerceros.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="busqueda" headerText="Nombre" width="240">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="busqueda"
                          tipo="texto"
                          [filtros]="auditoriaTerceros.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="accion" headerText="Acción" width="130">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="accion"
                          tipo="texto"
                          [filtros]="auditoriaTerceros.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="detalle" headerText="Detalle" width="240">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="detalle"
                          tipo="texto"
                          [filtros]="auditoriaTerceros.filtros"
                        />
                      </ng-template>
                    </e-column>
                  </e-columns>
                </ejs-grid>
                <h3>Productos</h3>
                <ejs-grid
                  erpVistaGrilla="promocion-auditoria-productos"
                  #vistaAudProductos="vistaGrilla"
                  [dataSource]="auditoriaProductos.filas()"
                  locale="es"
                  [allowPaging]="true"
                  [pageSettings]="{ pageSize: 50, pageSizes: [25, 50, 100, 500] }"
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
                      [vista]="vistaAudProductos"
                      [filtrosActivos]="auditoriaProductos.filtros.filtros().size"
                      [exportable]="true"
                      [ocupado]="cargando()"
                      (excel)="exportarAudProductos(vistaAudProductos, 'excel')"
                      (csv)="exportarAudProductos(vistaAudProductos, 'csv')"
                      (recargar)="recargarAuditoria()"
                      (quitarFiltros)="auditoriaProductos.filtros.limpiar()"
                    />
                  </ng-template>
                  <e-columns>
                    <e-column field="fecha" headerText="Fecha" width="160">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="fecha"
                          tipo="texto"
                          [filtros]="auditoriaProductos.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="usuario" headerText="Usuario" width="130">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="usuario"
                          tipo="texto"
                          [filtros]="auditoriaProductos.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="busqueda" headerText="Producto" width="240">
                      <ng-template #template let-x
                        ><strong>{{ x.ref }}</strong> {{ x.producto }}</ng-template
                      >
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="busqueda"
                          tipo="texto"
                          [filtros]="auditoriaProductos.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="accion" headerText="Acción" width="130">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="accion"
                          tipo="texto"
                          [filtros]="auditoriaProductos.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="campo" headerText="Campo" width="150">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="campo"
                          tipo="texto"
                          [filtros]="auditoriaProductos.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="antes" headerText="Antes" width="200">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="antes"
                          tipo="texto"
                          [filtros]="auditoriaProductos.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="despues" headerText="Después" width="200">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="despues"
                          tipo="texto"
                          [filtros]="auditoriaProductos.filtros"
                        />
                      </ng-template>
                    </e-column>
                  </e-columns>
                </ejs-grid>
              } @else {
                <mat-progress-bar mode="indeterminate" />
              }
            </ng-template>
          </mat-tab>
        </mat-tab-group>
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
    .cabecera {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem 1.5rem;
      margin-bottom: 1rem;
    }
    .identidad {
      display: flex;
      flex-direction: column;
      gap: 0.4rem;
    }
    .identidad h2 {
      margin: 0;
      font: var(--mat-sys-title-large);
    }
    .acciones {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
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
      padding: 0.15rem 0.6rem;
      font-size: 0.78rem;
      font-weight: 600;
      color: var(--mat-sys-on-surface-variant);
      background: var(--mat-sys-surface-container-high);
    }
    .chip.estado::before {
      content: '';
      display: inline-block;
      width: 0.5rem;
      height: 0.5rem;
      margin-right: 0.35rem;
      border-radius: 50%;
      background: currentColor;
      vertical-align: 0.05rem;
    }
    .chip[data-estado='activa'] {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .chip[data-estado='suspendida'] {
      color: #7a4a00;
      background: color-mix(in srgb, #9a5b00 14%, transparent);
    }
    .chip[data-estado='expirada'] {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .nota-estado {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: -0.25rem 0 1rem;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .nota-estado mat-icon {
      font-size: 18px;
      width: 18px;
      height: 18px;
    }
    .cifras {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
      gap: 1px;
      margin-bottom: 1rem;
      background: var(--mat-sys-outline-variant);
      border: 1px solid var(--mat-sys-outline-variant);
    }
    .cifra {
      display: flex;
      flex-direction: column;
      gap: 0.15rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-surface-container-lowest);
      border-top: 3px solid var(--mat-sys-outline-variant);
    }
    .cifra[data-estado='activa'] {
      border-top-color: var(--mat-sys-primary);
    }
    .cifra[data-estado='suspendida'] {
      border-top-color: #9a5b00;
    }
    .cifra[data-estado='expirada'] {
      border-top-color: var(--mat-sys-error);
    }
    .cifra .etiqueta {
      font-size: 0.75rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .cifra strong {
      font: var(--mat-sys-title-medium);
      font-variant-numeric: tabular-nums;
    }
    .cifra .detalle {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .tarjetas {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(18rem, 1fr));
      gap: 1rem;
    }
    .tarjeta {
      padding: 0.9rem 1rem 1rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-lowest);
    }
    .tarjeta h3 {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0 0 0.75rem;
    }
    .tarjeta h3 mat-icon {
      font-size: 18px;
      width: 18px;
      height: 18px;
      color: var(--mat-sys-primary);
    }
    .configuracion ::ng-deep .mdc-tab__text-label {
      gap: 0.4rem;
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
  protected readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  readonly id = input.required<number>();
  /** Mostrar "código · descripción" (la ventana sola; el panel lateral ya lo tiene de título). */
  readonly conTitulo = input(false);
  /** Título para el panel ("código · descripción"). */
  readonly cargada = output<string>();
  /** Se lanzó o suspendió (para refrescar el listado). */
  readonly cambiada = output<number>();
  readonly eliminada = output<number>();
  /** Se creó una copia (su id), para abrirla. */
  readonly duplicada = output<number>();
  protected readonly ocupado = signal(false);
  protected readonly editando = signal(false);
  protected readonly pestanaEdicion = signal(0);
  /** Hubo cambios en la edición (para avisar al listado al terminar). */
  private editada = false;

  protected readonly tipos = TIPOS_PROMOCION;
  protected readonly tiposDescuento = TIPOS_DESCUENTO;
  protected readonly clientes = CLIENTES_PROMOCION;
  protected readonly proveedores = PROVEEDORES_PROMOCION;
  protected readonly estados = ESTADOS_PROMOCION;
  protected readonly pesos = formatoPesos;

  protected readonly p = signal<FichaPromocion | null>(null);
  protected readonly comprasCargadas = signal<{
    compras: CompraPromocion[];
    completo: boolean;
  } | null>(null);
  protected readonly auditoria = signal<AuditoriaPromocion | null>(null);

  protected readonly opcionesSiNo: OpcionFiltro[] = [
    { valor: 'Sí', texto: 'Sí' },
    { valor: 'No', texto: 'No' },
  ];
  /** Filas de las grillas: números solo para ordenar y filtrar (se muestran los textos exactos). */
  protected readonly productos = new GrillaLocal(() =>
    (this.p()?.lineas ?? []).map((l) => ({
      ...l,
      busqueda: `${l.ref ?? ''} ${l.nombre ?? ''}`.trim(),
      precioN: Number(l.precio),
      regalosTexto: l.regalos.map((r) => `${r.cantidad} × ${r.nombre ?? ''}`).join(', '),
      descuentoN: aNumero(l.descuento),
      costoN: Number(l.costo),
      unidadesN: Number(l.ventas.unidades),
      vendidoN: Number(l.ventas.totalSinImpuestos),
      facturas: l.ventas.facturas,
      utilidadN: Number(l.ventas.utilidad),
    })),
  );
  protected readonly productosDescuento = new GrillaLocal(() =>
    (this.p()?.lineasDescuento ?? []).map((l) => ({
      ...l,
      busqueda: `${l.ref ?? ''} ${l.nombre ?? ''}`.trim(),
      precioN: Number(l.precio),
      descuentoN: aNumero(l.descuento),
      cantidadMinimaN: aNumero(l.cantidadMinima),
      cantidadMaximaN: aNumero(l.cantidadMaxima),
      pack: l.aplicaPack ? 'Sí' : 'No',
      costoN: Number(l.costo),
      unidadesN: Number(l.ventas.unidades),
      vendidoN: Number(l.ventas.totalSinImpuestos),
      utilidadN: Number(l.ventas.utilidad),
    })),
  );
  protected readonly compras = new GrillaLocal(() =>
    (this.comprasCargadas()?.compras ?? []).map((x) => ({
      ...x,
      cliente: `${x.tercero ?? ''}${x.documento ? ' · ' + x.documento : ''}`,
      busqueda: `${x.ref ?? ''} ${x.producto ?? ''}`.trim(),
      cantidadN: Number(x.cantidad),
      sinImpuestosN: Number(x.totalSinImpuestos),
      totalN: Number(x.total),
    })),
  );
  protected readonly auditoriaPromocion = new GrillaLocal(() => this.auditoria()?.promocion ?? []);
  protected readonly auditoriaTerceros = new GrillaLocal(() =>
    (this.auditoria()?.terceros ?? []).map((x) => ({
      ...x,
      busqueda: `${x.nombre ?? ''}${x.documento ? ' · ' + x.documento : ''}`,
    })),
  );
  protected readonly auditoriaProductos = new GrillaLocal(() =>
    (this.auditoria()?.productos ?? []).map((x) => ({
      ...x,
      busqueda: `${x.ref ?? ''} ${x.producto ?? ''}`.trim(),
    })),
  );
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      const id = this.id();
      untracked(() => void this.cargar(id));
    });
  }

  /** Parámetros guardados: se queda en la configuración, con los datos nuevos. */
  protected parametrosGuardados(): void {
    this.aviso.open('Parámetros guardados.', 'Cerrar', { duration: 2500 });
    void this.refrescar();
  }

  /** Vuelve a la ficha; si algo cambió, el listado se refresca. */
  protected terminar(): void {
    this.editando.set(false);
    this.pestanaEdicion.set(0);
    if (this.editada) {
      this.editada = false;
      this.cambiada.emit(this.id());
    }
  }

  /** La ficha de nuevo sin salir de la edición (después de cada cambio de productos). */
  protected async refrescar(): Promise<void> {
    this.editada = true;
    try {
      this.p.set(await this.api.ficha(this.id()));
      this.comprasCargadas.set(null);
      this.auditoria.set(null);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  private async cargar(id: number): Promise<void> {
    this.editando.set(false);
    this.pestanaEdicion.set(0);
    this.editada = false;
    this.cargando.set(true);
    this.error.set(null);
    this.comprasCargadas.set(null);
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
      duplicar: this.sesion.tiene('integros.promociones.write'),
    };
  }

  /** Libro de Excel de esta promoción (una pestaña por parte). */
  protected async exportar(p: FichaPromocion): Promise<void> {
    this.ocupado.set(true);
    try {
      await descargarExcelPromocion(this.api, p.id);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  /** Copia con otras fechas (queda en edición); abre la copia. */
  protected async duplicar(p: FichaPromocion): Promise<void> {
    const fechas = await firstValueFrom(
      this.dialogo
        .open<DialogoDuplicar, DatosDuplicar, { inicio: string; fin: string }>(DialogoDuplicar, {
          data: { codigo: p.codigo ?? '', inicio: p.inicio, fin: p.fin },
          autoFocus: false,
        })
        .afterClosed(),
    );
    if (!fechas) return;
    this.ocupado.set(true);
    try {
      const r = await this.api.duplicar(p.id, fechas);
      this.aviso.open(`Promoción ${r.codigo} creada como copia, en edición.`, 'Cerrar', {
        duration: 5000,
      });
      this.duplicada.emit(r.id);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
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

  protected recargar(): void {
    void this.cargar(this.id());
  }

  protected async recargarCompras(): Promise<void> {
    try {
      this.comprasCargadas.set(await this.api.compras(this.id()));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected async recargarAuditoria(): Promise<void> {
    try {
      this.auditoria.set(await this.api.auditoria(this.id()));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  private exportarFilas(vista: VistaGrilla, formato: 'excel' | 'csv', filas: object[]): void {
    const p = this.p();
    void vista.exportar(formato, filas, `${vista.clave()}-${p?.codigo ?? this.id()}`);
  }

  /** Las exportaciones llevan los montos y cantidades como llegan (texto decimal exacto). */
  protected exportarProductos(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    this.exportarFilas(
      vista,
      formato,
      this.productos.filas().map((l) => ({
        busqueda: l.busqueda,
        precioN: l.precio,
        cantidadCompra: l.cantidadCompra ?? '',
        regalosTexto: l.regalosTexto,
        descuentoN: l.descuento ?? '',
        costoN: l.costo,
        unidadesN: l.ventas.unidades,
        vendidoN: l.ventas.totalSinImpuestos,
        facturas: l.facturas,
        utilidadN: l.ventas.utilidad,
      })),
    );
  }

  protected exportarDescuento(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    this.exportarFilas(
      vista,
      formato,
      this.productosDescuento.filas().map((l) => ({
        busqueda: l.busqueda,
        precioN: l.precio,
        descuentoN: l.descuento
          ? l.tipoDescuento === 2
            ? l.descuento
            : `${l.descuento} %`
          : 'Sin descuento',
        cantidadMinimaN: l.cantidadMinima ?? '',
        cantidadMaximaN: l.cantidadMaxima ?? '',
        pack: l.pack,
        costoN: l.costo,
        unidadesN: l.ventas.unidades,
        vendidoN: l.ventas.totalSinImpuestos,
        utilidadN: l.ventas.utilidad,
      })),
    );
  }

  protected exportarCompras(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    this.exportarFilas(
      vista,
      formato,
      this.compras.filas().map((x) => ({
        fecha: x.fecha ?? '',
        factura: x.factura,
        cliente: x.cliente,
        busqueda: x.busqueda,
        cantidadN: x.cantidad,
        sinImpuestosN: x.totalSinImpuestos,
        totalN: x.total,
      })),
    );
  }

  protected exportarAuditoria(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    this.exportarFilas(vista, formato, this.auditoriaPromocion.filas());
  }

  protected exportarAudTerceros(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    this.exportarFilas(vista, formato, this.auditoriaTerceros.filas());
  }

  protected exportarAudProductos(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    this.exportarFilas(vista, formato, this.auditoriaProductos.filas());
  }

  /** Compras y auditoría se piden al abrir su pestaña. */
  protected async pestana(e: MatTabChangeEvent): Promise<void> {
    const id = this.id();
    try {
      if (e.index === 2 && !this.comprasCargadas())
        this.comprasCargadas.set(await this.api.compras(id));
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

  /** Resumen del beneficio para la cifra de arriba. */
  protected resumenDescuento(p: FichaPromocion): string {
    if (p.tipo === 3) return 'Producto de regalo';
    if (p.tipo === 4)
      return p.tipoDescuento === 3 ? 'Monto por producto' : 'Porcentaje por producto';
    if (p.tipoDescuento === 4) return 'Monto por producto';
    if (p.tipo === 2) return `${this.numero(p.descuento ?? '1')} unidad(es) de regalo`;
    if (!p.descuento) return '—';
    return p.tipoDescuento === 3 ? this.pesos(p.descuento) : `${this.numero(p.descuento)} %`;
  }

  /** La condición para que aplique. */
  protected condicion(p: FichaPromocion): string {
    if (p.tipo === 2) return `Al comprar ${p.cantidadCompra ?? '?'} unidades`;
    if (p.tipo === 3) return 'Según la cantidad de cada producto';
    if (p.tipo === 4) {
      if (p.valorMinimoCompra && +p.valorMinimoCompra > 0) {
        return `Compra mínima de ${this.pesos(p.valorMinimoCompra)}`;
      }
      if (p.cantidadMinimaProductos) return `Mínimo ${p.cantidadMinimaProductos} productos`;
      return 'Sin condición mínima';
    }
    return p.descuentoConIva ? 'Sobre el precio con IVA' : 'Sobre el precio sin IVA';
  }

  /** Cuánto falta para empezar o terminar. */
  protected vigencia(p: FichaPromocion): string {
    const aFecha = (t: string | null) => (t ? new Date(t.replace(' ', 'T')) : null);
    const inicio = aFecha(p.inicio);
    const fin = aFecha(p.fin);
    const ahora = Date.now();
    const dias = (ms: number) => Math.max(1, Math.ceil(ms / 86_400_000));
    if (fin && fin.getTime() < ahora) return 'Terminó';
    if (inicio && inicio.getTime() > ahora)
      return `Empieza en ${dias(inicio.getTime() - ahora)} día(s)`;
    if (fin) return `Termina en ${dias(fin.getTime() - ahora)} día(s)`;
    return 'Sin fecha de fin';
  }

  protected ayudaPaso4(p: FichaPromocion): string {
    if (p.tipo === 3) {
      return 'Por cada producto: unidades que se deben comprar, unidades de regalo, el tope de unidades a regalar y qué productos se regalan. Los cambios se guardan al salir de cada campo.';
    }
    if (p.tipo === 4) {
      return 'Productos que cuentan para la condición de compra. Un producto no puede estar a la vez aquí y en los productos con descuento.';
    }
    if (p.tipoDescuento === 4) {
      return 'Escriba el descuento en pesos de cada producto (menor a su precio). Se guarda al salir del campo.';
    }
    return 'Productos a los que se aplica el descuento de la promoción.';
  }

  protected precios(p: FichaPromocion): string {
    if (p.todosLosPrecios || p.nivelesPrecio.length === 0) return 'Todos los niveles de precio';
    return p.nivelesPrecio.map((x) => `Precio ${x}`).join(', ');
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
    return `${dia}/${m}/${a}${h ? ` ${horaAmPm(h)}` : ''}`;
  }
}
