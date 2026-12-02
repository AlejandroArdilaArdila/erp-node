import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import sharp from 'sharp';
import type { FilaCarrusel } from './carrusel-pos-web.repositorio.js';
import { CarruselPosWebService } from './carrusel-pos-web.service.js';

const admin = {
  id: 7,
  login: 'admin',
  nombre: 'Admin',
  admin: true,
  entity: 1,
} as UsuarioAutenticado;
let carpeta: string;
beforeEach(() => {
  carpeta = mkdtempSync(join(tmpdir(), 'carrusel-'));
});
afterEach(() => rmSync(carpeta, { recursive: true, force: true }));

const png = (w: number, h: number) =>
  sharp({ create: { width: w, height: h, channels: 3, background: '#c00' } })
    .png()
    .toBuffer();

function crear(filas: FilaCarrusel[] = []) {
  let actuales = [...filas];
  let siguiente = 10;
  const repo = {
    todas: vi.fn(async () => actuales),
    crear: vi.fn(
      async (_tx: unknown, a: { archivo: string; label: string; desde: string; hasta: string }) => {
        actuales = [
          ...actuales,
          {
            rowid: siguiente,
            filename: a.archivo,
            label: a.label,
            date_start: a.desde,
            date_end: a.hasta,
            active: 1,
          },
        ];
        return siguiente++;
      },
    ),
    actualizar: vi.fn(
      async (_tx: unknown, a: { id: number; label: string; desde: string; hasta: string }) => {
        actuales = actuales.map((o) =>
          o.rowid === a.id ? { ...o, label: a.label, date_start: a.desde, date_end: a.hasta } : o,
        );
      },
    ),
    eliminar: vi.fn(async (_tx: unknown, archivo: string) => {
      const n = actuales.filter((o) => o.filename === archivo).length;
      actuales = actuales.filter((o) => o.filename !== archivo);
      return n;
    }),
  };
  const auditoria = { registrarAuditoria: vi.fn() };
  const avisos = { avisar: vi.fn() };
  const servicio = new CarruselPosWebService(
    repo as never,
    { carpeta: () => carpeta } as never,
    auditoria,
    { ejecutar: (fn: (tx: unknown) => unknown) => fn({}) } as never,
    avisos as never,
    { ahora: () => new Date(2026, 11, 2, 10, 0, 0) },
  );
  return { servicio, repo, auditoria, avisos };
}

const vigencia = { label: 'Promo <b>diciembre</b>', desde: '2026-12-01', hasta: '2026-12-31' };

describe('CarruselPosWebService', () => {
  it('sube: escala a 600×600 WebP sobre blanco, rechaza las pequeñas y lo que no es imagen', async () => {
    const { servicio, repo, auditoria, avisos } = crear();
    const r = await servicio.subir(admin, vigencia, [
      { originalname: 'oferta navidad.png', buffer: await png(1200, 800), size: 1000 },
      { originalname: 'chica.png', buffer: await png(300, 300), size: 1000 },
      { originalname: 'virus.php', buffer: Buffer.from('<?php echo 1;'), size: 13 },
    ]);
    expect([r.subidas, r.pequenas, r.errores]).toEqual([1, 1, 1]);
    const [archivo] = readdirSync(carpeta);
    expect(archivo).toMatch(/^carousel_\d+_\d{4}_oferta_navidad\.webp$/);
    const meta = await sharp(join(carpeta, archivo)).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['webp', 600, 600]);
    expect(repo.crear.mock.calls[0][1]).toMatchObject({
      label: 'Promo diciembre',
      desde: '2026-12-01',
    });
    expect(auditoria.registrarAuditoria.mock.calls[0][1].cambios[0]).toMatchObject({
      campo: 'carrusel_10',
      despues: `${archivo} - Promo diciembre · vigente 01/12/2026 a 31/12/2026 · activa`,
    });
    expect(avisos.avisar.mock.calls[0][0]).toMatchObject({
      evento: 'CarruselCambiado',
      datos: { mensaje: 'Carrusel de imagenes actualizado', accion: 'upload' },
    });
  });

  it('valida las fechas (también un día que no existe) y que la fin no sea anterior', async () => {
    const { servicio } = crear();
    for (const f of [
      { desde: '', hasta: '2026-12-31' },
      { desde: '2026-02-31', hasta: '2026-03-31' },
      { desde: '2026-12-10', hasta: '2026-12-01' },
    ]) {
      await expect(servicio.subir(admin, f, [])).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('lista con estado: vigente, futura, vencida, sin archivo y huérfana', async () => {
    writeFileSync(join(carpeta, 'a.webp'), 'x');
    writeFileSync(join(carpeta, 'b.webp'), 'x');
    writeFileSync(join(carpeta, 'c.webp'), 'x');
    writeFileSync(join(carpeta, 'suelta.webp'), 'x');
    const fila = (rowid: number, filename: string, desde: string, hasta: string): FilaCarrusel => ({
      rowid,
      filename,
      label: null,
      date_start: desde,
      date_end: hasta,
      active: 1,
    });
    const { servicio } = crear([
      fila(1, 'a.webp', '2026-12-01', '2026-12-31'),
      fila(2, 'b.webp', '2027-01-01', '2027-01-31'),
      fila(3, 'c.webp', '2026-11-01', '2026-11-30'),
      fila(4, 'falta.webp', '2026-12-01', '2026-12-31'),
    ]);
    const l = await servicio.listar(admin);
    expect(l.map((x) => [x.archivo, x.estado])).toEqual([
      ['a.webp', 'active'],
      ['b.webp', 'future'],
      ['c.webp', 'expired'],
      ['falta.webp', 'missing'],
      ['suelta.webp', 'orphan'],
    ]);
  });

  it('Corrige integrospos: editar o eliminar una imagen que no existe es 404; nombres fuera de la carpeta no', async () => {
    const { servicio } = crear();
    await expect(servicio.guardarFechas(admin, 99, null, vigencia)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(servicio.eliminar(admin, 'no.webp')).rejects.toBeInstanceOf(NotFoundException);
    await expect(servicio.eliminar(admin, '../../etc/passwd')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('eliminar borra el registro y el archivo; registrar una huérfana la agrega', async () => {
    writeFileSync(join(carpeta, 'a.webp'), 'x');
    writeFileSync(join(carpeta, 'suelta.webp'), 'x');
    const { servicio, repo } = crear([
      {
        rowid: 1,
        filename: 'a.webp',
        label: null,
        date_start: '2026-12-01',
        date_end: '2026-12-31',
        active: 1,
      },
    ]);
    await servicio.eliminar(admin, 'a.webp');
    expect(existsSync(join(carpeta, 'a.webp'))).toBe(false);
    await servicio.guardarFechas(admin, null, 'suelta.webp', vigencia);
    expect(repo.crear.mock.calls[0][1]).toMatchObject({ archivo: 'suelta.webp' });
  });
});
