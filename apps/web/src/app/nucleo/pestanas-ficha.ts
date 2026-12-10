import { HttpClient } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  Injectable,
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
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import { confirmar } from './confirmacion';
import { mensajeDeError } from './sesion.service';
import { abrirVistaPrevia, tipoVistaPrevia, urlVistaPrevia } from './vista-previa';

/** Documento adjunto de una ficha (carpeta de Dolibarr). */
export interface Documento {
  nombre: string;
  tamano: number;
  fecha: string;
  autor: string | null;
}

/** Evento de agenda en una ficha. */
export interface EventoFicha {
  id: number;
  fecha: string;
  fin: string | null;
  codigo: string | null;
  tipo: string | null;
  titulo: string;
  nota: string | null;
  porcentaje: number;
  autor: string | null;
  asignado: string | null;
  tercero: string | null;
}

export interface Notas {
  publica: string | null;
  privada: string | null;
  editable: boolean;
}

type ListaDocumentos = { documentos: Documento[]; editable: boolean; maximoBytes: number };

/** Notas y documentos de cualquier ficha, a partir de su URL base en la API. */
@Injectable({ providedIn: 'root' })
export class AdjuntosApi {
  private readonly http = inject(HttpClient);

  notas(base: string): Promise<Notas> {
    return firstValueFrom(this.http.get<Notas>(`${base}/notas`));
  }

  guardarNotas(base: string, publica: string | null, privada: string | null): Promise<Notas> {
    return firstValueFrom(this.http.put<Notas>(`${base}/notas`, { publica, privada }));
  }

  documentos(base: string): Promise<ListaDocumentos> {
    return firstValueFrom(this.http.get<ListaDocumentos>(`${base}/documentos`));
  }

  subirDocumento(base: string, archivo: File): Promise<ListaDocumentos> {
    const datos = new FormData();
    datos.append('archivo', archivo, archivo.name);
    return firstValueFrom(this.http.post<ListaDocumentos>(`${base}/documentos`, datos));
  }

  /** URL de descarga (la cookie de sesión viaja sola: misma página). */
  urlDocumento(base: string, nombre: string): string {
    return `${base}/documentos/${encodeURIComponent(nombre)}`;
  }

  eliminarDocumento(base: string, nombre: string): Promise<ListaDocumentos> {
    return firstValueFrom(
      this.http.delete<ListaDocumentos>(`${base}/documentos/${encodeURIComponent(nombre)}`),
    );
  }
}

/** 'HH:mm[:ss]' → 'hh:mm AM' / 'hh:mm PM' (como Dolibarr en es_CO). */
export function horaAmPm(h: string): string {
  const [hh, mm] = h.split(':');
  const n = Number(hh);
  if (!Number.isFinite(n) || mm === undefined) return h;
  return `${String(n % 12 === 0 ? 12 : n % 12).padStart(2, '0')}:${mm.slice(0, 2)} ${n < 12 ? 'AM' : 'PM'}`;
}

/** dd/mm/aaaa hh:mm AM/PM de 'YYYY-MM-DD HH:mm:ss'. */
export function fechaHora(t: string | null): string {
  if (!t) return '—';
  const [d, h] = t.split(' ');
  const [a, m, dia] = (d ?? '').split('-');
  return `${dia}/${m}/${a}${h ? ` ${horaAmPm(h)}` : ''}`;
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
    border-radius: 0; background: var(--mat-sys-secondary-container);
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

/**
 * Pestaña Notas de una ficha (usuarios, terceros…): pública y privada. `base` es la URL de la
 * ficha en la API (`/api/web/usuarios/5`): GET y PUT `<base>/notas` → { publica, privada, editable }.
 */
@Component({
  selector: 'erp-notas-ficha',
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
        <mat-icon>info</mat-icon> Estas notas tenían formato (negritas, colores) en el ERP clásico; aquí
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
      <mat-hint>{{ ayudaPrivada() }}</mat-hint>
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
export class NotasFicha {
  private readonly api = inject(AdjuntosApi);
  private readonly aviso = inject(MatSnackBar);

  /** URL de la ficha en la API, p. ej. `/api/web/usuarios/5`. */
  readonly base = input.required<string>();
  readonly ayudaPrivada = input('Solo para quienes administran la ficha.');

  protected readonly publica = signal('');
  protected readonly privada = signal('');
  protected readonly editable = signal(false);
  protected readonly teniaFormato = signal(false);
  protected readonly sucio = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    effect(() => {
      const base = this.base();
      untracked(() => void this.cargar(base));
    });
  }

  private async cargar(base: string): Promise<void> {
    this.ocupado.set(true);
    try {
      const n = await this.api.notas(base);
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
        this.base(),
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

/**
 * Pestaña Documentos de una ficha: archivos de la carpeta de Dolibarr. `base` es la URL de la
 * ficha en la API: GET/POST `<base>/documentos`, GET/DELETE `<base>/documentos/<nombre>`.
 */
@Component({
  selector: 'erp-documentos-ficha',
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
          @if (esImagen(d.nombre)) {
            <button class="mini" (click)="ver($index)" [attr.aria-label]="'Ver ' + d.nombre">
              <img [src]="vista(d.nombre)" alt="" loading="lazy" />
            </button>
          } @else {
            <mat-icon class="icono">{{ icono(d.nombre) }}</mat-icon>
          }
          <div class="texto">
            <button class="enlace" (click)="ver($index)" [matTooltip]="ayudaVer(d.nombre)">
              {{ d.nombre }}
            </button>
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
      border-radius: 0;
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
    .enlace {
      padding: 0;
      border: 0;
      background: none;
      color: var(--mat-sys-primary);
      font: inherit;
      text-align: left;
      cursor: pointer;
      word-break: break-word;
    }
    .enlace:hover {
      text-decoration: underline;
    }
    .mini {
      flex: none;
      width: 3rem;
      height: 3rem;
      padding: 0;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
      cursor: zoom-in;
    }
    .mini img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
  `,
})
export class DocumentosFicha {
  private readonly api = inject(AdjuntosApi);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);

  /** URL de la ficha en la API, p. ej. `/api/web/terceros/10`. */
  readonly base = input.required<string>();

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
      const base = this.base();
      untracked(() => void this.ejecutar(() => this.api.documentos(base)));
    });
  }

  protected url(nombre: string): string {
    return this.api.urlDocumento(this.base(), nombre);
  }

  protected esImagen(nombre: string): boolean {
    return tipoVistaPrevia(nombre) === 'imagen';
  }

  protected vista(nombre: string): string {
    return urlVistaPrevia(this.url(nombre));
  }

  protected ayudaVer(nombre: string): string {
    return tipoVistaPrevia(nombre) ? 'Vista previa' : 'Sin vista previa: se puede descargar';
  }

  /** Vista previa (con flechas para recorrer todos los documentos de la ficha). */
  protected ver(indice: number): void {
    abrirVistaPrevia(this.dialogo, {
      documentos: this.documentos().map((d) => ({ nombre: d.nombre, url: this.url(d.nombre) })),
      indice,
    });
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
    await this.ejecutar(() => this.api.subirDocumento(this.base(), archivo));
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
    if (ok) await this.ejecutar(() => this.api.eliminarDocumento(this.base(), nombre));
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

/**
 * Pestaña Eventos de una ficha (agenda de Dolibarr), paginada. `base` es la URL de la ficha en la
 * API: GET `<base>/eventos?filtro&desde&cantidad` → { eventos, total }. `filtros` (opcional): botones
 * para elegir qué eventos ver; el primero es el inicial.
 */
@Component({
  selector: 'erp-eventos-ficha',
  imports: [
    MatButtonToggleModule,
    MatIconModule,
    MatPaginatorModule,
    MatProgressBarModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (filtros().length > 1) {
      <div class="barra">
        <mat-button-toggle-group
          [value]="filtro()"
          (change)="cambiarFiltro($event.value)"
          hideSingleSelectionIndicator
          aria-label="Eventos a mostrar"
        >
          @for (f of filtros(); track f.valor) {
            <mat-button-toggle [value]="f.valor">{{ f.texto }}</mat-button-toggle>
          }
        </mat-button-toggle-group>
      </div>
    }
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
            e.codigo?.startsWith('AC_') && e.codigo !== 'AC_OTH' ? 'history' : 'event'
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
export class EventosFicha {
  private readonly http = inject(HttpClient);

  /** URL de la ficha en la API, p. ej. `/api/web/terceros/10`. */
  readonly base = input.required<string>();
  readonly filtros = input<Array<{ valor: string; texto: string }>>([]);

  protected readonly cantidad = 25;
  protected readonly filtro = signal('');
  protected readonly pagina = signal(0);
  protected readonly eventos = signal<EventoFicha[]>([]);
  protected readonly total = signal(0);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly fecha = fechaHora;

  constructor() {
    effect(() => {
      const base = this.base();
      const filtro = this.filtro() || (this.filtros()[0]?.valor ?? '');
      const pagina = this.pagina();
      untracked(() => void this.cargar(base, filtro, pagina));
    });
  }

  protected cambiarFiltro(f: string): void {
    this.filtro.set(f);
    this.pagina.set(0);
  }

  protected paginar(e: PageEvent): void {
    this.pagina.set(e.pageIndex);
  }

  private async cargar(base: string, filtro: string, pagina: number): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const params: Record<string, string | number> = {
        desde: pagina * this.cantidad,
        cantidad: this.cantidad,
      };
      if (filtro) params['filtro'] = filtro;
      const r = await firstValueFrom(
        this.http.get<{ eventos: EventoFicha[]; total: number }>(`${base}/eventos`, { params }),
      );
      this.eventos.set(r.eventos);
      this.total.set(r.total);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
