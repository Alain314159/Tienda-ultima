/**
 * Evidencia para el aviso «Tus datos parecen haberse perdido» (#6).
 *
 * El detector viejo miraba el nombre de la tienda, pero el nombre por
 * defecto es «Tienda Pro»: en un perfil nuevo (sin datos que perder)
 * el aviso saltaba igual, y «Descartar» no persistía, así que volvía
 * en cada recarga.
 *
 * Ahora el aviso solo puede salir si hay EVIDENCIA de que antes hubo
 * datos: un marcador en localStorage que se escribe cuando el arranque
 * ve la tienda con datos (productos/ventas/compras). localStorage
 * sobrevive a una pérdida de IndexedDB mejor que la propia BD, y si
 * también se perdió, no hay evidencia y no se afirma una pérdida que
 * no se puede comprobar. El nombre (por defecto o personalizado) ya
 * no es evidencia: una tienda sana puede estar vacía con nombre puesto.
 *
 * «Descartar» persiste en el mismo marcador: no vuelve a avisar por el
 * mismo estado vacío. Si la tienda vuelve a tener datos, el descarte
 * se limpia (una pérdida futura sí debe avisar).
 */

export const CLAVE_MARCADOR_DATOS = 'tiendaProHuboDatos';

interface MarcadorDatos {
  huboDatos: boolean;
  descartado?: boolean;
}

function leerMarcador(): MarcadorDatos | null {
  try {
    const raw = localStorage.getItem(CLAVE_MARCADOR_DATOS);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<MarcadorDatos>;
    return parsed && parsed.huboDatos === true ? { huboDatos: true, descartado: parsed.descartado === true } : null;
  } catch {
    return null;
  }
}

function escribirMarcador(marcador: MarcadorDatos | null): void {
  try {
    if (marcador) localStorage.setItem(CLAVE_MARCADOR_DATOS, JSON.stringify(marcador));
    else localStorage.removeItem(CLAVE_MARCADOR_DATOS);
  } catch {
    // Sin localStorage no hay evidencia que guardar: el detector
    // simplemente no avisará (nunca afirmar sin comprobar).
  }
}

/** La tienda tiene datos ahora: deja evidencia y limpia un descarte viejo. */
export function registrarQueHayDatos(): void {
  const actual = leerMarcador();
  if (actual && !actual.descartado) return;
  escribirMarcador({ huboDatos: true });
}

/** ¿Hubo datos antes y el usuario no descartó ya este aviso? */
export function debeAvisarPerdidaDatos(): boolean {
  const marcador = leerMarcador();
  return !!marcador && !marcador.descartado;
}

/** «Descartar» del aviso: persiste entre recargas. */
export function descartarAvisoPerdidaDatos(): void {
  escribirMarcador({ huboDatos: true, descartado: true });
}

/**
 * Borrado total intencional («Borrar datos»): la tienda vacía que
 * queda es lo que el usuario pidió, no una pérdida. Sin marcador, el
 * detector no avisa al recargar.
 */
export function olvidarQueHuboDatos(): void {
  escribirMarcador(null);
}
