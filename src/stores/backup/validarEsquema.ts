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
import { n } from '../../utils/numero';
import { METODOS_PAGO_VENTA } from '../../types';
import type { Respaldo } from '../../types';
import { sanearCfgImportada } from './sanearCfg';
import { VERSION_RESPALDO } from '../../db';
import { validarFilaRemota } from '../../sync/motor';

/** Tablas de datos incluidas en un respaldo. Asientos NO viaja: se reconstruye
 * localmente desde las tablas de origen (ver exportar.ts). */
export type TablaDatos =
  | 'productos'
  | 'lotes'
  | 'ventas'
  | 'compras'
  | 'ajustes'
  | 'arqueos'
  | 'movCaja'
  | 'cierres'
  | 'capital'
  | 'retiros'
  | 'socios'
  | 'distribuciones'
  | 'gastos'
  | 'turnos'
  | 'fiados'
  | 'clientes'
  | 'empleados'
  | 'dispositivos'
  | 'miembros'
  | 'avisos';

/** Valida el esquema de un archivo de respaldo. */
export function validarEsquema(d: Respaldo) {
  const errores: string[] = [];
  const avisos: string[] = [];
  if (!d || typeof d !== 'object' || Array.isArray(d)) {
    // Array.isArray: un array también es typeof 'object' y escapaba del
    // check, produciendo errores confusos aguas abajo
    return { ok: false, errores: ['El archivo no es un objeto valido'] };
  }
  if (!d.productos && !d.ventas) {
    errores.push('Falta productos y ventas (no parece un respaldo)');
  }
  if (d.cfg !== undefined && (typeof d.cfg !== 'object' || d.cfg === null || Array.isArray(d.cfg))) {
    errores.push('"cfg" no es un objeto');
  }
  // La cfg se sanea campo a campo al importar (1.2): aquí solo se avisa
  // de lo que se ignorará, sin romper la importación de los datos.
  if (d.cfg !== undefined && typeof d.cfg === 'object' && d.cfg !== null && !Array.isArray(d.cfg)) {
    const { avisos: avisosCfg } = sanearCfgImportada(d.cfg);
    avisos.push(...avisosCfg);
  }
  const tablas: TablaDatos[] = [
    'productos',
    'lotes',
    'ventas',
    'compras',
    'ajustes',
    'arqueos',
    'movCaja',
    'cierres',
    'capital',
    'retiros',
    'socios',
    'distribuciones',
    'gastos',
    'turnos',
    'fiados',
    'clientes',
    'empleados',
    'dispositivos',
    'miembros',
    'avisos',
  ];
  tablas.forEach((t) => {
    if (d[t] !== undefined && !Array.isArray(d[t])) errores.push('"' + t + '" no es un array');
  });
  tablas.forEach((t) => {
    if (!Array.isArray(d[t])) return;
    // Leer cada fila como registro genérico para comprobar su id.
    const arr = d[t] as unknown as Record<string, unknown>[];
    const sinId = arr.filter((x) => !x || typeof x !== 'object' || !x.id);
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
    // metodoPago inválido: solo efectivo/transferencia/tarjeta/fiado.
    // Ausente = venta vieja (se trata como efectivo al leer); un valor
    // distinto es un respaldo editado a mano y se rechaza en voz alta.
    // (No lo cubre validarFilaRemota: el método de pago no viaja en sync.)
    const metodosMalos = d.ventas.filter(
      (v) =>
        v &&
        (v as unknown as Record<string, unknown>).metodoPago !== undefined &&
        !METODOS_PAGO_VENTA.includes(
          (v as unknown as Record<string, unknown>).metodoPago as (typeof METODOS_PAGO_VENTA)[number]
        )
    );
    if (metodosMalos.length > 0)
      errores.push(
        metodosMalos.length + ' venta(s) con metodoPago invalido (solo efectivo/transferencia/tarjeta/fiado)'
      );
  }
  if (Array.isArray(d.lotes)) {
    const lotesMalos = d.lotes.filter((l) => l && (l.cantidadInicial === undefined || l.costo === undefined));
    if (lotesMalos.length > 0) avisos.push(lotesMalos.length + ' lote(s) sin cantidadInicial/costo');
  }

  // ===== Ronda 3 red-team: respaldo editado a mano / datos hostiles =====
  // La vía UI bloquea todo esto (schemas + isFinite + formularios), pero un
  // archivo editado a mano lo colaba por el import y corrompía la
  // contabilidad EN SILENCIO (ganancias infladas, caja negativa, vistas
  // muertas). La integridad se protege RUIDOSO: se rechaza el archivo y se
  // dice exactamente qué trae.

  /** true si el valor es un número finito NEGATIVO (undefined/null → false). */
  const esNegativo = (x: unknown) => isFinite(n(x)) && n(x) < 0;
  /** true si hay fecha presente pero no parsea ('' o 'garbage' → true). */
  const fechaMala = (x: unknown) =>
    x !== undefined && x !== null && isNaN(new Date(x as string | number | Date).getTime());
  /**
   * true si la fecha parsea pero está fuera del rango plausible de la app
   * (#7/#28 red-team): una venta del año 9999 o un lote de 1969 pasaban la
   * validación (solo se miraba NaN) y quedaban mal agrupadas PARA SIEMPRE:
   * inflan el período actual, que ya nunca cierra. 2000–2100 cubre con
   * holgura la vida real del negocio (app creada en 2025).
   */
  const fechaExtrema = (x: unknown) => {
    if (x === undefined || x === null || x === '') return false;
    const t = new Date(x as string | number | Date).getTime();
    if (isNaN(t)) return false; // ya lo reporta fechaMala
    const anio = new Date(t).getUTCFullYear();
    return anio < 2000 || anio > 2100;
  };
  /** Registros con campo fecha inválido en una tabla (0 si la tabla no viene). */
  const conFechaMala = (tabla: TablaDatos, campo = 'fecha') => {
    const arr = d[tabla];
    if (!Array.isArray(arr)) return 0;
    return arr.filter((x) => x && typeof x === 'object' && fechaMala((x as Record<string, unknown>)[campo])).length;
  };
  const pushFecha = (tabla: TablaDatos, total: number, campo = 'fecha') => {
    if (total > 0) errores.push(total + ' registro(s) de "' + tabla + '" con ' + campo + ' inválida');
  };
  /** Registros con campo fecha fuera del rango 2000–2100 en una tabla. */
  const conFechaExtrema = (tabla: TablaDatos, campo = 'fecha') => {
    const arr = d[tabla];
    if (!Array.isArray(arr)) return 0;
    return arr.filter((x) => x && typeof x === 'object' && fechaExtrema((x as Record<string, unknown>)[campo])).length;
  };
  const pushFechaExtrema = (tabla: TablaDatos, total: number, campo = 'fecha') => {
    if (total > 0)
      errores.push(total + ' registro(s) de "' + tabla + '" con ' + campo + ' fuera de rango (año <2000 o >2100)');
  };

  // --- Montos NEGATIVOS (contable) ---
  // Ventas y lotes NO van aquí: los cubre el check compartido con sync
  // (ver el bloque W-P7 al final), que además comprueba la coherencia
  // total = Σ precio×cantidad y cantidadVendida ≤ cantidadInicial.
  if (Array.isArray(d.compras)) {
    const malas = d.compras.filter((c) => c && (esNegativo(c.cantidad) || esNegativo(c.costo) || esNegativo(c.total)));
    if (malas.length > 0) errores.push(malas.length + ' compra(s) con cantidad/costo/total negativos');
  }
  if (Array.isArray(d.gastos)) {
    const malos = d.gastos.filter((g) => g && esNegativo(g.monto));
    if (malos.length > 0) errores.push(malos.length + ' gasto(s) con monto negativo');
  }
  if (Array.isArray(d.socios)) {
    const malos = d.socios.filter(
      (s) => s && (esNegativo(s.aporte) || esNegativo(s.porcentaje) || n(s.porcentaje) > 100)
    );
    if (malos.length > 0) errores.push(malos.length + ' socio(s) con aporte/porcentaje inválidos');
  }
  const montosCapital = ['capital', 'retiros', 'distribuciones'] as TablaDatos[];
  montosCapital.forEach((t) => {
    if (!Array.isArray(d[t])) return;
    const malos = (d[t] as Record<string, unknown>[]).filter((x) => x && esNegativo(x.monto));
    if (malos.length > 0) errores.push(malos.length + ' registro(s) de "' + t + '" con monto negativo');
  });
  // NOTA: ajuste.cantidad negativo es LEGÍTIMO (merma −/sobrante +).

  // --- FIADOS (por cobrar): montos ≥ 0, cliente obligatorio, saldo =
  // total − abonado, abonado ≤ total y suma de abonos = abonado. Un
  // fiado incoherente aquí descuadraría el libro (Por cobrar) y la caja
  // (sus abonos son ingresos) al restaurar.
  if (Array.isArray(d.fiados)) {
    const malos = d.fiados.filter(
      (f) => f && (esNegativo(f.total) || esNegativo(f.abonado) || esNegativo(f.saldoPendiente))
    );
    if (malos.length > 0) errores.push(malos.length + ' fiado(s) con total/abonado/saldo negativos');
    const sinCliente = d.fiados.filter((f) => f && !String(f.cliente || '').trim());
    if (sinCliente.length > 0) errores.push(sinCliente.length + ' fiado(s) sin cliente');
    const incoherentes = d.fiados.filter(
      (f) =>
        f &&
        isFinite(n(f.total)) &&
        isFinite(n(f.abonado)) &&
        isFinite(n(f.saldoPendiente)) &&
        Math.abs(n(f.saldoPendiente) - (n(f.total) - n(f.abonado))) > 0.01
    );
    if (incoherentes.length > 0)
      errores.push(incoherentes.length + ' fiado(s) con saldo incoherente (saldo ≠ total − abonado)');
    const sobreAbonados = d.fiados.filter(
      (f) => f && isFinite(n(f.total)) && isFinite(n(f.abonado)) && n(f.abonado) > n(f.total) + 0.01
    );
    if (sobreAbonados.length > 0) errores.push(sobreAbonados.length + ' fiado(s) con abonado mayor que el total');
    const abonosMalos = d.fiados.filter(
      (f) =>
        f &&
        Array.isArray(f.abonos) &&
        f.abonos.some((a) => a && (esNegativo(a.monto) || !isFinite(n(a.monto)) || fechaMala(a.fecha)))
    );
    if (abonosMalos.length > 0) errores.push(abonosMalos.length + ' fiado(s) con abonos inválidos (monto/fecha)');
    const sumaMal = d.fiados.filter(
      (f) =>
        f &&
        Array.isArray(f.abonos) &&
        isFinite(n(f.abonado)) &&
        Math.abs(f.abonos.reduce((s, a) => s + n(a ? a.monto : 0), 0) - n(f.abonado)) > 0.01
    );
    if (sumaMal.length > 0) errores.push(sumaMal.length + ' fiado(s) con suma de abonos distinta de abonado');
  }

  // --- CLIENTES (directorio de deudores): nombre obligatorio. Un
  // cliente sin nombre no se puede buscar ni ligar a sus fiados.
  if (Array.isArray(d.clientes)) {
    const sinNombre = d.clientes.filter((c) => c && !String(c.nombre || '').trim());
    if (sinNombre.length > 0) errores.push(sinNombre.length + ' cliente(s) sin nombre');
  }

  // --- DEVOLUCIONES (sección eliminada 2026-12-07): un respaldo viejo
  // puede traer la tabla `devoluciones`, pero ya no se restaura (la
  // tabla no existe desde la v17 y la devolución hoy es una anulación
  // con motivo «Devolución del cliente»). No es un error: solo se
  // avisa para que el que restaura sepa que esos registros se pierden.
  // --- PASIVOS/AUDITORIAS (recorte 2026-12-22, QUITAR 1): fuera de
  // sync/validación/respaldo; ningún flujo las escribe. Un respaldo
  // viejo puede traerlas: no es error y no se restauran (las tablas
  // Dexie se conservan y las filas locales no se tocan al importar).
  // Solo se avisa, igual que con devoluciones. Un valor que no sea
  // array también se ignora: importar no debe romper por una clave
  // muerta.
  for (const tablaMuerta of ['pasivos', 'auditorias'] as const) {
    const filasViejas = (d as unknown as Record<string, unknown>)[tablaMuerta];
    if (Array.isArray(filasViejas) && filasViejas.length > 0) {
      avisos.push(
        'El respaldo trae ' +
          filasViejas.length +
          ' registro(s) de "' +
          tablaMuerta +
          '": ya no se restauran (tabla sin uso; las filas locales se conservan)'
      );
    }
  }
  const devolucionesViejas = (d as unknown as Record<string, unknown>).devoluciones;
  if (Array.isArray(devolucionesViejas) && devolucionesViejas.length > 0) {
    avisos.push(
      'El respaldo trae ' +
        devolucionesViejas.length +
        ' devolución(es) de la sección eliminada: no se restauran (hoy se anula con motivo «Devolución del cliente»)'
    );
  }

  // --- Strings OBLIGATORIAS (sin ellas revientan sorts/búsquedas/render) ---
  const sinNombreProductos = Array.isArray(d.productos)
    ? d.productos.filter((p) => !p || !String(p.nombre || '').trim())
    : [];
  if (sinNombreProductos.length > 0) errores.push(sinNombreProductos.length + ' producto(s) sin nombre');
  const sinNombreSocios = Array.isArray(d.socios) ? d.socios.filter((s) => !s || !String(s.nombre || '').trim()) : [];
  if (sinNombreSocios.length > 0) errores.push(sinNombreSocios.length + ' socio(s) sin nombre');
  if (Array.isArray(d.ventas)) {
    const sinNombreItems = d.ventas.filter(
      (v) => v && Array.isArray(v.items) && v.items.some((i) => i && !String(i.nombre || '').trim())
    );
    if (sinNombreItems.length > 0) errores.push(sinNombreItems.length + ' venta(s) con ítems sin nombre');
  }
  if (Array.isArray(d.productos)) {
    const codigosMalos = d.productos.filter((p) => p && p.codigo !== undefined && typeof p.codigo !== 'string');
    if (codigosMalos.length > 0) errores.push(codigosMalos.length + ' producto(s) con código no-string');
  }

  // --- FECHAS inválidas (agrupación/períodos dependen de ellas) ---
  if (Array.isArray(d.ventas)) {
    const sinFecha = d.ventas.filter((v) => v && (v.fecha === undefined || v.fecha === null || String(v.fecha) === ''));
    if (sinFecha.length > 0) errores.push(sinFecha.length + ' venta(s) sin fecha');
    pushFecha('ventas', conFechaMala('ventas'));
  }
  (
    [
      'compras',
      'gastos',
      'lotes',
      'ajustes',
      'movCaja',
      'capital',
      'retiros',
      'socios',
      'distribuciones',
      'arqueos',
      'fiados',
    ] as TablaDatos[]
  ).forEach((t) => pushFecha(t, conFechaMala(t)));
  // Fiados: su fecha de vencimiento también es fecha (opcional).
  if (Array.isArray(d.fiados)) {
    const vencMalos = d.fiados.filter(
      (f) => f && fechaMala((f as unknown as Record<string, unknown>).fechaVencimiento)
    );
    if (vencMalos.length > 0) errores.push(vencMalos.length + ' fiado(s) con fechaVencimiento inválida');
  }
  // Fechas extremas: mismo recorrido que las inválidas
  if (Array.isArray(d.ventas)) pushFechaExtrema('ventas', conFechaExtrema('ventas'));
  (
    [
      'compras',
      'gastos',
      'lotes',
      'ajustes',
      'movCaja',
      'capital',
      'retiros',
      'socios',
      'distribuciones',
      'arqueos',
      'fiados',
    ] as TablaDatos[]
  ).forEach((t) => pushFechaExtrema(t, conFechaExtrema(t)));
  if (Array.isArray(d.cierres)) {
    const malos = d.cierres.filter(
      (c) =>
        c && (fechaMala(c.fechaCierre) || fechaMala(c.periodoInicio) || fechaMala(c.periodoFin) || fechaMala(c.fecha))
    );
    if (malos.length > 0) errores.push(malos.length + ' cierre(s) con fechas inválidas');
    const extremos = d.cierres.filter(
      (c) =>
        c &&
        (fechaExtrema(c.fechaCierre) ||
          fechaExtrema(c.periodoInicio) ||
          fechaExtrema(c.periodoFin) ||
          fechaExtrema(c.fecha))
    );
    if (extremos.length > 0) errores.push(extremos.length + ' cierre(s) con fechas fuera de rango (año <2000 o >2100)');
  }

  // --- W-P7: checks compartidos con sync (validarFilaRemota) ---
  // movCaja, arqueos, turnos y cierres no tenían control de montos ni
  // coherencias en el respaldo, y ventas/lotes no comprobaban el total ni
  // cantidadVendida > cantidadInicial. En vez de duplicar las reglas, se
  // reutiliza la misma validación que aplica el motor de sync a cada fila
  // remota: la fila del respaldo se envuelve como fila remota (ts 0 y
  // dispositivo 'respaldo': el respaldo no trae marcas de sync, así que el
  // check de futuro no aplica). Los motivos se agrupan por (tabla, motivo)
  // para no repetir el mismo error por cada fila.
  // Motivos que los checks locales de arriba YA reportan (con otro texto):
  // se ignoran aquí para no duplicar el error.
  const MOTIVOS_YA_CUBIERTOS: Record<string, Set<string>> = {
    ventas: new Set(['fecha inválida en "fecha"', 'ítem de venta sin nombre']),
    lotes: new Set(['fecha inválida en "fecha"']),
    movCaja: new Set(['fecha inválida en "fecha"']),
    arqueos: new Set(['fecha inválida en "fecha"']),
    cierres: new Set([
      'fecha inválida en "fechaCierre"',
      'fecha inválida en "periodoInicio"',
      'fecha inválida en "periodoFin"',
      'fecha inválida en "fecha"',
    ]),
    turnos: new Set(),
  };
  (['movCaja', 'arqueos', 'turnos', 'cierres', 'lotes', 'ventas'] as TablaDatos[]).forEach((tabla) => {
    const arr = d[tabla];
    if (!Array.isArray(arr)) return;
    const porMotivo = new Map<string, number>();
    for (const fila of arr as unknown as Record<string, unknown>[]) {
      if (!fila || typeof fila !== 'object' || typeof fila.id !== 'string' || !fila.id) continue;
      // Una venta sin items ya está rechazada arriba; el check compartido
      // exige el array y repetiría el error.
      if (tabla === 'ventas' && !Array.isArray(fila.items)) continue;
      const motivo = validarFilaRemota({
        tabla,
        id: fila.id,
        ts: 0,
        dispositivo: 'respaldo',
        borrado: false,
        datos: fila,
      });
      if (!motivo || MOTIVOS_YA_CUBIERTOS[tabla]?.has(motivo)) continue;
      porMotivo.set(motivo, (porMotivo.get(motivo) ?? 0) + 1);
    }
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
    if (Array.isArray(d.ventas)) {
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

  const json = JSON.stringify(d);
  if (json.length > 50 * 1024 * 1024) errores.push('Archivo demasiado grande (>50MB)');
  if (d.version && d.version < 6) avisos.push('Respaldo de version antigua (v' + d.version + ')');
  // W-P8: un respaldo de una versión FUTURA se rechaza (antes se importaba
  // sin aviso y sus tablas/campos nuevos se perdían en silencio al no estar
  // en TABLAS_IMPORT). VERSION_RESPALDO es la versión actual del esquema
  // (v17 hoy): sube sola cuando suba el esquema, sin tocar este archivo.
  if (d.version && d.version > VERSION_RESPALDO)
    errores.push(
      'Respaldo de una versión futura (v' +
        d.version +
        '): esta app entiende hasta v' +
        VERSION_RESPALDO +
        '. Actualiza la app antes de importarlo.'
    );
  return { ok: errores.length === 0, errores, avisos };
}
