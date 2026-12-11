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
import { NgTemplateOutlet } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { DomSanitizer, type SafeHtml } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { Atajo } from '../../nucleo/atajos/atajo';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { type EnvioCorreo, ESTADOS_ENVIO } from './correo-api';

/** Lo que entrega GET <url> (PreparacionCorreo del API). */
export interface PreparacionCorreo {
  disponible: boolean;
  aviso: string | null;
  remitente: string | null;
  cuenta: string | null;
  para: string[];
  plantillas: Array<{ id: number; nombre: string; predeterminada: boolean }>;
  idPlantilla: number | null;
  asunto: string;
  html: string;
  adjuntos: Array<{ clave: string; nombre: string; marcado: boolean; nota?: string }>;
  historial: EnvioCorreo[];
}

const ICONO: Record<string, string> = {
  pendiente: 'schedule_send',
  enviando: 'send',
  enviado: 'mark_email_read',
  fallido: 'error',
  cancelado: 'cancel_schedule_send',
};

/**
 * Panel «Enviar por correo» de cualquier documento (CO4). `url` es la ruta del documento
 * (p. ej. /api/web/facturas/10/correo): GET prepara el correo, POST lo deja en la cola.
 */
@Component({
  selector: 'erp-enviar-correo',
  changeDetection: ChangeDetectionStrategy.OnPush,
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
    NgTemplateOutlet,
    PanelLateral,
    RouterLink,
  ],
  template: `
    @if (incrustado()) {
      <ng-container [ngTemplateOutlet]="cuerpo" />
    } @else {
      <erp-panel-lateral titulo="Enviar por correo" [subtitulo]="documento()" (cerrar)="cerrar.emit()">
        <ng-container [ngTemplateOutlet]="cuerpo" />
      </erp-panel-lateral>
    }

    <ng-template #cuerpo>
      @if (cargando() && !datos()) {
        <p class="cargando"><mat-icon>hourglass_top</mat-icon> Preparando el correo…</p>
      } @else if (error()) {
        <div class="aviso malo"><mat-icon>error</mat-icon> {{ error() }}</div>
      } @else if (datos(); as d) {
        <form class="enviar" (ngSubmit)="enviar()">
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
                No hay una cuenta de correo activa para este documento. Configúrela en
                <a routerLink="/m/correo">Administración › Correo</a>.
              </span>
            </div>
          }

          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Para</mat-label>
            <mat-icon matPrefix>person</mat-icon>
            <input matInput name="para" [(ngModel)]="para" required autocomplete="off" erpAtajo="A" erpAtajoEtiqueta="Para" />
            <mat-hint>Varios correos separados por coma o punto y coma.</mat-hint>
          </mat-form-field>

          @if (conCopias()) {
            <div class="copias">
              <mat-form-field subscriptSizing="dynamic">
                <mat-label>CC</mat-label>
                <input matInput name="cc" [(ngModel)]="cc" autocomplete="off" />
              </mat-form-field>
              <mat-form-field subscriptSizing="dynamic">
                <mat-label>CCO</mat-label>
                <input matInput name="cco" [(ngModel)]="cco" autocomplete="off" />
              </mat-form-field>
            </div>
          } @else {
            <button mat-button type="button" class="mas" erpAtajo="K" erpAtajoEtiqueta="Copias" (click)="conCopias.set(true)">
              <mat-icon>group_add</mat-icon> Agregar CC o CCO
            </button>
          }

          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Plantilla</mat-label>
            <mat-icon matPrefix>auto_awesome_mosaic</mat-icon>
            <mat-select name="plantilla" [ngModel]="d.idPlantilla ?? 0" (ngModelChange)="cambiarPlantilla($event)" erpAtajo="L" erpAtajoEtiqueta="Plantilla">
              <mat-option [value]="0">Sugerida por el ERP</mat-option>
              @for (p of d.plantillas; track p.id) {
                <mat-option [value]="p.id">{{ p.nombre }}{{ p.predeterminada ? ' · predeterminada' : '' }}</mat-option>
              }
            </mat-select>
          </mat-form-field>

          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Asunto</mat-label>
            <input matInput name="asunto" [(ngModel)]="asunto" required maxlength="255" />
          </mat-form-field>

          @if (d.adjuntos.length) {
            <h3><mat-icon>attach_file</mat-icon> Adjuntos</h3>
            <div class="adjuntos">
              @for (a of d.adjuntos; track a.clave) {
                <label class="adjunto" [class.marcado]="elegidos().has(a.clave)">
                  <mat-checkbox [checked]="elegidos().has(a.clave)" (change)="alternar(a.clave)" />
                  <mat-icon class="tipo">{{ a.clave === 'zip' ? 'folder_zip' : a.clave === 'pdf' ? 'picture_as_pdf' : 'description' }}</mat-icon>
                  <span>
                    <strong>{{ a.nombre }}</strong>
                    @if (a.nota) {
                      <small>{{ a.nota }}</small>
                    }
                  </span>
                </label>
              }
            </div>
          }

          <div class="titulo-mensaje">
            <h3><mat-icon>drafts</mat-icon> Mensaje</h3>
            <button mat-button type="button" erpAtajo="E" erpAtajoEtiqueta="Editar mensaje" (click)="editando.set(!editando())">
              <mat-icon>{{ editando() ? 'visibility' : 'edit' }}</mat-icon>
              {{ editando() ? 'Ver cómo queda' : 'Editar mensaje' }}
            </button>
          </div>
          @if (editando()) {
            <mat-form-field subscriptSizing="dynamic" class="html">
              <mat-label>HTML del mensaje</mat-label>
              <textarea matInput name="html" rows="14" [ngModel]="html()" (ngModelChange)="html.set($event)"></textarea>
            </mat-form-field>
          } @else {
            <iframe class="vista" sandbox="" title="Vista previa del correo" [srcdoc]="htmlSeguro()"></iframe>
          }

          <div class="acciones">
            <button mat-flat-button type="submit" erpAtajo="G" [disabled]="ocupado() || !d.disponible">
              <mat-icon>send</mat-icon> Enviar
            </button>
            <button mat-button type="button" (click)="cerrar.emit()">Cancelar</button>
          </div>

          <h3><mat-icon>history</mat-icon> Envíos de este documento</h3>
          @if (d.historial.length === 0) {
            <p class="vacio">Todavía no se ha enviado por correo desde la web.</p>
          } @else {
            <ul class="historial">
              @for (h of d.historial; track h.id) {
                <li [class]="h.estado">
                  <mat-icon [matTooltip]="estado(h.estado)">{{ icono(h.estado) }}</mat-icon>
                  <div>
                    <strong>{{ h.para }}</strong>
                    <span>{{ estado(h.estado) }} · {{ h.enviado ?? h.creado }}{{ h.usuario ? ' · ' + h.usuario : '' }}</span>
                    @if (h.estado === 'fallido' && h.ultimoError) {
                      <small>{{ h.ultimoError }}</small>
                    }
                  </div>
                </li>
              }
            </ul>
            <a class="todos" routerLink="/m/correo-envios">Ver todos los envíos de correo</a>
          }
        </form>
      }
    </ng-template>
  `,
  styles: `
    .enviar {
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
    .copias {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0.5rem;
    }
    .mas {
      align-self: flex-start;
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
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr));
      gap: 0.5rem;
    }
    .adjunto {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      padding: 0.3rem 0.6rem 0.3rem 0.2rem;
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
    .adjunto span {
      display: flex;
      flex-direction: column;
      min-width: 0;
    }
    .adjunto strong {
      overflow-wrap: anywhere;
      font-weight: 500;
    }
    .adjunto small {
      color: var(--mat-sys-on-surface-variant);
    }
    .titulo-mensaje {
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .vista {
      width: 100%;
      height: 26rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: #fff;
    }
    .html textarea {
      font-family: ui-monospace, monospace;
      font-size: 0.8rem;
    }
    .acciones {
      display: flex;
      gap: 0.5rem;
    }
    .vacio {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
    }
    .historial {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 0.35rem;
    }
    .historial li {
      display: flex;
      gap: 0.5rem;
      padding: 0.4rem 0.6rem;
      border-left: 3px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface-container-low);
    }
    .historial li.enviado {
      border-color: #2e7d32;
    }
    .historial li.enviado mat-icon {
      color: #2e7d32;
    }
    .historial li.fallido {
      border-color: var(--mat-sys-error);
    }
    .historial li.fallido mat-icon {
      color: var(--mat-sys-error);
    }
    .historial div {
      display: flex;
      flex-direction: column;
      min-width: 0;
    }
    .historial span,
    .historial small {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .todos {
      align-self: flex-start;
      font-size: 0.85rem;
    }
  `,
})
export class EnviarCorreo implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly avisos = inject(MatSnackBar);
  private readonly sanitizer = inject(DomSanitizer);

  /** Ruta del documento, p. ej. /api/web/facturas/10/correo. */
  readonly url = input.required<string>();
  /** Texto bajo el título (la referencia del documento). */
  readonly documento = input('');
  /** Dentro de la ficha (en su pestaña), sin panel propio. */
  readonly incrustado = input(false);
  readonly cerrar = output<void>();
  readonly enviado = output<void>();

  readonly datos = signal<PreparacionCorreo | null>(null);
  readonly cargando = signal(false);
  readonly ocupado = signal(false);
  readonly error = signal<string | null>(null);
  readonly conCopias = signal(false);
  readonly editando = signal(false);
  readonly elegidos = signal<Set<string>>(new Set());
  readonly html = signal('');
  readonly htmlSeguro = computed<SafeHtml>(() =>
    // El mensaje se muestra en un iframe sin permisos (sandbox=""): no ejecuta nada.
    this.sanitizer.bypassSecurityTrustHtml(this.html()),
  );

  para = '';
  cc = '';
  cco = '';
  asunto = '';

  ngOnInit(): void {
    void this.cargar(null, true);
  }

  private async cargar(idPlantilla: number | null, inicial: boolean) {
    this.cargando.set(true);
    try {
      const d = await firstValueFrom(
        this.http.get<PreparacionCorreo>(this.url(), {
          params: idPlantilla ? { plantilla: idPlantilla } : {},
        }),
      );
      this.datos.set(d);
      if (inicial) this.para = d.para.join(', ');
      this.asunto = d.asunto;
      this.html.set(d.html);
      this.elegidos.set(new Set(d.adjuntos.filter((a) => a.marcado).map((a) => a.clave)));
      this.error.set(null);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  /** 0 es la sugerida por el ERP (mat-select no muestra una opción con valor null). */
  cambiarPlantilla(id: number): void {
    void this.cargar(id || null, false);
  }

  alternar(clave: string): void {
    const s = new Set(this.elegidos());
    if (s.has(clave)) s.delete(clave);
    else s.add(clave);
    this.elegidos.set(s);
  }

  icono(estado: string): string {
    return ICONO[estado] ?? 'mail';
  }

  estado(estado: string): string {
    return ESTADOS_ENVIO[estado as keyof typeof ESTADOS_ENVIO] ?? estado;
  }

  async enviar(): Promise<void> {
    if (this.ocupado() || !this.datos()?.disponible) return;
    this.ocupado.set(true);
    try {
      const r = await firstValueFrom(
        this.http.post<{ mensaje: string }>(this.url(), {
          para: this.para,
          cc: this.cc,
          cco: this.cco,
          asunto: this.asunto,
          html: this.html(),
          adjuntos: [...this.elegidos()],
        }),
      );
      this.avisos.open(r.mensaje, 'Cerrar', { duration: 5000 });
      this.enviado.emit();
      this.cerrar.emit();
    } catch (e) {
      this.avisos.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    } finally {
      this.ocupado.set(false);
    }
  }
}
