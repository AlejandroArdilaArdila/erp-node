import {
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  MatAutocompleteModule,
  type MatAutocompleteSelectedEvent,
} from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import {
  FilterService,
  GridModule,
  type RecordClickEventArgs,
  ResizeService,
  type RowDataBoundEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { FichaProducto } from '../productos/ficha-producto';
import type { ProductoFicha } from '../productos/productos-api';
import { Syncfusion } from '../../nucleo/syncfusion';
import { formatoPesos } from '../terceros/formato-tercero';
import {
  ComprasApi,
  type EleccionLineaXml,
  type LecturaXmlCompra,
  type LineaXmlCompra,
  OrdenesCompraApi,
  type ProductoCompra,
} from './compras-api';
import { inicialProductoXml } from './producto-desde-xml';

/** Lo elegido en pantalla para una línea (producto propio o línea libre). */
interface Eleccion {
  producto: { id: number; ref: string; nombre: string } | null;
  tipo: 0 | 1;
  incluir: boolean;
}

interface Fila extends LineaXmlCompra {
  productoTexto: string;
  origenTexto: string;
  incluirTexto: string;
  cantidadN: number;
  precioN: number;
  descuentoN: number;
  ivaN: number;
  netoN: number;
}

const ORIGEN: Record<string, string> = {
  homologacion: 'Homologación',
  proveedor: 'Ref. del proveedor',
  referencia: 'Referencia',
  codigo_barras: 'Código de barras',
  manual: 'Elegido',
};

/**
 * Cargar una factura de proveedor desde el XML (o ZIP) que entrega la DIAN (integros: Compras ›
 * Cargar facturas). Se sube el archivo, se revisa el proveedor (por NIT), si ya está registrada y
 * el producto de cada línea; se puede cambiar el producto, dejar la línea libre o quitarla, y se
 * crea el borrador (la ficha se abre para validarla).
 *
 * Teclas: S subir archivo; en la grilla clic o Enter elige la línea (doble clic o Ctrl+Enter abre
 * el producto en su ventana); P producto, N producto nuevo (la ficha de producto con los datos de
 * la línea: se crea en ese momento y queda elegido), B línea libre, Q quitar o incluir la línea;
 * G o Ctrl+S crear el borrador.
 */
@Component({
  selector: 'erp-cargue-xml-factura',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    FichaProducto,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ResizeService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="cargue" (keydown.control.s)="atajoCrear($event)">
      <div class="acciones">
        <input
          #archivo
          type="file"
          accept=".xml,.zip,application/xml,text/xml,application/zip"
          hidden
          (change)="elegido($event)"
        />
        <button
          mat-stroked-button
          erpAtajo="S"
          erpAtajoEtiqueta="Subir el XML o ZIP"
          (click)="archivo.click()"
          [disabled]="ocupado()"
        >
          <mat-icon>upload_file</mat-icon> Subir XML o ZIP
        </button>
        <span class="nombre">{{ nombreArchivo() ?? 'El XML o el ZIP que entrega la DIAN' }}</span>
        <span class="espacio"></span>
        @if (lectura()) {
          <button
            mat-flat-button
            erpAtajo="G"
            erpAtajoEtiqueta="Crear el borrador (Ctrl+S)"
            (click)="crear()"
            [disabled]="!puedeCrear()"
          >
            <mat-icon>note_add</mat-icon> Crear borrador
          </button>
        }
      </div>

      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      @if (ocupado() && !lectura()) {
        <p class="vacio">Leyendo el archivo…</p>
      }

      @if (lectura(); as l) {
        <dl class="cabecera">
          <div>
            <dt>Proveedor del XML</dt>
            <dd>{{ l.factura.proveedor }} · NIT {{ l.factura.nit }}</dd>
          </div>
          <div>
            <dt>Tercero</dt>
            <dd>{{ l.proveedor?.nombre ?? 'No existe' }}</dd>
          </div>
          <div>
            <dt>Factura</dt>
            <dd>{{ l.factura.numero }}</dd>
          </div>
          <div>
            <dt>Fecha</dt>
            <dd>{{ l.factura.fecha }}</dd>
          </div>
          <div>
            <dt>Vence</dt>
            <dd>{{ l.factura.vencimiento ?? '—' }}</dd>
          </div>
          <div class="moneda">
            <dt>Neto</dt>
            <dd>{{ pesos(l.factura.totales.neto) }}</dd>
          </div>
          <div class="moneda">
            <dt>IVA</dt>
            <dd>{{ pesos(l.factura.totales.iva) }}</dd>
          </div>
          <div class="moneda">
            <dt>Otros impuestos</dt>
            <dd>{{ pesos(l.factura.totales.otrosImpuestos) }}</dd>
          </div>
          <div class="moneda">
            <dt>Total a pagar</dt>
            <dd>
              <strong>{{ pesos(l.factura.totales.aPagar) }}</strong>
            </dd>
          </div>
        </dl>
        @if (l.factura.cufe; as cufe) {
          <p class="cufe">CUFE {{ cufe }}</p>
        }
        @for (b of l.bloqueos; track b) {
          <p class="error" role="alert"><mat-icon>block</mat-icon> {{ b }}</p>
        }
        @for (a of l.avisos; track a) {
          <p class="aviso"><mat-icon>info</mat-icon> {{ a }}</p>
        }
        <p class="aviso">
          <mat-icon>bookmark_added</mat-icon> El producto que elija para un código del proveedor
          se recuerda (homologación con su NIT): el próximo XML lo trae solo. El archivo queda en
          los Documentos de la factura.
        </p>

        <ejs-grid
          erpVistaGrilla="cargue-xml-compra"
          #vista="vistaGrilla"
          [dataSource]="filas()"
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
          (clicFila)="elegir($event)"
          (rowDataBound)="marcarFila($event)"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vista"
              [filtrosActivos]="filtros.filtros().size"
              [exportable]="true"
              [ocupado]="ocupado()"
              (excel)="exportar(vista, 'excel')"
              (csv)="exportar(vista, 'csv')"
              (recargar)="releer()"
              (quitarFiltros)="filtros.limpiar()"
            />
          </ng-template>
          <e-columns>
            <e-column
              field="indice"
              [isPrimaryKey]="true"
              [visible]="false"
              [showInColumnChooser]="false"
            />
            <e-column field="incluirTexto" headerText="Cargar" width="90">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="incluirTexto" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="codigo" headerText="Código" width="140">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="codigo" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="descripcion" headerText="Descripción del proveedor" width="240">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="descripcion" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="productoTexto" headerText="Producto" width="240">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="productoTexto" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="origenTexto" headerText="Encontrado por" width="150">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="origenTexto" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="cantidadN"
              headerText="Cantidad"
              width="100"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-x>{{ numero(x.cantidad) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="cantidadN" tipo="numero" [filtros]="filtros" />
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
                <erp-filtro-columna campo="precioN" tipo="numero" [filtros]="filtros" />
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
                <erp-filtro-columna campo="descuentoN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="ivaN" headerText="IVA %" width="80" textAlign="Right" type="number">
              <ng-template #template let-x>{{ numero(x.iva) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="ivaN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="netoN"
              headerText="Neto"
              width="140"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-x>{{ pesos(x.neto) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="netoN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
        <div class="totales">
          <span>{{ incluidas() }} de {{ l.lineas.length }} líneas · {{ libres() }} libres</span>
        </div>

        @if (seleccionada(); as s) {
          <section class="linea" aria-label="Línea elegida">
            <header>
              <h3>Línea {{ s.indice + 1 }}: {{ s.codigo }} · {{ s.descripcion }}</h3>
              <button mat-button (click)="seleccion.set(null)">
                <mat-icon>close</mat-icon> Cerrar
              </button>
            </header>
            <div class="editor">
              <mat-form-field class="buscador">
                <mat-label>Producto</mat-label>
                <mat-icon matIconPrefix>search</mat-icon>
                <input
                  #buscador
                  matInput
                  erpAtajo="P"
                  erpAtajoEtiqueta="Elegir el producto"
                  [ngModel]="buscar()"
                  (ngModelChange)="buscarProductos($event)"
                  [matAutocomplete]="auto"
                  placeholder="Referencia, nombre, código de barras o ref. del proveedor"
                  autocomplete="off"
                />
                <mat-autocomplete
                  #auto="matAutocomplete"
                  [displayWith]="sinTexto"
                  (optionSelected)="elegirProducto(s, $event)"
                >
                  @for (p of candidatos(); track p.id) {
                    <mat-option [value]="p">
                      {{ p.ref }} · {{ p.nombre }} · IVA {{ numero(p.iva) }} %
                    </mat-option>
                  } @empty {
                    @if (buscar().trim().length >= 2) {
                      <mat-option disabled>Sin productos con ese texto</mat-option>
                    }
                  }
                </mat-autocomplete>
              </mat-form-field>
              <button
                mat-stroked-button
                erpAtajo="B"
                erpAtajoEtiqueta="Línea libre (sin producto)"
                (click)="libre(s)"
              >
                <mat-icon>notes</mat-icon> Línea libre
              </button>
              @if (puedeCrearProducto()) {
                <button
                  mat-stroked-button
                  erpAtajo="N"
                  erpAtajoEtiqueta="Crear un producto nuevo para la línea"
                  (click)="nuevoProducto.set(s.indice)"
                  [disabled]="nuevoProducto() === s.indice"
                >
                  <mat-icon>add_box</mat-icon> Producto nuevo
                </button>
              }
              <mat-checkbox
                [checked]="eleccionDe(s).tipo === 1"
                [disabled]="eleccionDe(s).producto !== null"
                (change)="cambiar(s, { tipo: $event.checked ? 1 : 0 })"
              >
                Servicio
              </mat-checkbox>
              <button
                mat-stroked-button
                erpAtajo="Q"
                erpAtajoEtiqueta="Quitar o incluir la línea"
                (click)="cambiar(s, { incluir: !eleccionDe(s).incluir })"
              >
                <mat-icon>{{ eleccionDe(s).incluir ? 'remove_circle' : 'add_circle' }}</mat-icon>
                {{ eleccionDe(s).incluir ? 'No cargar' : 'Cargar' }}
              </button>
            </div>
            <p class="vacio">
              @if (eleccionDe(s).producto; as p) {
                Se carga como {{ p.ref }} · {{ p.nombre }}.
              } @else {
                Se carga como línea libre con «{{ s.codigo }} {{ s.descripcion }}».
              }
            </p>
            @if (nuevoProducto() === s.indice) {
              <section class="nuevo" aria-label="Producto nuevo">
                <header>
                  <h4>Producto nuevo para la línea {{ s.indice + 1 }}</h4>
                  <button mat-button (click)="nuevoProducto.set(null)">
                    <mat-icon>close</mat-icon> Cancelar
                  </button>
                </header>
                <p class="vacio">
                  Se crea en Productos al guardarlo (con su precio de venta) y queda elegido para
                  esta línea. La plantilla contable debe tener el IVA de la línea
                  ({{ numero(s.iva) }} %).
                </p>
                <erp-ficha-producto
                  [id]="'nuevo'"
                  [inicial]="inicialNuevo()"
                  [ivaSugerido]="s.iva"
                  (creado)="productoCreado(s, $event)"
                />
              </section>
            }
          </section>
        }
      }
    </section>
  `,
  styles: `
    :host {
      display: block;
    }
    .acciones {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin-bottom: 0.75rem;
    }
    .espacio {
      flex: 1;
    }
    .nombre,
    .vacio,
    .cufe {
      color: var(--mat-sys-on-surface-variant);
    }
    .cufe {
      font-size: 0.8rem;
      word-break: break-all;
    }
    .error,
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0.25rem 0;
    }
    .error {
      color: var(--mat-sys-error);
    }
    .error mat-icon,
    .aviso mat-icon {
      flex: none;
    }
    .cabecera {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem 1.5rem;
      margin: 0 0 0.5rem;
    }
    .cabecera dt {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .cabecera dd {
      margin: 0;
    }
    .cabecera .moneda dd {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .totales {
      display: flex;
      justify-content: flex-end;
      padding: 0.5rem 0.6rem;
      background: var(--mat-sys-surface-container-high);
    }
    :host ::ng-deep .e-row.excluida td {
      color: var(--mat-sys-on-surface-variant);
      text-decoration: line-through;
    }
    :host ::ng-deep .e-row.sin-producto td {
      background: var(--mat-sys-tertiary-container);
    }
    .linea {
      margin-top: 1rem;
      padding: 0.75rem 1rem;
      border: 1px solid var(--mat-sys-primary);
    }
    .linea header {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .linea h3 {
      flex: 1;
      margin: 0;
    }
    .editor {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem;
    }
    .buscador {
      flex: 1;
      min-width: 20rem;
    }
    .nuevo {
      margin-top: 0.75rem;
      padding-top: 0.75rem;
      border-top: 1px solid var(--mat-sys-outline-variant);
    }
    .nuevo header {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .nuevo h4 {
      flex: 1;
      margin: 0;
    }
  `,
})
export class CargueXmlFactura {
  private readonly api = inject(ComprasApi);
  private readonly ordenes = inject(OrdenesCompraApi);
  private readonly sesion = inject(SesionService);
  /** Borrador creado: el listado abre su ficha. */
  readonly creada = output<{ id: number; ref: string; avisos: string[] }>();

  protected readonly pesos = (v: string | number) => formatoPesos(String(v));
  protected readonly numero = (v: string | number) =>
    Number(v).toLocaleString('es-CO', { maximumFractionDigits: 4 });
  protected readonly sinTexto = () => '';
  protected readonly filtros = new FiltrosGrilla();
  protected readonly lectura = signal<LecturaXmlCompra | null>(null);
  protected readonly nombreArchivo = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly seleccion = signal<number | null>(null);
  protected readonly elecciones = signal<ReadonlyMap<number, Eleccion>>(new Map());
  protected readonly buscar = signal('');
  protected readonly candidatos = signal<ProductoCompra[]>([]);
  /** Línea (índice) para la que se está creando un producto nuevo. */
  protected readonly nuevoProducto = signal<number | null>(null);
  protected readonly puedeCrearProducto = computed(() => this.sesion.tiene('produit.creer'));
  private archivoActual: File | null = null;
  private espera: ReturnType<typeof setTimeout> | undefined;
  private peticion = 0;
  private readonly buscador = viewChild<ElementRef<HTMLInputElement>>('buscador');

  protected readonly filas = computed<Fila[]>(() =>
    (this.lectura()?.lineas ?? [])
      .map((l) => {
        const e = this.eleccionDe(l);
        const elegidoAMano = e.producto !== null && e.producto.id !== l.producto?.id;
        return {
          ...l,
          productoTexto: e.producto ? `${e.producto.ref} · ${e.producto.nombre}` : 'Línea libre',
          origenTexto: e.producto
            ? (ORIGEN[elegidoAMano ? 'manual' : (l.producto?.fuente ?? 'manual')] ?? '')
            : '',
          incluirTexto: e.incluir ? 'Sí' : 'No',
          cantidadN: Number(l.cantidad),
          precioN: Number(l.precio),
          descuentoN: Number(l.descuento),
          ivaN: Number(l.iva),
          netoN: Number(l.neto),
        };
      })
      .filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );

  /** Doble clic o Ctrl+Enter: la ficha del producto elegido en su ventana. */
  protected readonly urlProducto = (f: Fila): string | null => {
    const p = this.eleccionDe(f).producto;
    return p ? `/v/productos/${p.id}` : null;
  };

  protected readonly seleccionada = computed(
    () => this.lectura()?.lineas.find((l) => l.indice === this.seleccion()) ?? null,
  );
  /** Datos del producto nuevo desde la línea elegida. */
  protected readonly inicialNuevo = computed(() => {
    const s = this.seleccionada();
    return s ? inicialProductoXml(s, this.eleccionDe(s).tipo === 1) : null;
  });
  protected readonly incluidas = computed(
    () => (this.lectura()?.lineas ?? []).filter((l) => this.eleccionDe(l).incluir).length,
  );
  protected readonly libres = computed(
    () =>
      (this.lectura()?.lineas ?? []).filter((l) => {
        const e = this.eleccionDe(l);
        return e.incluir && e.producto === null;
      }).length,
  );
  protected readonly puedeCrear = computed(
    () =>
      !this.ocupado() &&
      !!this.lectura() &&
      this.lectura()?.bloqueos.length === 0 &&
      this.incluidas() > 0,
  );

  constructor() {
    inject(Syncfusion).preparar();
  }

  protected eleccionDe(l: LineaXmlCompra): Eleccion {
    return (
      this.elecciones().get(l.indice) ?? {
        producto: l.producto,
        tipo: l.producto ? (l.producto.tipo === 1 ? 1 : 0) : 0,
        incluir: true,
      }
    );
  }

  protected cambiar(l: LineaXmlCompra, c: Partial<Eleccion>): void {
    const m = new Map(this.elecciones());
    m.set(l.indice, { ...this.eleccionDe(l), ...c });
    this.elecciones.set(m);
  }

  protected elegido(ev: Event): void {
    const entrada = ev.target as HTMLInputElement;
    const archivo = entrada.files?.[0];
    entrada.value = '';
    if (!archivo) return;
    this.archivoActual = archivo;
    this.nombreArchivo.set(archivo.name);
    void this.releer();
  }

  protected async releer(): Promise<void> {
    if (!this.archivoActual) return;
    this.ocupado.set(true);
    this.error.set(null);
    this.lectura.set(null);
    this.seleccion.set(null);
    this.elecciones.set(new Map());
    this.filtros.limpiar();
    try {
      this.lectura.set(await this.api.leerXml(this.archivoActual));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected elegir(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    if (!f) return;
    this.seleccion.set(f.indice);
    this.nuevoProducto.set(null);
    this.buscar.set('');
    this.candidatos.set([]);
  }

  protected marcarFila(a: RowDataBoundEventArgs): void {
    const f = a.data as Fila | undefined;
    if (!f) return;
    if (f.incluirTexto === 'No') a.row?.classList.add('excluida');
    else if (f.productoTexto === 'Línea libre') a.row?.classList.add('sin-producto');
  }

  protected buscarProductos(texto: string | ProductoCompra): void {
    if (typeof texto !== 'string') return;
    this.buscar.set(texto);
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.pedirProductos(texto.trim()), 250);
  }

  private async pedirProductos(q: string): Promise<void> {
    const proveedor = this.lectura()?.proveedor?.id;
    const numero = ++this.peticion;
    if (q.length < 2 || !proveedor) {
      this.candidatos.set([]);
      return;
    }
    try {
      const r = await this.ordenes.productos(q, proveedor);
      if (numero === this.peticion) this.candidatos.set(r);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected elegirProducto(l: LineaXmlCompra, ev: MatAutocompleteSelectedEvent): void {
    const p = ev.option.value as ProductoCompra;
    this.cambiar(l, {
      producto: { id: p.id, ref: p.ref, nombre: p.nombre },
      tipo: p.servicio ? 1 : 0,
      incluir: true,
    });
    this.buscar.set('');
    this.candidatos.set([]);
    this.buscador()?.nativeElement.blur();
  }

  /** Producto creado desde la línea: queda elegido (al crear la factura se guarda la homologación). */
  protected productoCreado(l: LineaXmlCompra, p: ProductoFicha): void {
    this.cambiar(l, {
      producto: { id: p.id, ref: p.ref, nombre: p.nombre },
      tipo: p.tipo === 1 ? 1 : 0,
      incluir: true,
    });
    this.nuevoProducto.set(null);
  }

  protected libre(l: LineaXmlCompra): void {
    this.cambiar(l, { producto: null, incluir: true });
  }

  protected atajoCrear(ev: Event): void {
    ev.preventDefault();
    if (this.puedeCrear()) void this.crear();
  }

  protected async crear(): Promise<void> {
    const l = this.lectura();
    if (!l || !this.archivoActual || !this.puedeCrear()) return;
    const lineas: EleccionLineaXml[] = l.lineas.map((x) => {
      const e = this.eleccionDe(x);
      return { indice: x.indice, idProducto: e.producto?.id ?? null, tipo: e.tipo, incluir: e.incluir };
    });
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.crearDesdeXml(this.archivoActual, lineas);
      this.creada.emit({ id: r.id, ref: r.ref, avisos: r.avisos });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filas().map((f) => ({
        ...f,
        cantidad: Number(f.cantidad),
        precio: Number(f.precio),
        descuento: Number(f.descuento),
        iva: Number(f.iva),
        neto: Number(f.neto),
      })),
      'cargue-xml-compra',
    );
  }
}
