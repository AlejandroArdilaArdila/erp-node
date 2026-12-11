import { BlockList, isIP } from 'node:net';

/**
 * Reglas puras de IP del control de acceso (IntegraAccessControl::ipInCIDR y addIP del ERP
 * clásico), con `node:net` en vez de aritmética propia.
 */

/** Quita el prefijo IPv4 dentro de IPv6 que pone Node (`::ffff:10.0.0.5` → `10.0.0.5`). */
export function normalizarIp(ip: string | null | undefined): string {
  const v = (ip ?? '').trim();
  const m = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(v);
  return m?.[1] ?? v;
}

export type ReglaIp =
  | { ok: true; regla: string; direccion: string; prefijo: number | null; familia: 4 | 6 }
  | { ok: false; error: string };

/**
 * Revisa una IP o un rango CIDR escrito por el administrador y lo deja en su forma guardada
 * (`192.168.1.0/24`, `2001:db8::/32`, `10.0.0.5`). Corrige el ERP clásico: aceptaba cualquier
 * máscara numérica (`/99`, `/-1`), que después nunca coincidía o coincidía con todo.
 */
export function revisarReglaIp(texto: string): ReglaIp {
  const v = normalizarIp(texto.replace(/\s+/g, ''));
  if (v === '') return { ok: false, error: 'Escriba la IP o el rango.' };
  const [direccion = '', mascara, sobra] = v.split('/');
  if (sobra !== undefined) return { ok: false, error: 'IP o rango CIDR no válido.' };
  const familia = isIP(direccion);
  if (familia !== 4 && familia !== 6) {
    return {
      ok: false,
      error: mascara === undefined ? 'Dirección IP no válida.' : 'IP o rango CIDR no válido.',
    };
  }
  if (mascara === undefined) {
    return { ok: true, regla: direccion, direccion, prefijo: null, familia };
  }
  const max = familia === 4 ? 32 : 128;
  if (!/^\d{1,3}$/.test(mascara) || Number(mascara) > max) {
    return { ok: false, error: `La máscara del rango debe ir de 0 a ${max}.` };
  }
  const prefijo = Number(mascara);
  return { ok: true, regla: `${direccion}/${prefijo}`, direccion, prefijo, familia };
}

/** ¿La IP está en alguna de las reglas (IP exacta o rango)? Las reglas inválidas no cuentan. */
export function ipAutorizada(ip: string, reglas: string[]): boolean {
  const v = normalizarIp(ip);
  const familia = isIP(v);
  if (familia !== 4 && familia !== 6) return false;
  const lista = new BlockList();
  let alguna = false;
  for (const texto of reglas) {
    const r = revisarReglaIp(texto);
    if (!r.ok) continue;
    const tipo = r.familia === 4 ? 'ipv4' : 'ipv6';
    if (r.prefijo === null) lista.addAddress(r.direccion, tipo);
    else lista.addSubnet(r.direccion, r.prefijo, tipo);
    alguna = true;
  }
  return alguna && lista.check(v, familia === 4 ? 'ipv4' : 'ipv6');
}
