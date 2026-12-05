import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, type OnInit, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { firstValueFrom } from 'rxjs';
import { mensajeDeError } from '../../nucleo/sesion.service';

interface ImagenPos {
  tipo: 'logo' | 'home' | 'otro';
  titulo: string;
  archivo: string | null;
  tamano: number | null;
  modificada: string | null;
}

const BASE = '/api/web/configuracion-pos/imagenes';

/**
 * Imágenes del POS (reemplaza integrospos/admin/imagenesPos.php): logo, fondo del inicio de sesión y
 * encabezado de la tirilla. Se reemplaza cada una con PNG, JPG, GIF o WebP de hasta 10 MB.
 */
@Component({
  selector: 'erp-imagenes-pos',
  imports: [MatButtonModule, MatIconModule, MatProgressBarModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <div class="imagenes">
      @for (i of imagenes(); track i.tipo) {
        <section class="tarjeta">
          <h2>{{ i.titulo }}</h2>
          <div class="vista">
            @if (i.archivo && i.tamano !== null) {
              <img [src]="url(i)" [alt]="i.titulo" />
            } @else {
              <span class="vacia"><mat-icon>image_not_supported</mat-icon> Sin imagen</span>
            }
          </div>
          <p class="detalle">
            @if (i.archivo) {
              {{ i.archivo }}
              @if (i.tamano !== null) {
                · {{ kb(i.tamano) }}
              } @else {
                · el archivo no está en el servidor
              }
            }
          </p>
          <input
            #entrada
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            hidden
            (change)="subir(i.tipo, entrada)"
          />
          <button mat-stroked-button (click)="entrada.click()" [disabled]="ocupado()">
            <mat-icon>upload</mat-icon> Reemplazar
          </button>
        </section>
      }
    </div>
  `,
  styles: `
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .imagenes {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(18rem, 1fr));
      gap: 0.75rem;
    }
    .tarjeta {
      padding: 0.75rem 1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    h2 {
      margin: 0 0 0.5rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-primary);
    }
    .vista {
      display: grid;
      place-items: center;
      height: 10rem;
      background: repeating-conic-gradient(#eee 0% 25%, #fff 0% 50%) 50% / 16px 16px;
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .vista img {
      max-width: 100%;
      max-height: 100%;
      object-fit: contain;
    }
    .vacia {
      display: flex;
      gap: 0.4rem;
      align-items: center;
      color: var(--mat-sys-on-surface-variant);
    }
    .detalle {
      min-height: 1.2rem;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
      overflow-wrap: anywhere;
    }
  `,
})
export class ImagenesPos implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly aviso = inject(MatSnackBar);
  protected readonly imagenes = signal<ImagenPos[]>([]);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  private version = Date.now();

  async ngOnInit(): Promise<void> {
    try {
      this.imagenes.set(await firstValueFrom(this.http.get<ImagenPos[]>(BASE)));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected url(i: ImagenPos): string {
    return `${BASE}/${i.tipo}/archivo?v=${this.version}-${i.archivo}`;
  }

  protected kb(b: number): string {
    return b < 1024 ? `${b} bytes` : `${Math.round(b / 1024).toLocaleString('es-CO')} KB`;
  }

  protected async subir(tipo: string, entrada: HTMLInputElement): Promise<void> {
    const archivo = entrada.files?.[0];
    entrada.value = '';
    if (!archivo) return;
    const datos = new FormData();
    datos.append('archivo', archivo);
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.imagenes.set(
        await firstValueFrom(this.http.post<ImagenPos[]>(`${BASE}/${tipo}`, datos)),
      );
      this.version = Date.now();
      this.aviso.open('Imagen reemplazada. El POS la toma al sincronizar.', 'Cerrar', {
        duration: 4000,
      });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
