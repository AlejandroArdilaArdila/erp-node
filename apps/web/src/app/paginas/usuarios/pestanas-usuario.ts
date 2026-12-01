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
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatPaginatorModule, type PageEvent } from '@angular/material/paginator';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { type GrupoFila, GruposApi } from './grupos-api';
import {
  type Documento,
  type EventoUsuario,
  PestanasUsuarioApi,
  type TokenApi,
} from './usuarios-api';

/** dd/mm/aaaa hh:mm de 'YYYY-MM-DD HH:mm:ss'. */
export function fechaHora(t: string | null): string {
  if (!t) return '—';
  const [d, h] = t.split(' ');
  const [a, m, dia] = (d ?? '').split('-');
  return `${dia}/${m}/${a}${h ? ` ${h.slice(0, 5)}` : ''}`;
}

/** "1,2 MB", "340 KB". */
export function tamanoLegible(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toLocaleString('es-CO', { maximumFractionDigits: 1 })} MB`;
}

/**
 * Notas de Dolibarr (editor enriquecido): HTML → texto para editarlo aquí. Las líneas se conservan;
 * el formato (negritas, colores) se pierde al guardar, por eso se avisa.
 */
export function htmlATexto(html: string | null): string {
  if (!html) return '';
  if (!/<[a-z][\s\S]*>/i.test(html)) return html;
  const doc = new DOMParser().parseFromString(
    html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h\d)>/gi, '\n'),
    'text/html',
  );
  return (doc.body.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim();
}

/** Texto → HTML simple (saltos de línea como <br>), como lo guarda el editor de Dolibarr. */
export function textoAHtml(texto: string): string | null {
  const t = texto.trim();
  if (!t) return null;
  const escapar = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  return escapar(t).replace(/\r?\n/g, '<br>\n');
}

const estilosComunes = `
  :host { display: block; }
  .error { display: flex; gap: 0.5rem; align-items: center; color: var(--mat-sys-error); }
  .aviso { display: flex; gap: 0.5rem; align-items: center; padding: 0.6rem 0.9rem;
    border-radius: var(--mat-sys-corner-medium); background: var(--mat-sys-secondary-container);
    color: var(--mat-sys-on-secondary-container); }
  .vacio { color: var(--mat-sys-on-surface-variant); }
  .lista { list-style: none; margin: 0; padding: 0; }
  .lista li { display: flex; align-items: center; gap: 0.75rem; padding: 0.55rem 0;
    border-bottom: 1px solid var(--mat-sys-outline-variant); }
  .lista li:last-child { border-bottom: 0; }
  .lista .texto { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .lista .secundario { font-size: 0.8rem; color: var(--mat-sys-on-surface-variant); }
  .lista .icono { color: var(--mat-sys-on-surface-variant); flex: none; }
  .barra { display: flex; flex-wrap: wrap; align-items: center; gap: 0.75rem; margin: 0.5rem 0 1rem; }
`;

/** Pestaña Grupos: a qué grupos pertenece y agregar/quitar. */
@Component({
  selector: 'erp-grupos-usuario',
  imports: [
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <p class="vacio">Los permisos de cada grupo se suman a los del usuario.</p>
    @if (editable()) {
      <div class="barra">
        <mat-form-field subscriptSizing="dynamic">
          <mat-label>Agregar a un grupo</mat-label>
          <mat-select [ngModel]="elegido()" (ngModelChange)="elegido.set($event)">
            @for (g of disponibles(); track g.id) {
              <mat-option [value]="g.id">{{ g.nombre }}</mat-option>
            } @empty {
              <mat-option disabled>No hay más grupos</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <button mat-flat-button (click)="agregar()" [disabled]="!elegido() || ocupado()">
          <mat-icon>group_add</mat-icon> Agregar
        </button>
      </div>
    }
    <ul class="lista">
      @for (g of grupos(); track g.id) {
        <li>
          <mat-icon class="icono">groups</mat-icon>
          <div class="texto">
            <span>{{ g.nombre }}</span>
          </div>
          @if (editable()) {
            <button
              mat-icon-button
              (click)="quitar(g.id, g.nombre)"
              [disabled]="ocupado()"
              [attr.aria-label]="'Quitar del grupo ' + g.nombre"
              matTooltip="Quitar del grupo"
            >
              <mat-icon>close</mat-icon>
            </button>
          }
        </li>
      } @empty {
        <li class="vacio">No pertenece a ningún grupo.</li>
      }
    </ul>
  `,
  styles: estilosComunes,
})
export class GruposUsuario {
  private readonly api = inject(PestanasUsuarioApi);
  private readonly gruposApi = inject(GruposApi);
  private readonly sesion = inject(SesionService);

  readonly idUsuario = input.required<number>();

  protected readonly grupos = signal<Array<{ id: number; nombre: string }>>([]);
  protected readonly todos = signal<GrupoFila[]>([]);
  protected readonly elegido = signal<number | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly editable = computed(() => {
    const yo = this.sesion.usuario();
    if (!this.sesion.tiene('user.user.creer')) return false;
    // Un no administrador no cambia sus propios grupos (lo valida también la API).
    return !!yo && (yo.admin || yo.id !== this.idUsuario());
  });
  protected readonly disponibles = computed(() => {
    const ya = new Set(this.grupos().map((g) => g.id));
    return this.todos().filter((g) => !ya.has(g.id));
  });

  constructor() {
    effect(() => {
      const id = this.idUsuario();
      untracked(() => void this.ejecutar(() => this.cargar(id)));
    });
  }

  private async cargar(id: number): Promise<void> {
    const [grupos, todos] = await Promise.all([this.api.grupos(id), this.gruposApi.listar()]);
    this.grupos.set(grupos);
    this.todos.set(todos);
  }

  protected async agregar(): Promise<void> {
    const g = this.elegido();
    if (!g) return;
    await this.ejecutar(async () => {
      await this.api.agregarAGrupo(this.idUsuario(), g);
      this.elegido.set(null);
      await this.cargar(this.idUsuario());
    });
  }

  protected async quitar(idGrupo: number, _nombre: string): Promise<void> {
    await this.ejecutar(async () => {
      await this.api.quitarDeGrupo(this.idUsuario(), idGrupo);
      await this.cargar(this.idUsuario());
    });
  }

  private async ejecutar(trabajo: () => Promise<void>): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await trabajo();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}

/** Pestaña Notas: pública y privada. */
@Component({
  selector: 'erp-notas-usuario',
  imports: [
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (teniaFormato()) {
      <p class="aviso">
        <mat-icon>info</mat-icon> Estas notas tenían formato (negritas, colores) en Dolibarr; aquí
        se editan como texto y al guardar el formato se pierde.
      </p>
    }
    <mat-form-field class="ancho">
      <mat-label>Nota pública</mat-label>
      <textarea
        matInput
        rows="6"
        [ngModel]="publica()"
        (ngModelChange)="publica.set($event); sucio.set(true)"
        [readonly]="!editable()"
      ></textarea>
      <mat-hint>Visible para quien vea la ficha.</mat-hint>
    </mat-form-field>
    <mat-form-field class="ancho">
      <mat-label>Nota privada</mat-label>
      <textarea
        matInput
        rows="6"
        [ngModel]="privada()"
        (ngModelChange)="privada.set($event); sucio.set(true)"
        [readonly]="!editable()"
      ></textarea>
      <mat-hint>Solo para quienes administran usuarios.</mat-hint>
    </mat-form-field>
    @if (editable()) {
      <div class="pie">
        <button mat-flat-button (click)="guardar()" [disabled]="!sucio() || ocupado()">
          <mat-icon>save</mat-icon> Guardar notas
        </button>
      </div>
    }
  `,
  styles: `
    ${estilosComunes}
    .ancho {
      width: 100%;
      margin-top: 0.75rem;
    }
    .pie {
      display: flex;
      justify-content: flex-end;
      margin-top: 0.5rem;
    }
  `,
})
export class NotasUsuario {
  private readonly api = inject(PestanasUsuarioApi);
  private readonly aviso = inject(MatSnackBar);

  readonly idUsuario = input.required<number>();

  protected readonly publica = signal('');
  protected readonly privada = signal('');
  protected readonly editable = signal(false);
  protected readonly teniaFormato = signal(false);
  protected readonly sucio = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    effect(() => {
      const id = this.idUsuario();
      untracked(() => void this.cargar(id));
    });
  }

  private async cargar(id: number): Promise<void> {
    this.ocupado.set(true);
    try {
      const n = await this.api.notas(id);
      const conFormato = (h: string | null) =>
        !!h && /<(b|strong|i|em|span|font|u|a|img|table)\b/i.test(h);
      this.teniaFormato.set(conFormato(n.publica) || conFormato(n.privada));
      this.publica.set(htmlATexto(n.publica));
      this.privada.set(htmlATexto(n.privada));
      this.editable.set(n.editable);
      this.sucio.set(false);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async guardar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await this.api.guardarNotas(
        this.idUsuario(),
        textoAHtml(this.publica()),
        textoAHtml(this.privada()),
      );
      this.sucio.set(false);
      this.teniaFormato.set(false);
      this.aviso.open('Notas guardadas.', 'Cerrar', { duration: 3000 });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}

/** Pestaña Documentos: archivos del usuario (carpeta de Dolibarr). */
@Component({
  selector: 'erp-documentos-usuario',
  imports: [MatButtonModule, MatIconModule, MatProgressBarModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (editable()) {
      <div
        class="zona"
        [class.encima]="encima()"
        (dragover)="$event.preventDefault(); encima.set(true)"
        (dragleave)="encima.set(false)"
        (drop)="soltar($event)"
      >
        <mat-icon>upload_file</mat-icon>
        <span>Arrastre un archivo aquí o</span>
        <button mat-stroked-button (click)="selector.click()" [disabled]="ocupado()">
          Elegir archivo
        </button>
        <input #selector type="file" hidden (change)="elegir(selector)" />
        <span class="limite">Máximo {{ tamano(maximo()) }}</span>
      </div>
    }
    <ul class="lista">
      @for (d of documentos(); track d.nombre) {
        <li>
          <mat-icon class="icono">{{ icono(d.nombre) }}</mat-icon>
          <div class="texto">
            <a [href]="url(d.nombre)" download>{{ d.nombre }}</a>
            <span class="secundario"
              >{{ tamano(d.tamano) }} · {{ fecha(d.fecha)
              }}{{ d.autor ? ' · ' + d.autor : '' }}</span
            >
          </div>
          <a
            mat-icon-button
            [href]="url(d.nombre)"
            download
            [attr.aria-label]="'Descargar ' + d.nombre"
            matTooltip="Descargar"
          >
            <mat-icon>download</mat-icon>
          </a>
          @if (editable()) {
            <button
              mat-icon-button
              (click)="eliminar(d.nombre)"
              [disabled]="ocupado()"
              [attr.aria-label]="'Eliminar ' + d.nombre"
              matTooltip="Eliminar"
            >
              <mat-icon>delete</mat-icon>
            </button>
          }
        </li>
      } @empty {
        <li class="vacio">No hay documentos.</li>
      }
    </ul>
  `,
  styles: `
    ${estilosComunes}
    .zona {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 0.75rem;
      padding: 1rem;
      margin: 0.5rem 0 1rem;
      border: 2px dashed var(--mat-sys-outline-variant);
      border-radius: var(--mat-sys-corner-medium);
      color: var(--mat-sys-on-surface-variant);
    }
    .zona.encima {
      border-color: var(--mat-sys-primary);
      background: color-mix(in srgb, var(--mat-sys-primary) 6%, transparent);
    }
    .limite {
      margin-left: auto;
      font-size: 0.8rem;
    }
    a {
      color: var(--mat-sys-primary);
    }
  `,
})
export class DocumentosUsuario {
  private readonly api = inject(PestanasUsuarioApi);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);

  readonly idUsuario = input.required<number>();

  protected readonly documentos = signal<Documento[]>([]);
  protected readonly editable = signal(false);
  protected readonly maximo = signal(2 * 1024 * 1024);
  protected readonly encima = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly tamano = tamanoLegible;
  protected readonly fecha = fechaHora;

  constructor() {
    effect(() => {
      const id = this.idUsuario();
      untracked(() => void this.ejecutar(() => this.api.documentos(id)));
    });
  }

  protected url(nombre: string): string {
    return this.api.urlDocumento(this.idUsuario(), nombre);
  }

  protected icono(nombre: string): string {
    const ext = nombre.split('.').pop()?.toLowerCase() ?? '';
    if (['pdf'].includes(ext)) return 'picture_as_pdf';
    if (['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext)) return 'image';
    if (['xls', 'xlsx', 'csv', 'ods'].includes(ext)) return 'table_view';
    return 'description';
  }

  protected soltar(e: DragEvent): void {
    e.preventDefault();
    this.encima.set(false);
    const archivo = e.dataTransfer?.files?.[0];
    if (archivo) void this.subir(archivo);
  }

  protected elegir(input: HTMLInputElement): void {
    const archivo = input.files?.[0];
    input.value = '';
    if (archivo) void this.subir(archivo);
  }

  private async subir(archivo: File): Promise<void> {
    if (archivo.size > this.maximo()) {
      this.error.set(`El archivo supera el máximo permitido (${tamanoLegible(this.maximo())}).`);
      return;
    }
    await this.ejecutar(() => this.api.subirDocumento(this.idUsuario(), archivo));
    if (!this.error()) this.aviso.open(`${archivo.name} subido.`, 'Cerrar', { duration: 3000 });
  }

  protected async eliminar(nombre: string): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar documento',
      mensaje: `¿Eliminar "${nombre}"? No se puede deshacer.`,
      aceptar: 'Eliminar',
      icono: 'delete',
      peligro: true,
    });
    if (ok) await this.ejecutar(() => this.api.eliminarDocumento(this.idUsuario(), nombre));
  }

  private async ejecutar(
    trabajo: () => Promise<{ documentos: Documento[]; editable: boolean; maximoBytes: number }>,
  ): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await trabajo();
      this.documentos.set(r.documentos);
      this.editable.set(r.editable);
      this.maximo.set(r.maximoBytes);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}

/** Pestaña Eventos: asignados al usuario (como Dolibarr) o sobre el usuario. */
@Component({
  selector: 'erp-eventos-usuario',
  imports: [
    MatButtonToggleModule,
    MatIconModule,
    MatPaginatorModule,
    MatProgressBarModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="barra">
      <mat-button-toggle-group
        [value]="filtro()"
        (change)="cambiarFiltro($event.value)"
        hideSingleSelectionIndicator
        aria-label="Eventos a mostrar"
      >
        <mat-button-toggle value="asignados">Asignados al usuario</mat-button-toggle>
        <mat-button-toggle value="sobre">Cambios en el usuario</mat-button-toggle>
      </mat-button-toggle-group>
    </div>
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <ul class="lista">
      @for (e of eventos(); track e.id) {
        <li>
          <mat-icon class="icono">{{
            e.codigo?.startsWith('AC_USER') ? 'manage_accounts' : 'event'
          }}</mat-icon>
          <div class="texto">
            <span>{{ e.titulo }}</span>
            <span class="secundario">
              {{ fecha(e.fecha) }}{{ e.tipo ? ' · ' + e.tipo : ''
              }}{{ e.autor ? ' · por ' + e.autor : '' }}{{ e.tercero ? ' · ' + e.tercero : '' }}
            </span>
            @if (e.nota) {
              <span class="nota">{{ e.nota }}</span>
            }
          </div>
        </li>
      } @empty {
        <li class="vacio">No hay eventos.</li>
      }
    </ul>
    @if (total() > cantidad) {
      <mat-paginator
        [length]="total()"
        [pageSize]="cantidad"
        [pageIndex]="pagina()"
        [hidePageSize]="true"
        (page)="paginar($event)"
        aria-label="Páginas de eventos"
      />
    }
  `,
  styles: `
    ${estilosComunes}
    .nota {
      white-space: pre-line;
      font-size: 0.82rem;
      margin-top: 0.2rem;
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class EventosUsuario {
  private readonly api = inject(PestanasUsuarioApi);

  readonly idUsuario = input.required<number>();

  protected readonly cantidad = 25;
  protected readonly filtro = signal<'asignados' | 'sobre'>('asignados');
  protected readonly pagina = signal(0);
  protected readonly eventos = signal<EventoUsuario[]>([]);
  protected readonly total = signal(0);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly fecha = fechaHora;

  constructor() {
    effect(() => {
      const id = this.idUsuario();
      const filtro = this.filtro();
      const pagina = this.pagina();
      untracked(() => void this.cargar(id, filtro, pagina));
    });
  }

  protected cambiarFiltro(f: 'asignados' | 'sobre'): void {
    this.filtro.set(f);
    this.pagina.set(0);
  }

  protected paginar(e: PageEvent): void {
    this.pagina.set(e.pageIndex);
  }

  private async cargar(id: number, filtro: 'asignados' | 'sobre', pagina: number): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.eventos(id, filtro, pagina * this.cantidad, this.cantidad);
      this.eventos.set(r.eventos);
      this.total.set(r.total);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}

/** Pestaña Tokens API: tokens de acceso (sin el token) y si tiene clave API del POS. */
@Component({
  selector: 'erp-tokens-usuario',
  imports: [MatButtonModule, MatIconModule, MatProgressBarModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <p class="aviso">
      <mat-icon>key</mat-icon>
      {{
        tieneClaveApi()
          ? 'Tiene clave API (DOLAPIKEY), la que usa el POS. Por seguridad no se muestra.'
          : 'No tiene clave API (DOLAPIKEY).'
      }}
    </p>
    <h3>Tokens de acceso</h3>
    <ul class="lista">
      @for (t of tokens(); track t.id) {
        <li>
          <mat-icon class="icono">vpn_key</mat-icon>
          <div class="texto">
            <span>{{ t.servicio ?? 'Token' }} ···{{ t.terminacion }}</span>
            <span class="secundario">
              Creado {{ fecha(t.creado) }} · último uso {{ fecha(t.ultimoUso) }} ·
              {{ t.usosTotales }} usos{{ t.vence ? ' · vence ' + fecha(t.vence) : ''
              }}{{ t.ipsPermitidas ? ' · IP: ' + t.ipsPermitidas : '' }}
            </span>
          </div>
          @if (editable()) {
            <button
              mat-icon-button
              (click)="revocar(t)"
              [disabled]="ocupado()"
              aria-label="Revocar token"
              matTooltip="Revocar"
            >
              <mat-icon>block</mat-icon>
            </button>
          }
        </li>
      } @empty {
        <li class="vacio">No tiene tokens de acceso.</li>
      }
    </ul>
  `,
  styles: `
    ${estilosComunes}
    h3 {
      margin: 1.25rem 0 0.25rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class TokensUsuario {
  private readonly api = inject(PestanasUsuarioApi);
  private readonly dialogo = inject(MatDialog);

  readonly idUsuario = input.required<number>();

  protected readonly tokens = signal<TokenApi[]>([]);
  protected readonly tieneClaveApi = signal(false);
  protected readonly editable = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly fecha = fechaHora;

  constructor() {
    effect(() => {
      const id = this.idUsuario();
      untracked(() => void this.ejecutar(() => this.api.tokens(id)));
    });
  }

  protected async revocar(t: TokenApi): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Revocar token',
      mensaje: `El token ···${t.terminacion ?? ''} dejará de funcionar de inmediato. Lo que lo use (integraciones, scripts) perderá el acceso.`,
      aceptar: 'Revocar',
      icono: 'block',
      peligro: true,
    });
    if (ok) await this.ejecutar(() => this.api.revocarToken(this.idUsuario(), t.id));
  }

  private async ejecutar(
    trabajo: () => Promise<{ tokens: TokenApi[]; tieneClaveApi: boolean; editable: boolean }>,
  ): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await trabajo();
      this.tokens.set(r.tokens);
      this.tieneClaveApi.set(r.tieneClaveApi);
      this.editable.set(r.editable);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}

/** Pestañas de módulos que todavía no se migran (Terminal POS, Nómina): se siguen usando en Dolibarr. */
@Component({
  selector: 'erp-pestana-en-migracion',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p class="aviso">
      <mat-icon>construction</mat-icon>
      <span>
        <strong>{{ titulo() }}</strong> se migra junto con el módulo {{ modulo() }}. Mientras tanto,
        siga usándola en la ficha del usuario del ERP actual.
      </span>
    </p>
  `,
  styles: estilosComunes,
})
export class PestanaEnMigracion {
  readonly titulo = input.required<string>();
  readonly modulo = input.required<string>();
}
