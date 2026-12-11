import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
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
import { InputMoneda } from '../../../nucleo/moneda/input-moneda';
import { PanelLateral } from '../../../nucleo/panel-lateral';
import { mensajeDeError } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import { CampoBuscar, type OpcionBusqueda } from '../comun/campo-buscar';
import { pesos } from './dotacion';
import { type CatalogosDotacion, type EmisorDotacion, NominaDotacionApi } from './dotacion-api';

interface Formulario {
  rowid: number | null;
  label: string;
  fk_soc: number | null;
  tercero: string;
  tipo: string;
  formato_carga: string;
  meses_inactividad: number | null;
  saldo_minimo: string;
  costo_reposicion: string;
  sin_efectivo: boolean;
}

/**
 * Emisores de vales y tarjetas de dotación (Pluxee, Edenred…), cada uno ligado a su tercero.
 * Solo administradores (lo exige el servidor). Al eliminar uno que era el predeterminado, el
 * servidor lo quita de la configuración general.
 *
 * Atajos: N nuevo emisor; en el panel, O nombre y G guardar.
 */
@Component({
  selector: 'erp-dotacion-emisores',
  imports: [
    Atajo,
    BarraGrilla,
    CampoBuscar,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    InputMoneda,
    MatButtonModule,
    MatCheckboxModule,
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
      <span class="pista">Empresas que entregan las tarjetas o los vales de dotación.</span>
      <button mat-flat-button type="button" erpAtajo="N" [disabled]="ocupado()" (click)="nuevo()">
        <mat-icon>add</mat-icon> Nuevo emisor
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
        erpVistaGrilla="nomina-dotacion-emisores"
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
          <e-column field="label" headerText="Nombre" width="180">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="label" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="terceroTexto" headerText="Tercero" width="240">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="terceroTexto" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="tipo_label" headerText="Tipo" width="160">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="tipo_label" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="formato_label" headerText="Formato de carga" width="230">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="formato_label" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="meses_inactividad"
            headerText="Meses sin movimiento"
            width="150"
            type="number"
            textAlign="Right"
            [allowFiltering]="false"
          />
          <e-column
            field="saldoTexto"
            headerText="Saldo mínimo"
            width="130"
            textAlign="Right"
            [allowFiltering]="false"
          />
          <e-column
            field="costoTexto"
            headerText="Costo de reposición"
            width="150"
            textAlign="Right"
            [allowFiltering]="false"
          />
          <e-column field="sinEfectivoTexto" headerText="Sin efectivo" width="110">
            <ng-template #template let-f>
              <span
                class="estado"
                [class.activo]="f.sin_efectivo"
                [class.peligro]="!f.sin_efectivo"
                >{{ f.sinEfectivoTexto }}</span
              >
            </ng-template>
          </e-column>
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
        [titulo]="f.rowid ? 'Cambiar emisor' : 'Nuevo emisor'"
        subtitulo="Emisor de dotación"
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
              placeholder="Nombre de la tarjeta o vale"
              [(ngModel)]="f.label"
            />
          </mat-form-field>
          <erp-campo-buscar
            etiqueta="Tercero"
            ayuda="Escriba el nombre o el NIT."
            [buscar]="buscarTerceros"
            [(texto)]="f.tercero"
            (elegir)="f.fk_soc = $event ? +$event.valor : null"
          />
          <div class="fila">
            <mat-form-field>
              <mat-label>Tipo</mat-label>
              <mat-select name="tipo" [(ngModel)]="f.tipo">
                @for (o of catalogos().tipos_emisor; track o.id) {
                  <mat-option [value]="o.id">{{ o.label }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Formato de carga</mat-label>
              <mat-select name="formato" [(ngModel)]="f.formato_carga">
                @for (o of catalogos().formatos_carga; track o.id) {
                  <mat-option [value]="o.id">{{ o.label }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          </div>
          <div class="fila">
            <mat-form-field>
              <mat-label>Meses sin movimiento</mat-label>
              <input
                matInput
                type="number"
                name="meses"
                min="1"
                max="60"
                placeholder="Sin control"
                [(ngModel)]="f.meses_inactividad"
              />
              <mat-hint>Opcional (1 a 60).</mat-hint>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Saldo mínimo ($)</mat-label>
              <input matInput erpMoneda name="saldo" [(ngModel)]="f.saldo_minimo" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Costo de reposición ($)</mat-label>
              <input matInput erpMoneda name="costo" [(ngModel)]="f.costo_reposicion" />
            </mat-form-field>
          </div>
          <mat-checkbox name="sin_efectivo" [(ngModel)]="f.sin_efectivo"
            >Confirmo que la tarjeta o vale no permite retirar efectivo</mat-checkbox
          >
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
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .formulario {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      padding: 0.5rem 0;
    }
    .fila {
      display: flex;
      gap: 1rem;
    }
    .fila mat-form-field {
      flex: 1;
    }
    .acciones {
      display: flex;
      justify-content: flex-end;
    }
  `,
})
export class DotacionEmisores implements OnInit {
  private readonly api = inject(NominaDotacionApi);
  private readonly snack = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  readonly catalogos = input.required<CatalogosDotacion>();
  /** La lista cambió (la configuración general la usa para el emisor predeterminado). */
  readonly cambio = output<EmisorDotacion[]>();

  protected readonly emisores = signal<EmisorDotacion[]>([]);
  protected readonly formulario = signal<Formulario | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly filtros = new FiltrosGrilla();
  protected readonly sinVentana = (): string | null => null;

  protected readonly filas = computed(() =>
    this.emisores().map((e) => ({
      ...e,
      terceroTexto: (e.tercero ?? '') + (e.nit ? ` — ${e.nit}` : ''),
      saldoTexto: pesos(e.saldo_minimo),
      costoTexto: pesos(e.costo_reposicion),
      sinEfectivoTexto: e.sin_efectivo ? 'Sí' : 'No',
    })),
  );
  protected readonly filtradas = computed(() =>
    this.filas().filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );

  protected readonly buscarTerceros = async (q: string): Promise<OpcionBusqueda[]> =>
    (await this.api.tercerosDotacion(q)).map((o) => ({ valor: String(o.id), texto: o.label }));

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
      this.poner(await this.api.emisoresDotacion());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  private poner(lista: EmisorDotacion[]): void {
    this.emisores.set(lista);
    this.cambio.emit(lista);
  }

  protected nuevo(): void {
    this.errorPanel.set(null);
    this.formulario.set({
      rowid: null,
      label: '',
      fk_soc: null,
      tercero: '',
      tipo: 'TARJETA',
      formato_carga: 'GENERICO',
      meses_inactividad: null,
      saldo_minimo: '0',
      costo_reposicion: '0',
      sin_efectivo: false,
    });
  }

  protected editar(e: EmisorDotacion): void {
    this.errorPanel.set(null);
    this.formulario.set({
      rowid: e.rowid,
      label: e.label,
      fk_soc: e.fk_soc,
      tercero: (e.tercero ?? '') + (e.nit ? ` — ${e.nit}` : ''),
      tipo: e.tipo,
      formato_carga: e.formato_carga,
      meses_inactividad: e.meses_inactividad,
      saldo_minimo: e.saldo_minimo,
      costo_reposicion: e.costo_reposicion,
      sin_efectivo: !!e.sin_efectivo,
    });
  }

  protected alClicFila(e: { rowData?: unknown }): void {
    const x = e.rowData as EmisorDotacion | undefined;
    if (x && !this.ocupado()) this.editar(x);
  }

  protected async guardar(f: Formulario): Promise<void> {
    if (
      !f.sin_efectivo &&
      !(await confirmar(this.dialogo, {
        titulo: 'Revise antes de guardar',
        mensaje:
          'Una tarjeta que permite retirar efectivo equivale a pagar la dotación en dinero, que la ley prohíbe. ¿Guardar de todas formas?',
        aceptar: 'Guardar de todas formas',
        cancelar: 'Volver',
        icono: 'warning',
      }))
    ) {
      return;
    }
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      const r = await this.api.guardarEmisorDotacion({
        ...(f.rowid ? { rowid: f.rowid } : {}),
        label: f.label.trim(),
        fk_soc: f.fk_soc ?? 0,
        tipo: f.tipo,
        formato_carga: f.formato_carga,
        meses_inactividad: f.meses_inactividad === null ? '' : f.meses_inactividad,
        saldo_minimo: f.saldo_minimo || '0',
        costo_reposicion: f.costo_reposicion || '0',
        sin_efectivo: f.sin_efectivo ? 1 : 0,
      });
      this.poner(r.emisores);
      this.formulario.set(null);
      this.snack.open('Emisor guardado', 'Cerrar', { duration: 4000 });
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async eliminar(e: EmisorDotacion): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar emisor',
      mensaje: `¿Eliminar el emisor "${e.label}"?`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.poner((await this.api.eliminarEmisorDotacion(e.rowid)).emisores);
      this.snack.open('Emisor eliminado', 'Cerrar', { duration: 4000 });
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
        terceroTexto: f.terceroTexto,
        tipo_label: f.tipo_label,
        formato_label: f.formato_label,
        meses_inactividad: f.meses_inactividad,
        saldoTexto: f.saldoTexto,
        costoTexto: f.costoTexto,
        sinEfectivoTexto: f.sinEfectivoTexto,
      })),
      'nomina-dotacion-emisores',
    );
  }
}
