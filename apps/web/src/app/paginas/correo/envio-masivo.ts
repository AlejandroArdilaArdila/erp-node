import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { Atajo } from '../../nucleo/atajos/atajo';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { type EnvioCorreo, ESTADOS_ENVIO } from './correo-api';
import type { PreparacionCorreo } from './enviar-correo';

/** Un documento elegido en el listado. */
export interface DocumentoMasivo {
  id: number;
  ref: string;
}

/** Resultado de un documento: lo que respondió la ruta y, después, el estado en la cola. */
interface Resultado {
  id: number;
  ref: string;
  para: string;
  /** espera → en cola (estado de la cola) | omitido (sin correo, borrador…) | error */
  fase: 'espera' | 'cola' | 'omitido' | 'error';
  mensaje: string;
  estado: EnvioCorreo['estado'] | null;
}

interface AvanceLote {
  lote: string;
  total: number;
  conteos: Record<string, number>;
  filas: EnvioCorreo[];
}

/** Más documentos de una vez no: cada uno genera su PDF y la pantalla espera a cada uno. */
export const MAXIMO_MASIVO = 200;

const nuevoLote = () =>
  `lote-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/**
 * Envío masivo por correo (CO5): los documentos elegidos en un listado salen con la misma plantilla,
 * cada uno a su destinatario (el del documento) y con sus adjuntos, agrupados en un lote de la
 * cola. Usa las rutas de cada documento (`<url>/<id>/correo`): GET arma el correo, POST lo encola;
 * los permisos y las reglas de cada documento (borradores, ZIP de la DIAN…) son los mismos que al
 * enviarlo uno por uno. Después sigue el avance del lote en la cola.
 */
@Component({
  selector: 'erp-envio-masivo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Atajo,
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
    PanelLateral,
    RouterLink,
  ],
  template: `
    <erp-panel-lateral
      titulo="Enviar por correo"
      [subtitulo]="documentos().length + ' ' + nombre()"
      (cerrar)="salir()"
    >
      @if (cargando()) {
        <p class="cargando"><mat-icon>hourglass_top</mat-icon> Preparando el envío…</p>
      } @else if (error()) {
        <div class="aviso malo" role="alert"><mat-icon>error</mat-icon> {{ error() }}</div>
      } @else if (datos(); as d) {
        @if (fase() === 'configurar') {
          <form class="masivo" (ngSubmit)="enviar()">
            @if (d.disponible) {
              <div class="remitente">
                <mat-icon>outgoing_mail</mat-icon>
                <div>
                  <small>Sale desde</small>
                  <strong>{{ d.remitente }}</strong>
                  <span>{{ d.cuenta }}</span>
                </div>
              </div>
            } @else {
              <div class="aviso">
                <mat-icon>info</mat-icon>
                <span>
                  No hay una cuenta de correo activa para estos documentos. Configúrela en
                  <a routerLink="/m/correo">Administración › Correo</a>.
                </span>
              </div>
            }
            <div class="resumen">
              <div>
                <strong>{{ documentos().length }}</strong>
                <span>{{ nombre() }}</span>
              </div>
              <p>
                Cada correo va al destinatario de su documento (el del tercero o sus contactos), con
                la plantilla elegida y sus propios datos. Los que no tengan correo se omiten.
              </p>
            </div>
            @if (documentos().length > maximo) {
              <div class="aviso malo">
                <mat-icon>error</mat-icon>
                <span>Se envían máximo {{ maximo }} documentos a la vez: elija menos.</span>
              </div>
            }
            <mat-form-field subscriptSizing="dynamic">
              <mat-label>Plantilla</mat-label>
              <mat-icon matPrefix>auto_awesome_mosaic</mat-icon>
              <mat-select
                name="plantilla"
                [ngModel]="plantilla()"
                (ngModelChange)="cambiarPlantilla($event)"
                erpAtajo="L"
                erpAtajoEtiqueta="Plantilla"
              >
                <mat-option [value]="0">Sugerida por el ERP</mat-option>
                @for (p of d.plantillas; track p.id) {
                  <mat-option [value]="p.id"
                    >{{ p.nombre }}{{ p.predeterminada ? ' · predeterminada' : '' }}</mat-option
                  >
                }
              </mat-select>
            </mat-form-field>
            <div class="copias">
              <mat-form-field subscriptSizing="dynamic">
                <mat-label>Copia (CC) en todos</mat-label>
                <input
                  matInput
                  name="cc"
                  [(ngModel)]="cc"
                  autocomplete="off"
                  erpAtajo="K"
                  erpAtajoEtiqueta="Copia"
                />
              </mat-form-field>
              <mat-form-field subscriptSizing="dynamic">
                <mat-label>Copia oculta (CCO) en todos</mat-label>
                <input matInput name="cco" [(ngModel)]="cco" autocomplete="off" />
              </mat-form-field>
            </div>
            @if (d.adjuntos.length) {
              <h3><mat-icon>attach_file</mat-icon> Adjuntos de cada correo</h3>
              <div class="adjuntos">
                @for (a of d.adjuntos; track a.clave) {
                  <label class="adjunto" [class.marcado]="elegidos().has(a.clave)">
                    <mat-checkbox
                      [checked]="elegidos().has(a.clave)"
                      (change)="alternar(a.clave)"
                    />
                    <mat-icon class="tipo">{{
                      a.clave === 'zip'
                        ? 'folder_zip'
                        : a.clave === 'pdf'
                          ? 'picture_as_pdf'
                          : 'description'
                    }}</mat-icon>
                    <strong>{{
                      a.clave === 'zip'
                        ? 'ZIP de la DIAN'
                        : a.clave === 'pdf'
                          ? 'PDF del documento'
                          : a.nombre
                    }}</strong>
                  </label>
                }
              </div>
              <small class="nota"
                >Cada documento lleva lo elegido si lo tiene disponible (el ZIP, solo si la DIAN ya
                aceptó el documento).</small
              >
            }
            <h3>
              <mat-icon>drafts</mat-icon> Así queda el primero ({{
                d.para.join(', ') || 'sin correo'
              }})
            </h3>
            <div class="asunto"><small>Asunto</small> {{ d.asunto }}</div>
            <iframe
              class="vista"
              sandbox=""
              title="Vista previa del correo"
              [srcdoc]="d.html"
            ></iframe>
            <div class="acciones">
              <button
                mat-flat-button
                type="submit"
                erpAtajo="G"
                [disabled]="
                  !d.disponible || documentos().length === 0 || documentos().length > maximo
                "
              >
                <mat-icon>send</mat-icon> Enviar {{ documentos().length }} correos
              </button>
              <button mat-button type="button" (click)="salir()">Cancelar</button>
            </div>
          </form>
        } @else {
          <section class="avance">
            <div class="tarjetas">
              <div class="tarjeta">
                <small>En cola</small
                ><strong>{{ cuenta('pendiente') + cuenta('enviando') }}</strong>
              </div>
              <div class="tarjeta bien">
                <small>Enviados</small><strong>{{ cuenta('enviado') }}</strong>
              </div>
              <div class="tarjeta malo">
                <small>Fallidos</small><strong>{{ cuenta('fallido') }}</strong>
              </div>
              <div class="tarjeta">
                <small>Omitidos o con error</small><strong>{{ omitidos() }}</strong>
              </div>
            </div>
            <mat-progress-bar mode="determinate" [value]="porcentaje()" />
            <p class="estado">
              @if (fase() === 'enviando') {
                Preparando {{ hechos() }} de {{ resultados().length }}…
              } @else if (pendientesCola() > 0) {
                Todos preparados. La cola está enviando {{ pendientesCola() }} correos…
              } @else {
                Envío terminado.
              }
            </p>
            <ul class="lista">
              @for (r of resultados(); track r.id) {
                <li [class]="claseDe(r)">
                  <mat-icon>{{ iconoDe(r) }}</mat-icon>
                  <div>
                    <strong>{{ r.ref }}</strong>
                    <span>{{ r.para || '—' }}</span>
                  </div>
                  <em>{{ textoDe(r) }}</em>
                </li>
              }
            </ul>
            <div class="acciones">
              @if (fase() === 'enviando') {
                <button mat-stroked-button type="button" erpAtajo="D" (click)="detener()">
                  <mat-icon>stop</mat-icon> Detener
                </button>
              } @else {
                <button mat-flat-button type="button" (click)="salir()">
                  <mat-icon>check</mat-icon> Cerrar
                </button>
                @if (admin()) {
                  <a mat-button routerLink="/m/correo-envios">Ver todos los envíos de correo</a>
                }
              }
            </div>
          </section>
        }
      }
    </erp-panel-lateral>
  `,
  styles: `
    .masivo,
    .avance {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }
    .cargando {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .remitente {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      padding: 0.6rem 0.8rem;
      border-left: 4px solid var(--mat-sys-primary);
      background: var(--mat-sys-surface-container-low);
    }
    .remitente mat-icon {
      color: var(--mat-sys-primary);
    }
    .remitente div {
      display: flex;
      flex-direction: column;
    }
    .remitente small,
    .remitente span {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.8rem;
    }
    .aviso {
      display: flex;
      align-items: flex-start;
      gap: 0.5rem;
      padding: 0.6rem 0.8rem;
      border-left: 4px solid var(--mat-sys-tertiary);
      background: var(--mat-sys-tertiary-container);
      color: var(--mat-sys-on-tertiary-container);
    }
    .aviso.malo {
      border-color: var(--mat-sys-error);
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .resumen {
      display: flex;
      gap: 1rem;
      align-items: center;
      padding: 0.6rem 0.8rem;
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .resumen div {
      display: flex;
      flex-direction: column;
      align-items: center;
      min-width: 6rem;
    }
    .resumen strong {
      font-size: 1.8rem;
      line-height: 1.1;
    }
    .resumen span {
      font-size: 0.8rem;
    }
    .resumen p {
      margin: 0;
      font-size: 0.85rem;
    }
    .copias {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0.5rem;
    }
    h3 {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0.25rem 0 0;
      font-size: 0.95rem;
    }
    h3 mat-icon {
      font-size: 1.15rem;
      width: 1.15rem;
      height: 1.15rem;
      color: var(--mat-sys-primary);
    }
    .adjuntos {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
    }
    .adjunto {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      padding: 0.3rem 0.8rem 0.3rem 0.2rem;
      border: 1px solid var(--mat-sys-outline-variant);
      cursor: pointer;
    }
    .adjunto.marcado {
      border-color: var(--mat-sys-primary);
      background: var(--mat-sys-primary-container);
    }
    .adjunto .tipo {
      color: var(--mat-sys-primary);
    }
    .adjunto strong {
      font-weight: 500;
    }
    .nota {
      color: var(--mat-sys-on-surface-variant);
    }
    .asunto {
      padding: 0.4rem 0.6rem;
      border: 1px solid var(--mat-sys-outline-variant);
    }
    .asunto small {
      margin-right: 0.5rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .vista {
      width: 100%;
      height: 22rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: #fff;
    }
    .acciones {
      display: flex;
      gap: 0.5rem;
    }
    .tarjetas {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 0.5rem;
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      padding: 0.5rem 0.75rem;
      border-left: 4px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface-container-low);
    }
    .tarjeta small {
      color: var(--mat-sys-on-surface-variant);
    }
    .tarjeta strong {
      font-size: 1.5rem;
    }
    .tarjeta.bien {
      border-color: var(--erp-positivo, #2e7d32);
    }
    .tarjeta.malo {
      border-color: var(--mat-sys-error);
    }
    .estado {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
    }
    .lista {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 0.3rem;
    }
    .lista li {
      display: grid;
      grid-template-columns: auto 1fr auto;
      align-items: center;
      gap: 0.6rem;
      padding: 0.35rem 0.6rem;
      border-left: 3px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-lowest);
    }
    .lista li div {
      display: flex;
      flex-direction: column;
      min-width: 0;
    }
    .lista li span {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
      overflow-wrap: anywhere;
    }
    .lista li em {
      font-style: normal;
      font-size: 0.85rem;
      text-align: right;
    }
    .lista li.bien {
      border-color: var(--erp-positivo, #2e7d32);
    }
    .lista li.bien mat-icon {
      color: var(--erp-positivo, #2e7d32);
    }
    .lista li.cola mat-icon {
      color: var(--mat-sys-primary);
    }
    .lista li.malo {
      border-color: var(--mat-sys-error);
    }
    .lista li.malo mat-icon,
    .lista li.malo em {
      color: var(--mat-sys-error);
    }
    .lista li.omitido {
      border-color: var(--mat-sys-tertiary);
    }
    .lista li.omitido mat-icon {
      color: var(--mat-sys-tertiary);
    }
  `,
})
export class EnvioMasivo implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly sesion = inject(SesionService);

  /** Ruta base de los documentos, p. ej. /api/web/facturas (cada uno: <url>/<id>/correo). */
  readonly url = input.required<string>();
  readonly documentos = input.required<DocumentoMasivo[]>();
  /** Cómo se llaman en plural: «facturas», «recibos de caja»… */
  readonly nombre = input('documentos');
  readonly cerrar = output<void>();

  protected readonly maximo = MAXIMO_MASIVO;
  protected readonly datos = signal<PreparacionCorreo | null>(null);
  protected readonly cargando = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly plantilla = signal(0);
  protected readonly elegidos = signal<Set<string>>(new Set());
  protected readonly fase = signal<'configurar' | 'enviando' | 'listo'>('configurar');
  protected readonly resultados = signal<Resultado[]>([]);
  protected readonly conteos = signal<Record<string, number>>({});
  protected readonly admin = computed(() => this.sesion.usuario()?.admin ?? false);
  protected readonly hechos = computed(
    () => this.resultados().filter((r) => r.fase !== 'espera').length,
  );
  protected readonly omitidos = computed(
    () => this.resultados().filter((r) => r.fase === 'omitido' || r.fase === 'error').length,
  );
  protected readonly pendientesCola = computed(
    () => this.cuenta('pendiente') + this.cuenta('enviando'),
  );
  protected readonly porcentaje = computed(() => {
    const total = this.resultados().length || 1;
    if (this.fase() === 'enviando') return (this.hechos() / total) * 100;
    const enCola = this.resultados().filter((r) => r.fase === 'cola').length;
    if (enCola === 0) return 100;
    return ((enCola - this.pendientesCola()) / enCola) * 100;
  });

  protected cc = '';
  protected cco = '';
  private lote = '';
  private detenido = false;
  private destruido = false;
  private sondeo: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.detenido = true;
      this.destruido = true;
      if (this.sondeo) clearTimeout(this.sondeo);
    });
  }

  ngOnInit(): void {
    void this.preparar(true);
  }

  /** Arma el correo del primer documento que se deje (los borradores, p. ej., no). */
  private async preparar(inicial: boolean): Promise<void> {
    this.cargando.set(true);
    let ultimoError: unknown = null;
    for (const d of this.documentos().slice(0, 5)) {
      try {
        const p = await firstValueFrom(
          this.http.get<PreparacionCorreo>(`${this.url()}/${d.id}/correo`, {
            params: this.plantilla() ? { plantilla: this.plantilla() } : {},
          }),
        );
        this.datos.set(p);
        if (inicial) {
          this.plantilla.set(p.idPlantilla ?? 0);
          this.elegidos.set(new Set(p.adjuntos.filter((a) => a.marcado).map((a) => a.clave)));
          // Un ZIP no marcado en el primero (la DIAN no lo ha aceptado) se ofrece igual.
          if (p.adjuntos.some((a) => a.clave === 'zip')) {
            this.elegidos.set(new Set([...this.elegidos(), 'zip']));
          }
        }
        this.error.set(null);
        this.cargando.set(false);
        return;
      } catch (e) {
        ultimoError = e;
      }
    }
    this.error.set(ultimoError ? mensajeDeError(ultimoError) : 'No hay documentos para enviar.');
    this.cargando.set(false);
  }

  protected cambiarPlantilla(id: number): void {
    this.plantilla.set(id || 0);
    void this.preparar(false);
  }

  protected alternar(clave: string): void {
    const s = new Set(this.elegidos());
    if (s.has(clave)) s.delete(clave);
    else s.add(clave);
    this.elegidos.set(s);
  }

  protected cuenta(estado: string): number {
    return this.conteos()[estado] ?? 0;
  }

  private actualizar(id: number, cambio: Partial<Resultado>): void {
    this.resultados.update((l) => l.map((r) => (r.id === id ? { ...r, ...cambio } : r)));
  }

  protected async enviar(): Promise<void> {
    const docs = this.documentos();
    if (this.fase() !== 'configurar' || !this.datos()?.disponible) return;
    if (docs.length === 0 || docs.length > MAXIMO_MASIVO) return;
    this.lote = nuevoLote();
    this.detenido = false;
    this.resultados.set(
      docs.map((d) => ({
        id: d.id,
        ref: d.ref,
        para: '',
        fase: 'espera',
        mensaje: '',
        estado: null,
      })),
    );
    this.fase.set('enviando');
    for (const d of docs) {
      if (this.detenido) {
        this.actualizar(d.id, { fase: 'omitido', mensaje: 'Detenido' });
        continue;
      }
      await this.enviarUno(d);
    }
    this.fase.set('listo');
    void this.seguirLote();
  }

  /** Arma el correo del documento con la plantilla elegida y lo deja en la cola del lote. */
  private async enviarUno(d: DocumentoMasivo): Promise<void> {
    const ruta = `${this.url()}/${d.id}/correo`;
    try {
      const p = await firstValueFrom(
        this.http.get<PreparacionCorreo>(ruta, {
          params: this.plantilla() ? { plantilla: this.plantilla() } : {},
        }),
      );
      if (p.para.length === 0) {
        this.actualizar(d.id, { fase: 'omitido', mensaje: 'Sin correo' });
        return;
      }
      // Lo elegido que este documento tenga disponible (el ZIP solo si la DIAN lo aceptó).
      const adjuntos = p.adjuntos
        .filter((a) => this.elegidos().has(a.clave) && (a.marcado || a.clave === 'pdf'))
        .map((a) => a.clave);
      this.actualizar(d.id, { para: p.para.join(', ') });
      await firstValueFrom(
        this.http.post(ruta, {
          para: p.para,
          cc: this.cc,
          cco: this.cco,
          asunto: p.asunto,
          html: p.html,
          adjuntos,
          lote: this.lote,
        }),
      );
      this.actualizar(d.id, { fase: 'cola', mensaje: 'En cola', estado: 'pendiente' });
    } catch (e) {
      this.actualizar(d.id, { fase: 'error', mensaje: mensajeDeError(e) });
    }
  }

  /** Sigue el lote en la cola hasta que no quede nada por enviar. */
  private async seguirLote(): Promise<void> {
    if (this.destruido || !this.resultados().some((r) => r.fase === 'cola')) return;
    try {
      const a = await firstValueFrom(
        this.http.get<AvanceLote>(`/api/web/correo/lotes/${this.lote}`),
      );
      this.conteos.set(a.conteos);
      const porDoc = new Map<number, EnvioCorreo>();
      for (const f of a.filas) if (f.idDocumento !== null) porDoc.set(f.idDocumento, f);
      this.resultados.update((l) =>
        l.map((r) => {
          const f = porDoc.get(r.id);
          if (r.fase !== 'cola' || !f) return r;
          return { ...r, estado: f.estado, mensaje: f.estado === 'fallido' ? f.ultimoError : '' };
        }),
      );
      if (this.pendientesCola() === 0) return;
    } catch {
      // Un sondeo fallido no detiene nada: se intenta de nuevo.
    }
    if (!this.destruido) this.sondeo = setTimeout(() => void this.seguirLote(), 4000);
  }

  protected detener(): void {
    this.detenido = true;
  }

  protected salir(): void {
    if (this.fase() === 'enviando') this.detenido = true;
    this.cerrar.emit();
  }

  protected claseDe(r: Resultado): string {
    if (r.fase === 'error' || r.estado === 'fallido') return 'malo';
    if (r.fase === 'omitido') return 'omitido';
    if (r.estado === 'enviado') return 'bien';
    return r.fase === 'cola' ? 'cola' : '';
  }

  protected iconoDe(r: Resultado): string {
    if (r.fase === 'espera') return 'hourglass_empty';
    if (r.fase === 'omitido') return 'unsubscribe';
    if (r.fase === 'error' || r.estado === 'fallido') return 'error';
    if (r.estado === 'enviado') return 'mark_email_read';
    return 'schedule_send';
  }

  protected textoDe(r: Resultado): string {
    if (r.fase === 'espera') return 'Esperando';
    if (r.fase !== 'cola') return r.mensaje;
    const estado = r.estado ? ESTADOS_ENVIO[r.estado] : 'En cola';
    return r.estado === 'fallido' && r.mensaje ? `${estado}: ${r.mensaje}` : estado;
  }
}
