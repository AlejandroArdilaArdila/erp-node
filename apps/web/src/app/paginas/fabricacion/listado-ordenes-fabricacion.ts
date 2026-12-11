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
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { aFecha, CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../stock/estilos-grilla';
import {
  type FichaOrdenFabricacion as Ficha,
  ORDENABLES_ORDEN_FABRICACION,
  type OrdenFabricacionFila,
  OrdenesFabricacionApi,
} from './fabricacion-api';
import { FichaOrdenFabricacion } from './ficha-orden-fabricacion';
import { textoProducto, textoTipo, TIPOS_LISTA } from './textos-lista-materiales';
import { ESTADOS_ORDEN, textoEstadoOrden as textoEstado } from './textos-orden-fabricacion';

/** Fila de la grilla: cantidad como número y fechas como Date (solo para mostrarlas). */
type Fila = Omit<OrdenFabricacionFila, 'cantidad' | 'inicio' | 'fin' | 'creado' | 'modificado'> & {
  producto: string;
  lista: string | null;
  cantidad: number;
  inicio: Date | null;
  fin: Date | null;
  creado: Date | null;
  modificado: Date | null;
};
const aFila = (f: OrdenFabricacionFila): Fila => ({
  ...f,
  producto: textoProducto(f.refProducto, f.nombreProducto, f.idProducto),
  lista: f.refLista,
  cantidad: Number(f.cantidad),
  inicio: aFecha(f.inicio),
  fin: aFecha(f.fin),
  creado: aFecha(f.creado),
  modificado: aFecha(f.modificado),
});

/**
 * Órdenes de fabricación (reemplaza mrp/mo_list.php del ERP clásico): grilla con datos del
 * servidor (`POST /api/web/fabricacion/ordenes/consulta`) y la ficha en el panel lateral (líneas a
 * consumir / a producir y movimientos; crear desde una lista de materiales y modificar con
 * mrp.write). `?ficha=nuevo&lista=<id>` abre una orden nueva con esa lista (ficha de la lista).
 */
@Component({
  selector: 'erp-listado-ordenes-fabricacion',
  imports: [
    Atajo,
    GridModule,
    ClicFila,
    MatButtonModule,
    MatIconModule,
    BarraGrilla,
    FiltroColumnaComponente,
    VistaGrilla,
    PanelLateral,
    FichaOrdenFabricacion,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>factory</mat-icon> Órdenes de fabricación</h1>
      <span class="total">{{ c.datos().count }} órdenes</span>
      <span class="espacio"></span>
      @if (puedeCrear()) {
        <button mat-flat-button erpAtajo="N" (click)="abrir('nuevo')">
          <mat-icon>add</mat-icon> Nueva orden
        </button>
      }
    </header>

    @if (c.error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    <div class="contenedor-grilla" [class.cargando]="c.cargando()">
      <ejs-grid
        #grilla
        erpVistaGrilla="ordenes-fabricacion"
        #vista="vistaGrilla"
        [dataSource]="c.datos()"
        locale="es"
        height="100%"
        [allowPaging]="true"
        [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 200, 500] }"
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
        (dataStateChange)="c.cargar($event)"
        [urlFila]="urlFila"
        (clicFila)="seleccionar($event)"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="c.filtros.filtros().size"
            [exportable]="true"
            [ocupado]="c.exportando()"
            (excel)="exportar('excel')"
            (csv)="exportar('csv')"
            (recargar)="c.cargar()"
            (quitarFiltros)="c.filtros.limpiar()"
          />
        </ng-template>
        <e-columns>
          <e-column field="id" headerText="ID" width="90" textAlign="Right" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="id" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="ref" headerText="Ref." width="150">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ref" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="etiqueta" headerText="Etiqueta" width="220">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="etiqueta" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="producto" headerText="Producto" width="260">
            <ng-template #template let-fila>
              <span [class.huerfano]="fila.idProducto !== null && fila.refProducto === null">{{
                fila.producto
              }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="producto" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="lista" headerText="Lista de materiales" width="150">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="lista" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="tipo" headerText="Tipo" width="130" [visible]="false">
            <ng-template #template let-fila>{{ tipo(fila.tipo) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="tipo"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="tipos"
              />
            </ng-template>
          </e-column>
          <e-column
            field="cantidad"
            headerText="Cantidad"
            width="110"
            textAlign="Right"
            format="N2"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="cantidad" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="bodega" headerText="Bodega" width="150">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="bodega" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="tercero" headerText="Tercero" width="180" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="proyecto" headerText="Proyecto" width="180" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="proyecto" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="inicio"
            headerText="Inicio previsto"
            type="date"
            [format]="{ type: 'date', format: 'dd/MM/yyyy hh:mm a' }"
            width="180"
            textAlign="Right"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="inicio" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="fin"
            headerText="Fin previsto"
            type="date"
            [format]="{ type: 'date', format: 'dd/MM/yyyy hh:mm a' }"
            width="180"
            textAlign="Right"
            [visible]="false"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fin" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="creado"
            headerText="Fecha creación"
            type="date"
            [format]="{ type: 'date', format: 'dd/MM/yyyy' }"
            width="160"
            textAlign="Right"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="creado" tipo="fecha" [filtros]="c.filtros" />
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
              <erp-filtro-columna campo="modificado" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="estado" headerText="Estado" width="130" textAlign="Center">
            <ng-template #template let-fila>
              <span
                class="estado"
                [class.activo]="fila.estado === 1 || fila.estado === 2"
                [class.peligro]="fila.estado === 9"
                >{{ estado(fila.estado) }}</span
              >
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="estado"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="estados"
              />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>

    @if (ficha(); as f) {
      <erp-panel-lateral
        [titulo]="tituloFicha()"
        subtitulo="Orden de fabricación"
        [urlVentana]="f === 'nuevo' ? null : '/v/ordenes-fabricacion/' + f"
        (cerrar)="cerrar()"
      >
        <erp-ficha-orden-fabricacion
          [id]="f"
          [listaInicial]="listaInicial()"
          (cargada)="nombreAbierto.set(titulo($event))"
          (cambiado)="refrescar($event)"
          (creado)="creado($event)"
          (eliminado)="eliminado()"
          (cancelado)="cerrar()"
        />
      </erp-panel-lateral>
    }
  `,
  styles: [
    ESTILOS_GRILLA,
    `
      :host {
        height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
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
      .huerfano {
        color: var(--mat-sys-error);
        font-style: italic;
      }
    `,
  ],
})
export class ListadoOrdenesFabricacion implements OnInit {
  private readonly api = inject(OrdenesFabricacionApi);
  private readonly ruta = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly dialogo = inject(MatDialog);
  private readonly sesion = inject(SesionService);
  private readonly fichaComp = viewChild(FichaOrdenFabricacion);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);

  protected readonly estados = ESTADOS_ORDEN;
  protected readonly tipos = TIPOS_LISTA;
  protected readonly estado = textoEstado;
  protected readonly tipo = textoTipo;
  protected readonly puedeCrear = computed(() => this.sesion.tiene('mrp.write'));
  protected readonly c = new CargadorGrilla<OrdenFabricacionFila, Fila>(
    (q) => this.api.ordenes(q),
    aFila,
    ORDENABLES_ORDEN_FABRICACION,
  );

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
  /** Lista de materiales para una orden nueva (?lista=, desde la ficha de la lista). */
  protected readonly listaInicial = toSignal(
    this.ruta.queryParamMap.pipe(
      map((p) => {
        const n = Number(p.get('lista'));
        return Number.isInteger(n) && n > 0 ? n : null;
      }),
    ),
    { initialValue: null },
  );
  /** Ref. de la orden abierta (de la grilla o, si no está en la página, de la ficha). */
  protected readonly nombreAbierto = signal<string | null>(null);
  protected readonly tituloFicha = computed(() => {
    const f = this.ficha();
    if (f === 'nuevo') return 'Nueva orden de fabricación';
    // Lo último que dijo la ficha (cambia al validar) y, si aún no cargó, la fila de la grilla.
    const abierto = this.nombreAbierto();
    if (abierto) return abierto;
    const fila = this.c.datos().result.find((x) => x.id === f);
    return fila ? this.titulo(fila) : 'Orden de fabricación';
  });

  constructor() {
    inject(Syncfusion).preparar();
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
    void this.c.cargar();
  }

  protected titulo(l: { ref: string; etiqueta: string | null }): string {
    return l.etiqueta ? `${l.ref} · ${l.etiqueta}` : l.ref;
  }

  /** Doble clic: la ficha en una pestaña independiente. */
  protected readonly urlFila = (f: Fila): string | null => '/v/ordenes-fabricacion/' + f.id;

  protected seleccionar(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    if (f) this.abrir(f.id);
  }

  protected abrir(id: number | 'nuevo'): void {
    if (id !== this.ficha()) this.nombreAbierto.set(null);
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: id, lista: null } });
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
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: null, lista: null } });
  }

  /** Se guardó: la grilla vuelve a pedir la página actual. */
  protected refrescar(l: Ficha): void {
    this.nombreAbierto.set(this.titulo(l));
    void this.c.cargar();
  }

  /** Orden nueva o clonada: se abre su ficha. */
  protected creado(l: Ficha): void {
    this.refrescar(l);
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { ficha: l.id, lista: null },
      replaceUrl: this.ficha() === 'nuevo',
    });
  }

  protected eliminado(): void {
    this.nombreAbierto.set(null);
    void this.c.cargar();
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: null, lista: null } });
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'ordenes-fabricacion', (f) => ({
      ...aFila(f),
      tipo: textoTipo(f.tipo),
      estado: textoEstado(f.estado),
    }));
  }
}
