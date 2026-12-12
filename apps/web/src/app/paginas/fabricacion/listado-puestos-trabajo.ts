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
  type FichaPuestoTrabajo as Ficha,
  ORDENABLES_PUESTO_TRABAJO,
  type PuestoTrabajoFila,
  PuestosTrabajoApi,
} from './fabricacion-api';
import { FichaPuestoTrabajo } from './ficha-puesto-trabajo';
import {
  ESTADOS_PUESTO,
  textoEstadoPuesto,
  textoTipoPuesto,
  TIPOS_PUESTO,
} from './textos-puesto-trabajo';
import { Conteo } from '../../nucleo/conteo';

/** Fila de la grilla: tarifas como número y fechas como Date (solo para mostrarlas). */
type Fila = Omit<PuestoTrabajoFila, 'tarifaOperario' | 'tarifaMaquina' | 'creado' | 'modificado'> & {
  tarifaOperario: number | null;
  tarifaMaquina: number | null;
  creado: Date | null;
  modificado: Date | null;
};
const aFila = (f: PuestoTrabajoFila): Fila => ({
  ...f,
  tarifaOperario: f.tarifaOperario === null ? null : Number(f.tarifaOperario),
  tarifaMaquina: f.tarifaMaquina === null ? null : Number(f.tarifaMaquina),
  creado: aFecha(f.creado),
  modificado: aFecha(f.modificado),
});

/**
 * Puestos de trabajo (reemplaza workstation/workstation_list.php del ERP clásico): grilla con datos
 * del servidor (`POST /api/web/fabricacion/puestos-trabajo/consulta`) y la ficha en el panel
 * lateral, donde se crea, edita, activa / desactiva y elimina.
 */
@Component({
  selector: 'erp-listado-puestos-trabajo',
  imports: [
    Conteo,
    Atajo,
    GridModule,
    ClicFila,
    MatButtonModule,
    MatIconModule,
    BarraGrilla,
    FiltroColumnaComponente,
    VistaGrilla,
    PanelLateral,
    FichaPuestoTrabajo,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>precision_manufacturing</mat-icon> Puestos de trabajo</h1>
      <span class="total">{{ c.datos().count | conteo: 'puesto' : 'puestos' }}</span>
      <span class="espacio"></span>
      @if (puedeCrear()) {
        <button mat-flat-button erpAtajo="N" (click)="abrir('nuevo')">
          <mat-icon>add</mat-icon> Nuevo puesto
        </button>
      }
    </header>

    @if (c.error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    <div class="contenedor-grilla" [class.cargando]="c.cargando()">
      <ejs-grid
        #grilla
        erpVistaGrilla="puestos-trabajo"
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
          <e-column field="ref" headerText="Ref." width="160">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ref" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="etiqueta" headerText="Etiqueta" width="240">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="etiqueta" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="tipo" headerText="Tipo" width="170">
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
            field="operarios"
            headerText="Operarios"
            width="120"
            textAlign="Right"
            format="N0"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="operarios" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="tarifaOperario"
            headerText="Tarifa operario (hora)"
            width="180"
            textAlign="Right"
            format="N2"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="tarifaOperario" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="tarifaMaquina"
            headerText="Tarifa máquina (hora)"
            width="180"
            textAlign="Right"
            format="N2"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="tarifaMaquina" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="grupos" headerText="Grupos de usuarios" width="220">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="grupos" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="creado"
            headerText="Fecha creación"
            type="date"
            [format]="{ type: 'date', format: 'dd/MM/yyyy' }"
            width="160"
            textAlign="Right"
            [visible]="false"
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
              <span class="estado" [class.activo]="fila.estado === 1">{{
                estado(fila.estado)
              }}</span>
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
        subtitulo="Puesto de trabajo"
        [urlVentana]="f === 'nuevo' ? null : '/v/puestos-trabajo/' + f"
        (cerrar)="cerrar()"
      >
        <erp-ficha-puesto-trabajo
          [id]="f"
          (cargada)="nombreAbierto.set(titulo($event))"
          (cambiado)="refrescar($event)"
          (creado)="creado($event)"
          (eliminado)="eliminado()"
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
    `,
  ],
})
export class ListadoPuestosTrabajo implements OnInit {
  private readonly api = inject(PuestosTrabajoApi);
  private readonly sesion = inject(SesionService);
  private readonly ruta = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly dialogo = inject(MatDialog);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);
  private readonly fichaComp = viewChild(FichaPuestoTrabajo);

  protected readonly estados = ESTADOS_PUESTO;
  protected readonly tipos = TIPOS_PUESTO.map((t) => ({ valor: t.valor, texto: t.texto }));
  protected readonly estado = textoEstadoPuesto;
  protected readonly tipo = textoTipoPuesto;
  protected readonly puedeCrear = computed(() =>
    this.sesion.tiene('workstation.workstation.write'),
  );
  protected readonly c = new CargadorGrilla<PuestoTrabajoFila, Fila>(
    (q) => this.api.puestos(q),
    aFila,
    ORDENABLES_PUESTO_TRABAJO,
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
  /** Título del puesto abierto (de la grilla o, si no está en la página, de la ficha). */
  protected readonly nombreAbierto = signal<string | null>(null);
  protected readonly tituloFicha = computed(() => {
    const f = this.ficha();
    if (f === 'nuevo') return 'Nuevo puesto de trabajo';
    const fila = this.c.datos().result.find((x) => x.id === f);
    if (fila) return this.titulo(fila);
    return this.nombreAbierto() ?? 'Puesto de trabajo';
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

  protected titulo(p: { ref: string; etiqueta: string | null }): string {
    return p.etiqueta ? `${p.ref} · ${p.etiqueta}` : p.ref;
  }

  /** Doble clic: la ficha en una pestaña independiente. */
  protected readonly urlFila = (f: Fila): string | null => '/v/puestos-trabajo/' + f.id;

  protected seleccionar(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    if (f) this.abrir(f.id);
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

  /** Se guardó: la grilla vuelve a pedir la página actual. */
  protected refrescar(p: Ficha): void {
    this.nombreAbierto.set(this.titulo(p));
    void this.c.cargar();
  }

  protected creado(p: Ficha): void {
    this.refrescar(p);
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { ficha: p.id },
      replaceUrl: true,
    });
  }

  protected eliminado(): void {
    this.nombreAbierto.set(null);
    void this.c.cargar();
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: null } });
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'puestos-trabajo', (f) => ({
      ...aFila(f),
      tipo: textoTipoPuesto(f.tipo),
      estado: textoEstadoPuesto(f.estado),
    }));
  }
}
