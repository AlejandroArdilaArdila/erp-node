import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, type OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { firstValueFrom } from 'rxjs';
import { confirmar } from '../../nucleo/confirmacion';
import { fechaHora } from '../../nucleo/pestanas-ficha';
import { mensajeDeError } from '../../nucleo/sesion.service';

interface Publicacion {
  id: number;
  version: string;
  build: number;
  changelog: string;
  forzar: boolean;
  archivos: string | null;
  usuario: string | null;
  creada: string | null;
  notificada: string | null;
  anterior: Omit<Publicacion, 'anterior' | 'ultima'> | null;
  ultima: boolean;
}
interface Pantalla {
  version: string;
  build: string;
  changelog: string;
  forzar: boolean;
  instaladores: { windows: string; linux: string };
  historial: { pagina: number; paginas: number; total: number; filas: Publicacion[] };
}

const BASE = '/api/web/configuracion-pos/actualizacion';
interface Instaladores {
  disponible: boolean;
  tamanoParte: number;
  instaladores: Array<{
    tipo: string;
    etiqueta: string;
    archivo: string;
    tamano: number | null;
    modificado: string | null;
  }>;
}

/**
 * Actualización del POS de escritorio (reemplaza integrospos/admin/actualizacionPos.php): versión
 * vigente (al guardar, las cajas actualizan su base local), "Notificar" para avisarles que hay
 * actualización, los instaladores (.exe / .deb, subidos por partes) e historial de publicaciones con
 * lo que cambió frente a la anterior.
 */
@Component({
  selector: 'erp-actualizacion-pos',
  imports: [
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSlideToggleModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (p(); as p) {
      <div class="rejilla">
        <form class="tarjeta" (ngSubmit)="guardar()">
          <h3><mat-icon>sync</mat-icon> Versión vigente del POS</h3>
          <div class="fila">
            <mat-form-field>
              <mat-label>Versión</mat-label>
              <input matInput name="version" required placeholder="2.4.0" [(ngModel)]="version" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Nro de versión (build)</mat-label>
              <input matInput class="moneda" name="build" required inputmode="numeric" [(ngModel)]="build" />
            </mat-form-field>
          </div>
          <mat-form-field>
            <mat-label>Cambios de la versión</mat-label>
            <textarea matInput name="changelog" rows="5" [(ngModel)]="changelog"></textarea>
          </mat-form-field>
          <mat-slide-toggle name="forzar" [(ngModel)]="forzar">Forzar la actualización</mat-slide-toggle>
          <p class="nota">
            Al guardar, cada caja actualiza su base local. Para avisarles que hay una actualización use
            "Notificar".
          </p>
          <div class="botones">
            <button mat-stroked-button type="button" [disabled]="ocupado()" (click)="notificar()">
              <mat-icon>campaign</mat-icon> Notificar
            </button>
            <button mat-flat-button type="submit" [disabled]="ocupado()">
              <mat-icon>save</mat-icon> Guardar
            </button>
          </div>
        </form>

        <section class="tarjeta">
          <h3><mat-icon>download</mat-icon> Instaladores</h3>
          <p class="nota">El POS de escritorio los descarga de:</p>
          <ul class="enlaces">
            <li>
              <mat-icon>desktop_windows</mat-icon>
              <a [href]="p.instaladores.windows" target="_blank" rel="noopener">{{ p.instaladores.windows }}</a>
            </li>
            <li>
              <mat-icon>terminal</mat-icon>
              <a [href]="p.instaladores.linux" target="_blank" rel="noopener">{{ p.instaladores.linux }}</a>
            </li>
          </ul>
          @if (inst(); as inst) {
            @if (!inst.disponible) {
              <p class="nota">La subida de instaladores no está configurada en este servidor.</p>
            } @else {
              @for (x of inst.instaladores; track x.tipo) {
                <div class="instalador">
                  <div>
                    <strong>{{ x.etiqueta }}</strong>
                    <span class="nota">
                      @if (x.tamano) {
                        {{ megas(x.tamano) }} MB · actualizado {{ fecha(x.modificado) }}
                      } @else {
                        No hay archivo publicado.
                      }
                    </span>
                  </div>
                  <input #archivo type="file" [accept]="'.' + x.tipo" hidden (change)="subir(x.tipo, archivo)" />
                  <button mat-stroked-button type="button" [disabled]="subiendo() !== null" (click)="archivo.click()">
                    <mat-icon>upload</mat-icon> Reemplazar
                  </button>
                </div>
                @if (subiendo()?.tipo === x.tipo) {
                  <mat-progress-bar mode="determinate" [value]="subiendo()!.avance" />
                  <span class="nota">{{ subiendo()!.estado }}</span>
                }
              }
              <p class="nota">
                El archivo se valida completo antes de reemplazar el publicado: uno dañado nunca pisa el
                que funciona.
              </p>
            }
          }
        </section>
      </div>

      <section class="tarjeta">
        <h3><mat-icon>history</mat-icon> Historial de publicaciones <small>({{ p.historial.total }})</small></h3>
        @for (h of p.historial.filas; track h.id) {
          <div class="publicacion" [class.ultima]="h.ultima">
            <div class="cabeza">
              <strong>{{ h.version }}</strong> <span class="build">build {{ h.build }}</span>
              @if (h.ultima) {
                <span class="etiqueta ok">Versión actual</span>
              }
              @if (h.forzar) {
                <span class="etiqueta alerta">Forzada</span>
              }
              @if (h.archivos) {
                <span class="etiqueta info">Instalador reemplazado</span>
              }
              @if (h.notificada) {
                <span class="etiqueta ok">Notificada {{ fecha(h.notificada) }}</span>
              } @else {
                <span class="etiqueta pendiente">Sin notificar</span>
              }
              <span class="quien">{{ h.usuario }} · {{ fecha(h.creada) }}</span>
            </div>
            @if (h.changelog) {
              <p class="cambios">{{ h.changelog }}</p>
            }
            @if (h.archivos) {
              <p class="nota">Archivos: {{ h.archivos }}</p>
            }
            <div class="diferencias">
              @if (!h.anterior) {
                <span class="nota">Primera publicación registrada.</span>
              } @else {
                @if (h.anterior.version !== h.version) {
                  <div>Versión: <s>{{ h.anterior.version }}</s> → <b>{{ h.version }}</b></div>
                }
                @if (h.anterior.build !== h.build) {
                  <div>Build: <s>{{ h.anterior.build }}</s> → <b>{{ h.build }}</b></div>
                }
                @if (h.anterior.forzar !== h.forzar) {
                  <div>
                    Forzar: <s>{{ h.anterior.forzar ? 'Sí' : 'No' }}</s> → <b>{{ h.forzar ? 'Sí' : 'No' }}</b>
                  </div>
                }
                @if (h.anterior.changelog !== h.changelog) {
                  <div>Cambió el texto de los cambios.</div>
                }
              }
            </div>
          </div>
        } @empty {
          <p class="nota">Aún no hay actualizaciones registradas.</p>
        }
        @if (p.historial.paginas > 1) {
          <div class="paginas">
            <button mat-button [disabled]="p.historial.pagina <= 1" (click)="cargar(p.historial.pagina - 1)">
              <mat-icon>chevron_left</mat-icon> Más nuevas
            </button>
            <span>Página {{ p.historial.pagina }} de {{ p.historial.paginas }}</span>
            <button mat-button [disabled]="p.historial.pagina >= p.historial.paginas" (click)="cargar(p.historial.pagina + 1)">
              Más antiguas <mat-icon>chevron_right</mat-icon>
            </button>
          </div>
        }
      </section>
    }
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
    .rejilla {
      display: grid;
      grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr);
      gap: 1rem;
      align-items: start;
    }
    @media (max-width: 1000px) {
      .rejilla {
        grid-template-columns: 1fr;
      }
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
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
    h3 small,
    .nota {
      font-weight: 400;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .fila {
      display: flex;
      gap: 0 0.75rem;
    }
    .fila mat-form-field {
      flex: 1;
    }
    .botones {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
    }
    .enlaces {
      list-style: none;
      padding: 0;
      margin: 0 0 0.5rem;
    }
    .instalador {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 0.75rem;
      padding: 0.5rem 0;
      border-top: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .instalador > div {
      display: flex;
      flex-direction: column;
    }
    .enlaces li {
      display: flex;
      gap: 0.4rem;
      align-items: center;
      overflow-wrap: anywhere;
    }
    .publicacion {
      padding: 0.6rem 0.8rem;
      margin-bottom: 0.6rem;
      background: var(--mat-sys-surface);
      border-left: 3px solid var(--mat-sys-outline-variant);
    }
    .publicacion.ultima {
      border-left-color: var(--erp-exito);
    }
    .cabeza {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.4rem 0.6rem;
    }
    .build,
    .quien {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .quien {
      margin-left: auto;
    }
    .etiqueta {
      padding: 0.1rem 0.5rem;
      font-size: 0.75rem;
      font-weight: 600;
    }
    .etiqueta.ok {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .etiqueta.info {
      background: var(--erp-info-fondo);
      color: var(--erp-info);
    }
    .etiqueta.alerta {
      color: #9a4a10;
      background: #fff1e6;
    }
    .etiqueta.pendiente {
      color: #7a5b00;
      background: #fdf3d9;
    }
    .cambios {
      margin: 0.4rem 0;
      white-space: pre-wrap;
    }
    .diferencias {
      padding-top: 0.4rem;
      border-top: 1px dashed var(--mat-sys-outline-variant);
      font-size: 0.85rem;
    }
    .diferencias s {
      color: var(--mat-sys-error);
    }
    .diferencias b {
      color: var(--erp-exito);
    }
    .paginas {
      display: flex;
      justify-content: center;
      align-items: center;
      gap: 1rem;
    }
  `,
})
export class ActualizacionPos implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  protected readonly fecha = fechaHora;
  protected readonly p = signal<Pantalla | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly inst = signal<Instaladores | null>(null);
  protected readonly subiendo = signal<{ tipo: string; avance: number; estado: string } | null>(null);
  protected version = '';
  protected build = '';
  protected changelog = '';
  protected forzar = true;

  async ngOnInit(): Promise<void> {
    await Promise.all([this.cargar(1), this.cargarInstaladores()]);
  }

  protected megas(n: number): string {
    return (n / 1_048_576).toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  private async cargarInstaladores(): Promise<void> {
    try {
      this.inst.set(await firstValueFrom(this.http.get<Instaladores>(`${BASE}/instaladores`)));
    } catch {
      this.inst.set(null);
    }
  }

  /** Sube el instalador por partes (Apache admite 20 MB por petición) y lo publica al terminar. */
  protected async subir(tipo: string, entrada: HTMLInputElement): Promise<void> {
    const archivo = entrada.files?.[0];
    entrada.value = '';
    if (!archivo) return;
    const si = await confirmar(this.dialogo, {
      titulo: 'Reemplazar instalador',
      mensaje: `¿Reemplazar el instalador publicado por "${archivo.name}" (${this.megas(archivo.size)} MB)? Las cajas descargarán este archivo.`,
      aceptar: 'Reemplazar',
    });
    if (!si) return;
    this.error.set(null);
    this.subiendo.set({ tipo, avance: 0, estado: 'Iniciando…' });
    try {
      const s = await firstValueFrom(
        this.http.post<{ id: string; partes: number; tamanoParte: number }>(`${BASE}/instaladores/${tipo}`, {
          nombre: archivo.name,
          tamano: archivo.size,
        }),
      );
      for (let i = 0; i < s.partes; i++) {
        const datos = new FormData();
        datos.append('parte', archivo.slice(i * s.tamanoParte, (i + 1) * s.tamanoParte), `parte-${i}`);
        // Un corte de red no obliga a empezar de nuevo: se reintenta la misma parte.
        for (let intento = 1; ; intento++) {
          try {
            await firstValueFrom(this.http.put(`${BASE}/instaladores/subidas/${s.id}/partes/${i}`, datos));
            break;
          } catch (e) {
            if (intento >= 3) throw e;
          }
        }
        this.subiendo.set({
          tipo,
          avance: Math.round(((i + 1) / s.partes) * 95),
          estado: `Subiendo parte ${i + 1} de ${s.partes}…`,
        });
      }
      this.subiendo.set({ tipo, avance: 97, estado: 'Validando el archivo…' });
      const r = await firstValueFrom(
        this.http.post<{ mensaje: string }>(`${BASE}/instaladores/subidas/${s.id}/terminar`, {}),
      );
      this.aviso.open(r.mensaje, 'Cerrar', { duration: 6000 });
      await Promise.all([this.cargarInstaladores(), this.cargar(1)]);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.subiendo.set(null);
    }
  }

  private poner(p: Pantalla): void {
    this.p.set(p);
    this.version = p.version;
    this.build = p.build;
    this.changelog = p.changelog;
    this.forzar = p.forzar;
  }

  protected async cargar(pagina: number): Promise<void> {
    this.error.set(null);
    try {
      this.poner(await firstValueFrom(this.http.get<Pantalla>(`${BASE}?pagina=${pagina}`)));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  private async hacer(peticion: () => Promise<Pantalla>, mensaje: string): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.poner(await peticion());
      this.aviso.open(mensaje, 'Cerrar', { duration: 4000 });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected guardar(): Promise<void> {
    const cuerpo = { version: this.version, build: String(this.build), changelog: this.changelog, forzar: this.forzar };
    return this.hacer(() => firstValueFrom(this.http.put<Pantalla>(BASE, cuerpo)), 'Versión guardada. Las cajas la reciben en tiempo real.');
  }

  protected async notificar(): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Notificar actualización',
      mensaje: `¿Avisar a todas las cajas que hay una actualización (${this.p()?.version ?? ''})?`,
      aceptar: 'Notificar',
    });
    if (!si) return;
    await this.hacer(
      () => firstValueFrom(this.http.post<Pantalla>(`${BASE}/notificar`, {})),
      'Notificación de actualización enviada al POS.',
    );
  }
}
