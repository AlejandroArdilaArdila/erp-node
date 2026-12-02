import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, type OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError } from '../../nucleo/sesion.service';

interface Imagen {
  id: number | null;
  archivo: string;
  label: string;
  desde: string | null;
  hasta: string | null;
  kb: number | null;
  estado: 'active' | 'future' | 'expired' | 'missing' | 'orphan';
}
/** Edición en curso de una tarjeta. */
interface Edicion {
  label: string;
  desde: string;
  hasta: string;
}

const BASE = '/api/web/configuracion-pos/carrusel';
const ESTADOS: Record<Imagen['estado'], string> = {
  active: 'Vigente',
  future: 'Próxima',
  expired: 'Vencida',
  missing: 'Sin archivo',
  orphan: 'Sin vigencia',
};
const hoy = () => new Date().toLocaleDateString('sv-SE');
const fecha = (v: string | null) => (v ? `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}` : '');

/**
 * Carrusel del Price Checker (reemplaza integrospos/admin/carruselPos.php): imágenes con su vigencia.
 * Al subirlas se escalan a 600×600 sin deformar (fondo blanco) y se guardan en WebP; mínimo 400×400.
 * Cada imagen va en su propia petición (Apache admite 20 MB por petición).
 */
@Component({
  selector: 'erp-carrusel-pos',
  imports: [
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar [mode]="avance() === null ? 'indeterminate' : 'determinate'" [value]="avance() ?? 0" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <form class="tarjeta subir" (ngSubmit)="subir(archivos)">
      <h3><mat-icon>add_photo_alternate</mat-icon> Agregar imágenes</h3>
      <div class="fila">
        <mat-form-field class="largo">
          <mat-label>Etiqueta (opcional)</mat-label>
          <input matInput name="label" maxlength="255" [(ngModel)]="label" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Vigente desde</mat-label>
          <input matInput type="date" name="desde" required [(ngModel)]="desde" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Hasta</mat-label>
          <input matInput type="date" name="hasta" required [(ngModel)]="hasta" />
        </mat-form-field>
      </div>
      <div class="fila">
        <input
          #archivos
          type="file"
          multiple
          accept="image/png,image/jpeg,image/gif,image/webp"
          (change)="elegidos.set(archivos.files?.length ?? 0)"
        />
        <span class="nota">
          JPG, PNG, GIF o WebP de al menos 400×400 px (se ajustan a 600×600). Hasta 10 MB cada una.
        </span>
        <button mat-flat-button type="submit" [disabled]="ocupado() || elegidos() === 0">
          <mat-icon>upload</mat-icon> Subir {{ elegidos() || '' }}
        </button>
      </div>
    </form>

    <div class="resumen">
      <span>{{ imagenes().length }} imágenes</span>
      @for (e of resumen(); track e.estado) {
        <span class="estado" [attr.data-estado]="e.estado">{{ e.texto }}: {{ e.n }}</span>
      }
    </div>

    <div class="galeria">
      @for (i of imagenes(); track i.archivo) {
        <div class="foto" [attr.data-estado]="i.estado">
          <div class="marco">
            @if (i.estado !== 'missing') {
              <img [src]="url(i)" [alt]="i.label || i.archivo" loading="lazy" />
            } @else {
              <span class="vacia"><mat-icon>image_not_supported</mat-icon> El archivo no está</span>
            }
            <span class="estado" [attr.data-estado]="i.estado">{{ estados[i.estado] }}</span>
          </div>
          @if (editando() === i.archivo) {
            <div class="edicion">
              <input class="caja" placeholder="Etiqueta" [(ngModel)]="ed.label" />
              <div class="fechas">
                <input class="caja" type="date" [(ngModel)]="ed.desde" aria-label="Desde" />
                <input class="caja" type="date" [(ngModel)]="ed.hasta" aria-label="Hasta" />
              </div>
              <div class="acciones">
                <button mat-button (click)="editando.set(null)">Cancelar</button>
                <button mat-flat-button (click)="guardarFechas(i)">Guardar</button>
              </div>
            </div>
          } @else {
            <div class="datos">
              <strong>{{ i.label || '(sin etiqueta)' }}</strong>
              @if (i.desde) {
                <span>{{ fecha(i.desde) }} — {{ fecha(i.hasta) }}</span>
              } @else {
                <span class="nota">Sin vigencia: asígnele fechas para mostrarla.</span>
              }
              <span class="nota" [matTooltip]="i.archivo">{{ i.kb !== null ? i.kb + ' KB' : '' }}</span>
            </div>
            <div class="acciones">
              <button mat-icon-button matTooltip="Editar vigencia" (click)="editar(i)">
                <mat-icon>edit_calendar</mat-icon>
              </button>
              <button mat-icon-button matTooltip="Eliminar" (click)="eliminar(i)">
                <mat-icon>delete</mat-icon>
              </button>
            </div>
          }
        </div>
      } @empty {
        <p class="nota">Aún no hay imágenes en el carrusel.</p>
      }
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .tarjeta {
      padding: 0.9rem 1.1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    h3 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0 0 0.75rem;
      font-size: 1rem;
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1rem;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 10rem;
    }
    .fila .largo {
      flex: 2;
    }
    .nota {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .resumen {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      align-items: center;
    }
    .estado {
      padding: 0.1rem 0.5rem;
      font-size: 0.75rem;
      font-weight: 600;
      background: var(--mat-sys-surface-container-high);
      color: var(--mat-sys-on-surface-variant);
    }
    .estado[data-estado='active'] {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .estado[data-estado='future'] {
      background: var(--erp-info-fondo);
      color: var(--erp-info);
    }
    .estado[data-estado='missing'],
    .estado[data-estado='orphan'] {
      color: #7a4a00;
      background: color-mix(in srgb, #9a5b00 12%, transparent);
    }
    .galeria {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(13rem, 1fr));
      gap: 0.8rem;
    }
    .foto {
      display: flex;
      flex-direction: column;
      background: var(--mat-sys-surface);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .foto[data-estado='expired'] img {
      opacity: 0.5;
    }
    .marco {
      position: relative;
      aspect-ratio: 1;
      display: grid;
      place-items: center;
      background: #fff;
    }
    .marco img {
      max-width: 100%;
      max-height: 100%;
    }
    .marco .estado {
      position: absolute;
      top: 0.4rem;
      left: 0.4rem;
    }
    .vacia {
      display: flex;
      gap: 0.3rem;
      align-items: center;
      color: var(--mat-sys-on-surface-variant);
    }
    .datos,
    .edicion {
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
      padding: 0.5rem 0.6rem 0;
      font-size: 0.85rem;
    }
    .fechas {
      display: flex;
      gap: 0.3rem;
    }
    .caja {
      width: 100%;
      padding: 0.2rem 0.35rem;
      border: 1px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface);
      color: inherit;
      font: inherit;
      box-sizing: border-box;
    }
    .acciones {
      display: flex;
      justify-content: flex-end;
      gap: 0.25rem;
      padding: 0.2rem 0.3rem;
    }
  `,
})
export class CarruselPos implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  protected readonly estados = ESTADOS;
  protected readonly fecha = fecha;
  protected readonly imagenes = signal<Imagen[]>([]);
  protected readonly ocupado = signal(false);
  protected readonly avance = signal<number | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly elegidos = signal(0);
  protected readonly editando = signal<string | null>(null);
  protected label = '';
  protected desde = hoy();
  protected hasta = hoy();
  protected ed: Edicion = { label: '', desde: '', hasta: '' };
  private version = Date.now();

  protected readonly resumen = computed(() =>
    (Object.keys(ESTADOS) as Array<Imagen['estado']>)
      .map((estado) => ({
        estado,
        texto: ESTADOS[estado],
        n: this.imagenes().filter((i) => i.estado === estado).length,
      }))
      .filter((e) => e.n > 0),
  );

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  protected url(i: Imagen): string {
    return `${BASE}/imagenes/${encodeURIComponent(i.archivo)}?v=${this.version}`;
  }

  private async cargar(): Promise<void> {
    try {
      this.imagenes.set(await firstValueFrom(this.http.get<Imagen[]>(BASE)));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  /** Una imagen por petición; al final, un resumen como el de integros. */
  protected async subir(entrada: HTMLInputElement): Promise<void> {
    const archivos = [...(entrada.files ?? [])];
    if (archivos.length === 0) return;
    this.ocupado.set(true);
    this.error.set(null);
    let subidas = 0;
    let pequenas = 0;
    let errores = 0;
    try {
      for (const [n, archivo] of archivos.entries()) {
        this.avance.set(Math.round((n / archivos.length) * 100));
        const datos = new FormData();
        datos.append('label', this.label);
        datos.append('desde', this.desde);
        datos.append('hasta', this.hasta);
        datos.append('imagenes', archivo);
        const r = await firstValueFrom(
          this.http.post<{ subidas: number; pequenas: number; errores: number; imagenes: Imagen[] }>(BASE, datos),
        );
        subidas += r.subidas;
        pequenas += r.pequenas;
        errores += r.errores;
        this.imagenes.set(r.imagenes);
      }
      const partes = [
        subidas ? `Se subieron ${subidas} imagen(es) al carrusel.` : '',
        pequenas ? `${pequenas} rechazada(s) por ser menores de 400×400 px.` : '',
        errores ? `${errores} no se pudieron procesar (formato no soportado o más de 10 MB).` : '',
      ].filter(Boolean);
      this.aviso.open(partes.join(' '), 'Cerrar', { duration: 6000 });
      entrada.value = '';
      this.elegidos.set(0);
      this.version = Date.now();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
      this.avance.set(null);
    }
  }

  protected editar(i: Imagen): void {
    this.ed = { label: i.label, desde: i.desde ?? hoy(), hasta: i.hasta ?? hoy() };
    this.editando.set(i.archivo);
  }

  private async hacer(peticion: () => Promise<Imagen[]>, mensaje: string): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.imagenes.set(await peticion());
      this.editando.set(null);
      this.aviso.open(mensaje, 'Cerrar', { duration: 4000 });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected guardarFechas(i: Imagen): Promise<void> {
    const cuerpo = { label: this.ed.label, desde: this.ed.desde, hasta: this.ed.hasta };
    return this.hacer(
      () =>
        firstValueFrom(
          i.id !== null
            ? this.http.put<Imagen[]>(`${BASE}/${i.id}/fechas`, cuerpo)
            : this.http.post<Imagen[]>(`${BASE}/huerfanas/${encodeURIComponent(i.archivo)}`, cuerpo),
        ),
      'Vigencia guardada.',
    );
  }

  protected async eliminar(i: Imagen): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar imagen',
      mensaje: `¿Eliminar "${i.label || i.archivo}" del carrusel?`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    await this.hacer(
      () => firstValueFrom(this.http.delete<Imagen[]>(`${BASE}/${encodeURIComponent(i.archivo)}`)),
      'Imagen eliminada.',
    );
  }
}
