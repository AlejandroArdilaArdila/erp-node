import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  GridModule,
  type RowDataBoundEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { FacturasApi, type PermisosTiposCosto, type TipoCosto } from './facturas-api';

/** Fila de la grilla: textos de "por horas" y estado para filtrar. */
type FilaTipo = TipoCosto & { porHorasTexto: string; estadoTexto: string };

const SI_NO: OpcionFiltro[] = [
  { valor: 'Sí', texto: 'Sí' },
  { valor: 'No', texto: 'No' },
];
const ESTADOS: OpcionFiltro[] = [
  { valor: 'Activo', texto: 'Activo' },
  { valor: 'Inactivo', texto: 'Inactivo' },
];

const aFila = (t: TipoCosto): FilaTipo => ({
  ...t,
  porHorasTexto: t.porHoras ? 'Sí' : 'No',
  estadoTexto: t.activo ? 'Activo' : 'Inactivo',
});

/**
 * Tipos de costo (envío, mano de obra, administrativo…): crear, editar, activar / desactivar y
 * eliminar si no se han usado, cada acción con su permiso de integros (tipos_crear, tipos_editar,
 * tipos_estado, tipos_eliminar).
 *
 * Grilla con filtros, exportar y vista (clave `tipos-costo`); se edita en la misma fila y el tipo
 * nuevo entra como una fila más al final. Teclado: N nuevo tipo (letra fija de la barra); en los
 * campos de la fila, Enter guarda.
 */
@Component({
  selector: 'erp-tipos-costo',
  imports: [
    Atajo,
    BarraGrilla,
    FiltroColumnaComponente,
    GridModule,
    VistaGrilla,
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatTooltipModule,
  ],
  providers: [SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="cabeza">
      <h3>Tipos de costo</h3>
      <button mat-button (click)="cerrar.emit()"><mat-icon>close</mat-icon> Cerrar</button>
    </div>
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <ejs-grid
      erpVistaGrilla="tipos-costo"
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
      (rowDataBound)="marcarFila($event)"
      (dataBound)="alPintar()"
    >
      <ng-template #toolbarTemplate>
        <erp-barra-grilla
          [vista]="vista"
          [filtrosActivos]="filtros.filtros().size"
          [exportable]="true"
          (excel)="exportar(vista, 'excel')"
          (csv)="exportar(vista, 'csv')"
          (recargar)="cargar()"
          (quitarFiltros)="filtros.limpiar()"
        >
          @if (permisos().crear && editando() !== 0) {
            <button mat-stroked-button erpAtajo="N" erpAtajoEtiqueta="Nuevo tipo" (click)="nuevo()">
              <mat-icon>add</mat-icon> Nuevo tipo
            </button>
          }
        </erp-barra-grilla>
      </ng-template>
      <e-columns>
        <e-column
          field="id"
          [isPrimaryKey]="true"
          [visible]="false"
          [showInColumnChooser]="false"
        />
        <e-column field="nombre" headerText="Nombre" width="240">
          <ng-template #template let-t>
            @if (editando() === t.id) {
              <input
                class="campo nombre"
                [(ngModel)]="nombre"
                maxlength="128"
                [placeholder]="t.id === 0 ? 'Nombre del tipo' : ''"
                aria-label="Nombre"
                (keydown)="teclaCampo($event, t.id)"
                (click)="$event.stopPropagation()"
              />
            } @else {
              {{ t.nombre }}
            }
          </ng-template>
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="porHorasTexto" headerText="Por horas" width="110">
          <ng-template #template let-t>
            @if (editando() === t.id) {
              <mat-checkbox
                [(ngModel)]="porHoras"
                [disabled]="t.usos > 0"
                aria-label="Por horas"
                (keydown)="teclaCampo($event, t.id)"
                (click)="$event.stopPropagation()"
              />
            } @else {
              {{ t.porHorasTexto }}
            }
          </ng-template>
          <ng-template #filterTemplate>
            <erp-filtro-columna
              campo="porHorasTexto"
              tipo="lista"
              [filtros]="filtros"
              [opciones]="opcionesSiNo"
            />
          </ng-template>
        </e-column>
        <e-column field="posicion" headerText="Orden" width="100" textAlign="Right" type="number">
          <ng-template #template let-t>
            @if (editando() === t.id) {
              <input
                class="campo corto"
                type="number"
                [(ngModel)]="posicion"
                aria-label="Orden"
                (keydown)="teclaCampo($event, t.id)"
                (click)="$event.stopPropagation()"
              />
            } @else {
              {{ t.posicion }}
            }
          </ng-template>
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="posicion" tipo="numero" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="usos" headerText="Usos" width="90" textAlign="Right" type="number">
          <ng-template #template let-t>{{ t.id === 0 ? '' : t.usos }}</ng-template>
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="usos" tipo="numero" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="estadoTexto" headerText="Estado" width="110">
          <ng-template #template let-t>{{
            t.id === 0 || editando() === t.id ? '' : t.estadoTexto
          }}</ng-template>
          <ng-template #filterTemplate>
            <erp-filtro-columna
              campo="estadoTexto"
              tipo="lista"
              [filtros]="filtros"
              [opciones]="opcionesEstado"
            />
          </ng-template>
        </e-column>
        <e-column
          headerText=""
          width="150"
          textAlign="Center"
          [allowFiltering]="false"
          [allowSorting]="false"
          [allowReordering]="false"
          [showInColumnChooser]="false"
        >
          <ng-template #template let-t>
            <span class="acciones">
              @if (editando() === t.id) {
                <button
                  mat-icon-button
                  [matTooltip]="t.id === 0 ? 'Crear' : 'Guardar'"
                  [attr.aria-label]="t.id === 0 ? 'Crear' : 'Guardar'"
                  (click)="guardar(t.id === 0 ? null : t.id)"
                >
                  <mat-icon>check</mat-icon>
                </button>
                <button
                  mat-icon-button
                  matTooltip="Cancelar"
                  aria-label="Cancelar"
                  (click)="editando.set(null)"
                >
                  <mat-icon>close</mat-icon>
                </button>
              } @else {
                @if (permisos().editar) {
                  <button
                    mat-icon-button
                    matTooltip="Editar"
                    [attr.aria-label]="'Editar ' + t.nombre"
                    (click)="editar(t)"
                  >
                    <mat-icon>edit</mat-icon>
                  </button>
                }
                @if (permisos().estado) {
                  <button
                    mat-icon-button
                    [matTooltip]="t.activo ? 'Desactivar' : 'Activar'"
                    [attr.aria-label]="(t.activo ? 'Desactivar ' : 'Activar ') + t.nombre"
                    (click)="estado(t)"
                  >
                    <mat-icon>{{ t.activo ? 'toggle_on' : 'toggle_off' }}</mat-icon>
                  </button>
                }
                @if (permisos().eliminar && t.usos === 0) {
                  <button
                    mat-icon-button
                    matTooltip="Eliminar"
                    [attr.aria-label]="'Eliminar ' + t.nombre"
                    (click)="eliminar(t)"
                  >
                    <mat-icon>delete</mat-icon>
                  </button>
                }
              }
            </span>
          </ng-template>
        </e-column>
      </e-columns>
    </ejs-grid>
  `,
  styles: `
    :host {
      display: block;
      padding: 0.75rem;
      margin: 0.5rem 0;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .cabeza {
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    h3 {
      margin: 0;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .acciones {
      display: inline-flex;
      white-space: nowrap;
    }
    ejs-grid ::ng-deep .e-row.inactivo td {
      color: var(--mat-sys-on-surface-variant);
    }
    .campo {
      width: 100%;
      padding: 0.25rem 0.4rem;
      border: 1px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface);
      color: inherit;
      font: inherit;
    }
    .campo.corto {
      width: 5rem;
      text-align: right;
    }
  `,
})
export class TiposCosto implements OnInit {
  private readonly api = inject(FacturasApi);
  private readonly dialogo = inject(MatDialog);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** Se cerró; `cambio` indica si hay que recargar los catálogos. */
  readonly cerrar = output<void>();
  readonly cambiaron = output<void>();
  protected readonly tipos = signal<TipoCosto[]>([]);
  protected readonly permisos = signal<PermisosTiposCosto>({
    crear: false,
    editar: false,
    estado: false,
    eliminar: false,
  });
  protected readonly error = signal<string | null>(null);
  /** id del tipo en edición; 0 = nuevo. */
  protected readonly editando = signal<number | null>(null);
  protected nombre = '';
  protected porHoras = false;
  protected posicion = 0;
  protected readonly filtros = new FiltrosGrilla();
  protected readonly opcionesSiNo = SI_NO;
  protected readonly opcionesEstado = ESTADOS;
  private readonly tiposFiltrados = computed<FilaTipo[]>(() =>
    this.tipos()
      .map(aFila)
      .filter((t) => this.filtros.cumple(t as unknown as Record<string, unknown>)),
  );
  /** Solo cambia al empezar o terminar de crear: editar otra fila no vuelve a pintar la grilla. */
  private readonly creando = computed(() => this.editando() === 0);
  /** Tipos filtrados y, si se está creando uno, la fila del nuevo (id 0) al final. */
  protected readonly filas = computed<FilaTipo[]>(() => {
    const filas = this.tiposFiltrados();
    if (!this.creando()) return filas;
    const nuevo: TipoCosto = {
      id: 0,
      codigo: '',
      nombre: '',
      porHoras: false,
      posicion: 0,
      activo: true,
      usos: 0,
    };
    return [...filas, aFila(nuevo)];
  });
  /** Tras pintar la grilla, el foco va al nombre de la fila en edición. */
  private enfocar = false;

  constructor() {
    inject(Syncfusion).preparar();
  }

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  protected async cargar(): Promise<void> {
    try {
      const r = await this.api.tiposCosto();
      this.tipos.set(r.tipos);
      this.permisos.set(r.permisos);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected nuevo(): void {
    this.nombre = '';
    this.porHoras = false;
    this.posicion = (this.tipos().at(-1)?.posicion ?? 0) + 10;
    this.enfocar = true;
    this.editando.set(0);
  }

  protected editar(t: TipoCosto): void {
    this.nombre = t.nombre;
    this.porHoras = t.porHoras;
    this.posicion = t.posicion;
    this.editando.set(t.id);
    setTimeout(() => this.enfocarNombre());
  }

  /** Inactivos en gris. */
  protected marcarFila(e: RowDataBoundEventArgs): void {
    const t = e.data as FilaTipo | undefined;
    e.row?.classList.toggle('inactivo', !!t && t.id !== 0 && !t.activo);
  }

  protected alPintar(): void {
    if (!this.enfocar) return;
    this.enfocar = false;
    setTimeout(() => this.enfocarNombre());
  }

  private enfocarNombre(): void {
    const campo = this.host.nativeElement.querySelector<HTMLInputElement>('input.campo.nombre');
    campo?.focus();
    campo?.select();
  }

  /**
   * Teclas en los campos de la fila en edición: Enter guarda. Ninguna llega a la grilla de
   * Syncfusion (que usa las flechas y Enter para moverse por sus celdas y se llevaría el foco).
   */
  protected teclaCampo(e: KeyboardEvent, id: number): void {
    e.stopPropagation();
    if (e.key !== 'Enter' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if ((e.target as HTMLElement).closest('mat-checkbox')) return;
    e.preventDefault();
    void this.guardar(id === 0 ? null : id);
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(formato, this.tiposFiltrados(), 'tipos-costo');
  }

  private async hacer(accion: () => Promise<unknown>): Promise<void> {
    this.error.set(null);
    try {
      await accion();
      this.editando.set(null);
      await this.cargar();
      this.cambiaron.emit();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected guardar(id: number | null): Promise<void> {
    return this.hacer(() =>
      this.api.guardarTipoCosto(id, {
        nombre: this.nombre,
        porHoras: this.porHoras,
        posicion: Number(this.posicion) || 0,
      }),
    );
  }

  protected estado(t: TipoCosto): Promise<void> {
    return this.hacer(() => this.api.estadoTipoCosto(t.id, !t.activo));
  }

  protected async eliminar(t: TipoCosto): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar tipo de costo',
      mensaje: `¿Eliminar el tipo "${t.nombre}"?`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (si) await this.hacer(() => this.api.eliminarTipoCosto(t.id));
  }
}
