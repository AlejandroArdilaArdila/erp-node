import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  type ElementRef,
  inject,
  type OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { DomSanitizer, type SafeHtml } from '@angular/platform-browser';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  CorreoApi,
  type DatosPlantilla,
  type EstadoPlantillas,
  ICONOS_TIPO,
  type PlantillaCorreo,
  type VariableCorreo,
} from './correo-api';

type Campo = 'asunto' | 'contenido';

/** Botones de formato del editor: envuelven la selección con etiquetas HTML. */
const FORMATOS = [
  { icono: 'format_bold', titulo: 'Negrita', antes: '<strong>', despues: '</strong>' },
  { icono: 'format_italic', titulo: 'Cursiva', antes: '<em>', despues: '</em>' },
  { icono: 'format_underlined', titulo: 'Subrayado', antes: '<u>', despues: '</u>' },
  { icono: 'title', titulo: 'Título', antes: '<h2 style="margin:0 0 12px">', despues: '</h2>' },
  { icono: 'notes', titulo: 'Párrafo', antes: '<p>', despues: '</p>' },
  { icono: 'format_list_bulleted', titulo: 'Lista', antes: '<ul>\n  <li>', despues: '</li>\n</ul>' },
  { icono: 'link', titulo: 'Enlace', antes: '<a href="https://">', despues: '</a>' },
  { icono: 'keyboard_return', titulo: 'Salto de línea', antes: '<br />', despues: '' },
];

/**
 * Administración · Plantillas de correo: asunto y contenido de los correos de cada tipo de
 * documento, con variables (`__REF__`, `__TERCERO__`…) que se llenan al enviar. Son las mismas
 * «Plantillas de correo» del ERP clásico. La predeterminada de cada tipo es la que se propone al
 * enviar; si un tipo no tiene ninguna, se usa la sugerida. El editor muestra la vista previa con
 * valores de ejemplo mientras se escribe.
 *
 * Atajos: N nueva plantilla; en el editor G (o Ctrl+S) guardar. Las variables se insertan en el
 * campo donde estaba el cursor (asunto o mensaje).
 */
@Component({
  selector: 'erp-plantillas-correo',
  imports: [
    Atajo,
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    MatTooltipModule,
    PanelLateral,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <div>
        <h1><mat-icon>auto_awesome_mosaic</mat-icon> Plantillas de correo</h1>
        <p>
          El asunto y el mensaje de cada documento que envía el ERP. Las palabras entre __ se
          reemplazan al enviar con los datos del documento.
        </p>
      </div>
      <button mat-flat-button type="button" erpAtajo="N" (click)="nueva(tipo())">
        <mat-icon>add</mat-icon> Nueva plantilla
      </button>
    </header>

    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    <div class="cuerpo">
      <nav class="tipos" aria-label="Tipos de documento">
        @for (t of estado()?.tipos ?? []; track t.tipo) {
          <button
            type="button"
            class="tipo"
            [class.activo]="tipo() === t.tipo"
            [attr.aria-current]="tipo() === t.tipo ? 'page' : null"
            (click)="elegir(t.tipo)"
          >
            <mat-icon>{{ icono(t.tipo) }}</mat-icon>
            <span class="nombre">{{ t.nombre }}</span>
            <span class="cuenta" [class.vacia]="t.plantillas.length === 0">{{ t.plantillas.length }}</span>
          </button>
        }
      </nav>

      <section class="lista" [attr.aria-label]="actual()?.nombre">
        @if (actual(); as a) {
          <div class="titulo-tipo">
            <mat-icon>{{ icono(a.tipo) }}</mat-icon>
            <h2>{{ a.nombre }}</h2>
            @if (a.tipo === 'todos') {
              <span class="nota">Se ofrecen al enviar cualquier documento.</span>
            }
          </div>

          @if (a.plantillas.length === 0) {
            <div class="vacio">
              @if (a.tipo !== 'todos') {
                <div class="miniatura grande">
                  <iframe sandbox="" tabindex="-1" title="Plantilla sugerida" [srcdoc]="seguro(sugeridaHtml())"></iframe>
                </div>
                <div class="texto-vacio">
                  <h3>Sin plantillas propias</h3>
                  <p>
                    Al enviar {{ a.nombre.toLowerCase() }} se usa esta plantilla sugerida. Puede
                    crear una a partir de ella y cambiar lo que quiera.
                  </p>
                  <button mat-flat-button type="button" (click)="desdeSugerida(a.tipo)">
                    <mat-icon>edit_note</mat-icon> Crear desde la sugerida
                  </button>
                </div>
              } @else {
                <p class="texto-vacio">No hay plantillas para todos los documentos.</p>
              }
            </div>
          } @else {
            <div class="tarjetas">
              @for (p of a.plantillas; track p.id) {
                <article class="tarjeta" [class.inactiva]="!p.activa">
                  <button type="button" class="miniatura" (click)="editar(p)" [attr.aria-label]="'Editar ' + p.nombre">
                    <iframe sandbox="" tabindex="-1" [title]="p.nombre" [srcdoc]="seguro(p.previa)"></iframe>
                  </button>
                  <div class="info">
                    <strong class="nombre-plantilla">{{ p.nombre }}</strong>
                    <span class="asunto" [matTooltip]="p.asunto">{{ p.asunto }}</span>
                    <div class="marcas">
                      @if (p.predeterminada) {
                        <span class="marca pred"><mat-icon>star</mat-icon> Predeterminada</span>
                      }
                      @if (!p.activa) {
                        <span class="marca"><mat-icon>visibility_off</mat-icon> Inactiva</span>
                      }
                      @if (p.privada) {
                        <span class="marca"><mat-icon>lock</mat-icon> Solo para mí</span>
                      }
                      @if (p.adjuntar) {
                        <span class="marca"><mat-icon>attach_file</mat-icon> Adjunta el documento</span>
                      }
                    </div>
                  </div>
                  <div class="acciones-tarjeta">
                    <button mat-button type="button" (click)="editar(p)"><mat-icon>edit</mat-icon> Editar</button>
                    <button mat-button type="button" (click)="duplicar(p)"><mat-icon>content_copy</mat-icon> Duplicar</button>
                    <button mat-icon-button type="button" class="peligro" matTooltip="Eliminar" aria-label="Eliminar" (click)="eliminar(p)">
                      <mat-icon>delete</mat-icon>
                    </button>
                  </div>
                </article>
              }
            </div>
          }
        }
      </section>
    </div>

    @if (panel()) {
      <erp-panel-lateral
        [titulo]="editando() ? editando()!.nombre : 'Nueva plantilla'"
        [subtitulo]="nombreTipo(f.tipo)"
        (cerrar)="cerrar()"
      >
        <form class="editor" (ngSubmit)="guardar()">
          <div class="fila">
            <mat-form-field subscriptSizing="dynamic">
              <mat-label>Documento</mat-label>
              <mat-select name="tipo" [(ngModel)]="f.tipo" (selectionChange)="previa()">
                @for (t of estado()?.tipos ?? []; track t.tipo) {
                  <mat-option [value]="t.tipo">{{ t.nombre }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
            <mat-form-field subscriptSizing="dynamic" class="ancho">
              <mat-label>Nombre de la plantilla</mat-label>
              <input matInput name="nombre" [(ngModel)]="f.nombre" required maxlength="180" />
            </mat-form-field>
          </div>
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Asunto</mat-label>
            <input
              #asunto
              matInput
              name="asunto"
              [(ngModel)]="f.asunto"
              required
              maxlength="255"
              (focus)="campo = 'asunto'"
              (ngModelChange)="previa()"
            />
          </mat-form-field>
          <div class="opciones">
            <mat-checkbox name="activa" [(ngModel)]="f.activa">Activa</mat-checkbox>
            <mat-checkbox name="predeterminada" [(ngModel)]="f.predeterminada" [disabled]="!f.activa || f.privada">
              Predeterminada
            </mat-checkbox>
            <mat-checkbox name="adjuntar" [(ngModel)]="f.adjuntar">Adjuntar el documento</mat-checkbox>
            <mat-checkbox name="privada" [(ngModel)]="f.privada">Solo para mí</mat-checkbox>
          </div>

          <div class="dividido">
            <div class="columna">
              <div class="herramientas" role="toolbar" aria-label="Formato">
                @for (b of formatos; track b.icono) {
                  <button type="button" class="boton-formato" [matTooltip]="b.titulo" [attr.aria-label]="b.titulo" (click)="formato(b.antes, b.despues)">
                    <mat-icon>{{ b.icono }}</mat-icon>
                  </button>
                }
              </div>
              <textarea
                #contenido
                class="html"
                name="contenido"
                spellcheck="false"
                aria-label="Contenido HTML"
                [(ngModel)]="f.contenido"
                (focus)="campo = 'contenido'"
                (ngModelChange)="previa()"
              ></textarea>
              <div class="variables">
                <span class="etiqueta">
                  <mat-icon>data_object</mat-icon> Variables · clic para insertar en el
                  {{ campo === 'asunto' ? 'asunto' : 'mensaje' }}
                </span>
                <div class="chips">
                  @for (x of variables(); track x.clave) {
                    <button
                      type="button"
                      class="chip"
                      [matTooltip]="x.descripcion + ' · ej.: ' + (x.html ? '(HTML)' : x.ejemplo)"
                      (click)="insertar('__' + x.clave + '__')"
                    >
                      {{ x.clave }}
                    </button>
                  }
                </div>
              </div>
            </div>

            <div class="columna previa">
              <div class="etiqueta"><mat-icon>visibility</mat-icon> Vista previa con datos de ejemplo</div>
              <div class="sobre">
                <div class="asunto-previo"><span>Asunto</span> {{ vista().asunto || '—' }}</div>
                <iframe sandbox="" title="Vista previa" [srcdoc]="seguro(vista().html)"></iframe>
              </div>
              @if (vista().desconocidas.length) {
                <div class="aviso">
                  <mat-icon>warning</mat-icon>
                  <span>
                    Estas variables no son de este documento y saldrán tal cual:
                    <strong>{{ vista().desconocidas.join(', ') }}</strong>
                  </span>
                </div>
              }
            </div>
          </div>

          <div class="acciones">
            <button mat-flat-button type="submit" erpAtajo="G" [disabled]="ocupado()">
              <mat-icon>save</mat-icon> Guardar
            </button>
            <button mat-button type="button" (click)="cerrar()">Cancelar</button>
          </div>
        </form>
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      min-height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
    }
    .cabecera {
      display: flex;
      align-items: flex-start;
      gap: 1rem;
    }
    .cabecera > div {
      flex: 1;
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
    .cabecera p {
      margin: 0.2rem 0 0;
      color: var(--mat-sys-on-surface-variant);
    }
    .error,
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.6rem 1rem;
    }
    .error {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .aviso {
      background: color-mix(in srgb, #b26a00 12%, var(--mat-sys-surface));
      color: #7a4a00;
      font-size: 0.88rem;
    }
    .cuerpo {
      flex: 1;
      display: grid;
      grid-template-columns: 17rem 1fr;
      gap: 1rem;
      min-height: 0;
    }
    .tipos {
      display: flex;
      flex-direction: column;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
      align-self: start;
    }
    .tipo {
      display: flex;
      align-items: center;
      gap: 0.6rem;
      padding: 0.65rem 0.8rem;
      border: none;
      border-left: 3px solid transparent;
      background: none;
      font: inherit;
      color: var(--mat-sys-on-surface);
      text-align: left;
      cursor: pointer;
    }
    .tipo:hover {
      background: var(--mat-sys-surface-container);
    }
    .tipo.activo {
      border-left-color: var(--mat-sys-primary);
      background: var(--mat-sys-secondary-container);
      font-weight: 600;
    }
    .tipo mat-icon {
      color: var(--mat-sys-primary);
    }
    .tipo .nombre {
      flex: 1;
      font-size: 0.9rem;
    }
    .cuenta {
      min-width: 1.5rem;
      height: 1.5rem;
      padding: 0 0.35rem;
      border-radius: 50%;
      display: inline-grid;
      place-items: center;
      font-size: 0.78rem;
      background: var(--mat-sys-primary);
      color: var(--mat-sys-on-primary);
    }
    .cuenta.vacia {
      background: var(--mat-sys-surface-container-highest);
      color: var(--mat-sys-on-surface-variant);
    }
    .titulo-tipo {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin-bottom: 0.75rem;
    }
    .titulo-tipo h2 {
      margin: 0;
      font-size: 1.15rem;
    }
    .titulo-tipo mat-icon {
      color: var(--mat-sys-primary);
    }
    .nota {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .tarjetas {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(17rem, 1fr));
      gap: 1rem;
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface);
      transition: box-shadow 0.15s;
    }
    .tarjeta:hover {
      box-shadow: 0 4px 14px rgb(0 0 0 / 10%);
    }
    .tarjeta.inactiva {
      opacity: 0.65;
    }
    .miniatura {
      position: relative;
      display: block;
      height: 11rem;
      padding: 0;
      border: none;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      background: #f3f4f6;
      overflow: hidden;
      cursor: pointer;
    }
    .miniatura iframe {
      position: absolute;
      top: 0;
      left: 0;
      width: 250%;
      height: 250%;
      border: none;
      background: #fff;
      transform: scale(0.4);
      transform-origin: 0 0;
      pointer-events: none;
    }
    .miniatura.grande {
      width: 22rem;
      height: 20rem;
      flex: none;
      border: 1px solid var(--mat-sys-outline-variant);
      cursor: default;
    }
    .info {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
      padding: 0.75rem 0.9rem 0.25rem;
    }
    .nombre-plantilla {
      font-size: 1rem;
    }
    .info .asunto {
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .marcas {
      display: flex;
      flex-wrap: wrap;
      gap: 0.3rem;
      margin-top: 0.3rem;
    }
    .marca {
      display: inline-flex;
      align-items: center;
      gap: 0.2rem;
      padding: 0.05rem 0.45rem;
      font-size: 0.74rem;
      background: var(--mat-sys-surface-container-high);
      color: var(--mat-sys-on-surface-variant);
    }
    .marca mat-icon {
      font-size: 0.9rem;
      width: 0.9rem;
      height: 0.9rem;
    }
    .marca.pred {
      background: #fff4d6;
      color: #7a5200;
    }
    .acciones-tarjeta {
      display: flex;
      align-items: center;
      padding: 0.25rem 0.4rem 0.4rem;
      margin-top: auto;
    }
    .acciones-tarjeta .peligro {
      margin-left: auto;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    .vacio {
      display: flex;
      gap: 1.5rem;
      align-items: center;
      flex-wrap: wrap;
    }
    .texto-vacio {
      max-width: 28rem;
    }
    .texto-vacio h3 {
      margin: 0 0 0.4rem;
    }
    .texto-vacio p {
      color: var(--mat-sys-on-surface-variant);
    }
    .editor {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }
    .fila {
      display: flex;
      gap: 0.75rem;
    }
    .fila mat-form-field {
      width: 16rem;
    }
    .fila .ancho {
      flex: 1;
    }
    .opciones {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem 1rem;
    }
    .dividido {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(22rem, 1fr));
      gap: 1rem;
    }
    .columna {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      min-width: 0;
    }
    .herramientas {
      display: flex;
      flex-wrap: wrap;
      gap: 0.15rem;
      padding: 0.25rem;
      border: 1px solid var(--mat-sys-outline-variant);
      border-bottom: none;
      background: var(--mat-sys-surface-container-low);
      margin-bottom: -0.5rem;
    }
    .boton-formato {
      display: grid;
      place-items: center;
      width: 2rem;
      height: 2rem;
      border: none;
      background: none;
      color: var(--mat-sys-on-surface);
      cursor: pointer;
    }
    .boton-formato:hover {
      background: var(--mat-sys-surface-container-high);
    }
    .boton-formato mat-icon {
      font-size: 1.2rem;
      width: 1.2rem;
      height: 1.2rem;
    }
    .html {
      min-height: 24rem;
      resize: vertical;
      padding: 0.6rem 0.7rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: #1e2330;
      color: #e6e9ef;
      font: 0.8rem/1.5 ui-monospace, 'Cascadia Code', Consolas, monospace;
      tab-size: 2;
    }
    .html:focus {
      outline: 2px solid var(--mat-sys-primary);
      outline-offset: -1px;
    }
    .etiqueta {
      display: flex;
      align-items: center;
      gap: 0.35rem;
      font-size: 0.8rem;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .etiqueta mat-icon {
      font-size: 1.05rem;
      width: 1.05rem;
      height: 1.05rem;
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 0.3rem;
      margin-top: 0.35rem;
    }
    .chip {
      padding: 0.2rem 0.55rem;
      border: 1px solid color-mix(in srgb, var(--mat-sys-primary) 40%, transparent);
      background: color-mix(in srgb, var(--mat-sys-primary) 7%, var(--mat-sys-surface));
      color: var(--mat-sys-primary);
      font: 0.75rem ui-monospace, Consolas, monospace;
      cursor: pointer;
    }
    .chip:hover {
      background: color-mix(in srgb, var(--mat-sys-primary) 15%, var(--mat-sys-surface));
    }
    .sobre {
      display: flex;
      flex-direction: column;
      border: 1px solid var(--mat-sys-outline-variant);
      background: #fff;
      flex: 1;
      min-height: 30rem;
    }
    .asunto-previo {
      padding: 0.6rem 0.8rem;
      border-bottom: 1px solid #e5e7eb;
      color: #111827;
      font-weight: 600;
      background: #f9fafb;
    }
    .asunto-previo span {
      margin-right: 0.5rem;
      font-weight: 400;
      color: #6b7280;
      font-size: 0.8rem;
      text-transform: uppercase;
    }
    .sobre iframe {
      flex: 1;
      width: 100%;
      border: none;
    }
    .acciones {
      display: flex;
      gap: 0.5rem;
    }
    @media (max-width: 900px) {
      .cuerpo {
        grid-template-columns: 1fr;
      }
    }
  `,
})
export class PlantillasCorreo implements OnInit {
  private readonly api = inject(CorreoApi);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly campoAsunto = viewChild<ElementRef<HTMLInputElement>>('asunto');
  private readonly campoContenido = viewChild<ElementRef<HTMLTextAreaElement>>('contenido');

  protected readonly formatos = FORMATOS;
  protected readonly estado = signal<EstadoPlantillas | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly tipo = signal('factura');
  protected readonly panel = signal(false);
  protected readonly editando = signal<PlantillaCorreo | null>(null);
  protected readonly vista = signal<{ asunto: string; html: string; desconocidas: string[] }>({
    asunto: '',
    html: '',
    desconocidas: [],
  });
  protected readonly sugeridaHtml = signal('');
  protected f: DatosPlantilla = this.vacio('factura');
  protected campo: Campo = 'contenido';
  private espera: ReturnType<typeof setTimeout> | null = null;
  private readonly cache = new Map<string, SafeHtml>();

  protected readonly actual = computed(() =>
    this.estado()?.tipos.find((t) => t.tipo === this.tipo()),
  );
  protected readonly tipoEditor = signal('factura');
  protected readonly variables = computed<VariableCorreo[]>(
    () => this.estado()?.tipos.find((t) => t.tipo === this.tipoEditor())?.variables ?? [],
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      if (this.espera) clearTimeout(this.espera);
    });
  }

  ngOnInit(): void {
    void this.cargar();
  }

  private vacio(tipo: string): DatosPlantilla {
    return {
      tipo,
      nombre: '',
      asunto: '',
      contenido: '',
      adjuntar: true,
      activa: true,
      privada: false,
      predeterminada: false,
    };
  }

  protected icono(tipo: string): string {
    return ICONOS_TIPO[tipo] ?? 'mail';
  }

  protected nombreTipo(tipo: string): string {
    return this.estado()?.tipos.find((t) => t.tipo === tipo)?.nombre ?? tipo;
  }

  /** HTML para un iframe con sandbox vacío (sin scripts ni acceso a la página). */
  protected seguro(html: string): SafeHtml {
    let s = this.cache.get(html);
    if (!s) {
      s = this.sanitizer.bypassSecurityTrustHtml(html);
      if (this.cache.size > 200) this.cache.clear();
      this.cache.set(html, s);
    }
    return s;
  }

  private async cargar(): Promise<void> {
    try {
      this.estado.set(await this.api.plantillas());
      this.error.set(null);
      await this.cargarSugerida();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  private async cargarSugerida(): Promise<void> {
    const a = this.actual();
    if (!a || a.tipo === 'todos' || a.plantillas.length > 0) return;
    const s = await this.api.sugerida(a.tipo);
    const r = await this.api.vistaPrevia({ tipo: a.tipo, asunto: s.asunto, contenido: s.contenido });
    if (this.tipo() === a.tipo) this.sugeridaHtml.set(r.html);
  }

  protected elegir(tipo: string): void {
    this.tipo.set(tipo);
    this.sugeridaHtml.set('');
    void this.cargarSugerida().catch(() => null);
  }

  protected abrirEditor(d: DatosPlantilla, p: PlantillaCorreo | null): void {
    this.f = d;
    this.editando.set(p);
    this.tipoEditor.set(d.tipo);
    this.campo = 'contenido';
    this.panel.set(true);
    this.previa(0);
  }

  protected nueva(tipo: string): void {
    this.abrirEditor(this.vacio(tipo), null);
  }

  protected async desdeSugerida(tipo: string): Promise<void> {
    try {
      const s = await this.api.sugerida(tipo);
      this.abrirEditor(
        { ...this.vacio(tipo), ...s, predeterminada: true },
        null,
      );
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    }
  }

  protected editar(p: PlantillaCorreo): void {
    this.abrirEditor(
      {
        tipo: p.tipo,
        nombre: p.nombre,
        asunto: p.asunto,
        contenido: p.contenido,
        adjuntar: p.adjuntar,
        activa: p.activa,
        privada: p.privada,
        predeterminada: p.predeterminada,
      },
      p,
    );
  }

  protected duplicar(p: PlantillaCorreo): void {
    this.abrirEditor(
      {
        tipo: p.tipo,
        nombre: `${p.nombre} (copia)`.slice(0, 180),
        asunto: p.asunto,
        contenido: p.contenido,
        adjuntar: p.adjuntar,
        activa: true,
        privada: false,
        predeterminada: false,
      },
      null,
    );
  }

  protected cerrar(): void {
    this.panel.set(false);
    this.editando.set(null);
  }

  /** Vista previa en el servidor, un momento después de dejar de escribir. */
  protected previa(ms = 350): void {
    this.tipoEditor.set(this.f.tipo);
    if (this.espera) clearTimeout(this.espera);
    this.espera = setTimeout(() => {
      this.espera = null;
      const d = { tipo: this.f.tipo, asunto: this.f.asunto, contenido: this.f.contenido };
      this.api
        .vistaPrevia(d)
        .then((r) => this.vista.set(r))
        .catch(() => null);
    }, ms);
  }

  /** Inserta texto donde está el cursor del asunto o del contenido. */
  protected insertar(texto: string): void {
    this.envolver(this.campo, texto, '');
  }

  protected formato(antes: string, despues: string): void {
    this.envolver('contenido', antes, despues);
  }

  private envolver(campo: Campo, antes: string, despues: string): void {
    const el = (campo === 'asunto' ? this.campoAsunto() : this.campoContenido())?.nativeElement;
    if (!el) return;
    const valor = this.f[campo];
    const i = el.selectionStart ?? valor.length;
    const j = el.selectionEnd ?? i;
    this.f = { ...this.f, [campo]: valor.slice(0, i) + antes + valor.slice(i, j) + despues + valor.slice(j) };
    el.value = this.f[campo];
    el.focus();
    const fin = j + antes.length;
    el.setSelectionRange(i === j ? fin : i + antes.length, fin);
    this.campo = campo;
    this.previa();
  }

  protected async guardar(): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    try {
      const p = this.editando();
      const r = p ? await this.api.editarPlantilla(p.id, this.f) : await this.api.crearPlantilla(this.f);
      this.aviso.open(r.mensaje, 'Cerrar', { duration: 4000 });
      this.tipo.set(this.f.tipo);
      this.cerrar();
      await this.cargar();
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async eliminar(p: PlantillaCorreo): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar plantilla',
      mensaje: p.global
        ? `«${p.nombre}» es una plantilla común del ERP clásico: se elimina para todas las empresas. No se puede deshacer.`
        : `Se eliminará «${p.nombre}». No se puede deshacer.`,
      aceptar: 'Eliminar',
      icono: 'delete',
    });
    if (!ok) return;
    try {
      const r = await this.api.eliminarPlantilla(p.id);
      this.aviso.open(r.mensaje, 'Cerrar', { duration: 4000 });
      await this.cargar();
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    }
  }
}
