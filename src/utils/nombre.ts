/**
 * Normalización y sugerencias de nombres de producto.
 *
 * Funciones puras (sin Pinia ni DOM) para poder probarlas sin montar
 * la app: `useProductosStore.guardarProducto` y el formulario de
 * Inventario usan estas mismas reglas, así no hay dos versiones de
 * la verdad.
 */
import { plegarAcentos } from './texto';

/**
 * Normaliza el nombre de un producto al guardarlo: primera letra en
 * mayúscula, resto en minúscula (con trim). «aCEITE» → «Aceite»,
 * «GASEOSA COLA» → «Gaseosa cola».
 */
export function normalizarNombreProducto(nombre: string): string {
  const t = (nombre || '').trim();
  if (!t) return t;
  return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
}

/**
 * Sugerencias en vivo mientras se escribe el nombre de un producto:
 * nombres existentes que contienen el término (insensible a mayúsculas
 * y a acentos: «cafe» sugiere «Café molido»), sin el duplicado exacto
 * (ese ya lo rechaza el guardado) y sin repetir el mismo nombre dos
 * veces. No bloqueante: solo sugiere.
 */
export function sugerirNombres(termino: string, nombres: string[], limite = 5): string[] {
  const q = plegarAcentos(termino).trim();
  if (q.length < 2) return [];
  const vistos = new Set<string>();
  const out: string[] = [];
  for (const n of nombres) {
    const ln = plegarAcentos(n);
    if (!ln || ln === q) continue;
    if (ln.includes(q) && !vistos.has(ln)) {
      vistos.add(ln);
      out.push(n);
      if (out.length >= limite) break;
    }
  }
  return out;
}
