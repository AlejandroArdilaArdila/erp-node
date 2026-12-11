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
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import {
  FilterService,
  GridModule,
  type RecordClickEventArgs,
  ResizeService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { formatoPesos } from '../terceros/formato-tercero';
import { decimalCorto } from '../compras/numeros-compra';
import {
  type DatosLineaPresupuesto,
  DialogoLineaPresupuesto,
} from '../presupuestos/dialogos-presupuesto';
import { type DatosCabeceraPedido, DialogoCabeceraPedido } from './dialogo-cabecera-pedido';
import { FacturaPedido, type DatosFacturaPedido } from './factura-pedido';
import {
  type AccionPedido,
  type CabeceraPedido,
  type DocumentoVinculadoPedido,
  type FormularioFacturaPedido,
  type LineaPedido,
  type LineaPedidoEntrada,
  type PedidoFicha,
  type ProductoPedido,
  PedidosApi,
  textoEstadoPedido,
} from './pedidos-api';
import { EnviarCorreo } from '../correo/enviar-correo';

const ESTADO_FACTURA: Record<number, string> = {
  0: 'Borrador',
  1: 'Validada',
  2: 'Pagada',
  3: 'Abandonada',
};
const ESTADO_PRESUPUESTO: Record<number, string> = {
  0: 'Borrador',
  1: 'Validado',
  2: 'Firmado',
  3: 'No firmado',
  4: 'Facturado',
};

type FilaLinea = LineaPedido & {
  productoTexto: string;
  cantidadN: number;
  precioN: number;
  descuentoN: number;
  ivaN: number;
  totalSinIvaN: number;
  totalN: number;
};

interface FilaVinculada {
  id: number;
  tipo: 'Factura' | 'Presupuesto';
  ref: string;
  estadoTexto: string;
  total: string;
  totalN: number;
}

/**
 * Ficha de un pedido de venta (commande/card.php): cabecera, líneas, totales, facturas y
 * presupuestos vinculados y notas, con los cambios de estado de la ficha de integros (validar,
 * volver a borrador, entregar, anular, reabrir, clasificar facturado y eliminar) y la factura en
 * borrador con las líneas pendientes (F), el PDF (P, formato orden_venta_simple) y la cabecera y
 * las notas (M), y se envía por correo (E). En borrador sin facturas se agregan (A), cambian y quitan productos.
 */
@Component({
  selector: 'erp-ficha-pedido',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    EnviarCorreo,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatTooltipModule,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (ficha(); as p) {
      <div class="acciones">
        @if (p.acciones.editar) {
          <button
            mat-stroked-button
            erpAtajo="M"
            erpAtajoEtiqueta="Modificar la cabecera"
            (click)="editarCabecera(p)"
            [disabled]="ocupado()"
          >
            <mat-icon>edit</mat-icon> Editar
          </button>
        }
        @if (p.acciones.validar) {
          <button mat-flat-button erpAtajo="D" (click)="validar(p)" [disabled]="ocupado()">
            <mat-icon>check</mat-icon> Validar
          </button>
        } @else if (p.estado === 'borrador' && p.lineas.length === 0) {
          <span class="tenue">El pedido no tiene líneas: agréguelas para validarlo.</span>
        }
        @if (p.acciones.aBorrador) {
          <button mat-stroked-button erpAtajo="B" (click)="aBorrador(p)" [disabled]="ocupado()">
            <mat-icon>undo</mat-icon> Volver a borrador
          </button>
        }
        @if (p.acciones.facturar) {
          <button
            mat-flat-button
            erpAtajo="F"
            erpAtajoEtiqueta="Crear la factura"
            (click)="crearFactura(p)"
            [disabled]="ocupado()"
          >
            <mat-icon>receipt_long</mat-icon> Crear factura
          </button>
        }
        @if (p.acciones.cerrar) {
          <button
            mat-flat-button
            erpAtajo="G"
            erpAtajoEtiqueta="Clasificar como entregado"
            (click)="cerrar(p)"
            [disabled]="ocupado()"
          >
            <mat-icon>local_shipping</mat-icon> Entregado
          </button>
        }
        @if (p.acciones.facturado) {
          <button
            mat-stroked-button
            erpAtajo="Z"
            (click)="facturado(p, true)"
            [disabled]="ocupado()"
          >
            <mat-icon>receipt_long</mat-icon> Clasificar facturado
          </button>
        }
        @if (p.acciones.noFacturado) {
          <button
            mat-stroked-button
            erpAtajo="N"
            (click)="facturado(p, false)"
            [disabled]="ocupado()"
          >
            <mat-icon>money_off</mat-icon> Clasificar no facturado
          </button>
        }
        @if (p.acciones.reabrir) {
          <button mat-stroked-button erpAtajo="O" (click)="reabrir(p)" [disabled]="ocupado()">
            <mat-icon>lock_open</mat-icon> Reabrir
          </button>
        }
        <a
          mat-stroked-button
          erpAtajo="P"
          erpAtajoEtiqueta="Ver el PDF"
          [href]="'/api/web/pedidos/' + p.id + '/pdf'"
          target="_blank"
          rel="noopener"
        >
          <mat-icon>picture_as_pdf</mat-icon> PDF
        </a>
        <!-- Validado en adelante (el borrador y el anulado no se envían). -->
        @if (p.estado !== 'borrador' && p.estado !== 'anulado') {
          <button
            mat-stroked-button
            erpAtajo="E"
            erpAtajoEtiqueta="Enviar el pedido por correo"
            [disabled]="correo()"
            (click)="correo.set(true)"
          >
            <mat-icon>forward_to_inbox</mat-icon> Enviar
          </button>
        }
        @if (p.acciones.anular) {
          <button
            mat-stroked-button
            class="peligro"
            erpAtajo="U"
            erpAtajoEtiqueta="Anular el pedido"
            (click)="anular(p)"
            [disabled]="ocupado()"
          >
            <mat-icon>block</mat-icon> Anular
          </button>
        }
        @if (p.acciones.eliminar) {
          <button
            mat-stroked-button
            class="peligro"
            erpAtajo="X"
            (click)="borrar(p)"
            [disabled]="ocupado()"
          >
            <mat-icon>delete</mat-icon> Eliminar
          </button>
        }
      </div>
      @if (correo()) {
        <erp-enviar-correo
          [incrustado]="true"
          [url]="'/api/web/pedidos/' + p.id + '/correo'"
          [documento]="'Pedido ' + p.ref"
          (cerrar)="correo.set(false)"
        />
      }
      <div [class.oculta]="correo()">
        <dl class="datos">
          <div>
            <dt>Cliente</dt>
            <dd>
              <a [href]="'/v/terceros/' + p.idTercero" target="_blank" rel="noopener">{{
                p.tercero ?? '—'
              }}</a>
              @if (p.nit) {
                · NIT {{ p.nit }}
              }
            </dd>
          </div>
          <div>
            <dt>Estado</dt>
            <dd [class.anulado]="p.estado === 'anulado'">{{ estado(p) }}</dd>
          </div>
          <div>
            <dt>Ref. del cliente</dt>
            <dd>{{ p.refCliente ?? '—' }}</dd>
          </div>
          <div>
            <dt>Fecha del pedido</dt>
            <dd>{{ p.fecha ?? '—' }}</dd>
          </div>
          <div>
            <dt>Entrega prevista</dt>
            <dd>{{ entregaTexto(p) }}</dd>
          </div>
          @if (p.disponibilidad) {
            <div>
              <dt>Tiempo de entrega</dt>
              <dd>{{ p.disponibilidad }}</dd>
            </div>
          }
          @if (p.origenSolicitud) {
            <div>
              <dt>Origen de la solicitud</dt>
              <dd>{{ p.origenSolicitud }}</dd>
            </div>
          }
          <div>
            <dt>Condición de pago</dt>
            <dd>{{ p.condicionPago ?? '—' }}</dd>
          </div>
          <div>
            <dt>Modo de pago</dt>
            <dd>{{ p.modoPago ?? '—' }}</dd>
          </div>
          @if (p.origen) {
            <div>
              <dt>Origen</dt>
              <dd>{{ p.origen }}</dd>
            </div>
          }
          <div>
            <dt>Creado por</dt>
            <dd>{{ p.autor ?? '—' }} · {{ p.fechaCreacion ?? '' }}</dd>
          </div>
          @if (p.fechaValidacion) {
            <div>
              <dt>Validado</dt>
              <dd>{{ p.validador ?? '—' }} · {{ p.fechaValidacion }}</dd>
            </div>
          }
          @if (p.fechaCierre) {
            <div>
              <dt>Cerrado</dt>
              <dd>{{ p.cerrador ?? '—' }} · {{ p.fechaCierre }}</dd>
            </div>
          }
        </dl>

        <h3>Líneas</h3>
        @if (p.acciones.lineas) {
          <mat-form-field class="agregar">
            <mat-label>Agregar producto</mat-label>
            <mat-icon matIconPrefix>add</mat-icon>
            <input
              matInput
              erpAtajo="A"
              erpAtajoEtiqueta="Agregar producto"
              [ngModel]="buscar()"
              (ngModelChange)="buscarProductos($event)"
              [matAutocomplete]="autoProducto"
              [disabled]="ocupado()"
              placeholder="Referencia, nombre o código de barras"
              autocomplete="off"
            />
            <mat-autocomplete
              #autoProducto="matAutocomplete"
              [displayWith]="sinTexto"
              (optionSelected)="agregarLinea(p, $event)"
            >
              @for (x of candidatos(); track x.id) {
                <mat-option [value]="x">
                  <span class="opcion">
                    <span>{{ x.ref }} · {{ x.nombre }}</span>
                    <small
                      >{{ pesos(x.base === 'TTC' ? x.precioConIva : x.precio) }}
                      {{ x.base === 'TTC' ? 'con IVA' : 'sin IVA' }} · IVA {{ numero(x.iva) }} %
                      @if (!x.servicio) {
                        · Stock {{ numero(x.stock) }}
                      }
                    </small>
                  </span>
                </mat-option>
              } @empty {
                @if (buscar().trim().length >= 2) {
                  <mat-option disabled>Sin productos en venta con ese texto</mat-option>
                }
              }
            </mat-autocomplete>
          </mat-form-field>
        }
        <ejs-grid
          erpVistaGrilla="pedido-lineas"
          #vistaLineas="vistaGrilla"
          [dataSource]="lineas()"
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
          [urlFila]="urlProducto"
          (clicFila)="nada($event)"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaLineas"
              [filtrosActivos]="filtrosLineas.filtros().size"
              (excel)="exportarLineas(vistaLineas, 'excel')"
              (csv)="exportarLineas(vistaLineas, 'csv')"
              (recargar)="cargar()"
              (quitarFiltros)="filtrosLineas.limpiar()"
            >
              <span class="conteo">{{ conteoLineas() }}</span>
            </erp-barra-grilla>
          </ng-template>
          <e-columns>
            <e-column
              field="id"
              [isPrimaryKey]="true"
              [visible]="false"
              [showInColumnChooser]="false"
            />
            <e-column field="productoTexto" headerText="Producto o descripción" width="300">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="productoTexto" tipo="texto" [filtros]="filtrosLineas" />
              </ng-template>
            </e-column>
            <e-column
              field="cantidadN"
              headerText="Cant."
              width="90"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-x
                >{{ numero(x.cantidad) }}
                @if (x.opcion) {
                  <small class="tenue">opción</small>
                }
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="cantidadN" tipo="numero" [filtros]="filtrosLineas" />
              </ng-template>
            </e-column>
            <e-column
              field="precioN"
              headerText="Precio sin IVA"
              width="140"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-x>{{ pesos(x.precio) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="precioN" tipo="numero" [filtros]="filtrosLineas" />
              </ng-template>
            </e-column>
            <e-column
              field="descuentoN"
              headerText="Desc. %"
              width="90"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-x
                >{{ numero(x.descuento) }}
                @if (x.tipoDescuento === 1) {
                  <small class="tenue">({{ pesos(x.montoDescuento) }})</small>
                }
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="descuentoN" tipo="numero" [filtros]="filtrosLineas" />
              </ng-template>
            </e-column>
            <e-column field="ivaN" headerText="IVA %" width="80" textAlign="Right" type="number">
              <ng-template #template let-x>{{ numero(x.iva) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="ivaN" tipo="numero" [filtros]="filtrosLineas" />
              </ng-template>
            </e-column>
            <e-column
              field="totalSinIvaN"
              headerText="Total sin IVA"
              width="140"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-x>{{ pesos(x.totalSinIva) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="totalSinIvaN" tipo="numero" [filtros]="filtrosLineas" />
              </ng-template>
            </e-column>
            <e-column field="totalN" headerText="Total" width="140" textAlign="Right" type="number">
              <ng-template #template let-x>{{ pesos(x.total) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="totalN" tipo="numero" [filtros]="filtrosLineas" />
              </ng-template>
            </e-column>
            @if (p.acciones.lineas) {
              <e-column
                field="acciones"
                headerText="Acciones"
                width="110"
                textAlign="Center"
                [allowFiltering]="false"
                [allowSorting]="false"
              >
                <ng-template #template let-x>
                  <button
                    mat-icon-button
                    (click)="editarLinea(p, x)"
                    (keydown)="$event.stopPropagation()"
                    [disabled]="ocupado()"
                    [attr.aria-label]="'Cambiar ' + (x.ref ?? 'la línea')"
                    matTooltip="Cambiar"
                  >
                    <mat-icon>edit</mat-icon>
                  </button>
                  <button
                    mat-icon-button
                    (click)="borrarLinea(p, x)"
                    (keydown)="$event.stopPropagation()"
                    [disabled]="ocupado()"
                    [attr.aria-label]="'Quitar ' + (x.ref ?? 'la línea')"
                    matTooltip="Quitar"
                  >
                    <mat-icon>close</mat-icon>
                  </button>
                </ng-template>
              </e-column>
            }
          </e-columns>
        </ejs-grid>
        <div class="totales">
          <span>Sin IVA</span><strong class="moneda">{{ pesos(p.totalSinIva) }}</strong>
          <span>IVA</span><strong class="moneda">{{ pesos(p.iva) }}</strong> <span>Total</span
          ><strong class="moneda">{{ pesos(p.total) }}</strong>
        </div>

        @if (vinculados().length) {
          <h3>Documentos vinculados</h3>
          <ejs-grid
            erpVistaGrilla="pedido-vinculados"
            #vistaVinculados="vistaGrilla"
            [dataSource]="vinculados()"
            locale="es"
            [allowSorting]="true"
            [allowResizing]="true"
            [allowReordering]="true"
            [showColumnChooser]="true"
            gridLines="Both"
            [enableHover]="true"
            [urlFila]="urlVinculado"
            (clicFila)="nada($event)"
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vistaVinculados"
                [filtrosActivos]="0"
                [exportable]="false"
                (recargar)="cargar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="tipo" headerText="Tipo" width="130" />
              <e-column field="ref" headerText="Referencia" width="160" />
              <e-column field="estadoTexto" headerText="Estado" width="130" />
              <e-column
                field="totalN"
                headerText="Total"
                width="150"
                textAlign="Right"
                type="number"
              >
                <ng-template #template let-x>{{ pesos(x.total) }}</ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
        }

        @if (p.notaPublica || p.notaPrivada) {
          <h3>Notas</h3>
          @if (p.notaPublica; as n) {
            <p class="nota"><strong>Pública:</strong> {{ n }}</p>
          }
          @if (p.notaPrivada; as n) {
            <p class="nota"><strong>Privada:</strong> {{ n }}</p>
          }
        }
      </div>
    } @else if (!error()) {
      <p class="tenue">Cargando…</p>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .oculta {
      display: none !important;
    }
    .agregar {
      width: 100%;
    }
    .opcion {
      display: flex;
      flex-direction: column;
      line-height: 1.2;
    }
    .opcion small {
      color: var(--mat-sys-on-surface-variant);
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      color: var(--mat-sys-error);
    }
    .datos {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
      gap: 0.5rem 1.5rem;
      margin: 0 0 1rem;
    }
    .datos dt {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .datos dd {
      margin: 0;
    }
    .anulado {
      color: var(--mat-sys-error);
    }
    .acciones {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem;
      margin-bottom: 1rem;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    h3 {
      margin: 1rem 0 0.5rem;
    }
    .conteo {
      margin-right: auto;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .totales {
      display: grid;
      grid-template-columns: 1fr auto;
      justify-items: end;
      gap: 0.15rem 1rem;
      padding: 0.5rem 0.6rem;
      background: var(--mat-sys-surface-container-high);
    }
    .moneda {
      font-variant-numeric: tabular-nums;
    }
    .nota {
      white-space: pre-wrap;
    }
    .tenue {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
  `,
})
export class FichaPedido {
  private readonly api = inject(PedidosApi);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  readonly id = input.required<number>();
  /** Al cargar: la referencia y el cliente, para el título del panel o la ventana. */
  readonly cargada = output<{ ref: string; tercero: string | null }>();
  /** Cambió de estado: el listado se recarga. */
  readonly cambiada = output<void>();
  /** Se eliminó: el panel se cierra. */
  readonly eliminada = output<void>();
  protected readonly ocupado = signal(false);

  protected readonly pesos = (v: string | number) => formatoPesos(String(v));
  protected readonly numero = (v: string | number) =>
    Number(v).toLocaleString('es-CO', { maximumFractionDigits: 4 });
  protected readonly estado = (p: PedidoFicha) => textoEstadoPedido(p.estado, p.facturado);
  protected readonly ficha = signal<PedidoFicha | null>(null);
  /** Correo del pedido en preparación: reemplaza los datos hasta cerrarlo. */
  protected readonly correo = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly filtrosLineas = new FiltrosGrilla();
  protected readonly buscar = signal('');
  protected readonly candidatos = signal<ProductoPedido[]>([]);
  protected readonly sinTexto = () => '';
  private espera?: ReturnType<typeof setTimeout>;
  private peticion = 0;

  protected readonly lineas = computed<FilaLinea[]>(() =>
    (this.ficha()?.lineas ?? [])
      .map((l) => ({
        ...l,
        productoTexto: [l.ref, l.producto ?? l.descripcion].filter(Boolean).join(' · '),
        cantidadN: Number(l.cantidad),
        precioN: Number(l.precio),
        descuentoN: Number(l.descuento),
        ivaN: Number(l.iva),
        totalSinIvaN: Number(l.totalSinIva),
        totalN: Number(l.total),
      }))
      .filter((f) => this.filtrosLineas.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly conteoLineas = computed(() => {
    const n = this.ficha()?.lineas.length ?? 0;
    return `${n} ${n === 1 ? 'producto' : 'productos'} en este pedido`;
  });
  protected readonly vinculados = computed<FilaVinculada[]>(() => {
    const p = this.ficha();
    if (!p) return [];
    const fila = (
      d: DocumentoVinculadoPedido,
      tipo: FilaVinculada['tipo'],
      estados: Record<number, string>,
    ): FilaVinculada => ({
      id: d.id,
      tipo,
      ref: d.ref,
      estadoTexto: estados[d.estado] ?? String(d.estado),
      total: d.total,
      totalN: Number(d.total),
    });
    return [
      ...p.presupuestos.map((d) => fila(d, 'Presupuesto', ESTADO_PRESUPUESTO)),
      ...p.facturas.map((d) => fila(d, 'Factura', ESTADO_FACTURA)),
    ];
  });

  protected readonly urlProducto = (l: FilaLinea): string | null =>
    l.idProducto ? `/v/productos/${l.idProducto}` : null;
  protected readonly urlVinculado = (f: FilaVinculada): string =>
    f.tipo === 'Factura' ? `/v/facturas/${f.id}` : `/v/presupuestos/${f.id}`;

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      this.id();
      untracked(() => {
        this.correo.set(false);
        void this.cargar();
      });
    });
  }

  async cargar(): Promise<void> {
    this.error.set(null);
    try {
      const p = await this.api.ficha(this.id());
      this.ficha.set(p);
      this.cargada.emit({ ref: p.ref, tercero: p.tercero });
    } catch (e) {
      this.ficha.set(null);
      this.error.set(mensajeDeError(e));
    }
  }

  protected async validar(p: PedidoFicha): Promise<void> {
    const provisional = /^\(?PROV/i.test(p.ref);
    const ok = await confirmar(this.dialogo, {
      titulo: 'Validar el pedido',
      mensaje: `${p.ref} ${provisional ? 'toma su número definitivo' : 'conserva su número'} y queda validado. Ya no se cambian sus líneas.`,
      aceptar: 'Validar',
      icono: 'check',
    });
    if (ok) await this.ejecutar(p, 'validar', (ref) => `${ref}: validado.`);
  }

  protected async aBorrador(p: PedidoFicha): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Volver a borrador',
      mensaje: `${p.ref} vuelve a borrador (conserva su número) para cambiarlo.`,
      aceptar: 'Volver a borrador',
      icono: 'undo',
    });
    if (ok) await this.ejecutar(p, 'borrador', (ref) => `${ref} volvió a borrador.`);
  }

  protected async cerrar(p: PedidoFicha): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Clasificar como entregado',
      mensaje: `${p.ref} queda entregado (cerrado).`,
      aceptar: 'Entregado',
      icono: 'local_shipping',
    });
    if (ok) await this.ejecutar(p, 'cerrar', (ref) => `${ref}: entregado.`);
  }

  protected async anular(p: PedidoFicha): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Anular el pedido',
      mensaje: `${p.ref} queda anulado. Se puede reabrir después.`,
      aceptar: 'Anular',
      peligro: true,
      icono: 'block',
    });
    if (ok) await this.ejecutar(p, 'anular', (ref) => `${ref}: anulado.`);
  }

  protected async reabrir(p: PedidoFicha): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Reabrir el pedido',
      mensaje: `${p.ref} vuelve a validado${p.facturado ? ' y deja de estar clasificado como facturado' : ''}.`,
      aceptar: 'Reabrir',
      icono: 'lock_open',
    });
    if (ok) await this.ejecutar(p, 'reabrir', (ref) => `${ref}: reabierto.`);
  }

  protected async facturado(p: PedidoFicha, facturado: boolean): Promise<void> {
    await this.ejecutar(p, facturado ? 'facturado' : 'no-facturado', (ref) =>
      facturado ? `${ref}: clasificado como facturado.` : `${ref}: clasificado como no facturado.`,
    );
  }

  protected async borrar(p: PedidoFicha): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar el pedido',
      mensaje: `Se elimina ${p.ref} con sus líneas, contactos y documentos. No se puede deshacer.`,
      aceptar: 'Eliminar',
      peligro: true,
      icono: 'delete',
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await this.api.borrar(p.id);
      this.aviso.open(`${p.ref} eliminado.`, 'Cerrar', { duration: 5000 });
      this.eliminada.emit();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async crearFactura(p: PedidoFicha): Promise<void> {
    this.error.set(null);
    this.ocupado.set(true);
    let formulario: FormularioFacturaPedido;
    try {
      formulario = await this.api.formularioFactura(p.id);
    } catch (e) {
      this.error.set(mensajeDeError(e));
      return;
    } finally {
      this.ocupado.set(false);
    }
    const r = await firstValueFrom(
      this.dialogo
        .open<FacturaPedido, DatosFacturaPedido, { id: number; ref: string }>(FacturaPedido, {
          data: { id: p.id, formulario },
          width: '70rem',
        })
        .afterClosed(),
    );
    if (!r) return;
    this.aviso.open(`${p.ref}: se creó la factura ${r.ref} en borrador.`, 'Cerrar', {
      duration: 8000,
    });
    window.open(`/v/facturas/${r.id}`, '_blank', 'noopener');
    this.cambiada.emit();
    await this.recargar();
  }

  /** La entrega con su hora si no es medianoche (la ficha de Dolibarr la muestra así). */
  protected entregaTexto(p: PedidoFicha): string {
    const e = p.entregaHora;
    if (!e) return '—';
    return e.endsWith('00:00') ? e.slice(0, 10) : e;
  }

  protected async editarCabecera(p: PedidoFicha): Promise<void> {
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
        .open<DialogoCabeceraPedido, DatosCabeceraPedido, Partial<CabeceraPedido>>(
          DialogoCabeceraPedido,
          {
            data: {
              ref: p.ref,
              borrador: p.estado === 'borrador',
              anulado: p.estado === 'anulado',
              opciones,
              valores: {
                fecha: p.fecha ?? '',
                entrega: p.entregaHora,
                refCliente: p.refCliente,
                disponibilidad: p.idDisponibilidad,
                origen: p.idOrigenSolicitud,
                condicionPago: p.idCondicionPago,
                modoPago: p.idModoPago,
                notaPublica: p.notaPublica,
                notaPrivada: p.notaPrivada,
              },
            },
          },
        )
        .afterClosed(),
    );
    if (!cambios || Object.keys(cambios).length === 0) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await this.api.editar(p.id, cambios);
      this.aviso.open(`${p.ref}: cabecera guardada.`, 'Cerrar', { duration: 5000 });
      this.cambiada.emit();
      await this.recargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  private async ejecutar(
    p: PedidoFicha,
    accion: AccionPedido,
    mensaje: (ref: string) => string,
  ): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.accion(p.id, accion);
      this.aviso.open(mensaje(r.ref), 'Cerrar', { duration: 5000 });
      this.cambiada.emit();
      await this.recargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected buscarProductos(texto: string | ProductoPedido): void {
    if (typeof texto !== 'string') return;
    this.buscar.set(texto);
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.pedirProductos(texto.trim()), 250);
  }

  private async pedirProductos(texto: string): Promise<void> {
    const n = ++this.peticion;
    if (texto.length < 2) {
      this.candidatos.set([]);
      return;
    }
    try {
      const r = await this.api.productos(texto);
      if (n === this.peticion) this.candidatos.set(r);
    } catch (e) {
      if (n === this.peticion) this.error.set(mensajeDeError(e));
    }
  }

  private dialogoLinea(datos: DatosLineaPresupuesto) {
    return firstValueFrom(
      this.dialogo
        .open<DialogoLineaPresupuesto, DatosLineaPresupuesto, LineaPedidoEntrada>(
          DialogoLineaPresupuesto,
          { data: datos },
        )
        .afterClosed(),
    );
  }

  protected async agregarLinea(p: PedidoFicha, e: MatAutocompleteSelectedEvent): Promise<void> {
    const x = e.option.value as ProductoPedido;
    this.buscar.set('');
    this.candidatos.set([]);
    const conIva = x.base === 'TTC';
    const l = await this.dialogoLinea({
      titulo: `${x.ref} · ${x.nombre}`,
      nueva: true,
      cantidad: '1',
      precio: '',
      conIva,
      precioVenta: this.numero(conIva ? x.precioConIva : x.precio),
      descuento: '',
      iva: decimalCorto(x.iva),
      descripcion: '',
      pesosSinPrecio: true,
    });
    if (!l) return;
    await this.cambiarLineas(
      p,
      () => this.api.agregarLinea(p.id, { idProducto: x.id, ...l }),
      'producto agregado',
    );
  }

  protected async editarLinea(p: PedidoFicha, x: FilaLinea): Promise<void> {
    const l = await this.dialogoLinea({
      titulo: x.productoTexto || 'Línea',
      nueva: false,
      cantidad: decimalCorto(x.cantidad),
      precio: decimalCorto(x.precio),
      conIva: false,
      precioVenta: null,
      descuento: decimalCorto(x.descuento),
      iva: decimalCorto(x.iva),
      descripcion: x.descripcion ?? '',
      pesosSinPrecio: true,
      ...(x.tipoDescuento === 1 ? { montoDescuento: decimalCorto(x.montoDescuento) } : {}),
    });
    if (!l || Object.keys(l).length === 0) return;
    await this.cambiarLineas(p, () => this.api.editarLinea(p.id, x.id, l), 'línea guardada');
  }

  protected async borrarLinea(p: PedidoFicha, x: FilaLinea): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Quitar la línea',
      mensaje: `¿Quitar ${x.productoTexto || 'la línea'} de ${p.ref}?`,
      aceptar: 'Quitar',
      peligro: true,
    });
    if (!ok) return;
    await this.cambiarLineas(p, () => this.api.borrarLinea(p.id, x.id), 'línea quitada');
  }

  private async cambiarLineas(
    p: PedidoFicha,
    f: () => Promise<unknown>,
    mensaje: string,
  ): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await f();
      this.aviso.open(`${p.ref}: ${mensaje}.`, 'Cerrar', { duration: 4000 });
      this.cambiada.emit();
      await this.recargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  /** Recarga sin borrar la ficha si falla (el error se muestra arriba). */
  private async recargar(): Promise<void> {
    try {
      const p = await this.api.ficha(this.id());
      this.ficha.set(p);
      this.cargada.emit({ ref: p.ref, tercero: p.tercero });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  /** Un clic en una fila no abre nada (la ficha es de consulta): el doble clic sí. */
  protected nada(_: RecordClickEventArgs): void {
    // sin acción
  }

  protected exportarLineas(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.lineas().map((l) => ({
        ...l,
        cantidad: Number(l.cantidad),
        precio: Number(l.precio),
        descuento: Number(l.descuento),
        iva: Number(l.iva),
        totalSinIva: Number(l.totalSinIva),
        total: Number(l.total),
      })),
      `pedido-${this.ficha()?.ref ?? this.id()}-lineas`,
    );
  }
}
