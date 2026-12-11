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
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import {
  FilterService,
  GridModule,
  type RecordClickEventArgs,
  ResizeService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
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
  type CierrePresupuesto,
  type DatosCabeceraPresupuesto,
  type DatosCierrePresupuesto,
  type DatosLineaPresupuesto,
  DialogoCabeceraPresupuesto,
  DialogoCierrePresupuesto,
  DialogoLineaPresupuesto,
} from './dialogos-presupuesto';
import { EnviarCorreo } from '../correo/enviar-correo';
import { FacturaPresupuesto, type DatosFacturaPresupuesto } from './factura-presupuesto';
import {
  type CabeceraPresupuesto,
  type FormularioFacturaPresupuesto,
  ESTADOS_PRESUPUESTO,
  type LineaPresupuesto,
  type LineaPresupuestoEntrada,
  type PresupuestoFicha,
  type ProductoPresupuesto,
  PresupuestosApi,
} from './presupuestos-api';

interface FilaLinea extends LineaPresupuesto {
  productoTexto: string;
  cantidadN: number;
  precioN: number;
  descuentoN: number;
  ivaN: number;
  totalSinIvaN: number;
  totalN: number;
}

interface FilaFactura {
  id: number;
  ref: string;
  estadoTexto: string;
  totalN: number;
  total: string;
}

const ESTADO_FACTURA: Record<number, string> = {
  0: 'Borrador',
  1: 'Validada',
  2: 'Pagada',
  3: 'Abandonada',
};

/**
 * Ficha de un presupuesto (ficha de cotizaciones de integros): cabecera, líneas y facturas creadas
 * desde él. En borrador se agregan, cambian y quitan líneas; se cambia la cabecera, se valida, se
 * vuelve a borrador y se elimina. Validado se cierra como firmado (crea el pedido de venta) o no
 * firmado; firmado se clasifica facturado; cerrado se reabre. Doble clic o Ctrl+Enter en una línea
 * abre el producto; en una factura, la factura. El PDF (formato cotizacion_simple) se ve, el
 * presupuesto validado o firmado se envía por correo y del firmado se crea la factura en borrador
 * (su validación, DIAN, sigue en Dolibarr).
 *
 * Atajos (Shift muestra las letras): A agregar producto, M modificar la cabecera, D validar,
 * B volver a borrador, F cerrar (firmado o no), Z clasificar facturado, O reabrir, P ver el PDF,
 * E enviar por correo (panel común de correo), C crear la factura, X eliminar; en los diálogos,
 * G (o Ctrl+S) guarda (en el de la factura, la crea).
 */
@Component({
  selector: 'erp-ficha-presupuesto',
  imports: [
    EnviarCorreo,
    Atajo,
    BarraGrilla,
    ClicFila,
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
  providers: [SortService, FilterService, ResizeService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (ficha(); as p) {
      <div class="acciones">
        @if (p.acciones.editar || p.acciones.editarNotas) {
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
          <span class="tenue">Agregue productos para poder validarlo.</span>
        }
        @if (p.acciones.aBorrador) {
          <button mat-stroked-button erpAtajo="B" (click)="aBorrador(p)" [disabled]="ocupado()">
            <mat-icon>undo</mat-icon> Volver a borrador
          </button>
        }
        @if (p.acciones.cerrar) {
          <button
            mat-flat-button
            erpAtajo="F"
            erpAtajoEtiqueta="Cerrar (firmado o no firmado)"
            (click)="cerrar(p)"
            [disabled]="ocupado()"
          >
            <mat-icon>task_alt</mat-icon> Cerrar
          </button>
        }
        @if (p.acciones.clasificarFacturado) {
          <button
            mat-stroked-button
            erpAtajo="Z"
            (click)="clasificarFacturado(p)"
            [disabled]="ocupado()"
          >
            <mat-icon>receipt_long</mat-icon> Clasificar facturado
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
          [href]="'/api/web/presupuestos/' + p.id + '/pdf'"
          target="_blank"
          rel="noopener"
        >
          <mat-icon>picture_as_pdf</mat-icon> PDF
        </a>
        @if (p.estado === 'validado' || p.estado === 'firmado') {
          <button
            mat-stroked-button
            erpAtajo="E"
            erpAtajoEtiqueta="Enviar por correo"
            [disabled]="correo()"
            (click)="correo.set(true)"
          >
            <mat-icon>forward_to_inbox</mat-icon> Enviar correo
          </button>
        }
        @if (p.acciones.facturar) {
          <button
            mat-flat-button
            erpAtajo="C"
            erpAtajoEtiqueta="Crear la factura"
            (click)="crearFactura(p)"
            [disabled]="ocupado()"
          >
            <mat-icon>receipt_long</mat-icon> Crear factura
          </button>
        }
        @if (p.acciones.borrar) {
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
          [url]="'/api/web/presupuestos/' + p.id + '/correo'"
          [documento]="'Presupuesto ' + p.ref"
          (cerrar)="correo.set(false)"
          (enviado)="alEnviarCorreo()"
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
            <dd>
              {{ estados[p.estado] }}
              @if (p.vencido) {
                <span class="vencido">· vencido</span>
              }
            </dd>
          </div>
          <div>
            <dt>Ref. del cliente</dt>
            <dd>{{ p.refCliente ?? '—' }}</dd>
          </div>
          <div>
            <dt>Fecha</dt>
            <dd>{{ p.fecha ?? '—' }}</dd>
          </div>
          <div>
            <dt>Válido hasta</dt>
            <dd>{{ p.finValidez ?? '—' }}</dd>
          </div>
          <div>
            <dt>Entrega</dt>
            <dd>{{ p.entrega ?? '—' }}</dd>
          </div>
          <div>
            <dt>Condición de pago</dt>
            <dd>{{ p.condicionPago ?? '—' }}</dd>
          </div>
          <div>
            <dt>Modo de pago</dt>
            <dd>{{ p.modoPago ?? '—' }}</dd>
          </div>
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
        @if (p.acciones.editar) {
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
                      {{ x.base === 'TTC' ? 'con IVA' : 'sin IVA' }} · IVA
                      {{ numero(x.iva) }} %</small
                    >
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
          erpVistaGrilla="presupuesto-lineas"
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
              [exportable]="true"
              (excel)="exportarLineas(vistaLineas, 'excel')"
              (csv)="exportarLineas(vistaLineas, 'csv')"
              (recargar)="cargar()"
              (quitarFiltros)="filtrosLineas.limpiar()"
            />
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
              <ng-template #template let-x>{{ numero(x.cantidad) }}</ng-template>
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
              <ng-template #template let-x>{{ numero(x.descuento) }}</ng-template>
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
            @if (p.acciones.editar) {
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

        @if (facturas().length) {
          <h3>Facturas</h3>
          <ejs-grid
            erpVistaGrilla="presupuesto-facturas"
            #vistaFacturas="vistaGrilla"
            [dataSource]="facturas()"
            locale="es"
            [allowSorting]="true"
            [allowResizing]="true"
            [allowReordering]="true"
            [showColumnChooser]="true"
            gridLines="Both"
            [enableHover]="true"
            [urlFila]="urlFactura"
            (clicFila)="nada($event)"
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vistaFacturas"
                [filtrosActivos]="0"
                [exportable]="true"
                (excel)="exportarFacturas(vistaFacturas, 'excel')"
                (csv)="exportarFacturas(vistaFacturas, 'csv')"
                (recargar)="cargar()"
              />
            </ng-template>
            <e-columns>
              <e-column
                field="id"
                [isPrimaryKey]="true"
                [visible]="false"
                [showInColumnChooser]="false"
              />
              <e-column field="ref" headerText="Factura" width="160" />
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
        <p class="tenue">
          La factura se crea en borrador; validarla (y enviarla a la DIAN) se hace en el ERP
          clásico.
        </p>
      </div>
    } @else if (!error()) {
      <p class="tenue">Cargando…</p>
    }
  `,
  styles: `
    .oculta {
      display: none !important;
    }
    :host {
      display: block;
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
    .vencido {
      color: var(--mat-sys-error);
    }
    h3 {
      margin: 1rem 0 0.5rem;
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
export class FichaPresupuesto {
  private readonly api = inject(PresupuestosApi);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  readonly id = input.required<number>();
  /** Al cargar: la referencia y el cliente, para el título del panel o la ventana. */
  readonly cargada = output<{ ref: string; tercero: string | null }>();
  /** Después de un cambio guardado (el listado se recarga). */
  readonly cambiada = output<void>();
  /** Después de eliminarlo (el listado cierra el panel). */
  readonly eliminada = output<void>();
  protected readonly ocupado = signal(false);
  protected readonly buscar = signal('');
  protected readonly candidatos = signal<ProductoPresupuesto[]>([]);
  protected readonly sinTexto = () => '';
  private espera?: ReturnType<typeof setTimeout>;
  private peticion = 0;

  protected readonly estados = ESTADOS_PRESUPUESTO;
  protected readonly pesos = (v: string | number) => formatoPesos(String(v));
  protected readonly numero = (v: string | number) =>
    Number(v).toLocaleString('es-CO', { maximumFractionDigits: 4 });
  protected readonly ficha = signal<PresupuestoFicha | null>(null);
  /** Correo del presupuesto en preparación: reemplaza los datos hasta cerrarlo. */
  protected readonly correo = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly filtrosLineas = new FiltrosGrilla();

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
  protected readonly facturas = computed<FilaFactura[]>(() =>
    (this.ficha()?.facturas ?? []).map((f) => ({
      id: f.id,
      ref: f.ref,
      estadoTexto: ESTADO_FACTURA[f.estado] ?? String(f.estado),
      total: f.total,
      totalN: Number(f.total),
    })),
  );

  protected readonly urlProducto = (l: FilaLinea): string | null =>
    l.idProducto ? `/v/productos/${l.idProducto}` : null;
  protected readonly urlFactura = (f: FilaFactura): string => `/v/facturas/${f.id}`;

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

  /** Un clic en una fila no abre nada (la ficha es de solo lectura): el doble clic sí. */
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
      `presupuesto-${this.ficha()?.ref ?? this.id()}-lineas`,
    );
  }

  protected exportarFacturas(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.facturas().map((f) => ({ ...f, total: Number(f.total) })),
      `presupuesto-${this.ficha()?.ref ?? this.id()}-facturas`,
    );
  }

  /** Corre una acción, avisa, recarga la ficha y avisa al listado; un error queda en la ficha. */
  private async ejecutar(accion: () => Promise<unknown>, mensaje?: string): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await accion();
      if (mensaje) this.aviso.open(mensaje, 'Cerrar', { duration: 5000 });
      this.cambiada.emit();
      await this.recargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  /** Recarga sin borrar la ficha si falla (el error se muestra arriba). */
  /** El correo quedó en la cola: el evento del envío aparece en la ficha. */
  protected alEnviarCorreo(): void {
    void this.recargar();
  }

  private async recargar(): Promise<void> {
    try {
      const p = await this.api.ficha(this.id());
      this.ficha.set(p);
      this.cargada.emit({ ref: p.ref, tercero: p.tercero });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected async editarCabecera(p: PresupuestoFicha): Promise<void> {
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
        .open<DialogoCabeceraPresupuesto, DatosCabeceraPresupuesto, Partial<CabeceraPresupuesto>>(
          DialogoCabeceraPresupuesto,
          {
            data: {
              ref: p.ref,
              completa: p.acciones.editar,
              opciones,
              valores: {
                fecha: p.fecha ?? '',
                finValidez: p.finValidez?.slice(0, 10) ?? null,
                entrega: p.entrega,
                refCliente: p.refCliente,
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
    await this.ejecutar(() => this.api.editar(p.id, cambios), 'Cabecera guardada.');
  }

  protected async validar(p: PresupuestoFicha): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Validar el presupuesto',
      mensaje: `${p.ref} toma su número definitivo${p.ref.startsWith('(PROV') ? '' : ' (conserva el que tiene)'} y queda abierto para el cliente. Ya no se cambian sus líneas.`,
      aceptar: 'Validar',
      icono: 'check',
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.validar(p.id);
      this.aviso.open(`${r.ref}: validado.`, 'Cerrar', { duration: 5000 });
      this.cambiada.emit();
      await this.recargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async aBorrador(p: PresupuestoFicha): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Volver a borrador',
      mensaje: `${p.ref} vuelve a borrador (conserva su número) para cambiarlo.`,
      aceptar: 'Volver a borrador',
      icono: 'undo',
    });
    if (!ok) return;
    await this.ejecutar(() => this.api.aBorrador(p.id), `${p.ref} volvió a borrador.`);
  }

  protected async cerrar(p: PresupuestoFicha): Promise<void> {
    const c = await firstValueFrom(
      this.dialogo
        .open<DialogoCierrePresupuesto, DatosCierrePresupuesto, CierrePresupuesto>(
          DialogoCierrePresupuesto,
          { data: { ref: p.ref } },
        )
        .afterClosed(),
    );
    if (!c) return;
    let mensaje = '';
    await this.ejecutar(async () => {
      const r = await this.api.cerrar(p.id, c);
      mensaje =
        c.estado === 'firmado'
          ? `${p.ref}: firmado.${r.pedido ? ` Se creó el pedido de venta ${r.pedido.ref}.` : ''}`
          : `${p.ref}: no firmado.`;
    });
    if (mensaje) this.aviso.open(mensaje, 'Cerrar', { duration: 8000 });
  }

  /** Crear la factura en borrador desde el presupuesto firmado y abrirla. */
  protected async crearFactura(p: PresupuestoFicha): Promise<void> {
    this.error.set(null);
    this.ocupado.set(true);
    let formulario: FormularioFacturaPresupuesto;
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
        .open<FacturaPresupuesto, DatosFacturaPresupuesto, { id: number; ref: string }>(
          FacturaPresupuesto,
          { data: { id: p.id, formulario }, width: '70rem' },
        )
        .afterClosed(),
    );
    if (!r) return;
    this.aviso.open(`${p.ref}: se creó la factura ${r.ref} en borrador.`, 'Cerrar', {
      duration: 8000,
    });
    window.open(`/v/facturas/${r.id}`, '_blank', 'noopener');
    await this.recargar();
  }

  protected async clasificarFacturado(p: PresupuestoFicha): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Clasificar facturado',
      mensaje: `${p.ref} queda como facturado (cerrado). Se puede reabrir después.`,
      aceptar: 'Clasificar facturado',
      icono: 'receipt_long',
    });
    if (!ok) return;
    await this.ejecutar(() => this.api.clasificarFacturado(p.id), `${p.ref}: facturado.`);
  }

  protected async reabrir(p: PresupuestoFicha): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Reabrir el presupuesto',
      mensaje: `${p.ref} vuelve a validado. El pedido de venta que se haya creado no cambia.`,
      aceptar: 'Reabrir',
      icono: 'lock_open',
    });
    if (!ok) return;
    await this.ejecutar(() => this.api.reabrir(p.id), `${p.ref} reabierto.`);
  }

  protected async borrar(p: PresupuestoFicha): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar el presupuesto',
      mensaje: `Se elimina ${p.ref} con sus líneas y documentos. No se puede deshacer.`,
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

  protected buscarProductos(texto: string | ProductoPresupuesto): void {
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
        .open<DialogoLineaPresupuesto, DatosLineaPresupuesto, LineaPresupuestoEntrada>(
          DialogoLineaPresupuesto,
          { data: datos },
        )
        .afterClosed(),
    );
  }

  protected async agregarLinea(
    p: PresupuestoFicha,
    e: MatAutocompleteSelectedEvent,
  ): Promise<void> {
    const x = e.option.value as ProductoPresupuesto;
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
    });
    if (!l) return;
    await this.ejecutar(() => this.api.agregarLinea(p.id, { idProducto: x.id, ...l }));
  }

  protected async editarLinea(p: PresupuestoFicha, x: FilaLinea): Promise<void> {
    const conIva = x.precioConIva !== null;
    const l = await this.dialogoLinea({
      titulo: x.productoTexto || 'Línea',
      nueva: false,
      cantidad: decimalCorto(x.cantidad),
      precio: decimalCorto(conIva ? (x.precioConIva ?? '') : x.precio),
      conIva,
      precioVenta: null,
      descuento: decimalCorto(x.descuento),
      iva: decimalCorto(x.iva),
      descripcion: x.descripcion ?? '',
    });
    if (!l) return;
    await this.ejecutar(() => this.api.editarLinea(p.id, x.id, l));
  }

  protected async borrarLinea(p: PresupuestoFicha, x: FilaLinea): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Quitar la línea',
      mensaje: `¿Quitar ${x.productoTexto || 'la línea'} de ${p.ref}?`,
      aceptar: 'Quitar',
      peligro: true,
    });
    if (!ok) return;
    await this.ejecutar(() => this.api.borrarLinea(p.id, x.id));
  }
}
