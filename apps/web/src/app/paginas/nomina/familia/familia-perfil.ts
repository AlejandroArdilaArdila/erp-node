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
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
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
import { PanelLateral } from '../../../nucleo/panel-lateral';
import { mensajeDeError } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import { type FamiliaEmpleado, NominaFamiliaApi, type PersonaFamilia, type TipoFamilia } from './familia-api';

const TIPOS: { id: TipoFamilia; titulo: string; icono: string }[] = [
  { id: 'EMERGENCIA', titulo: 'Contactos de emergencia', icono: 'emergency' },
  { id: 'CARGO', titulo: 'Hijos y personas a cargo', icono: 'family_restroom' },
  { id: 'REFERENCIA', titulo: 'Referencias', icono: 'contact_phone' },
];

/** Lo que se escribe en el panel (rowid null: persona nueva). */
interface Formulario {
  rowid: number | null;
  tipo: TipoFamilia;
  nombre: string;
  parentesco: string;
  tipo_referencia: string;
  tipo_documento: string;
  documento: string;
  fecha_nacimiento: string;
  telefono: string;
  telefono2: string;
  direccion: string;
  ocupacion: string;
  principal: boolean;
  dependiente: boolean;
  observaciones: string;
}

const vacio = (tipo: TipoFamilia): Formulario => ({
  rowid: null,
  tipo,
  nombre: '',
  parentesco: '',
  tipo_referencia: '',
  tipo_documento: '',
  documento: '',
  fecha_nacimiento: '',
  telefono: '',
  telefono2: '',
  direccion: '',
  ocupacion: '',
  principal: false,
  dependiente: tipo === 'CARGO',
  observaciones: '',
});

/**
 * Familia del empleado (API de Yeison, web/nomina/familia): contactos de emergencia, hijos y
 * personas a cargo, y referencias. Las valida el servidor (nombre, parentesco, teléfono según el
 * tipo; fecha de nacimiento solo para personas a cargo). Si se elimina el contacto principal, el
 * servidor pasa a principal el siguiente. Permiso: nomina.liquidador.write (el de la pestaña).
 * Mientras Dolibarr no cree la tabla llx_nomina_empleado_familia, el servidor responde 503 con un
 * mensaje que se muestra tal cual.
 *
 * Atajos: E/H/R cambian de tipo, N nueva persona; en el panel, O nombre, A parentesco, F teléfono
 * y G guardar.
 */
@Component({
  selector: 'erp-familia-perfil',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatButtonToggleModule,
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
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (datos(); as d) {
      <div class="cabecera">
        <mat-button-toggle-group
          [value]="tipo()"
          (change)="cambiarTipo($event.value)"
          aria-label="Tipo de persona"
        >
          @for (t of tipos; track t.id) {
            <mat-button-toggle
              [value]="t.id"
              [erpAtajo]="t.id === 'EMERGENCIA' ? 'E' : t.id === 'CARGO' ? 'H' : 'R'"
            >
              <mat-icon>{{ t.icono }}</mat-icon> {{ t.titulo }} ({{ d.familia[t.id].length }})
            </mat-button-toggle>
          }
        </mat-button-toggle-group>
        <span class="espacio"></span>
        <button mat-flat-button type="button" erpAtajo="N" [disabled]="ocupado()" (click)="nueva()">
          <mat-icon>add</mat-icon> Agregar
        </button>
      </div>
      @if (tipo() === 'EMERGENCIA' && !d.familia.EMERGENCIA.length) {
        <p class="aviso">
          <mat-icon>warning</mat-icon> El empleado no tiene contacto de emergencia.
        </p>
      }

      <!-- Las columnas cambian con el tipo: la grilla se vuelve a crear -->
      @for (t of [tipo()]; track t) {
        <div class="contenedor-grilla">
          <ejs-grid
            [erpVistaGrilla]="'nomina-familia-' + t.toLowerCase()"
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
              <e-column field="nombre" headerText="Nombre" width="220">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="parentescoTexto" headerText="Parentesco / relación" width="180">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="parentescoTexto" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              @if (tipo() === 'EMERGENCIA') {
                <e-column
                  field="principalTexto"
                  headerText="Principal"
                  width="100"
                  [allowFiltering]="false"
                />
              }
              @if (tipo() === 'CARGO') {
                <e-column field="documentoTexto" headerText="Documento" width="160">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="documentoTexto" tipo="texto" [filtros]="filtros" />
                  </ng-template>
                </e-column>
                <e-column
                  field="fecha_nacimiento"
                  headerText="Nacimiento"
                  width="120"
                  [allowFiltering]="false"
                />
                <e-column
                  field="edad"
                  headerText="Edad"
                  width="80"
                  type="number"
                  textAlign="Right"
                  [allowFiltering]="false"
                />
                <e-column
                  field="dependienteTexto"
                  headerText="Dependiente"
                  width="110"
                  [allowFiltering]="false"
                />
              }
              @if (tipo() === 'REFERENCIA') {
                <e-column field="ocupacion" headerText="Ocupación" width="160">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="ocupacion" tipo="texto" [filtros]="filtros" />
                  </ng-template>
                </e-column>
              }
              <e-column field="telefonos" headerText="Teléfonos" width="200">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="telefonos" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="direccion" headerText="Dirección" width="200" [visible]="false" />
              <e-column field="observaciones" headerText="Observaciones" width="220" />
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
                    [attr.aria-label]="'Cambiar a ' + f.nombre"
                    (click)="$event.stopPropagation(); editar(f)"
                  >
                    <mat-icon>edit</mat-icon>
                  </button>
                  <button
                    mat-icon-button
                    type="button"
                    matTooltip="Eliminar"
                    [attr.aria-label]="'Eliminar a ' + f.nombre"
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
      }
    }

    @if (formulario(); as f) {
      <erp-panel-lateral
        [titulo]="f.rowid ? 'Cambiar persona' : 'Agregar persona'"
        [subtitulo]="tituloTipo(f.tipo)"
        (cerrar)="formulario.set(null)"
      >
        <div class="formulario">
          <mat-form-field>
            <mat-label>Nombre completo</mat-label>
            <input matInput erpAtajo="O" name="nombre" maxlength="150" [(ngModel)]="f.nombre" />
          </mat-form-field>
          @if (f.tipo === 'REFERENCIA') {
            <mat-form-field>
              <mat-label>Tipo de referencia</mat-label>
              <mat-select name="tipo_referencia" [(ngModel)]="f.tipo_referencia">
                @for (o of datos()?.tipos_referencia ?? []; track o.id) {
                  <mat-option [value]="o.id">{{ o.label }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          }
          <mat-form-field>
            <mat-label>{{
              f.tipo === 'REFERENCIA' && f.tipo_referencia !== 'FAMILIAR'
                ? 'Relación con el empleado'
                : 'Parentesco'
            }}</mat-label>
            <input
              matInput
              erpAtajo="A"
              name="parentesco"
              maxlength="40"
              [(ngModel)]="f.parentesco"
              [matAutocomplete]="sugerencias"
            />
            <mat-autocomplete #sugerencias="matAutocomplete">
              @for (p of parentescos(f.tipo); track p) {
                <mat-option [value]="p">{{ p }}</mat-option>
              }
            </mat-autocomplete>
            <mat-hint>Puede elegir de la lista o escribir otro.</mat-hint>
          </mat-form-field>
          @if (f.tipo !== 'REFERENCIA') {
            <div class="fila">
              <mat-form-field class="corto">
                <mat-label>Tipo de documento</mat-label>
                <mat-select name="tipo_documento" [(ngModel)]="f.tipo_documento">
                  <mat-option value="">Sin documento</mat-option>
                  @for (o of datos()?.tipos_documento ?? []; track o.id) {
                    <mat-option [value]="o.id">{{ o.label }}</mat-option>
                  }
                </mat-select>
              </mat-form-field>
              <mat-form-field>
                <mat-label>Número de documento</mat-label>
                <input matInput name="documento" maxlength="30" [(ngModel)]="f.documento" />
              </mat-form-field>
            </div>
          }
          @if (f.tipo === 'CARGO') {
            <mat-form-field>
              <mat-label>Fecha de nacimiento</mat-label>
              <input
                matInput
                type="date"
                name="fecha_nacimiento"
                [max]="hoy"
                [(ngModel)]="f.fecha_nacimiento"
              />
            </mat-form-field>
          }
          <div class="fila">
            <mat-form-field>
              <mat-label>Teléfono</mat-label>
              <input
                matInput
                erpAtajo="F"
                name="telefono"
                maxlength="30"
                inputmode="tel"
                [(ngModel)]="f.telefono"
              />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Otro teléfono</mat-label>
              <input
                matInput
                name="telefono2"
                maxlength="30"
                inputmode="tel"
                [(ngModel)]="f.telefono2"
              />
            </mat-form-field>
          </div>
          @if (f.tipo === 'REFERENCIA') {
            <mat-form-field>
              <mat-label>Ocupación</mat-label>
              <input matInput name="ocupacion" maxlength="100" [(ngModel)]="f.ocupacion" />
            </mat-form-field>
          }
          <mat-form-field>
            <mat-label>Dirección</mat-label>
            <input matInput name="direccion" maxlength="200" [(ngModel)]="f.direccion" />
          </mat-form-field>
          @if (f.tipo === 'EMERGENCIA') {
            <mat-checkbox name="principal" [(ngModel)]="f.principal"
              >Contacto principal (el que sale en los documentos)</mat-checkbox
            >
          }
          @if (f.tipo === 'CARGO') {
            <mat-checkbox name="dependiente" [(ngModel)]="f.dependiente"
              >Depende económicamente del empleado</mat-checkbox
            >
          }
          <mat-form-field>
            <mat-label>Observaciones</mat-label>
            <textarea
              matInput
              name="observaciones"
              rows="2"
              maxlength="255"
              [(ngModel)]="f.observaciones"
            ></textarea>
          </mat-form-field>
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
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: 100%;
      min-height: 28rem;
    }
    .cabecera {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1rem;
    }
    .espacio {
      flex: 1;
    }
    .aviso,
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
    }
    .aviso {
      color: var(--mat-sys-tertiary);
    }
    .error {
      color: var(--mat-sys-error);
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
export class FamiliaPerfil implements OnInit {
  private readonly api = inject(NominaFamiliaApi);
  private readonly snack = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  readonly idUsuario = input.required<number>();

  protected readonly tipos = TIPOS;
  protected readonly datos = signal<FamiliaEmpleado | null>(null);
  protected readonly tipo = signal<TipoFamilia>('EMERGENCIA');
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly formulario = signal<Formulario | null>(null);
  protected readonly sinVentana = (): string | null => null;
  protected readonly filtros = new FiltrosGrilla();
  protected readonly hoy = new Date().toLocaleDateString('sv-SE');

  /** Personas del tipo elegido con los textos que muestra la grilla. */
  protected readonly filas = computed(() =>
    (this.datos()?.familia[this.tipo()] ?? []).map((p) => ({
      ...p,
      parentescoTexto:
        p.tipo === 'REFERENCIA'
          ? [p.tipo_referencia_label, p.parentesco].filter((x) => x).join(' · ')
          : p.parentesco,
      principalTexto: p.principal ? 'Sí' : 'No',
      dependienteTexto: p.dependiente ? 'Sí' : 'No',
      documentoTexto: [p.tipo_documento, p.documento].filter((x) => x).join(' '),
      telefonos: [p.telefono, p.telefono2].filter((x) => x).join(' / '),
    })),
  );
  protected readonly filtradas = computed(() =>
    this.filas().filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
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
      this.datos.set(await this.api.familiaEmpleado(this.idUsuario()));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected tituloTipo(t: TipoFamilia): string {
    return TIPOS.find((x) => x.id === t)?.titulo ?? t;
  }

  protected parentescos(t: TipoFamilia): string[] {
    return this.datos()?.parentescos[t] ?? [];
  }

  protected cambiarTipo(t: TipoFamilia): void {
    this.filtros.limpiar();
    this.tipo.set(t);
  }

  protected nueva(): void {
    const f = vacio(this.tipo());
    // El primer contacto de emergencia queda como principal
    if (f.tipo === 'EMERGENCIA' && !this.datos()?.familia.EMERGENCIA.length) f.principal = true;
    this.errorPanel.set(null);
    this.formulario.set(f);
  }

  protected editar(p: PersonaFamilia): void {
    this.errorPanel.set(null);
    this.formulario.set({
      rowid: p.rowid,
      tipo: p.tipo,
      nombre: p.nombre,
      parentesco: p.parentesco,
      tipo_referencia: p.tipo_referencia,
      tipo_documento: p.tipo_documento,
      documento: p.documento,
      fecha_nacimiento: p.fecha_nacimiento.slice(0, 10),
      telefono: p.telefono,
      telefono2: p.telefono2,
      direccion: p.direccion,
      ocupacion: p.ocupacion,
      principal: !!p.principal,
      dependiente: !!p.dependiente,
      observaciones: p.observaciones,
    });
  }

  protected alClicFila(e: { rowData?: unknown }): void {
    const p = e.rowData as PersonaFamilia | undefined;
    if (p && !this.ocupado()) this.editar(p);
  }

  protected async guardar(f: Formulario): Promise<void> {
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      const { rowid, principal, dependiente, ...resto } = f;
      const r = await this.api.guardarFamilia({
        ...resto,
        ...(rowid ? { rowid } : {}),
        fk_user: this.idUsuario(),
        principal: principal ? 1 : 0,
        dependiente: dependiente ? 1 : 0,
      });
      this.datos.update((d) => (d ? { ...d, familia: r.familia } : d));
      this.formulario.set(null);
      this.snack.open(rowid ? 'Persona actualizada' : 'Persona agregada', 'Cerrar', {
        duration: 4000,
      });
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async eliminar(p: PersonaFamilia): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar persona',
      mensaje:
        `¿Eliminar a ${p.nombre} de ${this.tituloTipo(p.tipo).toLowerCase()}?` +
        (p.tipo === 'EMERGENCIA' && p.principal
          ? ' Es el contacto principal: el siguiente pasará a ser el principal.'
          : ''),
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.eliminarFamilia(p.rowid);
      this.datos.update((d) => (d ? { ...d, familia: r.familia } : d));
      this.snack.open('Persona eliminada', 'Cerrar', { duration: 4000 });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filtradas().map((f) => ({
        nombre: f.nombre,
        parentescoTexto: f.parentescoTexto,
        principalTexto: f.principalTexto,
        documentoTexto: f.documentoTexto,
        fecha_nacimiento: f.fecha_nacimiento,
        edad: f.edad,
        dependienteTexto: f.dependienteTexto,
        ocupacion: f.ocupacion,
        telefonos: f.telefonos,
        direccion: f.direccion,
        observaciones: f.observaciones,
      })),
      `nomina-familia-${this.idUsuario()}-${this.tipo().toLowerCase()}`,
    );
  }
}
