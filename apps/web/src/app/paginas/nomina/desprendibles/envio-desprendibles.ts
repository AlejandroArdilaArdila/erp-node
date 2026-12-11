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
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { type DatosCorreoNomina, type EmpleadoCorreoNomina, NominaDesprendiblesApi } from './desprendibles-api';

interface Fila {
  rowid: number;
  nombre: string;
  cedula: string;
  email: string;
  estado: string;
  /** pendiente, enviado, error o sin correo válido. */
  clase: 'pendiente' | 'enviado' | 'error' | 'invalido';
  original: EmpleadoCorreoNomina;
}

/**
 * Enviar los desprendibles de una nómina liquidada por correo (desprendible_correo.js): sale la
 * cuenta de nómina del módulo de correo; plantilla (nomina_send), asunto, copia y mensaje con
 * variables; a todos los que tienen correo válido (uno por uno, con el resultado de cada envío) o a
 * un empleado. Cada correo queda en la cola (reintentos e historial) y en el historial de la
 * liquidación.
 *
 * Atajos: O remitente, A asunto, M mensaje, S enviar a todos.
 */
@Component({
  selector: 'erp-envio-desprendibles',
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
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="tarjeta">
      <div class="titulo">
        <h3>Enviar desprendibles por correo</h3>
        <button mat-icon-button type="button" matTooltip="Cerrar" (click)="cerrar.emit()">
          <mat-icon>close</mat-icon>
        </button>
      </div>
      @if (cargando()) {
        <mat-progress-bar mode="indeterminate" />
      }
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      @if (datos(); as d) {
        <div class="campos">
          <mat-form-field [class.con-nota]="!(d.remitentes ?? []).length">
            <mat-label>Sale desde</mat-label>
            <mat-select erpAtajo="O" [(ngModel)]="remitente" name="remitente">
              @for (r of d.remitentes ?? []; track r.id) {
                <mat-option [value]="r.id">{{ r.texto }}</mat-option>
              }
            </mat-select>
            @if (!(d.remitentes ?? []).length) {
              <mat-hint
                >Sin cuenta de correo para nómina: configúrela en Administración › Correo.</mat-hint
              >
            }
          </mat-form-field>
          <mat-form-field>
            <mat-label>Plantilla</mat-label>
            <mat-select
              [ngModel]="plantilla"
              (ngModelChange)="elegirPlantilla($event)"
              name="plantilla"
            >
              <mat-option [value]="0">Mensaje predeterminado</mat-option>
              @for (p of d.plantillas ?? []; track p.id) {
                <mat-option [value]="p.id">{{ p.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field class="ancho">
            <mat-label>Asunto</mat-label>
            <input matInput erpAtajo="A" name="asunto" [(ngModel)]="asunto" />
          </mat-form-field>
          <mat-form-field class="ancho">
            <mat-label>Copia (CC)</mat-label>
            <input matInput name="cc" [(ngModel)]="copia" placeholder="correo1@…, correo2@…" />
          </mat-form-field>
          <mat-form-field class="ancho">
            <mat-label>Mensaje (HTML)</mat-label>
            <textarea
              matInput
              erpAtajo="M"
              rows="6"
              name="mensaje"
              [(ngModel)]="mensaje"
            ></textarea>
            <mat-hint>Variables: {{ variables() }}</mat-hint>
          </mat-form-field>
        </div>
        <div class="acciones">
          <span class="ayuda">
            {{ validos() }} de {{ filas().length }} con correo válido · {{ enviados() }} en cola
          </span>
          <button
            mat-flat-button
            type="button"
            erpAtajo="S"
            [disabled]="enviando() || validos() === 0"
            (click)="enviarTodos()"
          >
            <mat-icon>send</mat-icon> Enviar a todos
          </button>
        </div>
        @if (enviando()) {
          <mat-progress-bar mode="determinate" [value]="progreso()" />
        }
        <ejs-grid
          erpVistaGrilla="nomina-correo-desprendibles"
          #vista="vistaGrilla"
          [dataSource]="filasFiltradas()"
          locale="es"
          height="320"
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
          [urlFila]="sinVentana"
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
            <e-column field="nombre" headerText="Empleado" width="190">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="email" headerText="Correo" width="200">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="email" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="estado" headerText="Estado" width="190">
              <ng-template #template let-f>
                <span class="estado" [class]="f.clase">{{ f.estado }}</span>
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="estado" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column headerText="" width="60" [allowFiltering]="false" [allowSorting]="false">
              <ng-template #template let-f>
                <button
                  mat-icon-button
                  type="button"
                  matTooltip="Enviar a este empleado"
                  [disabled]="enviando() || f.clase === 'invalido'"
                  (click)="enviarUno(f.original)"
                >
                  <mat-icon>forward_to_inbox</mat-icon>
                </button>
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      }
    </section>
  `,
  styles: `
    .con-nota {
      margin-bottom: 2rem;
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .titulo {
      display: flex;
      justify-content: space-between;
      align-items: center;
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
      margin: 0;
    }
    .campos {
      display: grid;
      grid-template-columns: repeat(2, minmax(12rem, 1fr));
      gap: 0 0.75rem;
    }
    .campos .ancho {
      grid-column: 1 / -1;
    }
    .acciones {
      display: flex;
      justify-content: flex-end;
      align-items: center;
      gap: 1rem;
      margin-top: 0.75rem;
    }
    .ayuda {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .estado {
      padding: 0.1rem 0.5rem;
      font-size: 0.8rem;
      background: var(--mat-sys-surface-variant);
    }
    .estado.enviado {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .estado.error,
    .estado.invalido {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
  `,
})
export class EnvioDesprendibles implements OnInit {
  private readonly api = inject(NominaDesprendiblesApi);

  readonly idNomina = input.required<number>();
  readonly cerrar = output<void>();

  protected readonly datos = signal<DatosCorreoNomina | null>(null);
  protected readonly cargando = signal(false);
  protected readonly enviando = signal(false);
  protected readonly progreso = signal(0);
  protected readonly error = signal<string | null>(null);
  /** Resultado del envío por fila. */
  private readonly resultados = signal(new Map<number, { ok: boolean; msg: string }>());
  protected readonly filtros = new FiltrosGrilla();
  protected readonly sinVentana = (): string | null => null;

  protected remitente = '';
  protected plantilla = 0;
  protected asunto = '';
  protected mensaje = '';
  protected copia = '';

  protected readonly variables = computed(() =>
    Object.keys(this.datos()?.variables ?? {}).join(' '),
  );
  protected readonly filas = computed<Fila[]>(() =>
    (this.datos()?.empleados ?? []).map((e) => {
      const r = this.resultados().get(e.rowid);
      const clase: Fila['clase'] = r
        ? r.ok
          ? 'enviado'
          : 'error'
        : e.emailValido
          ? 'pendiente'
          : 'invalido';
      return {
        rowid: e.rowid,
        nombre: e.nombre,
        cedula: e.cedula,
        email: e.email,
        estado: r ? r.msg : e.emailValido ? 'Pendiente' : e.motivo,
        clase,
        original: e,
      };
    }),
  );
  protected readonly filasFiltradas = computed(() =>
    this.filas().filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly validos = computed(
    () => this.filas().filter((f) => f.clase !== 'invalido').length,
  );
  protected readonly enviados = computed(
    () => this.filas().filter((f) => f.clase === 'enviado').length,
  );

  constructor() {
    inject(Syncfusion).preparar();
  }

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const d = await this.api.datosCorreo(this.idNomina());
      if (d.status !== 1) {
        this.error.set(d.msg ?? 'No se puede enviar.');
        return;
      }
      this.datos.set(d);
      this.remitente = d.remitente ?? '';
      this.plantilla = d.plantilla ?? 0;
      this.asunto = d.asunto ?? '';
      this.mensaje = d.mensaje ?? '';
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected elegirPlantilla(id: number): void {
    this.plantilla = id;
    const d = this.datos();
    const p = d?.plantillas?.find((x) => x.id === id);
    this.asunto = p ? p.asunto : (d?.asuntoDefecto ?? '');
    this.mensaje = p ? p.mensaje : (d?.mensajeDefecto ?? '');
  }

  private async enviar(e: EmpleadoCorreoNomina): Promise<void> {
    let r: { ok: boolean; msg: string };
    try {
      const x = await this.api.enviarDesprendible(this.idNomina(), {
        fk_user: e.fk_user,
        fromtype: this.remitente,
        subject: this.asunto,
        message: this.mensaje,
        sendtocc: this.copia,
      });
      r = {
        ok: x.status === 1,
        msg: x.status === 1 ? `En cola para ${x.email ?? e.email}` : x.msg,
      };
    } catch (err) {
      r = { ok: false, msg: mensajeDeError(err) };
    }
    this.resultados.update((m) => new Map(m).set(e.rowid, r));
  }

  protected async enviarUno(e: EmpleadoCorreoNomina): Promise<void> {
    this.enviando.set(true);
    try {
      await this.enviar(e);
    } finally {
      this.enviando.set(false);
    }
  }

  /** Uno por uno (como el envío masivo de Dolibarr), solo a los de correo válido. */
  protected async enviarTodos(): Promise<void> {
    const lista = this.filas()
      .filter((f) => f.clase !== 'invalido')
      .map((f) => f.original);
    this.enviando.set(true);
    this.progreso.set(0);
    try {
      for (let i = 0; i < lista.length; i++) {
        await this.enviar(lista[i]);
        this.progreso.set(Math.round(((i + 1) / lista.length) * 100));
      }
    } finally {
      this.enviando.set(false);
    }
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filasFiltradas().map(({ original: _o, clase: _c, ...f }) => f),
      'nomina-correo-desprendibles',
    );
  }
}
