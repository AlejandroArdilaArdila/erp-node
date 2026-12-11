import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { DomSanitizer, type SafeHtml } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import {
  FilterService,
  GridModule,
  type RecordClickEventArgs,
  ResizeService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { descargarArchivo } from '../../nucleo/descargar-archivo';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { CorreoApi, type EnvioCorreo, ESTADOS_ENVIO, type EstadoEnvio } from './correo-api';

type Fila = EnvioCorreo & { estadoTexto: string; documento: string };
type Detalle = EnvioCorreo & { html: string };

const dia = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const ICONO_ESTADO: Record<EstadoEnvio, string> = {
  pendiente: 'schedule_send',
  enviando: 'send',
  enviado: 'mark_email_read',
  fallido: 'error',
  cancelado: 'cancel_schedule_send',
};

/** Tamaño legible de un adjunto. */
export const tamano = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1048576
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / 1048576).toFixed(1).replace('.', ',')} MB`;

/**
 * Administración · Envíos de correo: la cola y el historial de lo que envía el ERP (facturas,
 * recibos, egresos…), con su estado, reintentos y errores. El detalle muestra el correo tal como
 * salió, sus adjuntos y permite reenviarlo o cancelarlo. «Nuevo correo» escribe uno a mano.
 * Mientras haya correos en cola, la pantalla se actualiza sola.
 *
 * Atajos: D desde, H hasta, T tipo, B consultar, N nuevo correo; en el detalle R reenviar y
 * C cancelar; en el nuevo correo G (o Ctrl+S) enviar.
 */
@Component({
  selector: 'erp-envios-correo',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    DecimalPipe,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    MatTooltipModule,
    PanelLateral,
    RouterLink,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>outgoing_mail</mat-icon> Envíos de correo</h1>
      <mat-form-field class="fecha" subscriptSizing="dynamic">
        <mat-label>Desde</mat-label>
        <input
          matInput
          erpAtajo="D"
          type="date"
          [ngModel]="desde()"
          (ngModelChange)="desde.set($event)"
          (keydown.enter)="cargar()"
        />
      </mat-form-field>
      <mat-form-field class="fecha" subscriptSizing="dynamic">
        <mat-label>Hasta</mat-label>
        <input
          matInput
          erpAtajo="H"
          type="date"
          [ngModel]="hasta()"
          (ngModelChange)="hasta.set($event)"
          (keydown.enter)="cargar()"
        />
      </mat-form-field>
      <mat-form-field class="tipo" subscriptSizing="dynamic">
        <mat-label>Documento</mat-label>
        <mat-select erpAtajo="T" [value]="tipo()" (selectionChange)="tipo.set($event.value); cargar()">
          <mat-option value="">Todos</mat-option>
          @for (t of tipos(); track t.tipo) {
            <mat-option [value]="t.tipo">{{ t.nombre }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <button mat-stroked-button type="button" erpAtajo="B" [disabled]="ocupado()" (click)="cargar()">
        <mat-icon>search</mat-icon> Consultar
      </button>
      <button mat-flat-button type="button" erpAtajo="N" [disabled]="!instalado()" (click)="nuevo()">
        <mat-icon>edit</mat-icon> Nuevo correo
      </button>
    </header>

    @if (!instalado()) {
      <div class="aviso" role="status">
        <mat-icon>info</mat-icon>
        <span>
          El correo todavía no está configurado. Configure las cuentas en
          <a routerLink="/m/correo">Administración › Correo</a>.
        </span>
      </div>
    }

    <div class="tarjetas" role="group" aria-label="Filtrar por estado">
      @for (t of tarjetas(); track t.clave) {
        <button
          type="button"
          [class]="'tarjeta ' + t.clave"
          [class.activa]="estado() === t.clave"
          [attr.aria-pressed]="estado() === t.clave"
          (click)="filtrarEstado(t.clave)"
        >
          <mat-icon>{{ t.icono }}</mat-icon>
          <div>
            <strong>{{ t.cantidad | number }}</strong>
            <span>{{ t.texto }}</span>
          </div>
          <div class="barra" [style.width.%]="t.porcentaje"></div>
        </button>
      }
    </div>

    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (truncado()) {
      <div class="aviso" role="status">
        <mat-icon>info</mat-icon> Se muestran los {{ filas().length | number }} más recientes de
        {{ total() | number }}: acorte las fechas para ver el resto.
      </div>
    }

    <div class="contenedor-grilla" [class.cargando]="ocupado()">
      <ejs-grid
        #grilla
        erpVistaGrilla="correo-envios"
        #vista="vistaGrilla"
        [dataSource]="filas()"
        locale="es"
        height="100%"
        [allowSorting]="true"
        [allowFiltering]="true"
        [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
        [allowResizing]="true"
        [showColumnChooser]="true"
        gridLines="Both"
        [enableHover]="true"
        [urlFila]="sinVentana"
        (clicFila)="abrir($event)"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="0"
            [exportable]="true"
            [ocupado]="ocupado()"
            (recargar)="cargar()"
            (quitarFiltros)="grilla.clearFiltering()"
          >
            @if (enCola() > 0) {
              <span class="vivo" matTooltip="La lista se actualiza sola mientras haya correos en cola">
                <span class="punto"></span> {{ enCola() }} en cola
              </span>
            }
          </erp-barra-grilla>
        </ng-template>
        <e-columns>
          <e-column field="creado" headerText="Fecha" width="150" />
          <e-column field="estadoTexto" headerText="Estado" width="150">
            <ng-template #template let-f>
              <span [class]="'estado ' + f.estado">
                <mat-icon>{{ icono(f.estado) }}</mat-icon> {{ f.estadoTexto }}
                @if (f.intentos > 1 || (f.estado === 'pendiente' && f.intentos > 0)) {
                  <small>· {{ f.intentos }} int.</small>
                }
              </span>
            </ng-template>
          </e-column>
          <e-column field="documento" headerText="Documento" width="210" />
          <e-column field="para" headerText="Para" width="230" />
          <e-column field="asunto" headerText="Asunto" width="300">
            <ng-template #template let-f>
              <span class="asunto">
                @if (f.adjuntos.length) {
                  <mat-icon class="clip" [matTooltip]="f.adjuntos.length + ' adjunto(s)'">attach_file</mat-icon>
                }
                {{ f.asunto }}
              </span>
            </ng-template>
          </e-column>
          <e-column field="remitente" headerText="Desde" width="220" />
          <e-column field="usuario" headerText="Usuario" width="160" />
          <e-column field="ultimoError" headerText="Último error" width="320" />
        </e-columns>
      </ejs-grid>
    </div>

    @if (detalle(); as d) {
      <erp-panel-lateral [titulo]="d.asunto" [subtitulo]="d.documento" (cerrar)="detalle.set(null)">
        <div class="detalle">
          <div [class]="'banda ' + d.estado">
            <mat-icon>{{ icono(d.estado) }}</mat-icon>
            <div>
              <strong>{{ d.estadoTexto }}</strong>
              <span>{{ explicacion(d) }}</span>
            </div>
          </div>

          @if (d.ultimoError && d.estado !== 'enviado') {
            <div class="error-envio"><mat-icon>report</mat-icon> {{ d.ultimoError }}</div>
          }

          <dl class="datos">
            <dt>De</dt>
            <dd>{{ d.remitente }}</dd>
            <dt>Para</dt>
            <dd>{{ d.para }}</dd>
            @if (d.cc) {
              <dt>CC</dt>
              <dd>{{ d.cc }}</dd>
            }
            @if (d.cco) {
              <dt>CCO</dt>
              <dd>{{ d.cco }}</dd>
            }
            <dt>Documento</dt>
            <dd>{{ d.documento }}</dd>
            <dt>Encolado</dt>
            <dd>{{ d.creado }}{{ d.usuario ? ' · ' + d.usuario : '' }}</dd>
            @if (d.enviado) {
              <dt>Enviado</dt>
              <dd>{{ d.enviado }}</dd>
            }
            <dt>Intentos</dt>
            <dd>{{ d.intentos }}</dd>
          </dl>

          @if (d.adjuntos.length) {
            <h3><mat-icon>attach_file</mat-icon> Adjuntos</h3>
            <div class="adjuntos">
              @for (a of d.adjuntos; track $index) {
                <button type="button" class="adjunto" (click)="descargar(d.id, $index)">
                  <mat-icon>{{ a.nombre.toLowerCase().endsWith('.pdf') ? 'picture_as_pdf' : a.nombre.toLowerCase().endsWith('.zip') ? 'folder_zip' : 'description' }}</mat-icon>
                  <span>{{ a.nombre }}</span>
                  <small>{{ tamano(a.bytes) }}</small>
                  <mat-icon class="bajar">download</mat-icon>
                </button>
              }
            </div>
          }

          <h3><mat-icon>drafts</mat-icon> Mensaje</h3>
          <iframe class="vista" sandbox="" title="Mensaje del correo" [srcdoc]="htmlSeguro()"></iframe>

          <div class="acciones">
            @if (d.estado === 'pendiente') {
              <button mat-stroked-button type="button" class="peligro" erpAtajo="C" [disabled]="ocupado()" (click)="cancelar(d)">
                <mat-icon>cancel_schedule_send</mat-icon> Cancelar envío
              </button>
            } @else if (d.estado !== 'enviando') {
              <button mat-flat-button type="button" erpAtajo="R" [disabled]="ocupado()" (click)="reenviar(d)">
                <mat-icon>forward_to_inbox</mat-icon> Reenviar
              </button>
            }
          </div>
        </div>
      </erp-panel-lateral>
    }

    @if (redactando()) {
      <erp-panel-lateral titulo="Nuevo correo" subtitulo="Sale por la cuenta de «Otros avisos»" (cerrar)="redactando.set(false)">
        <form class="redactar" (ngSubmit)="enviar()">
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Para</mat-label>
            <input matInput name="para" [(ngModel)]="m.para" required autocomplete="off" />
            <mat-hint>Varios correos separados por coma o punto y coma.</mat-hint>
          </mat-form-field>
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>CC (opcional)</mat-label>
            <input matInput name="cc" [(ngModel)]="m.cc" autocomplete="off" />
          </mat-form-field>
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Asunto</mat-label>
            <input matInput name="asunto" [(ngModel)]="m.asunto" required maxlength="255" />
          </mat-form-field>
          <mat-form-field subscriptSizing="dynamic" class="mensaje">
            <mat-label>Mensaje</mat-label>
            <textarea matInput name="mensaje" [(ngModel)]="m.mensaje" required rows="12"></textarea>
          </mat-form-field>
          <div class="acciones">
            <button mat-flat-button type="submit" erpAtajo="G" [disabled]="ocupado()">
              <mat-icon>send</mat-icon> Enviar
            </button>
            <button mat-button type="button" (click)="redactando.set(false)">Cancelar</button>
          </div>
        </form>
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
      min-height: 28rem;
    }
    .cabecera {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.75rem;
    }
    h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0 auto 0 0;
      font-size: 1.5rem;
    }
    h1 mat-icon {
      color: var(--mat-sys-primary);
    }
    .fecha {
      width: 10.5rem;
    }
    .tipo {
      width: 15rem;
    }
    .tarjetas {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
      gap: 0.5rem;
    }
    .tarjeta {
      --tono: var(--mat-sys-primary);
      position: relative;
      display: flex;
      align-items: center;
      gap: 0.6rem;
      padding: 0.55rem 0.8rem 0.7rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
      color: var(--tono);
      font: inherit;
      text-align: left;
      cursor: pointer;
      overflow: hidden;
      transition:
        background 0.15s,
        border-color 0.15s;
    }
    .tarjeta:hover {
      background: color-mix(in srgb, var(--tono) 6%, var(--mat-sys-surface-container-low));
    }
    .tarjeta.activa {
      border-color: var(--tono);
      background: color-mix(in srgb, var(--tono) 10%, var(--mat-sys-surface));
      box-shadow: inset 0 0 0 1px var(--tono);
    }
    .tarjeta > div:not(.barra) {
      display: flex;
      flex-direction: column;
    }
    .tarjeta strong {
      font-size: 1.35rem;
      color: var(--mat-sys-on-surface);
      font-variant-numeric: tabular-nums;
    }
    .tarjeta span {
      font-size: 0.78rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .tarjeta mat-icon {
      font-size: 1.6rem;
      width: 1.6rem;
      height: 1.6rem;
    }
    .barra {
      position: absolute;
      left: 0;
      bottom: 0;
      height: 4px;
      background: var(--tono);
      transition: width 0.3s;
    }
    .pendiente {
      --tono: #8a5200;
    }
    .enviado {
      --tono: #14662f;
    }
    .fallido {
      --tono: var(--mat-sys-error);
    }
    .cancelado {
      --tono: #5f6368;
    }
    .enviando {
      --tono: #3c5aa6;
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
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
    }
    .contenedor-grilla {
      flex: 1;
      min-height: 0;
      transition: opacity 0.15s;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
    .estado {
      display: inline-flex;
      align-items: center;
      gap: 0.3rem;
      padding: 0.1rem 0.5rem 0.1rem 0.35rem;
      font-size: 0.8rem;
      white-space: nowrap;
      color: var(--tono);
      background: color-mix(in srgb, var(--tono) 13%, transparent);
    }
    .estado mat-icon {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
    }
    .estado small {
      color: var(--mat-sys-on-surface-variant);
    }
    .asunto {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
    }
    .clip {
      flex: none;
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .vivo {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      margin-left: 0.5rem;
      font-size: 0.82rem;
      color: #8a5200;
    }
    .punto {
      width: 0.55rem;
      height: 0.55rem;
      border-radius: 50%;
      background: #b26a00;
      animation: latido 1.4s ease-in-out infinite;
    }
    @keyframes latido {
      50% {
        opacity: 0.25;
      }
    }
    .detalle,
    .redactar {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }
    .banda {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      padding: 0.75rem 1rem;
      border-left: 4px solid var(--tono);
      background: color-mix(in srgb, var(--tono) 9%, var(--mat-sys-surface));
    }
    .banda mat-icon {
      color: var(--tono);
      font-size: 1.8rem;
      width: 1.8rem;
      height: 1.8rem;
    }
    .banda div {
      display: flex;
      flex-direction: column;
    }
    .banda span {
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .error-envio {
      display: flex;
      gap: 0.5rem;
      padding: 0.6rem 0.8rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
      font-size: 0.9rem;
    }
    .datos {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.35rem 1rem;
      margin: 0;
    }
    .datos dt {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.82rem;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      padding-top: 0.1rem;
    }
    .datos dd {
      margin: 0;
      word-break: break-word;
    }
    h3 {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0.5rem 0 0;
      font-size: 0.85rem;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--mat-sys-on-surface-variant);
    }
    h3 mat-icon {
      font-size: 1.1rem;
      width: 1.1rem;
      height: 1.1rem;
    }
    .adjuntos {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
    }
    .adjunto {
      display: inline-flex;
      align-items: center;
      gap: 0.45rem;
      padding: 0.45rem 0.7rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
      font: inherit;
      color: var(--mat-sys-on-surface);
      cursor: pointer;
    }
    .adjunto:hover {
      border-color: var(--mat-sys-primary);
    }
    .adjunto mat-icon {
      color: var(--mat-sys-primary);
    }
    .adjunto small {
      color: var(--mat-sys-on-surface-variant);
    }
    .adjunto .bajar {
      font-size: 1.1rem;
      width: 1.1rem;
      height: 1.1rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .vista {
      width: 100%;
      min-height: 22rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: #fff;
    }
    .acciones {
      display: flex;
      gap: 0.5rem;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    .mensaje textarea {
      min-height: 14rem;
    }
  `,
})
export class EnviosCorreo implements OnInit {
  private readonly api = inject(CorreoApi);
  private readonly http = inject(HttpClient);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  private readonly sanitizer = inject(DomSanitizer);

  protected readonly tamano = tamano;
  protected readonly sinVentana = () => null;
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly instalado = signal(true);
  protected readonly desde = signal(dia(new Date(Date.now() - 6 * 86_400_000)));
  protected readonly hasta = signal(dia(new Date()));
  protected readonly tipo = signal('');
  protected readonly estado = signal<'' | EstadoEnvio>('');
  protected readonly tipos = signal<Array<{ tipo: string; nombre: string }>>([]);
  protected readonly filas = signal<Fila[]>([]);
  protected readonly total = signal(0);
  private readonly conteos = signal<Record<string, number>>({});
  protected readonly detalle = signal<(Detalle & { estadoTexto: string; documento: string }) | null>(
    null,
  );
  protected readonly redactando = signal(false);
  protected m = { para: '', cc: '', asunto: '', mensaje: '' };

  protected readonly truncado = computed(() => this.total() > this.filas().length);
  protected readonly enCola = computed(
    () => (this.conteos()['pendiente'] ?? 0) + (this.conteos()['enviando'] ?? 0),
  );
  protected readonly htmlSeguro = computed<SafeHtml>(() =>
    // Se muestra en un iframe con sandbox vacío: sin scripts, formularios ni acceso a la página.
    this.sanitizer.bypassSecurityTrustHtml(this.detalle()?.html ?? ''),
  );
  protected readonly tarjetas = computed(() => {
    const c = this.conteos();
    const todos = Object.values(c).reduce((a, b) => a + b, 0);
    const pct = (n: number) => (todos ? Math.round((n * 100) / todos) : 0);
    const enCola = (c['pendiente'] ?? 0) + (c['enviando'] ?? 0);
    return [
      { clave: '' as const, texto: 'Todos', icono: 'all_inbox', cantidad: todos, porcentaje: 100 },
      { clave: 'pendiente' as const, texto: 'En cola', icono: 'schedule_send', cantidad: enCola, porcentaje: pct(enCola) },
      { clave: 'enviado' as const, texto: 'Enviados', icono: 'mark_email_read', cantidad: c['enviado'] ?? 0, porcentaje: pct(c['enviado'] ?? 0) },
      { clave: 'fallido' as const, texto: 'Fallidos', icono: 'error', cantidad: c['fallido'] ?? 0, porcentaje: pct(c['fallido'] ?? 0) },
      { clave: 'cancelado' as const, texto: 'Cancelados', icono: 'cancel_schedule_send', cantidad: c['cancelado'] ?? 0, porcentaje: pct(c['cancelado'] ?? 0) },
    ];
  });

  constructor() {
    inject(Syncfusion).preparar();
    // Mientras haya correos en cola, se actualiza sola cada 10 s.
    const reloj = setInterval(() => {
      if (this.enCola() > 0 && !this.ocupado() && !document.hidden) void this.cargar(true);
    }, 10_000);
    inject(DestroyRef).onDestroy(() => clearInterval(reloj));
  }

  ngOnInit(): void {
    void this.cargar();
  }

  protected icono(e: EstadoEnvio): string {
    return ICONO_ESTADO[e] ?? 'mail';
  }

  protected explicacion(d: EnvioCorreo): string {
    switch (d.estado) {
      case 'pendiente':
        return d.proximoIntento
          ? `Falló el intento ${d.intentos}; se reintenta el ${d.proximoIntento}.`
          : 'Sale en unos segundos.';
      case 'enviando':
        return 'Se está enviando en este momento.';
      case 'enviado':
        return `Entregado al proveedor de correo el ${d.enviado ?? ''}.`;
      case 'fallido':
        return d.intentos > 1
          ? `No se pudo enviar después de ${d.intentos} intentos.`
          : 'No se pudo enviar.';
      case 'cancelado':
        return 'Se canceló antes de salir.';
    }
  }

  private aFila(e: EnvioCorreo): Fila {
    return {
      ...e,
      estadoTexto: ESTADOS_ENVIO[e.estado] ?? e.estado,
      documento: e.refDocumento ? `${e.tipoNombre} · ${e.refDocumento}` : e.tipoNombre,
    };
  }

  protected filtrarEstado(e: '' | EstadoEnvio): void {
    this.estado.set(this.estado() === e ? '' : e);
    void this.cargar();
  }

  protected async cargar(silencioso = false): Promise<void> {
    if (this.ocupado()) return;
    if (!silencioso) this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.envios({
        desde: this.desde(),
        hasta: this.hasta(),
        estado: this.estado(),
        tipo: this.tipo(),
      });
      this.instalado.set(r.instalado);
      this.tipos.set(r.tipos);
      this.filas.set(r.filas.map((e) => this.aFila(e)));
      this.total.set(r.total);
      this.conteos.set(r.conteos);
      const d = this.detalle();
      if (d) {
        const nueva = r.filas.find((x) => x.id === d.id);
        if (nueva && nueva.estado !== d.estado) await this.verDetalle(d.id);
      }
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected abrir(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    if (f) void this.verDetalle(f.id);
  }

  private async verDetalle(id: number): Promise<void> {
    try {
      const d = await this.api.envio(id);
      this.redactando.set(false);
      this.detalle.set({ ...this.aFila(d), html: d.html });
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    }
  }

  protected async descargar(id: number, indice: number): Promise<void> {
    try {
      await descargarArchivo(this.http, this.api.urlAdjunto(id, indice));
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    }
  }

  protected async reenviar(d: EnvioCorreo): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Reenviar correo',
      mensaje: `Se enviará de nuevo «${d.asunto}» a ${d.para}, con los mismos adjuntos. El envío original queda en el historial.`,
      aceptar: 'Reenviar',
      icono: 'forward_to_inbox',
    });
    if (!ok) return;
    await this.accion(() => this.api.reenviar(d.id));
  }

  protected async cancelar(d: EnvioCorreo): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Cancelar envío',
      mensaje: `«${d.asunto}» no se enviará a ${d.para}.`,
      aceptar: 'Cancelar envío',
      icono: 'cancel_schedule_send',
    });
    if (!ok) return;
    await this.accion(() => this.api.cancelar(d.id));
  }

  private async accion(fn: () => Promise<{ mensaje: string; id?: number }>): Promise<void> {
    this.ocupado.set(true);
    let id: number | undefined;
    try {
      const r = await fn();
      id = r.id;
      this.aviso.open(r.mensaje, 'Cerrar', { duration: 5000 });
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    } finally {
      this.ocupado.set(false);
    }
    const actual = this.detalle()?.id;
    await this.cargar();
    if (id !== undefined) await this.verDetalle(id);
    else if (actual !== undefined) await this.verDetalle(actual);
  }

  protected nuevo(): void {
    this.detalle.set(null);
    this.m = { para: '', cc: '', asunto: '', mensaje: '' };
    this.redactando.set(true);
  }

  protected async enviar(): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    try {
      const r = await this.api.nuevoEnvio(this.m);
      this.aviso.open(r.mensaje, 'Cerrar', { duration: 5000 });
      this.redactando.set(false);
      this.ocupado.set(false);
      this.estado.set('');
      this.hasta.set(dia(new Date()));
      await this.cargar();
      await this.verDetalle(r.id);
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    } finally {
      this.ocupado.set(false);
    }
  }
}
