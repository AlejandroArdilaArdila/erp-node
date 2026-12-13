import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../../nucleo/atajos/atajo';
import { confirmar } from '../../../nucleo/confirmacion';
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../../nucleo/panel-lateral';
import { mensajeDeError } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import { CampoBuscar, type OpcionBusqueda } from '../comun/campo-buscar';
import { type CatalogosDotacion, type ElementoDotacion, NominaDotacionApi } from './dotacion-api';

/** Producto del inventario por talla ('' = cualquier talla). */
interface FilaProducto {
  medida: string;
  fk_product: number | null;
  texto: string;
}

interface Formulario {
  rowid: number | null;
  label: string;
  tipo: string;
  tipo_medida: string;
  productos: FilaProducto[];
}

/**
 * Elementos de dotación (camisa, pantalón, calzado, EPP) con su tipo de medida y, si el módulo de
 * inventario está activo, el producto que sale de la bodega por talla (talla vacía = cualquiera;
 * sin producto, el elemento no descuenta). Solo administradores. No se elimina un elemento que
 * esté en un grupo activo (lo dice el servidor).
 *
 * Atajos: N nuevo elemento; en el panel, O nombre y G guardar.
 */
@Component({
  selector: 'erp-dotacion-elementos',
  imports: [
    Atajo,
    BarraGrilla,
    CampoBuscar,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="cabecera">
      <span class="pista"
        >Prendas y elementos que se pueden incluir en los grupos de dotación.</span
      >
      <button mat-flat-button type="button" erpAtajo="N" [disabled]="ocupado()" (click)="nuevo()">
        <mat-icon>add</mat-icon> Nuevo elemento
      </button>
    </div>
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <div class="contenedor-grilla">
      <ejs-grid
        erpVistaGrilla="nomina-dotacion-elementos"
        #vista="vistaGrilla"
        [dataSource]="filtradas()"
        locale="es"
        height="100%"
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
        [urlFila]="sinVentana"
        (clicFila)="alClicFila($event)"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="filtros.filtros().size"
            (excel)="exportar(vista, 'excel')"
            (csv)="exportar(vista, 'csv')"
            (recargar)="cargar()"
            (quitarFiltros)="filtros.limpiar()"
          />
        </ng-template>
        <e-columns>
          <e-column field="label" headerText="Nombre" width="220">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="label" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="tipo_label" headerText="Tipo" width="180">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="tipo_label" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="tipo_medida_label" headerText="Medida" width="200">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="tipo_medida_label" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          @if (conInventario()) {
            <e-column
              field="productos_txt"
              headerText="Producto del inventario"
              width="260"
              clipMode="EllipsisWithTooltip"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="productos_txt" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
          }
          <e-column
            field="grupos"
            headerText="En grupos"
            width="110"
            type="number"
            textAlign="Right"
            [allowFiltering]="false"
          />
          <e-column
            headerText="Acciones"
            width="110"
            [allowFiltering]="false"
            [allowSorting]="false"
          >
            <ng-template #template let-f>
              <button
                mat-icon-button
                type="button"
                matTooltip="Cambiar"
                [attr.aria-label]="'Cambiar ' + f.label"
                (click)="$event.stopPropagation(); editar(f)"
              >
                <mat-icon>edit</mat-icon>
              </button>
              <button
                mat-icon-button
                type="button"
                matTooltip="Eliminar"
                [attr.aria-label]="'Eliminar ' + f.label"
                [disabled]="ocupado()"
                (click)="$event.stopPropagation(); eliminar(f)"
              >
                <mat-icon>delete</mat-icon>
              </button>
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>

    @if (formulario(); as f) {
      <erp-panel-lateral
        [titulo]="f.rowid ? 'Cambiar elemento' : 'Nuevo elemento'"
        subtitulo="Elemento de dotación"
        (cerrar)="formulario.set(null)"
      >
        <div class="formulario">
          <mat-form-field>
            <mat-label>Nombre</mat-label>
            <input
              matInput
              erpAtajo="O"
              name="label"
              maxlength="100"
              placeholder="Ej.: Camisa de labor"
              [(ngModel)]="f.label"
            />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Tipo</mat-label>
            <mat-select name="tipo" [(ngModel)]="f.tipo">
              @for (o of catalogos().tipos_elemento; track o.id) {
                <mat-option [value]="o.id">{{ o.label }}</mat-option>
              }
            </mat-select>
            <mat-hint
              >Los elementos de protección se reponen por desgaste; no cuentan para las tres
              entregas de ley.</mat-hint
            >
          </mat-form-field>
          <mat-form-field>
            <mat-label>Medida</mat-label>
            <mat-select name="medida" [(ngModel)]="f.tipo_medida">
              @for (o of catalogos().tipos_medida; track o.id) {
                <mat-option [value]="o.id">{{ o.label }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          @if (conInventario()) {
            <h3>Producto del inventario</h3>
            <p class="pista">
              Lo que sale de la bodega al entregar. Un producto por talla, o uno solo dejando la
              talla vacía. Sin producto, el elemento no descuenta del inventario.
            </p>
            @for (p of f.productos; track $index) {
              <div class="fila producto">
                @if (f.tipo_medida !== 'NINGUNA') {
                  <mat-form-field class="talla">
                    <mat-label>Talla</mat-label>
                    <input
                      matInput
                      [name]="'talla-' + $index"
                      maxlength="20"
                      placeholder="Vacía = cualquiera"
                      [(ngModel)]="p.medida"
                    />
                  </mat-form-field>
                }
                <erp-campo-buscar
                  class="buscar"
                  etiqueta="Producto"
                  [buscar]="buscarProductos"
                  [(texto)]="p.texto"
                  (elegir)="p.fk_product = $event ? +$event.valor : null"
                />
                <button
                  mat-icon-button
                  type="button"
                  matTooltip="Quitar"
                  aria-label="Quitar producto"
                  (click)="f.productos.splice($index, 1)"
                >
                  <mat-icon>close</mat-icon>
                </button>
              </div>
            }
            @if (f.tipo_medida !== 'NINGUNA' || !f.productos.length) {
              <div>
                <button
                  mat-stroked-button
                  type="button"
                  (click)="f.productos.push({ medida: '', fk_product: null, texto: '' })"
                >
                  <mat-icon>add</mat-icon> Agregar
                  {{ f.tipo_medida !== 'NINGUNA' ? 'talla' : 'producto' }}
                </button>
              </div>
            }
          }
          @if (errorPanel(); as e) {
            <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
          }
          <div class="acciones">
            <button
              mat-flat-button
              type="button"
              erpAtajo="G"
              [disabled]="ocupado()"
              (click)="guardar(f)"
            >
              <mat-icon>save</mat-icon> Guardar
            </button>
          </div>
          @if (ocupado()) {
            <mat-progress-bar mode="indeterminate" />
          }
        </div>
      </erp-panel-lateral>
    }
  `,
  styles:
    ESTILOS_GRILLA +
    `
    :host {
      gap: 0.5rem;
    }
    .cabecera {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem 1rem;
    }
    .pista {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .formulario {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      padding: 0.5rem 0;
    }
    .formulario h3 {
      margin: 0.5rem 0 0;
    }
    .fila {
      display: flex;
      gap: 1rem;
      align-items: flex-start;
    }
    .talla {
      width: 10rem;
    }
    .buscar {
      flex: 1;
    }
    .acciones {
      display: flex;
      justify-content: flex-end;
    }
  `,
})
export class DotacionElementos implements OnInit {
  private readonly api = inject(NominaDotacionApi);
  private readonly snack = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  readonly catalogos = input.required<CatalogosDotacion>();
  /** El módulo de inventario de Dolibarr está activo: se ligan productos por talla. */
  readonly conInventario = input(false);

  protected readonly elementos = signal<ElementoDotacion[]>([]);
  protected readonly formulario = signal<Formulario | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly filtros = new FiltrosGrilla();
  protected readonly sinVentana = (): string | null => null;
  protected readonly filtradas = computed(() =>
    this.elementos().filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );

  protected readonly buscarProductos = async (q: string): Promise<OpcionBusqueda[]> =>
    (await this.api.productosDotacion(q)).map((o) => ({ valor: String(o.id), texto: o.label }));

  constructor() {
    inject(Syncfusion).preparar();
  }

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  async cargar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.elementos.set(await this.api.elementosDotacion());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected nuevo(): void {
    this.errorPanel.set(null);
    this.formulario.set({
      rowid: null,
      label: '',
      tipo: 'LEY',
      tipo_medida: 'NINGUNA',
      productos: [{ medida: '', fk_product: null, texto: '' }],
    });
  }

  protected editar(e: ElementoDotacion): void {
    this.errorPanel.set(null);
    const productos = e.productos.map((p) => ({
      medida: p.medida,
      fk_product: p.fk_product,
      texto: p.ref + (p.label ? ` — ${p.label}` : ''),
    }));
    this.formulario.set({
      rowid: e.rowid,
      label: e.label,
      tipo: e.tipo,
      tipo_medida: e.tipo_medida,
      productos: productos.length ? productos : [{ medida: '', fk_product: null, texto: '' }],
    });
  }

  protected alClicFila(e: { rowData?: unknown }): void {
    const x = e.rowData as ElementoDotacion | undefined;
    if (x && !this.ocupado()) this.editar(x);
  }

  protected async guardar(f: Formulario): Promise<void> {
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      const r = await this.api.guardarElementoDotacion({
        ...(f.rowid ? { rowid: f.rowid } : {}),
        label: f.label.trim(),
        tipo: f.tipo,
        tipo_medida: f.tipo_medida,
        // Sin el módulo de inventario no se mandan: el servidor deja los que haya.
        ...(this.conInventario()
          ? {
              productos: f.productos
                .filter((p) => p.fk_product)
                .map((p) => ({
                  medida: f.tipo_medida === 'NINGUNA' ? '' : p.medida.trim(),
                  fk_product: p.fk_product,
                })),
            }
          : {}),
      });
      this.elementos.set(r.elementos);
      this.formulario.set(null);
      this.snack.open('Elemento guardado', 'Cerrar', { duration: 4000 });
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async eliminar(e: ElementoDotacion): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar elemento',
      mensaje: `¿Eliminar "${e.label}"?`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.elementos.set((await this.api.eliminarElementoDotacion(e.rowid)).elementos);
      this.snack.open('Elemento eliminado', 'Cerrar', { duration: 4000 });
    } catch (err) {
      this.error.set(mensajeDeError(err));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filtradas().map((f) => ({
        label: f.label,
        tipo_label: f.tipo_label,
        tipo_medida_label: f.tipo_medida_label,
        productos_txt: f.productos_txt,
        grupos: f.grupos,
      })),
      'nomina-dotacion-elementos',
    );
  }
}
