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
import { BarraFiltrosRapidos } from '../../nucleo/grilla/barra-filtros-rapidos';
import type { OpcionRapida } from '../../nucleo/grilla/filtros-rapidos';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { aConsulta, type EstadoGrilla, FiltroNoSoportado } from './consulta-grilla';
import { FichaTerceroPestanas } from './ficha-tercero-pestanas';
import {
  type FiltroTerceros,
  TercerosApi,
  type TerceroFicha,
  type TerceroFila,
} from './terceros-api';
import { Conteo } from '../../nucleo/conteo';

/**
 * Listado de terceros (reemplaza societe/list.php y list_societeAG.php de integros). Grilla de
 * Syncfusion con enlace personalizado: cada página, orden o filtro pide al servidor solo esa página
 * (`dataStateChange` → `POST /api/web/terceros/consulta`).
 */
@Component({
  selector: 'erp-listado-terceros',
  imports: [
    Conteo,
    Atajo,
    GridModule,
    ClicFila,
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    PanelLateral,
    FichaTerceroPestanas,
    FiltroColumnaComponente,
    BarraGrilla,
    BarraFiltrosRapidos,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>badge</mat-icon> Clientes y proveedores</h1>
      <span class="total">{{ datos().count | conteo: 'tercero' : 'terceros' }}</span>
      <erp-barra-filtros-rapidos [filtros]="filtros" [opciones]="rapidas" />
    </header>

    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    <div class="contenedor-grilla" [class.cargando]="cargando()">
      <ejs-grid
        #grilla
        erpVistaGrilla="terceros"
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
          >
            @if (puedeCrear()) {
              <button mat-flat-button erpAtajo="N" (click)="abrir('nuevo')">
                <mat-icon>add_business</mat-icon> Nuevo tercero
              </button>
            }
          </erp-barra-grilla>
        </ng-template>
        <e-columns>
          <e-column
            field="id"
            headerText="ID"
            width="90"
            [visible]="false"
            type="number"
            textAlign="Right"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="id" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="documento" headerText="NIT / Documento" width="150">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="documento" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="nombre" headerText="Razón social" width="250">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="alias" headerText="Alias" width="150">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="alias" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="correo" headerText="Correo" width="190">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="correo" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="direccion" headerText="Dirección" width="190">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="direccion" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="telefono" headerText="Teléfono" width="140">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="telefono" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="ciudad" headerText="Ciudad" width="150">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ciudad" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="departamento" headerText="Departamento" width="150" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="departamento" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="region" headerText="Región" width="130" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="region" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="pais" headerText="País" width="90">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="pais" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="fechaCreacion"
            headerText="Creado"
            type="dateonly"
            [format]="{ type: 'date', format: 'dd/MM/yyyy' }"
            width="175"
            textAlign="Right"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fechaCreacion" tipo="fecha" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="codigoCliente" headerText="Código cliente" width="150">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="codigoCliente" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="codigoProveedor" headerText="Código proveedor" width="160">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="codigoProveedor" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="tipoTercero" headerText="Tipo de tercero" width="150" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="tipoTercero" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="url" headerText="Sitio web" width="150" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="url" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="naturaleza"
            headerText="Naturaleza"
            width="150"
            textAlign="Center"
            [allowSorting]="false"
          >
            <ng-template #template let-fila>
              @for (n of etiquetas(fila.naturaleza); track n.texto) {
                <span class="etiqueta" [class]="n.clase" [matTooltip]="n.texto">{{ n.letra }}</span>
              }
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="naturaleza"
                tipo="lista"
                [filtros]="filtros"
                [opciones]="opcionesNaturaleza"
              />
            </ng-template>
          </e-column>
          <e-column field="estado" headerText="Estado" width="130" textAlign="Center">
            <ng-template #template let-fila>
              <span class="estado" [class.activo]="fila.estado === 1">
                {{ fila.estado === 1 ? 'Activo' : 'Inactivo' }}
              </span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="estado"
                tipo="lista"
                [filtros]="filtros"
                [opciones]="opcionesEstado"
              />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>

    @if (ficha(); as f) {
      <erp-panel-lateral
        [titulo]="tituloFicha()"
        subtitulo="Tercero"
        [urlVentana]="f === 'nuevo' ? null : '/v/terceros/' + f"
        (cerrar)="cerrar()"
      >
        <erp-ficha-tercero-pestanas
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
      gap: 0.5rem 1rem;
      flex-wrap: wrap;
    }
    /* Acciones dentro de la barra de la grilla: sin encogerse ni partir el texto. */
    erp-barra-grilla > button {
      flex-shrink: 0;
      white-space: nowrap;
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
    .controles {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      flex-wrap: wrap;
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
    .etiqueta {
      display: inline-block;
      min-width: 1.5rem;
      margin: 0 0.15rem;
      padding: 0.05rem 0.4rem;
      border-radius: 0;
      font-weight: 600;
      font-size: 0.8rem;
    }
    .etiqueta.cliente {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .etiqueta.proveedor {
      background: var(--mat-sys-tertiary-container);
      color: var(--mat-sys-on-tertiary-container);
    }
    .etiqueta.prospecto {
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
    }
    .estado {
      padding: 0.1rem 0.6rem;
      border-radius: 0;
      font-size: 0.8rem;
      background: var(--mat-sys-surface-variant);
      color: var(--mat-sys-on-surface-variant);
    }
    .estado.activo {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
  `,
})
export class ListadoTerceros implements OnInit {
  private readonly api = inject(TercerosApi);
  private readonly sesion = inject(SesionService);
  private readonly router = inject(Router);
  private readonly ruta = inject(ActivatedRoute);
  private readonly dialogo = inject(MatDialog);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly fichaComp = viewChild(FichaTerceroPestanas);

  protected readonly puedeCrear = computed(() => this.sesion.tiene('societe.creer'));
  protected readonly puedeExportar = computed(() => this.sesion.tiene('societe.export'));
  protected readonly exportando = signal(false);
  private readonly vistaGrilla = viewChild(VistaGrilla);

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
  /** Nombre del tercero abierto (de la grilla o, si no está en la página, de la ficha). */
  private readonly nombreAbierto = signal<string | null>(null);
  protected readonly tituloFicha = computed(() => {
    const f = this.ficha();
    if (f === 'nuevo') return 'Nuevo tercero';
    return this.datos().result.find((x) => x.id === f)?.nombre ?? this.nombreAbierto() ?? 'Tercero';
  });

  protected readonly paginacion = { pageSize: 50, pageSizes: [50, 100, 200, 500] };
  protected readonly datos = signal<{ result: TerceroFila[]; count: number }>({
    result: [],
    count: 0,
  });
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);
  /** Filtros de las columnas (fila de filtros de la grilla). */
  protected readonly filtros = new FiltrosGrilla();
  protected readonly opcionesNaturaleza = [
    { valor: 'cliente', texto: 'Cliente' },
    { valor: 'prospecto', texto: 'Prospecto' },
    { valor: 'proveedor', texto: 'Proveedor' },
  ];
  protected readonly opcionesEstado = [
    { valor: '1', texto: 'Activo' },
    { valor: '0', texto: 'Inactivo' },
  ];
  /** Filtros rápidos por naturaleza y estado (los mismos filtros de esas columnas). */
  protected readonly rapidas: OpcionRapida[] = [
    { etiqueta: 'Todos', filtros: { naturaleza: null, estado: null } },
    {
      etiqueta: 'Clientes',
      filtros: { naturaleza: { tipo: 'lista', valores: ['cliente'] }, estado: null },
    },
    {
      etiqueta: 'Proveedores',
      filtros: { naturaleza: { tipo: 'lista', valores: ['proveedor'] }, estado: null },
    },
    {
      etiqueta: 'Prospectos',
      filtros: { naturaleza: { tipo: 'lista', valores: ['prospecto'] }, estado: null },
    },
    {
      etiqueta: 'Inactivos',
      filtros: { estado: { tipo: 'lista', valores: ['0'] }, naturaleza: null },
    },
  ];

  /** Último estado de la grilla (página, orden, filtros), para recargar y para los filtros fijos. */
  protected ultimoEstado: EstadoGrilla = { skip: 0, take: 50 };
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

  protected async cargar(estado: EstadoGrilla): Promise<void> {
    this.ultimoEstado = {
      skip: estado.skip,
      take: estado.take,
      sorted: estado.sorted,
      where: estado.where,
    };
    const numero = ++this.peticion;
    this.cargando.set(true);
    try {
      const r = await this.api.consultar(
        aConsulta(estado, this.filtros.aApi() as FiltroTerceros[]),
      );
      if (numero !== this.peticion) return;
      this.error.set(null);
      this.datos.set({
        // La columna es "dateonly": la fecha sin la hora.
        result: r.filas.map((f) => ({
          ...f,
          fechaCreacion: f.fechaCreacion?.slice(0, 10) ?? null,
        })),
        count: r.total,
      });
    } catch (e) {
      if (numero !== this.peticion) return;
      this.error.set(e instanceof FiltroNoSoportado ? e.message : mensajeDeError(e));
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
      const filas: TerceroFila[] = [];
      for (let desde = 0; ; desde += 500) {
        const r = await this.api.consultar(
          aConsulta(
            { ...this.ultimoEstado, skip: desde, take: 500 },
            this.filtros.aApi() as FiltroTerceros[],
          ),
        );
        filas.push(...r.filas);
        if (filas.length >= r.total || r.filas.length === 0 || filas.length >= 50_000) break;
      }
      await vista.exportar(
        formato,
        filas.map((f) => ({ ...f, estado: f.estado === 1 ? 'Activo' : 'Inactivo' })),
        'terceros',
      );
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.exportando.set(false);
    }
  }

  /** Doble clic: el elemento en una pestaña independiente. */
  protected readonly urlFila = (f: TerceroFila): string | null => '/v/terceros/' + f.id;

  protected seleccionar(e: RecordClickEventArgs): void {
    const fila = e.rowData as TerceroFila | undefined;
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
  protected refrescar(t: TerceroFicha): void {
    this.nombreAbierto.set(t.nombre);
    void this.cargar(this.ultimoEstado);
  }

  protected creado(t: TerceroFicha): void {
    this.refrescar(t);
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { ficha: t.id },
      replaceUrl: true,
    });
  }

  protected eliminado(): void {
    this.nombreAbierto.set(null);
    void this.cargar(this.ultimoEstado);
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: null } });
  }

  protected etiquetas(naturaleza: string): Array<{ letra: string; texto: string; clase: string }> {
    const r = [];
    if (naturaleza.includes('Cliente')) r.push({ letra: 'C', texto: 'Cliente', clase: 'cliente' });
    if (naturaleza.includes('Prospecto')) {
      r.push({ letra: 'Pr', texto: 'Prospecto', clase: 'prospecto' });
    }
    if (naturaleza.includes('Proveedor')) {
      r.push({ letra: 'P', texto: 'Proveedor', clase: 'proveedor' });
    }
    return r;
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
