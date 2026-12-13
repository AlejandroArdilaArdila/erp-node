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
import { mensajeDeError } from '../../../../nucleo/sesion.service';
import { type ConsultaListada, GeneradorApi } from '../generador-api';
import type { PayloadConsulta } from '../generador-modelo';

/** Formato del archivo de consultas (el mismo de Dolibarr: consultas_exportar). */
export const FORMATO_ARCHIVO = 'informes_cd_consultas';

export interface ArchivoConsultas {
  formato: typeof FORMATO_ARCHIVO;
  version: 1;
  exportado_en: string;
  total: number;
  consultas: Array<{ nombre: string; descripcion: string | null; payload: PayloadConsulta }>;
}

/** Lee un archivo de consultas (de aquí o de Dolibarr). Lanza un Error con el motivo. */
export function leerArchivoConsultas(texto: string): ArchivoConsultas['consultas'] {
  let datos: unknown;
  try {
    datos = JSON.parse(texto);
  } catch {
    throw new Error('El archivo no es un JSON válido.');
  }
  const d = datos as Partial<ArchivoConsultas> | null;
  if (!d || d.formato !== FORMATO_ARCHIVO || !Array.isArray(d.consultas)) {
    throw new Error('El archivo no es una exportación de consultas del Generador de informes.');
  }
  return d.consultas.filter(
    (c) =>
      c &&
      typeof c.nombre === 'string' &&
      c.nombre.trim() !== '' &&
      c.payload !== null &&
      typeof c.payload === 'object' &&
      !Array.isArray(c.payload),
  );
}

const dos = (n: number) => String(n).padStart(2, '0');

/** Exportar consultas (JSON): elige cuáles y descarga el archivo. */
@Component({
  selector: 'erp-exportar-consultas',
  imports: [
    FormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './exportar-consultas.html',
  styleUrl: './exportar-consultas.scss',
})
export class ExportarConsultas implements OnInit {
  private readonly api = inject(GeneradorApi);
  private readonly ref = inject<MatDialogRef<ExportarConsultas, number>>(MatDialogRef);

  protected readonly texto = signal('');
  protected readonly ocupado = signal(true);
  protected readonly error = signal<string | null>(null);
  private readonly consultas = signal<ConsultaListada[]>([]);
  protected readonly elegidas = signal(new Set<number>());

  protected readonly visibles = computed(() => {
    const t = this.texto().trim().toLowerCase();
    return this.consultas().filter((c) => !t || c.nombre.toLowerCase().includes(t));
  });

  async ngOnInit(): Promise<void> {
    try {
      this.consultas.set(await this.api.consultas());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected alternar(id: number): void {
    this.elegidas.update((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  protected marcarTodas(si: boolean): void {
    this.elegidas.set(new Set(si ? this.visibles().map((c) => c.id) : []));
  }

  protected async exportar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const ids = [...this.elegidas()];
      const detalles = await Promise.all(ids.map((id) => this.api.consulta(id)));
      const d = new Date();
      const archivo: ArchivoConsultas = {
        formato: FORMATO_ARCHIVO,
        version: 1,
        exportado_en: `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())} ${dos(d.getHours())}:${dos(d.getMinutes())}:${dos(d.getSeconds())}`,
        total: detalles.length,
        consultas: detalles
          .sort((a, b) => a.nombre.localeCompare(b.nombre))
          .map((c) => ({ nombre: c.nombre, descripcion: c.descripcion, payload: c.payload })),
      };
      const blob = new Blob([JSON.stringify(archivo, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `consultas-${d.getFullYear()}${dos(d.getMonth() + 1)}${dos(d.getDate())}.json`;
      a.click();
      URL.revokeObjectURL(url);
      this.ref.close(detalles.length);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
