import {
  ChangeDetectionStrategy,
  Component,
  inject,
  type OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  ColumnChooserService,
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  ReorderService,
  ResizeService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { aConsulta, type EstadoGrilla, FiltroNoSoportado } from './consulta-grilla';
import { type FiltroTerceros, TercerosApi, type TerceroFila } from './terceros-api';

type Naturaleza = '' | 'cliente' | 'prospecto' | 'proveedor';
type Estado = '' | '1' | '0';

/**
 * Listado de terceros (reemplaza societe/list.php y list_societeAG.php de integros). Grilla de
 * Syncfusion con enlace personalizado: cada página, orden o filtro pide al servidor solo esa página
 * (`dataStateChange` → `POST /api/web/terceros/consulta`).
 */
@Component({
  selector: 'erp-listado-terceros',
  imports: [GridModule, MatButtonModule, MatButtonToggleModule, MatIconModule, MatTooltipModule],
  providers: [
    PageService,
    SortService,
    FilterService,
    ResizeService,
    ReorderService,
    ToolbarService,
    ColumnChooserService,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>badge</mat-icon> Clientes y proveedores</h1>
      <span class="total">{{ datos().count }} terceros</span>
    </header>

    <div class="controles">
      <mat-button-toggle-group
        [value]="naturaleza()"
        (change)="cambiarNaturaleza($event.value)"
        aria-label="Naturaleza"
        hideSingleSelectionIndicator
      >
        <mat-button-toggle value="">Todos</mat-button-toggle>
        <mat-button-toggle value="cliente">Clientes</mat-button-toggle>
        <mat-button-toggle value="prospecto">Prospectos</mat-button-toggle>
        <mat-button-toggle value="proveedor">Proveedores</mat-button-toggle>
      </mat-button-toggle-group>
      <mat-button-toggle-group
        [value]="estado()"
        (change)="cambiarEstado($event.value)"
        aria-label="Estado"
        hideSingleSelectionIndicator
      >
        <mat-button-toggle value="">Todos</mat-button-toggle>
        <mat-button-toggle value="1">Activos</mat-button-toggle>
        <mat-button-toggle value="0">Inactivos</mat-button-toggle>
      </mat-button-toggle-group>
      <span class="espacio"></span>
      <button mat-icon-button (click)="quitarFiltros()" matTooltip="Quitar filtros de columnas">
        <mat-icon>filter_alt_off</mat-icon>
      </button>
      <button mat-icon-button (click)="cargar(ultimoEstado)" matTooltip="Recargar">
        <mat-icon>refresh</mat-icon>
      </button>
    </div>

    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    <div class="contenedor-grilla" [class.cargando]="cargando()">
      <ejs-grid
        #grilla
        [dataSource]="datos()"
        locale="es"
        height="100%"
        [allowPaging]="true"
        [pageSettings]="paginacion"
        [allowSorting]="true"
        [allowMultiSorting]="false"
        [allowFiltering]="true"
        [filterSettings]="{ type: 'Menu' }"
        [allowResizing]="true"
        [allowReordering]="true"
        [showColumnChooser]="true"
        [toolbar]="['ColumnChooser']"
        [enableHover]="true"
        (dataStateChange)="cargar($event)"
      >
        <e-columns>
          <e-column
            field="id"
            headerText="ID"
            type="number"
            width="80"
            textAlign="Right"
            [visible]="false"
          />
          <e-column field="documento" headerText="NIT / Documento" width="140" />
          <e-column field="nombre" headerText="Razón social" width="250" />
          <e-column field="alias" headerText="Alias" width="140" />
          <e-column field="correo" headerText="Correo" width="180" />
          <e-column field="direccion" headerText="Dirección" width="180" />
          <e-column field="telefono" headerText="Teléfono" width="130" />
          <e-column field="ciudad" headerText="Ciudad" width="150" />
          <e-column field="departamento" headerText="Departamento" width="150" [visible]="false" />
          <e-column field="region" headerText="Región" width="120" [visible]="false" />
          <e-column field="pais" headerText="País" width="80" />
          <e-column
            field="fechaCreacion"
            headerText="Creado"
            type="dateonly"
            [format]="{ type: 'date', format: 'dd/MM/yyyy' }"
            width="120"
            textAlign="Right"
          />
          <e-column field="codigoCliente" headerText="Código cliente" width="140" />
          <e-column field="codigoProveedor" headerText="Código proveedor" width="150" />
          <e-column
            field="tipoTercero"
            headerText="Tipo de tercero"
            width="150"
            [visible]="false"
          />
          <e-column field="url" headerText="Sitio web" width="150" [visible]="false" />
          <e-column
            field="naturaleza"
            headerText="Naturaleza"
            width="140"
            textAlign="Center"
            [allowFiltering]="false"
            [allowSorting]="false"
          >
            <ng-template #template let-fila>
              @for (n of etiquetas(fila.naturaleza); track n.texto) {
                <span class="etiqueta" [class]="n.clase" [matTooltip]="n.texto">{{ n.letra }}</span>
              }
            </ng-template>
          </e-column>
          <e-column
            field="estado"
            headerText="Estado"
            width="110"
            textAlign="Center"
            [allowFiltering]="false"
          >
            <ng-template #template let-fila>
              <span class="estado" [class.activo]="fila.estado === 1">
                {{ fila.estado === 1 ? 'Activo' : 'Inactivo' }}
              </span>
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      height: calc(100dvh - 7rem);
      min-height: 26rem;
    }
    .cabecera {
      display: flex;
      align-items: baseline;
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
    .total {
      color: var(--mat-sys-on-surface-variant);
    }
    .controles {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      flex-wrap: wrap;
    }
    .espacio {
      flex: 1;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      border-radius: 0.5rem;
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
    .etiqueta {
      display: inline-block;
      min-width: 1.5rem;
      margin: 0 0.15rem;
      padding: 0.05rem 0.4rem;
      border-radius: 0.75rem;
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
      border-radius: 0.75rem;
      font-size: 0.8rem;
      background: var(--mat-sys-surface-variant);
      color: var(--mat-sys-on-surface-variant);
    }
    .estado.activo {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
  `,
})
export class ListadoTerceros implements OnInit {
  private readonly api = inject(TercerosApi);
  private readonly grilla = viewChild<GridComponent>('grilla');

  protected readonly paginacion = { pageSize: 50, pageSizes: [50, 100, 200, 500] };
  protected readonly datos = signal<{ result: TerceroFila[]; count: number }>({
    result: [],
    count: 0,
  });
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly naturaleza = signal<Naturaleza>('');
  protected readonly estado = signal<Estado>('');

  /** Último estado de la grilla (página, orden, filtros), para recargar y para los filtros fijos. */
  protected ultimoEstado: EstadoGrilla = { skip: 0, take: 50 };
  /** Solo se pinta la respuesta de la última petición (las anteriores pueden llegar después). */
  private peticion = 0;

  constructor() {
    inject(Syncfusion).preparar();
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
      const r = await this.api.consultar(aConsulta(estado, this.filtrosFijos()));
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

  protected cambiarNaturaleza(valor: Naturaleza): void {
    this.naturaleza.set(valor);
    this.volverAPrimeraPagina();
  }

  protected cambiarEstado(valor: Estado): void {
    this.estado.set(valor);
    this.volverAPrimeraPagina();
  }

  protected quitarFiltros(): void {
    // Dispara dataStateChange sin filtros (si había alguno).
    this.grilla()?.clearFiltering();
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

  /** Filtros de los botones de arriba (no son de la grilla). */
  private filtrosFijos(): FiltroTerceros[] {
    const f: FiltroTerceros[] = [];
    const n = this.naturaleza();
    if (n) f.push({ campo: 'naturaleza', operador: 'igual', valores: [n] });
    const e = this.estado();
    if (e) f.push({ campo: 'estado', operador: 'igual', valores: [Number(e)] });
    return f;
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
