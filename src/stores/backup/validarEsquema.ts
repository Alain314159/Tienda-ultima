/**
 * Validación profunda del esquema de un archivo de respaldo, ANTES de
 * ofrecerlo a importar: un archivo editado a mano con negativos, strings,
 * fechas hostiles o ids duplicados se rechaza en voz alta con el detalle
 * de lo que trae, en vez de corromper la contabilidad en silencio.
 *
 * Extraído de `useBackupStore.ts` (oleada P2-D): lógica pura, sin Pinia ni
 * UI. El store sigue exponiendo `validarEsquema` como método para que las
 * vistas y los tests no cambien.
 */
import type { Respaldo } from '../../types';
import { sanearCfgImportada } from './sanearCfg';
import { VERSION_RESPALDO } from '../../db';
import { parsearFilaRemota } from '../../sync/motor';
import { ID_TIENDA_PRINCIPAL, esIdTiendaValido } from '../../services/registroTiendas';
import { ES_SYNC } from '../../sync/tipos';
import { TABLAS_RESPALDABLES, type TablaRespaldable } from '../../tablasDatos';

/**
 * Tablas de datos incluidas en un respaldo. Deriva de la lista única
 * (`src/tablasDatos.ts`, respaldables). Asientos NO viaja: se
 * reconstruye localmente desde las tablas de origen (ver exportar.ts).
 */
export type TablaDatos = TablaRespaldable;

/** Valida el esquema de un archivo de respaldo. */
export function validarEsquema(d: Respaldo) {
  const errores: string[] = [];
  const avisos: string[] = [];
  if (!d || typeof d !== 'object' || Array.isArray(d)) {
    // Array.isArray: un array también es typeof 'object' y escapaba del
    // check, produciendo errores confusos aguas abajo
    return {
      ok: false,
      errores: ['El archivo no es un objeto valido'],
      avisos: [] as string[],
      datosParseados: {} as Record<string, Record<string, unknown>[]>,
    };
  }
  if (!d.productos && !d.ventas) {
    errores.push('Falta productos y ventas (no parece un respaldo)');
  }
  // Puertas (tanda 1): versión/fecha presentes pero basura ya no pasan
  // en silencio (`version: 'abc'` comparaba falso contra todo). Ausentes
  // se toleran: respaldos muy viejos no los traían.
  const versionCruda = (d as unknown as Record<string, unknown>).version;
  // Respaldos viejos traían la versión en texto («6.0»): se acepta el
  // texto numérico canónico; basura ('abc', objeto, negativo) no.
  const versionValida =
    versionCruda === undefined ||
    (typeof versionCruda === 'number' && Number.isInteger(versionCruda) && versionCruda >= 0) ||
    (typeof versionCruda === 'string' && /^\d+(\.\d+)?$/.test(versionCruda));
  if (!versionValida) errores.push('Versión del respaldo inválida');
  const fechaCruda = (d as unknown as Record<string, unknown>).fecha;
  // Fecha vacía = ausente en respaldos viejos; presente y basura, no.
  if (
    fechaCruda !== undefined &&
    fechaCruda !== '' &&
    (typeof fechaCruda !== 'string' || isNaN(new Date(fechaCruda).getTime()))
  ) {
    errores.push('Fecha del respaldo inválida');
  }
  if (d.cfg !== undefined && (typeof d.cfg !== 'object' || d.cfg === null || Array.isArray(d.cfg))) {
    errores.push('"cfg" no es un objeto');
  }
  // Identidad de tienda (multi-tienda): ausente = respaldo viejo de la
  // principal, válido. Presente pero basura (número, vacío, rol que no
  // existe) es un archivo editado: se rechaza en vez de adivinar a qué
  // tienda pertenece la copia.
  if (d.tiendaId !== undefined && !esIdTiendaValido(typeof d.tiendaId === 'string' ? d.tiendaId.trim() : d.tiendaId)) {
    errores.push('La tienda del respaldo no está bien identificada');
  }
  if (d.tiendaNombre !== undefined && typeof d.tiendaNombre !== 'string') {
    errores.push('El nombre de la tienda del respaldo no es válido');
  }
  if (d.tiendaRol !== undefined && !['independiente', 'matriz', 'sucursal'].includes(String(d.tiendaRol))) {
    errores.push('El rol de la tienda del respaldo no es válido');
  }
  if (
    d.tiendaMatrizId !== undefined &&
    !esIdTiendaValido(typeof d.tiendaMatrizId === 'string' ? d.tiendaMatrizId.trim() : d.tiendaMatrizId)
  ) {
    errores.push('La matriz de la tienda del respaldo no está bien identificada');
  }
  // La cfg se sanea campo a campo al importar (1.2): aquí solo se avisa
  // de lo que se ignorará, sin romper la importación de los datos.
  if (d.cfg !== undefined && typeof d.cfg === 'object' && d.cfg !== null && !Array.isArray(d.cfg)) {
    const { avisos: avisosCfg } = sanearCfgImportada(d.cfg);
    avisos.push(...avisosCfg);
  }
  // Respaldo viejo con tablas retiradas (recorte 2026-12-22): se acepta
  // y se avisa; ya no se restauran ni se validan (aunque traigan basura).
  // `pasivos` salió de esta lista en la oleada calma 2026-12-24: revive
  // como proveedores/gastos fijos y se valida como el resto de tablas.
  for (const retirada of ['auditorias'] as const) {
    if (retirada in d) {
      avisos.push('"' + retirada + '" ya no se restauran: se ignoran al importar');
    }
  }
  const tablas: readonly TablaDatos[] = TABLAS_RESPALDABLES;
  tablas.forEach((t) => {
    if (d[t] !== undefined && !Array.isArray(d[t])) errores.push('"' + t + '" no es un array');
  });
  tablas.forEach((t) => {
    if (!Array.isArray(d[t])) return;
    // Leer como registro genérico: el .id se comprueba igual en todas.
    const arr = d[t] as unknown as Record<string, unknown>[];
    const sinId = arr.filter((x) => !x || typeof x !== 'object' || typeof x.id !== 'string' || !x.id);
    if (sinId.length > 0) errores.push('"' + t + '": ' + sinId.length + ' item(s) sin id');
  });
  // --- IDs duplicados (#4 red-team): bulkPut es last-wins — un respaldo
  // editado a mano (o un copy-paste) con la misma clave dos veces perdía
  // registros EN SILENCIO al importar, sin error ni aviso
  tablas.forEach((t) => {
    if (!Array.isArray(d[t])) return;
    const vistos = new Set();
    let dups = 0;
    for (const x of d[t] as unknown as Record<string, unknown>[]) {
      if (!x || typeof x !== 'object' || !x.id) continue;
      if (vistos.has(x.id)) dups++;
      else vistos.add(x.id);
    }
    if (dups > 0) errores.push(dups + ' registro(s) con id duplicado en "' + t + '"');
  });
  if (Array.isArray(d.ventas)) {
    // items es OBLIGATORIO y array: antes solo se validaba si existía, y una
    // venta SIN items colaba la validación → v.items.length reventaba el
    // render de VentasView en CADA arranque (pantalla en blanco permanente)
    const ventasMalas = d.ventas.filter((v) => !v || !Array.isArray(v.items));
    if (ventasMalas.length > 0) errores.push(ventasMalas.length + ' venta(s) con items invalidos');
  }

  // ===== Lo que el validador compartido NO cubre =====
  // Montos, fechas (inválidas y fuera de rango 2000–2100), coherencias
  // entre campos y nombres presentes los valida la frontera compartida (`parsearFilaRemota`)
  // (abajo, para TODAS las tablas respaldables que también sincronizan):
  // antes este archivo repetía esas reglas tabla a tabla y las dos
  // copias podían divergir. Aquí quedan solo los checks propios del
  // respaldo, que el compartido no puede hacer fila a fila.

  // --- DEVOLUCIONES (sección eliminada 2026-12-07): un respaldo viejo
  // puede traer la tabla `devoluciones`, pero ya no se restaura (la
  // tabla no existe desde la v17 y la devolución hoy es una anulación
  // con motivo «Devolución del cliente»). No es un error: solo se
  // avisa para que el que restaura sepa que esos registros se pierden.
  const devolucionesViejas = (d as unknown as Record<string, unknown>).devoluciones;
  if (Array.isArray(devolucionesViejas) && devolucionesViejas.length > 0) {
    avisos.push(
      'El respaldo trae ' +
        devolucionesViejas.length +
        ' devolución(es) de la sección eliminada: no se restauran (hoy se anula con motivo «Devolución del cliente»)'
    );
  }

  // --- Fecha presente pero VACÍA (''): el compartido la trata como
  // ausente (en sync hay fechas opcionales que viajan vacías), pero en
  // un respaldo una fecha principal vacía es un archivo editado a mano
  // y siempre se rechazó. Se mira cualquier campo `fecha*` (y
  // vencimiento/período) con valor ''.
  tablas.forEach((t) => {
    if (!Array.isArray(d[t])) return;
    const vacias = (d[t] as unknown as Record<string, unknown>[]).filter(
      (x) =>
        x &&
        typeof x === 'object' &&
        Object.entries(x).some(
          ([campo, valor]) =>
            valor === '' && (campo.startsWith('fecha') || campo === 'vencimiento' || campo.startsWith('periodo'))
        )
    );
    if (vacias.length > 0) errores.push(vacias.length + ' registro(s) de "' + t + '" con fecha vacía');
  });

  // --- Checks compartidos con sync (parsearFilaRemota), TODAS las
  // tablas respaldables que también sincronizan ---
  // En vez de duplicar las reglas (montos negativos, fechas, total =
  // Σ precio×cantidad, saldo de fiado, coherencias de cierre/turno/
  // arqueo…), se reutiliza la misma validación que aplica el motor de
  // sync a cada fila remota: la fila del respaldo se envuelve como fila
  // remota (ts 0 y dispositivo 'respaldo': el respaldo no trae marcas de
  // sync, así que el check de futuro no aplica). Los motivos se agrupan
  // por (tabla, motivo) para no repetir el mismo error por cada fila.
  // Una tabla respaldable pero NO sincronizable (marca en
  // `src/tablasDatos.ts`) queda fuera: el compartido la rechazaría como
  // «tabla no sincronizable» sin mirar su contenido.
  // Datos ya parseados por la frontera (normalizados, claves
  // desconocidas preservadas, peligrosas fuera): importar guarda ESTO,
  // no el objeto crudo del archivo. Solo se usa si `ok`.
  const datosParseados: Record<string, Record<string, unknown>[]> = {};
  tablas.forEach((tabla) => {
    if (!ES_SYNC.has(tabla)) return;
    const arr = d[tabla];
    if (!Array.isArray(arr)) return;
    const porMotivo = new Map<string, number>();
    const parseadas: Record<string, unknown>[] = [];
    for (const fila of arr as unknown as Record<string, unknown>[]) {
      if (!fila || typeof fila !== 'object' || typeof fila.id !== 'string' || !fila.id) continue;
      // Una venta sin items ya está rechazada arriba; el check compartido
      // exige el array y repetiría el error.
      if (tabla === 'ventas' && !Array.isArray(fila.items)) continue;
      const r = parsearFilaRemota({
        tabla,
        id: fila.id,
        ts: 0,
        dispositivo: 'respaldo',
        borrado: false,
        datos: fila,
      });
      if (!r.ok) {
        porMotivo.set(r.motivo, (porMotivo.get(r.motivo) ?? 0) + 1);
        continue;
      }
      parseadas.push(r.fila.datos as Record<string, unknown>);
    }
    datosParseados[tabla] = parseadas;
    for (const [motivo, total] of porMotivo) {
      errores.push(total + ' registro(s) de "' + tabla + '": ' + motivo);
    }
  });

  // --- Integridad referencial entre tablas (auditoría #7): una FK
  // obligatoria que apunta a un id inexistente en el respaldo deja
  // huérfanos que descuadran stock/libro. Si la tabla destino NO viene
  // en el archivo se avisa (importar la dejará vacía y el aviso de
  // tablas ausentes ya lo nombra); si viene, la FK debe resolver.
  // Excepciones documentadas: venta rápida (sin producto), capital de
  // socio eliminado (socioId histórico) y enlaces opcionales nulos.
  {
    const idsDe = (tabla: TablaDatos): Set<unknown> | null =>
      Array.isArray(d[tabla])
        ? new Set((d[tabla] as unknown as Record<string, unknown>[]).map((x) => x && x.id))
        : null;
    const fk = (origen: TablaDatos, destino: TablaDatos, refs: (fila: Record<string, unknown>) => unknown[]) => {
      // Tabla retirada del respaldo (marca en `src/tablasDatos.ts`): un
      // respaldo viejo puede traerla, pero no se restaura y sus
      // referencias no deben rechazar la importación.
      if (!tablas.includes(origen) || !tablas.includes(destino)) return;
      if (!Array.isArray(d[origen])) return;
      const ids = idsDe(destino);
      let huerfanos = 0;
      for (const fila of d[origen] as unknown as Record<string, unknown>[]) {
        if (!fila || typeof fila !== 'object') continue;
        for (const ref of refs(fila)) {
          if (ref === undefined || ref === null || ref === '') continue;
          if (ids && !ids.has(ref)) huerfanos++;
        }
      }
      if (huerfanos > 0)
        errores.push(
          huerfanos + ' referencia(s) huérfana(s) en "' + origen + '" hacia "' + destino + '" (id inexistente)'
        );
    };
    fk('lotes', 'productos', (f) => [f.productoId]);
    fk('lotes', 'compras', (f) => [f.compraId]);
    fk('compras', 'productos', (f) => [f.productoId]);
    fk('ajustes', 'productos', (f) => [f.productoId]);
    fk('fiados', 'ventas', (f) => [f.ventaId]);
    fk('fiados', 'clientes', (f) => [f.clienteId]);
    fk('capital', 'socios', (f) => (f.socioEliminado ? [] : [f.socioId]));
    fk('retiros', 'socios', (f) => [
      f.socioId,
      ...(Array.isArray(f.socios) ? (f.socios as Record<string, unknown>[]).map((s) => s && s.socioId) : []),
    ]);
    fk('distribuciones', 'socios', (f) => [
      f.socioId,
      ...(Array.isArray(f.detalles) ? (f.detalles as Record<string, unknown>[]).map((s) => s && s.socioId) : []),
    ]);
    fk('dispositivos', 'empleados', (f) => [f.empleadoId]);
    fk('miembros', 'empleados', (f) => [f.empleadoId]);
    fk('avisos', 'empleados', (f) => [f.destinatarioEmpleadoId]);
    // Ítems de venta: producto (salvo venta rápida) y lotes usados.
    if (Array.isArray(d.ventas) && tablas.includes('ventas')) {
      const idsProd = idsDe('productos');
      const idsLotes = idsDe('lotes');
      let prodHuerfanos = 0;
      let loteHuerfanos = 0;
      for (const v of d.ventas) {
        if (!v || !Array.isArray(v.items)) continue;
        for (const i of v.items as unknown as Record<string, unknown>[]) {
          if (!i) continue;
          const rapida = i.ventaRapida || String(i.productoId || '').startsWith('rapida_');
          if (!rapida && i.productoId && idsProd && !idsProd.has(i.productoId)) prodHuerfanos++;
          if (Array.isArray(i.lotesUsados))
            for (const lu of i.lotesUsados as Record<string, unknown>[])
              if (lu && lu.loteId && idsLotes && !idsLotes.has(lu.loteId)) loteHuerfanos++;
        }
      }
      if (prodHuerfanos > 0) errores.push(prodHuerfanos + ' ítem(s) de venta con producto inexistente en el respaldo');
      if (loteHuerfanos > 0) errores.push(loteHuerfanos + ' lote(s) usado(s) en ventas inexistente(s) en el respaldo');
    }
  }

  let json = '';
  try {
    json = JSON.stringify(d) ?? '';
  } catch {
    errores.push('El archivo no se puede leer (estructura inválida)');
  }
  if (json.length > 50 * 1024 * 1024) errores.push('Archivo demasiado grande (>50MB)');
  if (d.version && d.version < 6) avisos.push('Respaldo de version antigua (v' + d.version + ')');
  // W-P8: un respaldo de una versión FUTURA se rechaza (antes se importaba
  // sin aviso y sus tablas/campos nuevos se perdían en silencio al no estar
  // en TABLAS_IMPORT). VERSION_RESPALDO es la versión actual del esquema
  // (v17 hoy): sube sola cuando suba el esquema, sin tocar este archivo.
  // Excepción multi-tienda: una tienda que no es la principal exporta
  // VERSION_RESPALDO + 1 para que un teléfono viejo sin multi-tienda la
  // rechace como futura en vez de mezclarla en su única tienda (ver
  // exportar.ts); aquí ese +1 se acepta solo con tiendaId no principal.
  // Un +1 de la principal o sin identificar sí es versión futura.
  const topeVersion =
    typeof d.tiendaId === 'string' && d.tiendaId.trim() !== '' && d.tiendaId.trim() !== ID_TIENDA_PRINCIPAL
      ? VERSION_RESPALDO + 1
      : VERSION_RESPALDO;
  if (d.version && d.version > topeVersion)
    errores.push(
      'Respaldo de una versión futura (v' +
        d.version +
        '): esta app entiende hasta v' +
        VERSION_RESPALDO +
        '. Actualiza la app antes de importarlo.'
    );
  return { ok: errores.length === 0, errores, avisos, datosParseados };
}
