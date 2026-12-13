import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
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
import { confirmar } from '../../../../nucleo/confirmacion';
import { mensajeDeError, SesionService } from '../../../../nucleo/sesion.service';
import {
  type CuerpoReporte,
  GeneradorApi,
  type ReporteListado,
  type TipoReporte,
} from '../generador-api';
import type { PayloadConsulta, ValorEntrada } from '../generador-modelo';

interface Edicion {
  titulo: string;
  observacion: string;
  recomendaciones: string[];
}

/**
 * Pestaña «Reporte IA» del generador (cd_reporte_* de Dolibarr): la IA lee el resultado y
 * escribe una observación crítica y recomendaciones según el tipo de análisis; se editan aquí,
 * se descargan en PDF (con las gráficas «Mostrar en informe») y quedan en el historial.
 */
@Component({
  selector: 'erp-reporte-ia',
  imports: [
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="barra">
      <mat-form-field subscriptSizing="dynamic" class="tipo">
        <mat-label>Tipo de análisis</mat-label>
        <mat-select [value]="tipoId()" (selectionChange)="tipoId.set($event.value)">
          <mat-option [value]="null">General (sin reglas)</mat-option>
          @for (t of tipos(); track t.id) {
            <mat-option [value]="t.id">
              <span class="punto" [style.background]="t.color"></span> {{ t.nombre }}
            </mat-option>
          }
        </mat-select>
      </mat-form-field>
      <button
        mat-icon-button
        type="button"
        matTooltip="Nuevo tipo de análisis"
        (click)="editarTipo(null)"
      >
        <mat-icon>add</mat-icon>
      </button>
      @if (tipo(); as t) {
        <button
          mat-icon-button
          type="button"
          [disabled]="!puedeEditar(t)"
          [matTooltip]="
            puedeEditar(t)
              ? 'Editar las reglas de este tipo'
              : 'Solo un administrador cambia los tipos por defecto'
          "
          (click)="editarTipo(t)"
        >
          <mat-icon>edit</mat-icon>
        </button>
        <button
          mat-icon-button
          type="button"
          [disabled]="t.porDefecto || !puedeEditar(t)"
          [matTooltip]="t.porDefecto ? 'Los tipos por defecto no se borran' : 'Borrar este tipo'"
          (click)="eliminarTipo(t)"
        >
          <mat-icon>delete</mat-icon>
        </button>
      }
      <button
        mat-flat-button
        type="button"
        [disabled]="ocupado() || !hayResultado()"
        [matTooltip]="hayResultado() ? '' : 'Ejecute la consulta (F10) para analizarla'"
        (click)="generar()"
      >
        <mat-icon>psychology</mat-icon> {{ edicion() ? 'Volver a generar' : 'Generar análisis' }}
      </button>
      @if (tipo()?.descripcion; as d) {
        <span class="tenue descripcion">{{ d }}</span>
      }
      <span class="espacio"></span>
      @if (edicion()) {
        <button mat-button type="button" [disabled]="ocupado()" (click)="guardar()">
          <mat-icon>bookmark_add</mat-icon> Guardar
        </button>
        <button mat-stroked-button type="button" [disabled]="ocupado()" (click)="descargarPdf()">
          <mat-icon>picture_as_pdf</mat-icon> Descargar PDF
        </button>
      }
    </div>
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="aviso"><mat-icon>error</mat-icon> {{ e }}</p>
    }

    @if (tipoEditado(); as te) {
      <div class="editor-tipo">
        <div class="fila">
          <mat-form-field subscriptSizing="dynamic" class="nombre">
            <mat-label>Nombre</mat-label>
            <input matInput maxlength="120" [(ngModel)]="te.nombre" />
          </mat-form-field>
          <mat-form-field subscriptSizing="dynamic" class="ancho">
            <mat-label>Descripción (opcional)</mat-label>
            <input matInput maxlength="1000" [(ngModel)]="te.descripcion" />
          </mat-form-field>
        </div>
        <textarea
          aria-label="Reglas para la IA"
          placeholder="Instrucciones para la IA: en qué fijarse, qué comparar, qué tono usar…"
          maxlength="8000"
          rows="5"
          [(ngModel)]="te.reglas"
        ></textarea>
        <div class="fila">
          <span class="espacio"></span>
          <button mat-button type="button" (click)="tipoEditado.set(null)">Cancelar</button>
          <button
            mat-flat-button
            type="button"
            [disabled]="!te.nombre.trim() || !te.reglas.trim()"
            (click)="guardarTipo()"
          >
            Guardar tipo
          </button>
        </div>
      </div>
    }

    @if (edicion(); as e) {
      @let r = reporte()!;
      <div class="meta tenue">
        <span
          ><mat-icon>table_rows</mat-icon> {{ r.filasAnalizadas }} de {{ r.filasTotal }} filas
          analizadas</span
        >
        @if (r.tipoNombre) {
          <span><mat-icon>sell</mat-icon> {{ r.tipoNombre }}</span>
        }
        <span><mat-icon>smart_toy</mat-icon> {{ r.modelo }}</span>
        <span>{{ r.tokensEntrada }}↓ {{ r.tokensSalida }}↑ tokens</span>
        <span>Todo es editable antes de descargar.</span>
      </div>
      <div class="reporte">
        <input
          class="titulo"
          aria-label="Título"
          [value]="e.titulo"
          (input)="cambiar({ titulo: $any($event.target).value })"
        />
        <label class="rotulo" for="observacion-ia">Observación</label>
        <textarea
          id="observacion-ia"
          rows="5"
          [value]="e.observacion"
          (input)="cambiar({ observacion: $any($event.target).value })"
        ></textarea>
        <span class="rotulo">Recomendaciones</span>
        <ol>
          @for (rec of e.recomendaciones; track $index; let i = $index) {
            <li>
              <textarea
                rows="1"
                [attr.aria-label]="'Recomendación ' + (i + 1)"
                [value]="rec"
                (input)="cambiarRecomendacion(i, $any($event.target).value)"
              ></textarea>
              <button
                mat-icon-button
                type="button"
                matTooltip="Quitar"
                (click)="quitarRecomendacion(i)"
              >
                <mat-icon>close</mat-icon>
              </button>
            </li>
          }
        </ol>
        <button mat-button type="button" class="agregar" (click)="agregarRecomendacion()">
          <mat-icon>add</mat-icon> Agregar recomendación
        </button>
      </div>
    } @else if (!ocupado()) {
      <p class="vacio">
        <mat-icon>psychology</mat-icon>
        @if (hayResultado()) {
          Elija el tipo de análisis y use «Generar análisis»: la IA lee el resultado de la consulta
          (hasta 1000 filas) y escribe una observación y recomendaciones.
        } @else {
          Ejecute la consulta (F10) y vuelva aquí para que la IA la analice.
        }
      </p>
    }

    @if (historial().length) {
      <div class="historial">
        <span class="tenue"><mat-icon>history</mat-icon> Guardados:</span>
        @for (h of historial(); track h.id) {
          <span
            class="guardado"
            [matTooltip]="(h.tipoNombre ? h.tipoNombre + ' · ' : '') + (h.autor || '')"
          >
            <button type="button" class="enlace" (click)="abrirGuardado(h)">
              <mat-icon>picture_as_pdf</mat-icon> {{ h.titulo }}
            </button>
            @if (h.propia || admin()) {
              <button
                type="button"
                class="quitar"
                [attr.aria-label]="'Borrar ' + h.titulo"
                (click)="eliminarGuardado(h)"
              >
                <mat-icon>close</mat-icon>
              </button>
            }
          </span>
        }
      </div>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex: 1 1 0;
      flex-direction: column;
      gap: 0.25rem;
      min-height: 0;
      overflow-y: auto;
    }
    .barra,
    .fila {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem 0.5rem;
      align-items: center;
    }
    .tipo {
      flex: 0 1 16rem;
    }
    .nombre {
      flex: 0 1 16rem;
    }
    .ancho {
      flex: 1 1 16rem;
    }
    .espacio {
      flex: 1 1 0;
    }
    .punto {
      display: inline-block;
      width: 0.6rem;
      height: 0.6rem;
      border-radius: 50%;
      margin-right: 0.25rem;
    }
    .descripcion {
      font-size: 0.85rem;
    }
    .tenue {
      color: var(--mat-sys-on-surface-variant);
    }
    .tenue mat-icon,
    .meta mat-icon,
    .vacio mat-icon,
    .historial mat-icon {
      width: 1rem;
      height: 1rem;
      font-size: 1rem;
      vertical-align: -0.15rem;
    }
    .aviso {
      display: flex;
      gap: 0.25rem;
      align-items: center;
      margin: 0;
      color: var(--mat-sys-error);
    }
    textarea {
      box-sizing: border-box;
      width: 100%;
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 0.25rem;
      background: var(--mat-sys-surface);
      color: var(--mat-sys-on-surface);
      padding: 0.375rem 0.5rem;
      font: inherit;
      resize: vertical;
    }
    .editor-tipo {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 0.5rem;
      padding: 0.5rem;
    }
    .meta {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem 1rem;
      font-size: 0.85rem;
    }
    .reporte {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
      border-left: 3px solid var(--mat-sys-primary);
      padding-left: 0.75rem;
    }
    .titulo {
      border: none;
      border-bottom: 1px dashed var(--mat-sys-outline-variant);
      background: transparent;
      color: var(--mat-sys-primary);
      padding: 0.125rem 0;
      font: inherit;
      font-size: 1.15rem;
      font-weight: 600;
    }
    .rotulo {
      color: var(--mat-sys-primary);
      font-size: 0.85rem;
      font-weight: 600;
    }
    ol {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
      margin: 0;
      padding-left: 1.5rem;
    }
    li > * {
      vertical-align: middle;
    }
    li textarea {
      width: calc(100% - 3rem);
    }
    .agregar {
      align-self: flex-start;
    }
    .vacio {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
    }
    .historial {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem;
      align-items: center;
      border-top: 1px solid var(--mat-sys-outline-variant);
      padding-top: 0.25rem;
      font-size: 0.85rem;
    }
    .guardado {
      display: inline-flex;
      align-items: center;
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 1rem;
      padding: 0 0.25rem 0 0.5rem;
    }
    .enlace,
    .quitar {
      border: none;
      background: transparent;
      color: var(--mat-sys-on-surface);
      font: inherit;
      cursor: pointer;
      padding: 0.125rem;
    }
  `,
})
export class ReporteIa {
  private readonly api = inject(GeneradorApi);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);
  private readonly sesion = inject(SesionService);

  readonly payload = input.required<PayloadConsulta>();
  readonly idConsulta = input<number | null>(null);
  readonly entradas = input<Record<number, ValorEntrada>>({});
  readonly titulo = input('');
  readonly hayResultado = input(false);
  /** Las imágenes de las gráficas «Mostrar en informe», para el PDF. */
  readonly graficas = input<() => Promise<Array<{ titulo: string; imagen: string }>>>(
    async () => [],
  );

  protected readonly admin = computed(() => !!this.sesion.usuario()?.admin);
  protected readonly tipos = signal<TipoReporte[]>([]);
  protected readonly tipoId = signal<number | null>(null);
  protected readonly tipo = computed(
    () => this.tipos().find((t) => t.id === this.tipoId()) ?? null,
  );
  protected readonly tipoEditado = signal<{
    id: number | null;
    nombre: string;
    descripcion: string;
    reglas: string;
  } | null>(null);
  protected readonly reporte = signal<Awaited<ReturnType<GeneradorApi['generarReporte']>> | null>(
    null,
  );
  protected readonly edicion = signal<Edicion | null>(null);
  protected readonly historial = signal<ReporteListado[]>([]);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    void this.cargarTipos();
    // El historial es el de la consulta abierta (o el propio, sin consulta guardada).
    effect(() => {
      const id = this.idConsulta();
      untracked(() => void this.cargarHistorial(id));
    });
  }

  protected puedeEditar(t: TipoReporte): boolean {
    return t.porDefecto ? this.admin() : t.propia || this.admin();
  }

  private async cargarTipos(): Promise<void> {
    try {
      const lista = await this.api.tiposReporte();
      this.tipos.set(lista);
      if (this.tipoId() === null && lista.length) this.tipoId.set(lista[0]!.id);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  private async cargarHistorial(id: number | null): Promise<void> {
    try {
      this.historial.set(await this.api.historialReportes(id));
    } catch {
      this.historial.set([]);
    }
  }

  protected editarTipo(t: TipoReporte | null): void {
    this.tipoEditado.set(
      t
        ? { id: t.id, nombre: t.nombre, descripcion: t.descripcion, reglas: t.reglas }
        : { id: null, nombre: '', descripcion: '', reglas: '' },
    );
  }

  protected async guardarTipo(): Promise<void> {
    const te = this.tipoEditado();
    if (!te) return;
    this.error.set(null);
    try {
      const r = await this.api.guardarTipoReporte(te.id, {
        nombre: te.nombre.trim(),
        descripcion: te.descripcion.trim(),
        reglas: te.reglas.trim(),
      });
      this.tipoEditado.set(null);
      await this.cargarTipos();
      this.tipoId.set(r.id);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected async eliminarTipo(t: TipoReporte): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Borrar tipo de análisis',
      mensaje: `¿Borrar «${t.nombre}»? Se borra para todos los usuarios.`,
      aceptar: 'Borrar',
    });
    if (!ok) return;
    try {
      await this.api.eliminarTipoReporte(t.id);
      this.tipoId.set(null);
      await this.cargarTipos();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected async generar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.generarReporte({
        payload: this.payload(),
        id: this.idConsulta(),
        entradas: this.entradas(),
        tipoId: this.tipoId(),
        titulo: this.titulo() || 'Consulta',
      });
      this.reporte.set(r);
      this.edicion.set({
        titulo: r.titulo,
        observacion: r.observacion,
        recomendaciones: [...r.recomendaciones],
      });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected cambiar(c: Partial<Edicion>): void {
    this.edicion.update((e) => (e ? { ...e, ...c } : e));
  }

  protected cambiarRecomendacion(i: number, valor: string): void {
    this.edicion.update((e) =>
      e ? { ...e, recomendaciones: e.recomendaciones.map((r, j) => (j === i ? valor : r)) } : e,
    );
  }

  protected quitarRecomendacion(i: number): void {
    this.edicion.update((e) =>
      e ? { ...e, recomendaciones: e.recomendaciones.filter((_, j) => j !== i) } : e,
    );
  }

  protected agregarRecomendacion(): void {
    this.edicion.update((e) => (e ? { ...e, recomendaciones: [...e.recomendaciones, ''] } : e));
  }

  private cuerpo(): CuerpoReporte | null {
    const r = this.reporte();
    const e = this.edicion();
    if (!r || !e) return null;
    return {
      idConsulta: this.idConsulta(),
      titulo: this.titulo() || r.titulo,
      tipoNombre: r.tipoNombre,
      modelo: r.modelo,
      analisis: [
        {
          titulo: e.titulo.trim() || r.titulo,
          observacion: e.observacion.trim(),
          recomendaciones: e.recomendaciones.map((x) => x.trim()).filter(Boolean),
        },
      ],
    };
  }

  protected async guardar(): Promise<void> {
    const c = this.cuerpo();
    if (!c) return;
    this.ocupado.set(true);
    try {
      await this.api.guardarReporte(c);
      this.aviso.open('Reporte guardado en el historial.', 'Cerrar', { duration: 3000 });
      await this.cargarHistorial(this.idConsulta());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async descargarPdf(): Promise<void> {
    const c = this.cuerpo();
    if (!c) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const blob = await this.api.pdfReporte({ ...c, graficas: await this.graficas()() });
      this.bajar(blob, `Reporte IA - ${c.titulo}`);
      await this.cargarHistorial(this.idConsulta());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async abrirGuardado(h: ReporteListado): Promise<void> {
    try {
      this.bajar(await this.api.pdfReporteGuardado(h.id), `Reporte IA - ${h.titulo}`);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected async eliminarGuardado(h: ReporteListado): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Borrar reporte',
      mensaje: `¿Borrar «${h.titulo}» del historial?`,
      aceptar: 'Borrar',
    });
    if (!ok) return;
    try {
      await this.api.eliminarReporte(h.id);
      this.historial.update((l) => l.filter((x) => x.id !== h.id));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  private bajar(blob: Blob, nombre: string): void {
    const enlace = document.createElement('a');
    enlace.href = URL.createObjectURL(blob);
    enlace.download = `${nombre.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'reporte'}.pdf`;
    enlace.click();
    setTimeout(() => URL.revokeObjectURL(enlace.href), 10_000);
  }
}
