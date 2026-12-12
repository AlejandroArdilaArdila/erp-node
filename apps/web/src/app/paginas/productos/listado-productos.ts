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
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, Router } from '@angular/router';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { map } from 'rxjs';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { aConsultaServidor, type EstadoPagina } from '../../nucleo/grilla/consulta-servidor';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { FichaProductoPestanas } from './ficha-producto-pestanas';
import {
  ORDENABLES_PRODUCTO,
  ProductosApi,
  type ProductoFicha,
  type ProductoFila,
} from './productos-api';
import { Conteo } from '../../nucleo/conteo';

/** Fila de la grilla: montos y cantidades como número (solo para mostrarlos con formato). */
type FilaGrilla = Omit<
  ProductoFila,
  | 'precioVenta'
  | 'precioSinIva'
  | 'iva'
  | 'costo'
  | 'stock'
  | 'stockAlerta'
  | 'creado'
  | 'modificado'
> & {
  precioVenta: number;
  precioSinIva: number;
  iva: number;
  costo: number | null;
  /** Vacío en los servicios (no manejan inventario; la venta POS les deja stock negativo). */
  stock: number | null;
  stockAlerta: number | null;
  creado: Date | null;
  modificado: Date | null;
};

const aFecha = (t: string | null) => (t ? new Date(t.replace(' ', 'T')) : null);
const aNumero = (t: string | null) => (t === null ? null : Number(t));

/**
 * Productos y servicios (reemplaza product/list.php y list_productos.php de integros). Grilla de
 * Syncfusion con enlace personalizado: cada página, orden o filtro pide al servidor solo esa página
 * (`POST /api/web/productos/consulta`).
 */
@Component({
  selector: 'erp-listado-productos',
  imports: [
    Conteo,
    Atajo,
    GridModule,
    ClicFila,
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    BarraGrilla,
    FiltroColumnaComponente,
    VistaGrilla,
    PanelLateral,
    FichaProductoPestanas,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>sell</mat-icon> Productos y servicios</h1>
      <span class="total">{{ datos().count | conteo: 'producto' : 'productos' }}</span>
      <span class="espacio"></span>
      @if (puedeCrear()) {
        <button mat-flat-button erpAtajo="N" (click)="abrir('nuevo')">
          <mat-icon>add</mat-icon> Nuevo producto
        </button>
      }
    </header>

    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    <div class="contenedor-grilla" [class.cargando]="cargando()">
      <ejs-grid
        #grilla
        erpVistaGrilla="productos"
        #vista="vistaGrilla"
        [dataSource]="datos()"
        locale="es"
        height="100%"
        [allowPaging]="true"
        [pageSettings]="paginacion"
        [allowSorting]="true"
        [allowMultiSorting]="false"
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
        (dataStateChange)="cargar($event)"
        [urlFila]="urlFila"
        (clicFila)="seleccionar($event)"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="filtros.filtros().size"
            [exportable]="puedeExportar()"
            [ocupado]="exportando()"
            (excel)="exportar('excel')"
            (csv)="exportar('csv')"
            (recargar)="cargar(ultimoEstado)"
            (quitarFiltros)="filtros.limpiar()"
          />
        </ng-template>
        <e-columns>
          <e-column field="id" headerText="ID" width="90" textAlign="Right" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="id" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="ref" headerText="Ref" width="120">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ref" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="nombre" headerText="Etiqueta" width="300">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="tipo" headerText="Tipo" width="120">
            <ng-template #template let-fila>
              <span class="tipo" [class.servicio]="fila.tipo === 1">{{
                fila.tipo === 1 ? 'Servicio' : 'Producto'
              }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="tipo"
                tipo="lista"
                [filtros]="filtros"
                [opciones]="tipos"
              />
            </ng-template>
          </e-column>
          <e-column field="codigoBarras" headerText="Código de barras" width="170">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="codigoBarras" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="categorias" headerText="Categorías" width="170">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="categorias" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="categoriasProveedor" headerText="Categorías de proveedor" width="190">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="categoriasProveedor" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="precioSinIva"
            headerText="Precio de venta (sin IVA)"
            width="170"
            textAlign="Right"
            format="N2"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="precioSinIva" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="precioVenta"
            headerText="Precio de venta (+ IVA)"
            width="170"
            textAlign="Right"
            format="N2"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="precioVenta" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="iva" headerText="IVA %" width="100" textAlign="Right" format="N0">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="iva" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="plantilla" headerText="Plantilla contable" width="220" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="plantilla" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="costo"
            headerText="Costo"
            width="140"
            textAlign="Right"
            format="N2"
            [visible]="false"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="costo" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="stock" headerText="Stock" width="110" textAlign="Right" format="N2">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="stock" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="creado"
            headerText="Fecha creación"
            type="date"
            [format]="{ type: 'date', format: 'dd/MM/yyyy' }"
            width="175"
            textAlign="Right"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="creado" tipo="fecha" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="modificado"
            headerText="Última modificación"
            type="date"
            [format]="{ type: 'date', format: 'dd/MM/yyyy hh:mm a' }"
            width="185"
            textAlign="Right"
            [visible]="false"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="modificado" tipo="fecha" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="publicado" headerText="Publicado (POS)" width="150" textAlign="Center">
            <ng-template #template let-fila>
              <span class="estado" [class.activo]="fila.publicado">{{
                fila.publicado ? 'Sí' : 'No'
              }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="publicado"
                tipo="lista"
                [filtros]="filtros"
                [opciones]="siNo"
              />
            </ng-template>
          </e-column>
          <e-column
            field="ecommerce"
            headerText="E-commerce"
            width="130"
            textAlign="Center"
            [visible]="false"
          >
            <ng-template #template let-fila>
              <span class="estado" [class.activo]="fila.ecommerce">{{
                fila.ecommerce ? 'Sí' : 'No'
              }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="ecommerce"
                tipo="lista"
                [filtros]="filtros"
                [opciones]="siNo"
              />
            </ng-template>
          </e-column>
          <e-column field="enVenta" headerText="En venta" width="120" textAlign="Center">
            <ng-template #template let-fila>
              <span class="estado" [class.activo]="fila.enVenta">{{
                fila.enVenta ? 'Sí' : 'No'
              }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="enVenta"
                tipo="lista"
                [filtros]="filtros"
                [opciones]="siNo"
              />
            </ng-template>
          </e-column>
          <e-column field="enCompra" headerText="En compra" width="120" textAlign="Center">
            <ng-template #template let-fila>
              <span class="estado" [class.activo]="fila.enCompra">{{
                fila.enCompra ? 'Sí' : 'No'
              }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="enCompra"
                tipo="lista"
                [filtros]="filtros"
                [opciones]="siNo"
              />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>

    @if (ficha(); as f) {
      <erp-panel-lateral
        [titulo]="tituloFicha()"
        subtitulo="Producto"
        [urlVentana]="f === 'nuevo' ? null : '/v/productos/' + f"
        (cerrar)="cerrar()"
      >
        <erp-ficha-producto-pestanas
          [id]="f"
          (cambiado)="refrescar($event)"
          (creado)="creado($event)"
          (eliminado)="eliminado()"
        />
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
      min-height: 26rem;
    }
    .cabecera {
      display: flex;
      align-items: center;
      gap: 1rem;
      flex-wrap: wrap;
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
    .espacio {
      flex: 1;
    }
    .total {
      color: var(--mat-sys-on-surface-variant);
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      border-radius: 0;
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
    .contenedor-grilla ::ng-deep .e-row {
      cursor: pointer;
    }
    .estado {
      padding: 0.1rem 0.6rem;
      border-radius: 0;
      font-size: 0.8rem;
      background: var(--mat-sys-surface-variant);
      color: var(--mat-sys-on-surface-variant);
    }
    .tipo {
      font-size: 0.85rem;
    }
    .tipo.servicio {
      color: var(--mat-sys-tertiary);
    }
    .estado.activo {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
  `,
})
export class ListadoProductos implements OnInit {
  private readonly api = inject(ProductosApi);
  private readonly sesion = inject(SesionService);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vistaGrilla = viewChild(VistaGrilla);
  private readonly ruta = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly dialogo = inject(MatDialog);
  private readonly fichaComp = viewChild(FichaProductoPestanas);

  protected readonly puedeCrear = computed(() => this.sesion.tiene('produit.creer'));
  /** Ficha abierta: id, 'nuevo' o null (de ?ficha=). */
  protected readonly ficha = toSignal(
    this.ruta.queryParamMap.pipe(
      map((p): number | 'nuevo' | null => {
        const v = p.get('ficha');
        if (v === 'nuevo') return 'nuevo';
        const n = Number(v);
        return v && Number.isInteger(n) && n > 0 ? n : null;
      }),
    ),
    { initialValue: null },
  );
  /** Nombre del producto abierto (de la grilla o, si no está en la página, de la ficha). */
  private readonly nombreAbierto = signal<string | null>(null);
  protected readonly tituloFicha = computed(() => {
    const f = this.ficha();
    if (f === 'nuevo') return 'Nuevo producto';
    const fila = this.datos().result.find((x) => x.id === f);
    return fila ? `${fila.ref} · ${fila.nombre ?? ''}` : (this.nombreAbierto() ?? 'Producto');
  });

  protected readonly paginacion = { pageSize: 50, pageSizes: [50, 100, 200, 500] };
  protected readonly datos = signal<{ result: FilaGrilla[]; count: number }>({
    result: [],
    count: 0,
  });
  protected readonly cargando = signal(false);
  protected readonly exportando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly filtros = new FiltrosGrilla();
  protected readonly siNo = [
    { valor: '1', texto: 'Sí' },
    { valor: '0', texto: 'No' },
  ];
  protected readonly tipos = [
    { valor: '0', texto: 'Producto' },
    { valor: '1', texto: 'Servicio' },
  ];
  protected readonly puedeExportar = computed(() => this.sesion.tiene('produit.export'));

  /** Último estado de la grilla (página y orden), para recargar y exportar. */
  protected ultimoEstado: EstadoPagina = { skip: 0, take: 50 };
  /** Solo se pinta la respuesta de la última petición (las anteriores pueden llegar después). */
  private peticion = 0;

  constructor() {
    inject(Syncfusion).preparar();
    // Cambia un filtro de columna: se vuelve a pedir desde la primera página.
    let primera = true;
    effect(() => {
      this.filtros.filtros();
      if (primera) {
        primera = false;
        return;
      }
      untracked(() => this.volverAPrimeraPagina());
    });
  }

  ngOnInit(): void {
    void this.cargar(this.ultimoEstado);
  }

  protected async cargar(estado: EstadoPagina): Promise<void> {
    this.ultimoEstado = { skip: estado.skip, take: estado.take, sorted: estado.sorted };
    const numero = ++this.peticion;
    this.cargando.set(true);
    try {
      const r = await this.api.consultar(this.consulta(this.ultimoEstado));
      if (numero !== this.peticion) return;
      this.error.set(null);
      this.datos.set({ result: r.filas.map(aFila), count: r.total });
    } catch (e) {
      if (numero !== this.peticion) return;
      this.error.set(mensajeDeError(e));
    } finally {
      if (numero === this.peticion) this.cargando.set(false);
    }
  }

  /** Exporta todas las filas que cumplen los filtros (por páginas de 500), con el orden actual. */
  protected async exportar(formato: 'excel' | 'csv'): Promise<void> {
    const vista = this.vistaGrilla();
    if (!vista) return;
    this.exportando.set(true);
    this.error.set(null);
    try {
      const filas: ProductoFila[] = [];
      for (let desde = 0; ; desde += 500) {
        const r = await this.api.consultar(
          this.consulta({ ...this.ultimoEstado, skip: desde, take: 500 }),
        );
        filas.push(...r.filas);
        if (filas.length >= r.total || r.filas.length === 0 || filas.length >= 50_000) break;
      }
      await vista.exportar(
        formato,
        filas.map((f) => ({
          ...aFila(f),
          tipo: f.tipo === 1 ? 'Servicio' : 'Producto',
          publicado: f.publicado ? 'Sí' : 'No',
          ecommerce: f.ecommerce ? 'Sí' : 'No',
          enVenta: f.enVenta ? 'Sí' : 'No',
          enCompra: f.enCompra ? 'Sí' : 'No',
        })),
        'productos',
      );
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.exportando.set(false);
    }
  }

  /** Doble clic: el elemento en una pestaña independiente. */
  protected readonly urlFila = (f: FilaGrilla): string | null => '/v/productos/' + f.id;

  protected seleccionar(e: RecordClickEventArgs): void {
    const fila = e.rowData as FilaGrilla | undefined;
    if (fila) this.abrir(fila.id);
  }

  protected abrir(id: number | 'nuevo'): void {
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: id } });
  }

  protected async cerrar(): Promise<void> {
    if (this.fichaComp()?.sucio()) {
      const ok = await confirmar(this.dialogo, {
        titulo: 'Cambios sin guardar',
        mensaje: 'Si cierra la ficha se perderán los cambios.',
        aceptar: 'Cerrar sin guardar',
        cancelar: 'Seguir editando',
      });
      if (!ok) return;
    }
    this.nombreAbierto.set(null);
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: null } });
  }

  /** Se guardó: la grilla vuelve a pedir la página actual (la fila puede cambiar de lugar). */
  protected refrescar(p: ProductoFicha): void {
    this.nombreAbierto.set(`${p.ref} · ${p.nombre}`);
    void this.cargar(this.ultimoEstado);
  }

  protected creado(p: ProductoFicha): void {
    this.refrescar(p);
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { ficha: p.id },
      replaceUrl: true,
    });
  }

  protected eliminado(): void {
    this.nombreAbierto.set(null);
    void this.cargar(this.ultimoEstado);
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: null } });
  }

  private consulta(estado: EstadoPagina) {
    return aConsultaServidor(estado, this.filtros.aApi(), ORDENABLES_PRODUCTO);
  }

  private volverAPrimeraPagina(): void {
    const g = this.grilla();
    if (g && g.pageSettings.currentPage !== 1) {
      g.goToPage(1); // dispara dataStateChange con skip 0
    } else {
      void this.cargar({ ...this.ultimoEstado, skip: 0 });
    }
  }
}

function aFila(f: ProductoFila): FilaGrilla {
  return {
    ...f,
    precioVenta: Number(f.precioVenta),
    precioSinIva: Number(f.precioSinIva),
    iva: Number(f.iva),
    costo: aNumero(f.costo),
    stock: f.tipo === 1 ? null : Number(f.stock),
    stockAlerta: aNumero(f.stockAlerta),
    creado: aFecha(f.creado),
    modificado: aFecha(f.modificado),
  };
}
