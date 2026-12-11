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
import { avisoCargosSinGrupo, textoCargo } from './dotacion';
import { type CatalogosDotacion, type ElementoDotacion, type GrupoDotacion, type GruposDotacion, NominaDotacionApi } from './dotacion-api';

interface Formulario {
  rowid: number | null;
  label: string;
  forma: string;
  note: string;
  cargos: string[];
  elementos: { fk_elemento: number | null; cantidad: number }[];
}

/**
 * Grupos de dotación por cargo: qué elementos y cuántos recibe cada grupo, con qué forma de
 * entrega (o la predeterminada) y qué cargos lo reciben (el cargo del empleado, normalizado; un
 * cargo va en un solo grupo). Se pueden copiar (sin los cargos). Solo administradores. Avisa de los
 * cargos con empleados que no tienen grupo.
 *
 * Atajos: N nuevo grupo; en el panel, O nombre y G guardar.
 */
@Component({
  selector: 'erp-dotacion-grupos',
  imports: [
    Atajo,
    BarraGrilla,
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
    @if (avisoCargos(); as a) {
      <p class="alerta" role="status"><mat-icon>warning</mat-icon> {{ a }}</p>
    }
    <div class="cabecera">
      <span class="pista"
        >Cada cargo pertenece a un solo grupo; el grupo define qué se entrega.</span
      >
      <button mat-flat-button type="button" erpAtajo="N" [disabled]="ocupado()" (click)="nuevo()">
        <mat-icon>add</mat-icon> Nuevo grupo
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
        erpVistaGrilla="nomina-dotacion-grupos"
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
          <e-column field="label" headerText="Nombre" width="200">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="label" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="forma_label" headerText="Forma de entrega" width="150">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="forma_label" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="elementosTexto"
            headerText="Elementos"
            width="300"
            clipMode="EllipsisWithTooltip"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="elementosTexto" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="cargosTexto"
            headerText="Cargos"
            width="300"
            clipMode="EllipsisWithTooltip"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="cargosTexto" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="empleados"
            headerText="Empleados"
            width="110"
            type="number"
            textAlign="Right"
            [allowFiltering]="false"
          />
          <e-column
            headerText="Acciones"
            width="150"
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
                matTooltip="Copiar"
                [attr.aria-label]="'Copiar ' + f.label"
                [disabled]="ocupado()"
                (click)="$event.stopPropagation(); pedirCopia(f)"
              >
                <mat-icon>content_copy</mat-icon>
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
        [titulo]="f.rowid ? 'Cambiar grupo' : 'Nuevo grupo'"
        subtitulo="Grupo de dotación"
        (cerrar)="formulario.set(null)"
      >
        <div class="formulario">
          <div class="fila">
            <mat-form-field>
              <mat-label>Nombre</mat-label>
              <input
                matInput
                erpAtajo="O"
                name="label"
                maxlength="100"
                placeholder="Ej.: Operativos de bodega"
                [(ngModel)]="f.label"
              />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Forma de entrega</mat-label>
              <mat-select name="forma" [(ngModel)]="f.forma">
                <mat-option value="">Predeterminada</mat-option>
                @for (o of catalogos().formas; track o.id) {
                  <mat-option [value]="o.id">{{ o.label }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          </div>
          <mat-form-field>
            <mat-label>Nota</mat-label>
            <textarea
              matInput
              name="note"
              rows="2"
              maxlength="255"
              placeholder="Observaciones del grupo (opcional)"
              [(ngModel)]="f.note"
            ></textarea>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Cargos del grupo</mat-label>
            <mat-select name="cargos" multiple [(ngModel)]="f.cargos">
              @for (c of opcionesCargos(); track c.cargo) {
                <mat-option [value]="c.cargo">{{ texto(c, f.rowid) }}</mat-option>
              }
            </mat-select>
            <mat-hint>Un cargo solo puede estar en un grupo.</mat-hint>
          </mat-form-field>
          <h3>Elementos que se entregan</h3>
          @for (x of f.elementos; track $index) {
            <div class="fila elemento">
              <mat-form-field class="ancho">
                <mat-label>Elemento</mat-label>
                <mat-select [name]="'elemento-' + $index" [(ngModel)]="x.fk_elemento">
                  @for (e of elementos(); track e.rowid) {
                    <mat-option [value]="e.rowid">{{ e.label }}</mat-option>
                  }
                </mat-select>
              </mat-form-field>
              <mat-form-field class="cantidad">
                <mat-label>Cantidad</mat-label>
                <input
                  matInput
                  type="number"
                  min="1"
                  max="99"
                  [name]="'cantidad-' + $index"
                  [(ngModel)]="x.cantidad"
                />
              </mat-form-field>
              <button
                mat-icon-button
                type="button"
                matTooltip="Quitar"
                aria-label="Quitar elemento"
                (click)="f.elementos.splice($index, 1)"
              >
                <mat-icon>delete</mat-icon>
              </button>
            </div>
          }
          <div>
            <button
              mat-stroked-button
              type="button"
              (click)="f.elementos.push({ fk_elemento: null, cantidad: 1 })"
            >
              <mat-icon>add</mat-icon> Agregar elemento
            </button>
          </div>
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

    @if (copia(); as c) {
      <erp-panel-lateral
        titulo="Copiar grupo"
        [subtitulo]="c.grupo.label"
        (cerrar)="copia.set(null)"
      >
        <div class="formulario">
          <p class="pista">
            Se copian la forma de entrega, la nota y los elementos. Los cargos no se copian porque
            un cargo solo puede estar en un grupo.
          </p>
          <mat-form-field>
            <mat-label>Nombre del grupo nuevo</mat-label>
            <input matInput erpAtajo="O" name="copia" maxlength="100" [(ngModel)]="c.label" />
          </mat-form-field>
          @if (errorPanel(); as e) {
            <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
          }
          <div class="acciones">
            <button
              mat-flat-button
              type="button"
              erpAtajo="G"
              [disabled]="ocupado() || !c.label.trim()"
              (click)="copiar(c.grupo, c.label)"
            >
              <mat-icon>content_copy</mat-icon> Copiar
            </button>
          </div>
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
    .alerta {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      padding: 0.5rem 0.75rem;
      color: #9a5b00;
      background: color-mix(in srgb, #9a5b00 10%, transparent);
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
    .fila mat-form-field {
      flex: 1;
    }
    .fila .cantidad {
      flex: 0 0 7rem;
    }
    .acciones {
      display: flex;
      justify-content: flex-end;
    }
  `,
})
export class DotacionGrupos implements OnInit {
  private readonly api = inject(NominaDotacionApi);
  private readonly snack = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  readonly catalogos = input.required<CatalogosDotacion>();

  protected readonly datos = signal<GruposDotacion>({ grupos: [], cargos: [] });
  protected readonly elementos = signal<ElementoDotacion[]>([]);
  protected readonly formulario = signal<Formulario | null>(null);
  protected readonly copia = signal<{ grupo: GrupoDotacion; label: string } | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly filtros = new FiltrosGrilla();
  protected readonly sinVentana = (): string | null => null;
  protected readonly texto = textoCargo;

  protected readonly filas = computed(() =>
    this.datos().grupos.map((g) => ({
      ...g,
      elementosTexto: g.elementos.map((e) => `${e.cantidad} × ${e.label}`).join(', '),
      cargosTexto: g.cargos.join(', '),
    })),
  );
  protected readonly filtradas = computed(() =>
    this.filas().filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly avisoCargos = computed(() => avisoCargosSinGrupo(this.datos().cargos));
  /** Cargos que se pueden elegir (el vacío no: el servidor lo descarta). */
  protected readonly opcionesCargos = computed(() =>
    this.datos().cargos.filter((c) => c.cargo !== ''),
  );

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
      const [grupos, elementos] = await Promise.all([
        this.api.gruposDotacion(),
        this.api.elementosDotacion(),
      ]);
      this.datos.set(grupos);
      this.elementos.set(elementos);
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
      forma: '',
      note: '',
      cargos: [],
      elementos: [{ fk_elemento: null, cantidad: 1 }],
    });
  }

  protected editar(g: GrupoDotacion): void {
    this.errorPanel.set(null);
    this.formulario.set({
      rowid: g.rowid,
      label: g.label,
      forma: g.forma_entrega ?? '',
      note: g.note ?? '',
      cargos: [...g.cargos],
      elementos: g.elementos.length
        ? g.elementos.map((e) => ({ fk_elemento: e.fk_elemento, cantidad: e.cantidad }))
        : [{ fk_elemento: null, cantidad: 1 }],
    });
  }

  protected alClicFila(e: { rowData?: unknown }): void {
    const g = e.rowData as GrupoDotacion | undefined;
    if (g && !this.ocupado()) this.editar(g);
  }

  protected async guardar(f: Formulario): Promise<void> {
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      const r = await this.api.guardarGrupoDotacion({
        ...(f.rowid ? { rowid: f.rowid } : {}),
        label: f.label.trim(),
        forma_entrega: f.forma,
        note: f.note,
        cargos: f.cargos,
        elementos: f.elementos
          .filter((x) => x.fk_elemento)
          .map((x) => ({ fk_elemento: x.fk_elemento, cantidad: x.cantidad || 1 })),
      });
      await this.aplicar(r);
      this.formulario.set(null);
      this.snack.open('Grupo guardado', 'Cerrar', { duration: 4000 });
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected pedirCopia(g: GrupoDotacion): void {
    this.errorPanel.set(null);
    this.copia.set({ grupo: g, label: `Copia de ${g.label}` });
  }

  protected async copiar(g: GrupoDotacion, label: string): Promise<void> {
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      await this.aplicar(await this.api.copiarGrupoDotacion(g.rowid, label.trim()));
      this.copia.set(null);
      this.snack.open('Grupo copiado', 'Cerrar', { duration: 4000 });
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async eliminar(g: GrupoDotacion): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar grupo',
      mensaje: `¿Eliminar "${g.label}"? Sus cargos quedarán sin grupo.`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await this.aplicar(await this.api.eliminarGrupoDotacion(g.rowid));
      this.snack.open('Grupo eliminado', 'Cerrar', { duration: 4000 });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  /** Nuevos grupos y cargos; los elementos se releen (cambia "En grupos"). */
  private async aplicar(r: GruposDotacion): Promise<void> {
    this.datos.set({ grupos: r.grupos, cargos: r.cargos });
    try {
      this.elementos.set(await this.api.elementosDotacion());
    } catch {
      // La lista de elementos sigue sirviendo; se relee al volver a la pestaña.
    }
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filtradas().map((f) => ({
        label: f.label,
        forma_label: f.forma_label,
        elementosTexto: f.elementosTexto,
        cargosTexto: f.cargosTexto,
        empleados: f.empleados,
      })),
      'nomina-dotacion-grupos',
    );
  }
}
