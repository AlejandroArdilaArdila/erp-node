import {
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatChipsModule } from '@angular/material/chips';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { confirmar } from '../../../../nucleo/confirmacion';
import { mensajeDeError } from '../../../../nucleo/sesion.service';
import { type CuerpoCorreo, type CuerpoPdf, GeneradorApi } from '../generador-api';
import {
  columnasCorreo,
  type CorreoConsulta,
  correosDeColumna,
  MAX_DESTINATARIOS,
  separarCorreos,
} from './correo-modelo';

/**
 * Pestaña «Envío de correo» del generador (consulta_correo_enviar de Dolibarr): destinatarios
 * escritos o tomados de una columna del resultado, copia, asunto y cuerpo con variables $_xxx y,
 * si se marca, el PDF del «Formato PDF» adjunto. Lo escrito se guarda con la consulta.
 */
@Component({
  selector: 'erp-correo-informe',
  imports: [
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatChipsModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatMenuModule,
    MatProgressBarModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let c = correo();
    <div class="barra">
      <mat-form-field subscriptSizing="dynamic" class="para">
        <mat-label>Para ({{ c.principal.length }})</mat-label>
        <mat-chip-grid #chips aria-label="Destinatarios">
          @for (d of c.principal; track d) {
            <mat-chip-row (removed)="quitar(d)">
              {{ d }}
              <button matChipRemove type="button" [attr.aria-label]="'Quitar ' + d">
                <mat-icon>cancel</mat-icon>
              </button>
            </mat-chip-row>
          }
          <input
            placeholder="correo@empresa.com"
            [matChipInputFor]="chips"
            [matChipInputSeparatorKeyCodes]="separadores"
            (matChipInputTokenEnd)="agregar($event.value); $event.chipInput.clear()"
            (paste)="pegar($event)"
            (blur)="agregarDe($event)"
          />
        </mat-chip-grid>
      </mat-form-field>
      <button
        mat-stroked-button
        type="button"
        [matMenuTriggerFor]="menuColumnas"
        [disabled]="!columnas().length"
        [matTooltip]="
          columnas().length
            ? 'Agregar los correos de una columna del resultado (con los filtros de Resultados)'
            : 'El resultado no tiene columnas con correos (email, correo…)'
        "
      >
        <mat-icon>contact_mail</mat-icon> Del resultado
      </button>
      <mat-menu #menuColumnas="matMenu">
        @for (col of columnas(); track col.nombre) {
          <button mat-menu-item type="button" (click)="agregarColumna(col.nombre)">
            {{ col.nombre }} <span class="tenue">({{ col.cantidad }})</span>
          </button>
        }
      </mat-menu>
      @if (c.principal.length) {
        <button mat-icon-button type="button" matTooltip="Quitar todos" (click)="vaciar()">
          <mat-icon>clear_all</mat-icon>
        </button>
      }
      <mat-form-field subscriptSizing="dynamic" class="cc">
        <mat-label>CC</mat-label>
        <input
          matInput
          placeholder="a@x.com, b@y.com"
          [value]="c.cc"
          (change)="cambiar({ cc: $any($event.target).value })"
        />
      </mat-form-field>
      <mat-checkbox
        [checked]="c.enviarPdf"
        [disabled]="!cuerpoPdf()"
        [matTooltip]="
          cuerpoPdf()
            ? 'El PDF de «Informe y PDF», con su formato'
            : 'Ejecute la consulta para adjuntar el PDF'
        "
        (change)="cambiar({ enviarPdf: $event.checked })"
      >
        Adjuntar PDF
      </mat-checkbox>
      <span class="espacio"></span>
      <button
        mat-button
        type="button"
        [disabled]="ocupado() || !c.asunto.trim()"
        (click)="verVistaPrevia()"
      >
        <mat-icon>visibility</mat-icon> Vista previa
      </button>
      <button
        mat-flat-button
        type="button"
        [disabled]="ocupado() || !c.asunto.trim() || !c.principal.length"
        (click)="enviar()"
      >
        <mat-icon>send</mat-icon> Enviar
      </button>
    </div>
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="aviso"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <mat-form-field subscriptSizing="dynamic" class="asunto">
      <mat-label>Asunto</mat-label>
      <input
        matInput
        maxlength="500"
        [value]="c.asunto"
        (input)="cambiar({ asunto: $any($event.target).value })"
      />
    </mat-form-field>
    <div class="variables">
      <span class="tenue">Variables:</span>
      @for (v of variables(); track v) {
        <button
          type="button"
          class="variable"
          matTooltip="Insertar en el cuerpo"
          (click)="insertar(v)"
        >
          {{ v }}
        </button>
      }
    </div>
    <div class="cuerpo" [class.con-vista]="!!vista()">
      <textarea
        #texto
        aria-label="Cuerpo del correo"
        placeholder="Escriba el mensaje. Las variables $_… se reemplazan al enviar."
        maxlength="50000"
        [value]="c.cuerpo"
        (input)="cambiar({ cuerpo: $any($event.target).value })"
      ></textarea>
      @if (vista(); as v) {
        <div class="vista" aria-label="Vista previa">
          <div class="vista-cabecera">
            <strong>{{ v.asunto }}</strong>
            <span class="espacio"></span>
            <button mat-icon-button type="button" matTooltip="Cerrar" (click)="vista.set(null)">
              <mat-icon>close</mat-icon>
            </button>
          </div>
          <div class="vista-texto">{{ v.cuerpo }}</div>
          @if (c.enviarPdf && cuerpoPdf()) {
            <p class="tenue"><mat-icon>attach_file</mat-icon> PDF del informe adjunto</p>
          }
        </div>
      }
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex: 1 1 0;
      flex-direction: column;
      gap: 0.25rem;
      min-height: 0;
    }
    .barra {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem 0.5rem;
      align-items: center;
    }
    .para {
      flex: 1 1 22rem;
    }
    .cc {
      flex: 0 1 16rem;
    }
    .espacio {
      flex: 1 1 0;
    }
    .asunto {
      width: 100%;
    }
    .variables {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem;
      align-items: center;
      font-size: 0.8rem;
    }
    .variable {
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 0.75rem;
      background: var(--mat-sys-surface-container);
      color: var(--mat-sys-on-surface);
      padding: 0 0.5rem;
      font: inherit;
      font-family: monospace;
      cursor: pointer;
    }
    .cuerpo {
      display: grid;
      flex: 1 1 0;
      grid-template-columns: 1fr;
      gap: 0.5rem;
      min-height: 12rem;
    }
    .cuerpo.con-vista {
      grid-template-columns: 1fr 1fr;
    }
    textarea {
      box-sizing: border-box;
      width: 100%;
      min-height: 12rem;
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 0.25rem;
      background: var(--mat-sys-surface);
      color: var(--mat-sys-on-surface);
      padding: 0.5rem;
      font: inherit;
      resize: vertical;
    }
    .vista {
      display: flex;
      flex-direction: column;
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 0.25rem;
      background: var(--mat-sys-surface-container-low);
      padding: 0 0.5rem 0.5rem;
      overflow: auto;
    }
    .vista-cabecera {
      display: flex;
      align-items: center;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    .vista-texto {
      white-space: pre-wrap;
      padding-top: 0.5rem;
    }
    .aviso {
      display: flex;
      gap: 0.25rem;
      align-items: center;
      margin: 0;
      color: var(--mat-sys-error);
    }
    .tenue {
      display: inline-flex;
      gap: 0.25rem;
      align-items: center;
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class CorreoInforme {
  private readonly api = inject(GeneradorApi);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  readonly correo = input.required<CorreoConsulta>();
  /** Columnas del resultado y sus filas visibles (por nombre de columna). */
  readonly nombresColumnas = input<string[]>([]);
  readonly filas = input<Array<Record<string, unknown>>>([]);
  /** Nombres de las variables propias de la consulta ($_…). */
  readonly variablesConsulta = input<string[]>([]);
  /** El cuerpo del PDF de «Informe y PDF» (null sin resultado). */
  readonly cuerpoPdf = input<CuerpoPdf | null>(null);
  /** Las imágenes de las gráficas «Mostrar en informe», para el PDF adjunto. */
  readonly graficas = input<() => Promise<NonNullable<CuerpoPdf['graficas']>>>(async () => []);
  readonly cambio = output<CorreoConsulta>();

  protected readonly separadores = [13, 188, 186]; // Enter, coma y punto y coma
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly vista = signal<{ asunto: string; cuerpo: string } | null>(null);
  private readonly texto = viewChild<ElementRef<HTMLTextAreaElement>>('texto');

  protected readonly columnas = computed(() =>
    columnasCorreo(this.nombresColumnas(), this.filas()),
  );
  protected readonly variables = computed(() => [
    '$_empresa_nombre',
    '$_empresa_nit',
    '$_empresa_direccion',
    '$_empresa_correo',
    '$_filtros_aplicados',
    ...this.variablesConsulta(),
  ]);

  protected cambiar(c: Partial<CorreoConsulta>): void {
    this.cambio.emit({ ...this.correo(), ...c });
    if ('asunto' in c || 'cuerpo' in c) this.vista.set(null);
  }

  /** Agrega los correos escritos (uno o varios); avisa de los que no son correos. */
  protected agregar(valor: string): void {
    const { validos, invalidos } = separarCorreos(valor);
    if (invalidos.length) this.error.set(`No es un correo: ${invalidos.join(', ')}`);
    else this.error.set(null);
    if (!validos.length) return;
    const actuales = this.correo().principal;
    const vistos = new Set(actuales.map((x) => x.toLowerCase()));
    const nuevos = validos.filter(
      (x) => !vistos.has(x.toLowerCase()) && vistos.add(x.toLowerCase()),
    );
    const lista = [...actuales, ...nuevos];
    if (lista.length > MAX_DESTINATARIOS) {
      this.error.set(`Máximo ${MAX_DESTINATARIOS} destinatarios por envío.`);
    }
    this.cambiar({ principal: lista.slice(0, MAX_DESTINATARIOS) });
  }

  protected pegar(e: ClipboardEvent): void {
    const t = e.clipboardData?.getData('text') ?? '';
    if (!/[\s,;]/.test(t.trim())) return;
    e.preventDefault();
    this.agregar(t);
  }

  protected agregarDe(e: FocusEvent): void {
    const el = e.target as HTMLInputElement;
    if (el.value.trim()) {
      this.agregar(el.value);
      el.value = '';
    }
  }

  protected agregarColumna(columna: string): void {
    this.agregar(correosDeColumna(this.filas(), columna).join(' '));
  }

  protected quitar(d: string): void {
    this.cambiar({ principal: this.correo().principal.filter((x) => x !== d) });
  }

  protected vaciar(): void {
    this.cambiar({ principal: [] });
  }

  /** Inserta la variable donde está el cursor del cuerpo. */
  protected insertar(v: string): void {
    const el = this.texto()?.nativeElement;
    const actual = this.correo().cuerpo;
    const ini = el ? el.selectionStart : actual.length;
    const fin = el ? el.selectionEnd : actual.length;
    this.cambiar({ cuerpo: actual.slice(0, ini) + v + actual.slice(fin) });
    setTimeout(() => {
      if (!el) return;
      el.focus();
      el.setSelectionRange(ini + v.length, ini + v.length);
    });
  }

  private base(): CuerpoCorreo {
    const c = this.correo();
    return {
      asunto: c.asunto,
      cuerpo: c.cuerpo,
      variables: this.cuerpoPdf()?.variables ?? {},
    };
  }

  protected async verVistaPrevia(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.vista.set(await this.api.correo({ ...this.base(), vistaPrevia: true }));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async enviar(): Promise<void> {
    const c = this.correo();
    const pdf = c.enviarPdf ? this.cuerpoPdf() : null;
    const n = c.principal.length;
    if (
      !(await confirmar(this.dialogo, {
        titulo: 'Enviar correo',
        mensaje: `Se enviará «${c.asunto.trim()}» a ${n} destinatario${n === 1 ? '' : 's'}${
          c.cc.trim() ? ' (y copia)' : ''
        }${pdf ? ' con el PDF del informe adjunto' : ''}.`,
        aceptar: 'Enviar',
      }))
    ) {
      return;
    }
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const graficas = pdf ? await this.graficas()() : [];
      const r = await this.api.correo({
        ...this.base(),
        destinatarios: c.principal,
        cc: c.cc,
        ...(pdf ? { pdf: { ...pdf, graficas } } : {}),
      });
      this.aviso.open(
        `Correo enviado a ${r.enviados} dirección${r.enviados === 1 ? '' : 'es'}${
          r.adjuntoPdf ? ' con el PDF' : ''
        }.`,
        'Cerrar',
        { duration: 5000 },
      );
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
