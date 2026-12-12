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
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { aFecha, CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { MatSnackBar } from '@angular/material/snack-bar';
import { descargarExcelPromocion } from './excel-promocion';
import { Syncfusion } from '../../nucleo/syncfusion';
import { FichaPromocionComponente } from './ficha-promocion';
import { FormularioPromocionComponente } from './formulario-promocion';
import {
  CLIENTES_PROMOCION,
  ESTADOS_PROMOCION,
  ORDENABLES_PROMOCION,
  PromocionesApi,
  type PromocionFila,
  PROVEEDORES_PROMOCION,
  TIPOS_PROMOCION,
} from './promociones-api';
import { Conteo } from '../../nucleo/conteo';

type Fila = Omit<PromocionFila, 'inicio' | 'fin'> & { inicio: Date | null; fin: Date | null };
const aFila = (f: PromocionFila): Fila => ({ ...f, inicio: aFecha(f.inicio), fin: aFecha(f.fin) });
const opciones = (m: Record<string | number, string>) =>
  Object.entries(m).map(([valor, texto]) => ({ valor, texto }));

/**
 * Promociones de integros (reemplaza custom/integros/src/promociones/list_promociones.php en
 * consulta): grilla con datos del servidor, estado (vencidas como "Expirada") y clientes que
 * compraron; clic → ficha en el panel lateral, con lanzar, suspender, eliminar y editar los
 * parámetros. "Nueva promoción" crea el paso 1 (?ficha=nuevo); los pasos 2 a 5 siguen en Dolibarr.
 */
@Component({
  selector: 'erp-listado-promociones',
  imports: [
    Conteo,
    Atajo,
    GridModule,
    ClicFila,
    MatButtonModule,
    MatIconModule,
    FormularioPromocionComponente,
    BarraGrilla,
    FiltroColumnaComponente,
    VistaGrilla,
    PanelLateral,
    FichaPromocionComponente,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>local_offer</mat-icon> Promociones</h1>
      <span class="total">{{ c.datos().count | conteo: 'promoción' : 'promociones' }}</span>
      @if (puedeCrear()) {
        <button mat-flat-button erpAtajo="N" (click)="nueva()"><mat-icon>add</mat-icon> Nueva promoción</button>
      }
    </header>
    @if (c.error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="contenedor-grilla" [class.cargando]="c.cargando()">
      <ejs-grid
        #grilla
        erpVistaGrilla="promociones"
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
            [conCsv]="false"
            ayudaExcel="Exportar a Excel la promoción seleccionada (todos sus datos y ventas)"
            [ocupado]="exportando()"
            (excel)="exportarSeleccionada()"
            (recargar)="c.cargar()"
            (quitarFiltros)="c.filtros.limpiar()"
          />
        </ng-template>
        <e-columns>
          <e-column field="codigo" headerText="Código" width="160">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="codigo" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="descripcion" headerText="Descripción" width="260">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="descripcion" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="tipo" headerText="Tipo" width="210">
            <ng-template #template let-fila>{{ tipos[fila.tipo] ?? fila.tipo }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="tipo"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="opcionesTipo"
              />
            </ng-template>
          </e-column>
          <e-column field="prioridad" headerText="Prioridad" width="110" textAlign="Right">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="prioridad" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="inicio"
            headerText="Inicio"
            type="date"
            [format]="{ type: 'date', format: 'dd/MM/yyyy hh:mm a' }"
            width="160"
            textAlign="Right"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="inicio" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="fin"
            headerText="Fin"
            type="date"
            [format]="{ type: 'date', format: 'dd/MM/yyyy hh:mm a' }"
            width="160"
            textAlign="Right"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fin" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="clientes" headerText="Clientes" width="190">
            <ng-template #template let-fila>{{
              clientes[fila.clientes] ?? fila.clientes
            }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="clientes"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="opcionesClientes"
              />
            </ng-template>
          </e-column>
          <e-column field="proveedores" headerText="Proveedores" width="190" [visible]="false">
            <ng-template #template let-fila>{{
              proveedores[fila.proveedores] ?? fila.proveedores
            }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="proveedores"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="opcionesProveedores"
              />
            </ng-template>
          </e-column>
          <e-column field="productos" headerText="Productos" width="120" textAlign="Right">
            <ng-template #template let-fila>{{
              fila.productos + fila.productosDescuento
            }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="productos" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="compradores"
            headerText="Clientes que compraron"
            width="170"
            textAlign="Right"
            [allowSorting]="false"
            [allowFiltering]="false"
          />
          <e-column field="estado" headerText="Estado" width="140" textAlign="Center">
            <ng-template #template let-fila>
              <span class="estado" [attr.data-estado]="fila.estado">{{
                nombreEstado(fila.estado)
              }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="estado"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="opcionesEstado"
              />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>

    @if (ficha() === 'nuevo') {
      <erp-panel-lateral titulo="Nueva promoción" subtitulo="Promoción" (cerrar)="cerrar()">
        <erp-formulario-promocion (guardada)="creada($event)" (cancelar)="cerrar()" />
      </erp-panel-lateral>
    } @else if (idFicha(); as f) {
      <erp-panel-lateral
        [titulo]="titulo()"
        subtitulo="Promoción"
        [urlVentana]="'/v/promociones/' + f"
        (cerrar)="cerrar()"
      >
        <erp-ficha-promocion
          [id]="f"
          (cargada)="nombreAbierto.set($event)"
          (cambiada)="c.cargar()"
          (eliminada)="eliminada()"
          (duplicada)="duplicada($event)"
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
    .total {
      color: var(--mat-sys-on-surface-variant);
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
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
      font-size: 0.8rem;
      white-space: nowrap;
      background: var(--mat-sys-surface-variant);
      color: var(--mat-sys-on-surface-variant);
    }
    .estado[data-estado='activa'] {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .estado[data-estado='suspendida'] {
      color: #7a4a00;
      background: color-mix(in srgb, #9a5b00 14%, transparent);
    }
    .estado[data-estado='expirada'] {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
  `,
})
export class ListadoPromociones implements OnInit {
  private readonly api = inject(PromocionesApi);
  private readonly ruta = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly aviso = inject(MatSnackBar);
  private readonly vista = viewChild(VistaGrilla);

  protected readonly tipos = TIPOS_PROMOCION;
  protected readonly clientes = CLIENTES_PROMOCION;
  protected readonly proveedores = PROVEEDORES_PROMOCION;
  protected readonly opcionesTipo = opciones(TIPOS_PROMOCION);
  protected readonly opcionesClientes = opciones(CLIENTES_PROMOCION);
  protected readonly opcionesProveedores = opciones(PROVEEDORES_PROMOCION);
  protected readonly opcionesEstado = opciones(ESTADOS_PROMOCION);
  protected readonly c = new CargadorGrilla<PromocionFila, Fila>(
    (q) => this.api.consultar(q),
    aFila,
    ORDENABLES_PROMOCION,
  );

  private readonly sesion = inject(SesionService);
  protected readonly puedeCrear = computed(() => this.sesion.tiene('integros.promociones.write'));
  /** Ficha abierta: id, 'nuevo' o null (de ?ficha=). */
  protected readonly ficha = toSignal(
    this.ruta.queryParamMap.pipe(
      map((p): number | 'nuevo' | null => {
        const v = p.get('ficha');
        if (v === 'nuevo') return 'nuevo';
        const n = Number(v);
        return Number.isInteger(n) && n > 0 ? n : null;
      }),
    ),
    { initialValue: null },
  );
  /** Id de la ficha abierta (sin 'nuevo'). */
  protected readonly idFicha = computed(() => {
    const f = this.ficha();
    return typeof f === 'number' ? f : null;
  });
  protected readonly nombreAbierto = signal<string | null>(null);
  protected readonly titulo = computed(() => {
    const id = this.idFicha();
    const fila = this.c.datos().result.find((f) => f.id === id);
    return fila
      ? `${fila.codigo ?? ''} · ${fila.descripcion ?? ''}`
      : (this.nombreAbierto() ?? 'Promoción');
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

  protected nueva(): void {
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: 'nuevo' } });
  }

  /** Creada: se recarga el listado y se abre su ficha. */
  protected creada(id: number): void {
    void this.c.cargar();
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: id } });
  }

  /** Tras eliminar: se cierra la ficha y se recarga el listado. */
  protected eliminada(): void {
    void this.c.cargar();
    this.cerrar();
  }

  protected nombreEstado(e: PromocionFila['estado']): string {
    return ESTADOS_PROMOCION[e] ?? e;
  }

  /** Doble clic: el elemento en una pestaña independiente. */
  protected readonly urlFila = (f: Fila): string | null => '/v/promociones/' + f.id;

  protected seleccionar(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    if (f) void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: f.id } });
  }

  protected cerrar(): void {
    this.nombreAbierto.set(null);
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: null } });
  }

  protected readonly exportando = signal(false);

  /**
   * Excel de la promoción seleccionada (la abierta o la fila marcada), con todos sus datos y sus
   * ventas, una pestaña por parte. No se exporta la grilla entera.
   */
  protected async exportarSeleccionada(): Promise<void> {
    const fila = this.grilla()?.getSelectedRecords()[0] as Fila | undefined;
    const abierta = this.ficha();
    const id = typeof abierta === 'number' ? abierta : fila?.id;
    if (!id) {
      this.aviso.open('Seleccione una promoción (clic en su fila) para exportarla.', 'Cerrar', {
        duration: 4000,
      });
      return;
    }
    this.exportando.set(true);
    try {
      await descargarExcelPromocion(this.api, id);
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 6000 });
    } finally {
      this.exportando.set(false);
    }
  }

  /** Tras duplicar: se recarga el listado y se abre la copia. */
  protected duplicada(id: number): void {
    void this.c.cargar();
    this.nombreAbierto.set(null);
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: id } });
  }
}
