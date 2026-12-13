import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { mensajeDeError, SesionService } from '../../../../nucleo/sesion.service';
import { GeneradorApi, type PlantillaGuardada } from '../generador-api';
import type { PayloadConsulta } from '../generador-modelo';
import { payloadDePlantilla, PLANTILLAS_FIJAS, type PlantillaFija } from './plantillas-fijas';

export interface PlantillaElegida {
  nombre: string;
  payload: Partial<PayloadConsulta>;
}

interface Tarjeta {
  clave: string;
  nombre: string;
  descripcion: string;
  icono: string;
  detalle: string;
  /** Motivo por el que no se puede usar ('' = disponible). */
  bloqueo: string;
  elegir: () => PlantillaElegida;
}

const normalizar = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Consultas predeterminadas (F3): estructuras listas para el constructor (las de Integros, si
 * su módulo está instalado) y las plantillas personalizadas de Dolibarr (SQL, para
 * administradores). Se cargan sin guardar: el usuario las revisa y guarda.
 */
@Component({
  selector: 'erp-consultas-predeterminadas',
  imports: [
    FormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './consultas-predeterminadas.html',
  styleUrl: './consultas-predeterminadas.scss',
})
export class ConsultasPredeterminadas implements OnInit {
  private readonly api = inject(GeneradorApi);
  private readonly ref =
    inject<MatDialogRef<ConsultasPredeterminadas, PlantillaElegida>>(MatDialogRef);
  private readonly sesion = inject(SesionService);
  private readonly admin = computed(() => !!this.sesion.usuario()?.admin);

  protected readonly cargando = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly buscar = signal('');
  private readonly existentes = signal<Set<string>>(new Set());
  private readonly guardadas = signal<PlantillaGuardada[]>([]);

  private readonly tarjetas = computed<Tarjeta[]>(() => {
    const hay = this.existentes();
    const fijas = PLANTILLAS_FIJAS.map((p: PlantillaFija) => {
      const faltan = p.tablasVisibles.filter((t) => !hay.has(t));
      return {
        clave: p.clave,
        nombre: p.nombre,
        descripcion: p.descripcion,
        icono: p.icono,
        detalle: `${p.campos.length} columnas · ${p.tablasVisibles.length} tablas`,
        bloqueo: faltan.length ? `Falta en esta base: ${faltan.join(', ')}` : '',
        elegir: () => ({ nombre: p.nombre, payload: payloadDePlantilla(p) }),
      };
    });
    const propias = this.guardadas().map((p) => ({
      clave: `p${p.id}`,
      nombre: p.nombre,
      descripcion: p.descripcion,
      icono: 'link',
      detalle: 'SQL personalizado',
      bloqueo: this.admin() && p.sql ? '' : 'Solo administradores (es SQL)',
      elegir: () => ({
        nombre: p.nombre,
        payload: { tipoConsulta: 'sql' as const, sqlAvanzado: p.sql },
      }),
    }));
    return [...fijas, ...propias];
  });

  protected readonly visibles = computed(() => {
    const b = normalizar(this.buscar().trim());
    const l = this.tarjetas();
    return b ? l.filter((t) => normalizar(`${t.nombre} ${t.descripcion}`).includes(b)) : l;
  });

  async ngOnInit(): Promise<void> {
    try {
      const [tablas, guardadas] = await Promise.all([this.api.tablas(), this.api.plantillas()]);
      this.existentes.set(new Set(tablas.map((t) => t.nombre)));
      this.guardadas.set(guardadas);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected usar(t: Tarjeta): void {
    if (!t.bloqueo) this.ref.close(t.elegir());
  }
}
