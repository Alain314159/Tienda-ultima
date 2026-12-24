/**
 * Puertas de entrada (oleada robustez, tanda 1): parse-una-vez con
 * `zod/mini` de todo lo que cruza una frontera — filas de sync (nube y
 * WiFi comparten `validacionRemota`), respaldo importado, sobres WiFi,
 * cursores y cfg guardada/importada.
 *
 * Contrato:
 * - Lo desconocido se PRESERVA (objetos «loose»): un teléfono viejo
 *   recibe, guarda y re-sincroniza campos de uno nuevo sin perderlos.
 *   Solo se descartan las claves peligrosas `__proto__`, `constructor`
 *   y `prototype` como claves propias.
 * - Los obligatorios de cada tabla (los que todo escritor real emite)
 *   tienen que venir: una fila incompleta va a cuarentena, no entra a
 *   medias. Los opcionales pueden faltar o venir `null`/`''` como en
 *   las copias viejas, y se conservan tal cual.
 * - Números estrictos: `number` finito o texto numérico canónico
 *   («12.5», «-3», «1e3»), normalizado a `number`. `true`, `[]`,
 *   `['5']`, `' '`, `'0x10'`, `'1,5'` y `Infinity` NO pasan: antes
 *   `Number()` los coercionaba y se guardaban tal cual.
 * - Topes generosos pero finitos de magnitud, longitud, elementos,
 *   profundidad y tamaño total: matan el `1e308`, el nombre de 10 MB y
 *   el anidado que desborda la pila sin tocar datos reales.
 * - No se cambia el formato guardado ni el protocolo: mismos campos,
 *   mismos sobres; solo se rechaza lo que hoy rompe o miente en
 *   silencio, y se normaliza el tipo numérico que ya viajaba como
 *   texto en campos históricos (`precio`, `stockMinimo`).
 *
 * `zod/mini` y no el Zod clásico: el precache va al ~100 % del
 * presupuesto y el chunk clásico ocupaba 84,6 KiB; Mini tree-shakea
 * (ver `src/schemas/index.ts`, migrado en la misma tanda).
 */
import * as z from 'zod/mini';
import { CAMPO_CFG_POR_CLAVE, CAMPOS_CFG, type DefinicionCampoCfg } from '../configCampos';
import type { Config } from '../types/config';

z.config({ jitless: true });

// ===== Topes =====
/** Magnitud máxima de dinero/cantidad: muy por encima del negocio. */
export const MAX_MAGNITUD = 1e12;
/** Marca ms máxima aceptable (año 2100). */
const MAX_MS = 4102444800000;
const MAX_TEXTO = 2000;
const MAX_NOMBRE = 300;
const MAX_ID = 256;
const MAX_FECHA_TEXTO = 64;
const MAX_ITEMS = 2000;
const MAX_ABONOS = 10000;
const MAX_DETALLES = 1000;
const MAX_PROFUNDIDAD = 12;
const MAX_NODOS = 30000;
const MAX_TEXTO_DESCONOCIDO = 100000;
const MAX_TAMANO_FILA = 2000000;
/** Tope de un mensaje WiFi en texto (un lote de 200 filas reales va muy por debajo). */
export const MAX_MENSAJE_WIFI = 5000000;
const MAX_FILAS_LOTE = 5000;

const CLAVES_PELIGROSAS = new Set(['__proto__', 'constructor', 'prototype']);

// ===== Primitivas estrictas =====
const RE_NUMERO_CANONICO = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

/**
 * Número estricto con rango: number finito o texto canónico → number.
 * El mensaje es el que verán los tests/consumidores que buscan
 * «monto … negativo o valores no finitos» (ver motivoDeIssue).
 */
const numeroEstricto = (min: number, max: number) =>
  z
    .pipe(
      z.union([z.number(), z.string()]),
      z.transform((v) => {
        if (typeof v === 'number') return v;
        const t = v.trim();
        return RE_NUMERO_CANONICO.test(t) ? Number(t) : NaN;
      })
    )
    .check(z.refine((v) => Number.isFinite(v) && v >= min && v <= max));

const dinero = () => numeroEstricto(0, MAX_MAGNITUD);
const numeroConSigno = () => numeroEstricto(-MAX_MAGNITUD, MAX_MAGNITUD);
const porcentaje = () => numeroEstricto(0, 100);
const marcaMs = () => numeroEstricto(0, MAX_MS);
/**
 * Marca ms que un escritor histórico pudo guardar como texto ISO
 * (`clientes.creadoEn: '2026-01-01T00:00:00.000Z'`): se acepta y se
 * normaliza a ms, que es el formato que todo lector espera (índice
 * Dexie, `Math.min` al fusionar clientes). Texto basura no pasa.
 */
const RE_ISO_MARCA = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const marcaMsOIso = () =>
  z
    .pipe(
      z.union([z.number(), z.string()]),
      z.transform((v) => {
        if (typeof v === 'number') return v;
        const t = v.trim();
        if (RE_NUMERO_CANONICO.test(t)) return Number(t);
        if (t.length > MAX_FECHA_TEXTO || !RE_ISO_MARCA.test(t)) return NaN;
        const ms = new Date(t).getTime();
        if (isNaN(ms)) return NaN;
        const anio = new Date(ms).getUTCFullYear();
        return anio >= 2000 && anio <= 2100 ? ms : NaN;
      })
    )
    .check(z.refine((v) => Number.isFinite(v) && v >= 0 && v <= MAX_MS));
const enteroNoNeg = () => numeroEstricto(0, MAX_MAGNITUD).check(z.refine((v) => Number.isInteger(v)));

const texto = (max = MAX_TEXTO) => z.string().check(z.maxLength(max));
const textoNoVacio = (max = MAX_TEXTO) =>
  z.string().check(
    z.maxLength(max),
    z.refine((v) => v.trim().length > 0)
  );
const idTexto = () => textoNoVacio(MAX_ID);

/** Fecha de negocio: texto ISO/día parseable, año 2000–2100. Nunca número ni array. */
const fechaTexto = () =>
  z.string().check(
    z.maxLength(MAX_FECHA_TEXTO),
    z.refine((v) => {
      if (!v.trim()) return false;
      const t = new Date(v).getTime();
      if (isNaN(t)) return false;
      const anio = new Date(t).getUTCFullYear();
      return anio >= 2000 && anio <= 2100;
    })
  );

const booleano = () => z.boolean();
const enumerado = (valores: readonly string[]) => z.enum(valores as [string, ...string[]]);

/**
 * Opcional de frontera: ausente, `null` o `''` (copias viejas) pasan y
 * se conservan; si viene un valor, tiene que cumplir el esquema.
 */
const opcional = (esquema: z.ZodMiniType) => z.optional(z.union([z.null(), z.literal(''), esquema]));

// ===== Anidados =====
const loteUsadoSchema = z.looseObject({
  loteId: idTexto(),
  cantidad: dinero(),
  costo: dinero(),
});
const lotesUsadosSchema = z.array(loteUsadoSchema).check(z.maxLength(MAX_ITEMS));

const itemVentaSchema = z.looseObject({
  // productoId/ganancia: opcionales tipados (venta rápida y copias
  // viejas pueden no traerlos); si vienen, se validan. El núcleo del
  // ítem (nombre/precio/cantidad/costo) sí es obligatorio.
  productoId: opcional(idTexto()),
  nombre: textoNoVacio(MAX_NOMBRE),
  cantidad: dinero(),
  precio: dinero(),
  costo: dinero(),
  ganancia: opcional(numeroConSigno()),
  unidad: opcional(texto(50)),
  precioOriginal: opcional(dinero()),
  descuento: opcional(numeroConSigno()),
  lotesUsados: opcional(lotesUsadosSchema),
  anulado: opcional(booleano()),
  motivoAnulacion: opcional(texto()),
  ventaRapida: opcional(booleano()),
  cantidadDevuelta: opcional(dinero()),
});

const correccionSchema = z.looseObject({
  id: opcional(idTexto()),
  fecha: opcional(fechaTexto()),
  motivo: opcional(texto()),
  antesMonto: opcional(dinero()),
  despuesMonto: opcional(dinero()),
  antesTotal: opcional(dinero()),
  despuesTotal: opcional(dinero()),
  antesCosto: opcional(dinero()),
  despuesCosto: opcional(dinero()),
  cantidadVendida: opcional(dinero()),
  antesCantidad: opcional(numeroConSigno()),
  despuesCantidad: opcional(numeroConSigno()),
  antesValor: opcional(numeroConSigno()),
  despuesValor: opcional(numeroConSigno()),
  antesFisica: opcional(dinero()),
  despuesFisica: opcional(dinero()),
  antesDiferencia: opcional(numeroConSigno()),
  despuesDiferencia: opcional(numeroConSigno()),
  antesConcepto: opcional(texto()),
  despuesConcepto: opcional(texto()),
  antesCategoria: opcional(texto()),
  despuesCategoria: opcional(texto()),
  antesFecha: opcional(fechaTexto()),
  despuesFecha: opcional(fechaTexto()),
  corrigeA: opcional(idTexto()),
  compensatorioId: opcional(idTexto()),
});
const correccionesSchema = z.array(correccionSchema).check(z.maxLength(MAX_DETALLES));

/** Historial del precio de venta dentro del producto (oleada calma). */
const historialPreciosSchema = z
  .array(
    z.looseObject({
      id: opcional(idTexto()),
      fecha: opcional(fechaTexto()),
      antes: opcional(dinero()),
      despues: opcional(dinero()),
      origen: opcional(enumerado(['alta', 'manual', 'bloque', 'deshacer'])),
      loteId: opcional(idTexto()),
      modo: opcional(enumerado(['porcentaje', 'importe'])),
      valor: opcional(numeroConSigno()),
    })
  )
  .check(z.maxLength(MAX_DETALLES));

const abonoSchema = z.looseObject({
  id: opcional(idTexto()),
  fecha: fechaTexto(),
  registradaEn: opcional(fechaTexto()),
  monto: dinero(),
  movId: opcional(idTexto()),
  nota: opcional(texto()),
  cobradoPor: opcional(texto(MAX_NOMBRE)),
  dispositivo: opcional(texto(MAX_ID)),
  correcciones: opcional(correccionesSchema),
  anulado: opcional(booleano()),
  grupoAbonoId: opcional(idTexto()),
  origenId: opcional(idTexto()),
  montoOriginal: opcional(dinero()),
});

const lineaDevolucionSchema = z.looseObject({
  itemIndex: opcional(enteroNoNeg()),
  productoId: opcional(idTexto()),
  nombre: opcional(texto()),
  cantidad: dinero(),
  precio: dinero(),
  costo: dinero(),
  ganancia: opcional(numeroConSigno()),
  lotesRestaurados: opcional(lotesUsadosSchema),
});
const devolucionSchema = z.looseObject({
  id: idTexto(),
  fecha: fechaTexto(),
  motivo: opcional(texto()),
  tipo: opcional(enumerado(['devolucion', 'cambio'])),
  lineas: z.array(lineaDevolucionSchema).check(z.maxLength(MAX_ITEMS)),
  totalDevuelto: dinero(),
  costoDevuelto: dinero(),
  gananciaRevertida: numeroConSigno(),
  metodoPago: opcional(enumerado(['efectivo', 'transferencia', 'tarjeta', 'fiado'])),
  reembolsoCaja: dinero(),
  reduccionFiado: dinero(),
  diferenciaExtinguida: dinero(),
  movId: opcional(idTexto()),
  ventaNuevaId: opcional(idTexto()),
  diferencia: opcional(numeroConSigno()),
});
const devolucionesSchema = z.array(devolucionSchema).check(z.maxLength(MAX_DETALLES));
/** Rastro de prórrogas de un fiado: antes puede ser null (sin fecha). */
const prorrogasSchema = z
  .array(
    z.looseObject({
      id: opcional(idTexto()),
      fecha: opcional(fechaTexto()),
      antes: opcional(fechaTexto()),
      despues: opcional(fechaTexto()),
    })
  )
  .check(z.maxLength(MAX_DETALLES));

/** Ciclos cubiertos de un gasto fijo (detección de duplicado entre teléfonos). */
const ciclosPasivoSchema = z
  .array(
    z.looseObject({
      ciclo: fechaTexto(),
      accion: enumerado(['pagado', 'saltado']),
      gastoId: opcional(idTexto()),
      monto: opcional(dinero()),
      fecha: opcional(fechaTexto()),
    })
  )
  .check(z.maxLength(MAX_DETALLES));

/** Conteo de billetes: denominación canónica > 0, conteo entero ≥ 0. */
const billetesSchema = z.record(z.string(), enteroNoNeg()).check(
  z.refine((v) => {
    const entradas = Object.entries(v);
    if (entradas.length > 100) return false;
    return entradas.every(([denom, conteo]) => {
      if (!RE_NUMERO_CANONICO.test(denom)) return false;
      const d = Number(denom);
      return d > 0 && d <= 1e6 && conteo <= 1e6;
    });
  })
);

// ===== Esquemas por tabla =====
type TipoCampo =
  | 'nombre'
  | 'texto'
  | 'textoVacioOk'
  | 'id'
  | 'fecha'
  | 'dinero'
  | 'numero'
  | 'porcentaje'
  | 'ms'
  | 'msOIso'
  | 'entero'
  | 'bool'
  | 'items'
  | 'abonos'
  | 'detalles'
  | 'sociosRetiro'
  | 'billetes'
  | 'correcciones'
  | 'historialPrecios'
  | 'devoluciones'
  | 'prorrogas'
  | 'lotesUsados'
  | 'ciclosPasivo'
  | `enum:${string}`;

interface EspecFrontera {
  requeridos: Record<string, TipoCampo>;
  opcionales?: Record<string, TipoCampo>;
}

const detalleDistribucionSchema = z.looseObject({
  socioId: opcional(idTexto()),
  socioNombre: opcional(texto(MAX_NOMBRE)),
  porcentaje: porcentaje(),
  monto: dinero(),
});
const socioRetiroSchema = z.looseObject({
  socioId: opcional(idTexto()),
  nombre: opcional(texto(MAX_NOMBRE)),
  monto: dinero(),
});

function esquemaDeTipo(tipo: TipoCampo): z.ZodMiniType {
  if (tipo.startsWith('enum:')) return enumerado(tipo.slice(5).split('|'));
  switch (tipo) {
    case 'nombre':
      return textoNoVacio(MAX_NOMBRE);
    case 'texto':
      return textoNoVacio();
    case 'textoVacioOk':
      return texto();
    case 'id':
      return idTexto();
    case 'fecha':
      return fechaTexto();
    case 'dinero':
      return dinero();
    case 'numero':
      return numeroConSigno();
    case 'porcentaje':
      return porcentaje();
    case 'ms':
      return marcaMs();
    case 'msOIso':
      return marcaMsOIso();
    case 'entero':
      return enteroNoNeg();
    case 'bool':
      return booleano();
    case 'items':
      return z.array(itemVentaSchema).check(z.minLength(1), z.maxLength(MAX_ITEMS));
    case 'abonos':
      return z.array(abonoSchema).check(z.maxLength(MAX_ABONOS));
    case 'detalles':
      return z.array(detalleDistribucionSchema).check(z.maxLength(MAX_DETALLES));
    case 'sociosRetiro':
      return z.array(socioRetiroSchema).check(z.maxLength(MAX_DETALLES));
    case 'billetes':
      return billetesSchema;
    case 'correcciones':
      return correccionesSchema;
    case 'historialPrecios':
      return historialPreciosSchema;
    case 'devoluciones':
      return devolucionesSchema;
    case 'prorrogas':
      return prorrogasSchema;
    case 'lotesUsados':
      return lotesUsadosSchema;
    case 'ciclosPasivo':
      return ciclosPasivoSchema;
    default:
      return texto();
  }
}

/**
 * Obligatorios = lo que todo escritor real emite (auditoría z2 §3.1).
 * Lo que un escritor histórico pudo no emitir (p. ej. `metodoPago` en
 * ventas viejas, `cajaSistema` en arqueos viejos, `authUserId` en
 * miembros sin vincular) queda opcional tipado: si viene, se valida.
 * Revisión de la oleada: también bajan a opcionales tipados los que
 * cuarentenaban filas legacy o rechazaban un respaldo viejo entero
 * (`clientes.creadoEn` —además ISO—, `concepto` de gastos/retiros/
 * distribuciones/movCaja, `socios.aporte/porcentaje`,
 * `empleados.pinHash/activo`). Montos e ids siguen estrictos.
 */
const ESPEC_FRONTERA: Record<string, EspecFrontera> = {
  productos: {
    requeridos: { nombre: 'nombre', precio: 'dinero' },
    opcionales: {
      stockMinimo: 'dinero',
      stockMin: 'dinero',
      codigo: 'textoVacioOk',
      unidad: 'textoVacioOk',
      nota: 'textoVacioOk',
      archivado: 'bool',
      fechaCreacion: 'fecha',
      porPeso: 'bool',
      favorito: 'bool',
      historialPrecios: 'historialPrecios',
    },
  },
  lotes: {
    requeridos: {
      productoId: 'id',
      cantidadInicial: 'dinero',
      cantidadVendida: 'dinero',
      costo: 'dinero',
      fecha: 'fecha',
    },
    opcionales: {
      compraId: 'id',
      productoNombre: 'textoVacioOk',
      productoUnidad: 'textoVacioOk',
      registradaEn: 'fecha',
      nota: 'textoVacioOk',
    },
  },
  ventas: {
    requeridos: { fecha: 'fecha', items: 'items', total: 'dinero', ganancia: 'numero' },
    opcionales: {
      anulada: 'bool',
      fechaAnulacion: 'fecha',
      motivoAnulacion: 'textoVacioOk',
      metodoPago: 'enum:efectivo|transferencia|tarjeta|fiado',
      vendedor: 'textoVacioOk',
      dispositivo: 'textoVacioOk',
      estadoConflicto: 'enum:sin-stock|fuera-periodo',
      resolucionConflicto: 'enum:fiado|encargo',
      fechaResolucionConflicto: 'fecha',
      tardiaContadaEnCierre: 'id',
      contadaEnCierre: 'id',
      recibido: 'dinero',
      vuelto: 'dinero',
      precioAnterior: 'bool',
      devoluciones: 'devoluciones',
    },
  },
  compras: {
    requeridos: { fecha: 'fecha', productoId: 'id', cantidad: 'dinero', costo: 'dinero', total: 'dinero' },
    opcionales: {
      productoNombre: 'textoVacioOk',
      productoUnidad: 'textoVacioOk',
      unidad: 'textoVacioOk',
      anulada: 'bool',
      fechaAnulacion: 'fecha',
      motivoAnulacion: 'textoVacioOk',
      registradaEn: 'fecha',
      correcciones: 'correcciones',
      origenGastoId: 'id',
      origenGastoConcepto: 'textoVacioOk',
      origenGastoConversion: 'textoVacioOk',
      proveedor: 'textoVacioOk',
    },
  },
  ajustes: {
    requeridos: { fecha: 'fecha', productoId: 'id', cantidad: 'numero', motivo: 'texto', costoPerdida: 'dinero' },
    opcionales: {
      productoNombre: 'textoVacioOk',
      lotesUsados: 'lotesUsados',
      correcciones: 'correcciones',
      anulado: 'bool',
      corrigeA: 'id',
      conteoId: 'id',
      aporteGanancia: 'numero',
      esperado: 'numero',
      contado: 'numero',
    },
  },
  arqueos: {
    requeridos: { fecha: 'fecha' },
    opcionales: {
      cajaSistema: 'dinero',
      cajaFisica: 'dinero',
      faltanteSobrante: 'numero',
      nota: 'textoVacioOk',
      billetes: 'billetes',
      movId: 'id',
      correcciones: 'correcciones',
      anulado: 'bool',
    },
  },
  movCaja: {
    // concepto opcional: un escritor histórico pudo no emitirlo o
    // emitirlo vacío; el dinero (fecha/tipo/monto) sigue estricto.
    requeridos: { fecha: 'fecha', tipo: 'enum:ingreso|egreso', monto: 'dinero' },
    opcionales: { concepto: 'textoVacioOk', registradaEn: 'fecha', nota: 'textoVacioOk', metodoPago: 'textoVacioOk' },
  },
  cierres: {
    // `periodo` o una fecha identifican el cierre (los viejos pueden
    // traer solo fecha/fechaCierre); la ganancia es el dato que suma.
    requeridos: { ganancia: 'numero' },
    opcionales: {
      periodo: 'texto',
      fechaCierre: 'fecha',
      fecha: 'fecha',
      periodoInicio: 'fecha',
      periodoFin: 'fecha',
      totalVentas: 'dinero',
      cogs: 'dinero',
      gastos: 'dinero',
      mermas: 'dinero',
      numVentas: 'entero',
      ventas: 'dinero',
      compras: 'dinero',
      gananciaBruta: 'numero',
      valorInventario: 'dinero',
      cajaFinal: 'numero',
      sobrantes: 'numero',
      sobrantesEnGanancia: 'bool',
      aporteAjustes: 'numero',
      ajustesArqueo: 'numero',
      diferenciasCobro: 'dinero',
      porCobrar: 'dinero',
      fiadosPendientes: 'entero',
      deshechoEn: 'fecha',
      deshechoMotivo: 'textoVacioOk',
      descartadoPorSolape: 'textoVacioOk',
    },
  },
  capital: {
    requeridos: { fecha: 'fecha', monto: 'dinero' },
    opcionales: {
      nota: 'textoVacioOk',
      socioId: 'id',
      gastoId: 'id',
      tipo: 'textoVacioOk',
      socioEliminado: 'bool',
      traspasoId: 'textoVacioOk',
      correcciones: 'correcciones',
      anulado: 'bool',
    },
  },
  retiros: {
    requeridos: { fecha: 'fecha', monto: 'dinero' },
    opcionales: {
      concepto: 'textoVacioOk',
      tipoRetiro: 'textoVacioOk',
      socioId: 'id',
      socios: 'sociosRetiro',
      grupoId: 'textoVacioOk',
      traspasoId: 'textoVacioOk',
      correcciones: 'correcciones',
      anulado: 'bool',
      origenGastoId: 'id',
      origenGastoConcepto: 'textoVacioOk',
      origenGastoConversion: 'textoVacioOk',
    },
  },
  socios: {
    // aporte/porcentaje opcionales tipados: un socio de era antigua
    // pudo nacer sin ellos (se leen como 0); si vienen, el rango es
    // el de siempre, sin abrir hueco de dinero.
    requeridos: { nombre: 'nombre' },
    opcionales: { porcentaje: 'porcentaje', aporte: 'dinero', fecha: 'fecha', activo: 'bool' },
  },
  distribuciones: {
    requeridos: { fecha: 'fecha', monto: 'dinero' },
    opcionales: {
      concepto: 'textoVacioOk',
      socioId: 'id',
      socioNombre: 'textoVacioOk',
      montoTotal: 'dinero',
      porcentaje: 'porcentaje',
      detalles: 'detalles',
    },
  },
  gastos: {
    // concepto opcional: gasto histórico con concepto '' (o sin él)
    // no cuarentena ni tumba el respaldo entero; monto estricto.
    requeridos: { fecha: 'fecha', categoria: 'texto', monto: 'dinero' },
    opcionales: {
      concepto: 'textoVacioOk',
      nota: 'textoVacioOk',
      metodoPago: 'textoVacioOk',
      saleDeCaja: 'bool',
      movId: 'id',
      migrado: 'bool',
      aporteId: 'id',
      pasivoId: 'id',
      origenPasivo: 'enum:deuda|recurrente',
      cicloPasivo: 'fecha',
      correcciones: 'correcciones',
    },
  },
  pasivos: {
    // Cuentas por pagar a proveedores y gastos recurrentes (oleada
    // calma 2026-12-24). Las filas viejas (v4, dormidas) solo traen
    // fecha/acreedor/monto/pagado/vencimiento: tipo y el resto quedan
    // opcionales tipados para que un respaldo viejo no se rechace.
    // `pagos` reutiliza la forma de abono (id/fecha/monto/movId).
    requeridos: { fecha: 'fecha', acreedor: 'nombre', monto: 'dinero' },
    opcionales: {
      tipo: 'enum:proveedor|recurrente',
      concepto: 'textoVacioOk',
      categoria: 'textoVacioOk',
      vencimiento: 'fecha',
      avisoDias: 'entero',
      nota: 'textoVacioOk',
      gastoId: 'id',
      pagos: 'abonos',
      pagadoTotal: 'dinero',
      saldoPendiente: 'dinero',
      pagado: 'bool',
      periodicidad: 'enum:semanal|mensual',
      activo: 'bool',
      ultimoCiclo: 'fecha',
      ultimoGastoId: 'id',
      ultimoCicloAccion: 'enum:pagado|saltado',
      ciclosCubiertos: 'ciclosPasivo',
      avisoCicloDuplicado: 'textoVacioOk',
      cicloDuplicadoRevisado: 'textoVacioOk',
    },
  },
  turnos: {
    requeridos: { fechaApertura: 'fecha', estado: 'enum:abierto|cerrado', efectivoInicial: 'dinero' },
    opcionales: {
      fechaCierre: 'fecha',
      vendedor: 'textoVacioOk',
      ventas: 'dinero',
      numVentas: 'entero',
      efectivoEsperado: 'dinero',
      efectivoContado: 'dinero',
      diferencia: 'numero',
      nota: 'textoVacioOk',
      abonos: 'dinero',
      aportes: 'dinero',
      gastosCaja: 'dinero',
      retiros: 'dinero',
      movIngresos: 'dinero',
      movEgresos: 'dinero',
    },
  },
  fiados: {
    requeridos: {
      ventaId: 'id',
      cliente: 'nombre',
      total: 'dinero',
      abonado: 'dinero',
      saldoPendiente: 'dinero',
      fechaVenta: 'fecha',
      estado: 'enum:pendiente|pagado',
      abonos: 'abonos',
    },
    opcionales: {
      clienteId: 'id',
      fechaVencimiento: 'fecha',
      actualizadoEn: 'ms',
      cobradoPor: 'textoVacioOk',
      dispositivo: 'textoVacioOk',
      prorrogas: 'prorrogas',
      abonosExceso: 'abonos',
    },
  },
  clientes: {
    // creadoEn opcional y ms-o-ISO: cliente de era antigua sin él (o
    // con texto ISO) entra y se normaliza; nombre sigue obligatorio.
    requeridos: { nombre: 'nombre' },
    opcionales: { creadoEn: 'msOIso', telefono: 'textoVacioOk', notas: 'textoVacioOk', limiteCredito: 'dinero' },
  },
  empleados: {
    // pinHash/activo opcionales tipados: empleado histórico sin PIN
    // ni marca de activo (ausente = sin PIN / activo, como se lee).
    requeridos: { nombre: 'nombre' },
    opcionales: {
      pinHash: 'textoVacioOk',
      activo: 'bool',
      usuario: 'textoVacioOk',
      claveHash: 'textoVacioOk',
      cuentaId: 'textoVacioOk',
      fechaRevocacion: 'fecha',
      caducidadCredencial: 'fecha',
      bloqueado: 'bool',
      bloqueadoEn: 'fecha',
    },
  },
  dispositivos: {
    requeridos: { nombre: 'nombre', rol: 'enum:jefe|empleado', ultimaVezVisto: 'fecha' },
    opcionales: { empleadoId: 'id', versionApp: 'textoVacioOk' },
  },
  miembros: {
    requeridos: { empleadoId: 'id', rol: 'enum:empleado', activo: 'bool', fechaAlta: 'fecha' },
    opcionales: { authUserId: 'textoVacioOk' },
  },
  avisos: {
    requeridos: { texto: 'texto', destinatarioEmpleadoId: 'id', leido: 'bool', fecha: 'fecha' },
    opcionales: { leidoEn: 'fecha' },
  },
};

const ESQUEMAS_TABLA: Record<string, z.ZodMiniType> = {};
for (const [tabla, espec] of Object.entries(ESPEC_FRONTERA)) {
  const forma: Record<string, z.ZodMiniType> = { id: opcional(idTexto()) };
  for (const [campo, tipo] of Object.entries(espec.requeridos)) forma[campo] = esquemaDeTipo(tipo);
  for (const [campo, tipo] of Object.entries(espec.opcionales ?? {})) forma[campo] = opcional(esquemaDeTipo(tipo));
  ESQUEMAS_TABLA[tabla] = z.looseObject(forma);
}

/** Tablas con esquema de frontera (las 21 sincronizables/respaldables). */
export const TABLAS_CON_FRONTERA: ReadonlySet<string> = new Set(Object.keys(ESPEC_FRONTERA));

// ===== Escaneo genérico y limpieza =====
/**
 * Recorrido iterativo (sin recursión: un anidado hostil no desborda la
 * pila) que acota profundidad, nodos, longitudes y tamaño total, y
 * rechaza números no finitos también en claves desconocidas.
 */
export function escanearSeguro(v: unknown): string | null {
  let nodos = 0;
  let tamano = 0;
  const pila: { valor: unknown; profundidad: number }[] = [{ valor: v, profundidad: 0 }];
  while (pila.length) {
    const { valor, profundidad } = pila.pop() as { valor: unknown; profundidad: number };
    if (++nodos > MAX_NODOS) return 'registro demasiado grande';
    if (profundidad > MAX_PROFUNDIDAD) return 'registro demasiado anidado';
    if (typeof valor === 'string') {
      if (valor.length > MAX_TEXTO_DESCONOCIDO) return 'texto demasiado largo en la fila';
      tamano += valor.length;
      if (tamano > MAX_TAMANO_FILA) return 'registro demasiado grande';
    } else if (typeof valor === 'number') {
      if (!Number.isFinite(valor)) return 'monto inválido: valores no finitos en el registro';
    } else if (Array.isArray(valor)) {
      if (valor.length > MAX_ABONOS) return 'lista demasiado larga en la fila';
      for (const x of valor) pila.push({ valor: x, profundidad: profundidad + 1 });
    } else if (valor && typeof valor === 'object') {
      const entradas = Object.entries(valor as Record<string, unknown>);
      if (entradas.length > 1000) return 'fila con demasiadas claves';
      for (const [clave, x] of entradas) {
        tamano += clave.length;
        pila.push({ valor: x, profundidad: profundidad + 1 });
      }
      if (tamano > MAX_TAMANO_FILA) return 'registro demasiado grande';
    }
  }
  return null;
}

/** Clona descartando claves peligrosas; profundidad ya acotada por el escaneo. */
export function limpiarClavesPeligrosas<T>(v: T): T {
  if (Array.isArray(v)) return v.map((x) => limpiarClavesPeligrosas(x)) as T;
  if (v && typeof v === 'object') {
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) return v;
    const out: Record<string, unknown> = {};
    for (const [clave, x] of Object.entries(v as Record<string, unknown>)) {
      if (CLAVES_PELIGROSAS.has(clave)) continue;
      out[clave] = limpiarClavesPeligrosas(x);
    }
    return out as T;
  }
  return v;
}

// ===== Parseo de una fila (datos) =====
export type ResultadoParseoDatos = { ok: true; datos: Record<string, unknown> } | { ok: false; motivo: string };

function tipoDeCampo(tabla: string, campo: string): TipoCampo | undefined {
  const espec = ESPEC_FRONTERA[tabla];
  return espec?.requeridos[campo] ?? espec?.opcionales?.[campo];
}

/** Motivo legible (y compatible con los textos históricos) desde el primer issue. */
function motivoDeIssue(
  tabla: string,
  issue: { path?: readonly (string | number | symbol)[]; code?: string },
  datos?: Record<string, unknown>
): string {
  const ruta = (issue.path ?? []).map(String);
  const campo = ruta[0] ?? '';
  const tipo = tipoDeCampo(tabla, campo);
  const especPrevia = ESPEC_FRONTERA[tabla];
  if (especPrevia && campo in especPrevia.requeridos && datos && !(campo in datos)) {
    if (tabla === 'ventas' && campo === 'items') return 'items no es un array';
    if (tabla === 'fiados' && campo === 'cliente') return 'cliente vacío';
    if (campo === 'nombre') return 'nombre vacío';
    return `falta campo obligatorio "${campo}" en ${tabla}`;
  }
  if (tipo?.startsWith('enum:')) return `${campo} invalido en ${tabla}`;
  if (tabla === 'ventas' && campo === 'items') {
    if (ruta.length <= 1) return 'items no es un array';
    const sub = ruta[2] ?? '';
    if (sub === 'nombre') return 'ítem de venta sin nombre';
    if (['precio', 'cantidad', 'costo'].includes(sub)) {
      return 'ítem de venta con precio/cantidad/costo negativos o no finitos';
    }
    return `ítem de venta inválido en "${sub}"`;
  }
  if (tabla === 'fiados' && campo === 'abonos' && ruta.length > 1) {
    const sub = ruta[2] ?? '';
    if (sub === 'monto') return 'abono de fiado con monto inválido';
    if (sub === 'fecha' || sub === 'registradaEn') return 'abono de fiado con fecha inválida';
    return 'abono de fiado inválido';
  }
  if (campo === 'correcciones') return `corrección inválida en ${tabla}`;
  if (campo === 'historialPrecios') return 'historial de precios inválido en productos';
  if (campo === 'detalles') return 'detalle de distribución inválido';
  if (campo === 'billetes') return 'conteo de billetes inválido en arqueo';
  if (campo === 'telefono') return 'teléfono de cliente inválido';
  if (campo === 'notas') return 'notas de cliente inválidas';
  if (campo === 'aporteId') return 'aporteId inválido en gasto';
  if (campo === 'nombre' || campo === 'cliente') {
    return campo === 'cliente' ? 'cliente vacío' : 'nombre vacío';
  }
  if (tipo === 'fecha') return `fecha inválida en "${campo}"`;
  if (tipo === 'porcentaje') return `porcentaje inválido en "${campo}"`;
  if (tipo === 'dinero' || tipo === 'entero') {
    return `monto inválido en "${campo}": negativo o valores no finitos`;
  }
  if (tipo === 'numero' || tipo === 'ms' || tipo === 'msOIso') return `número no finito en "${campo}"`;
  const espec = ESPEC_FRONTERA[tabla];
  if (espec && campo in espec.requeridos && issue.code === 'invalid_type') {
    return `falta campo obligatorio "${campo}" en ${tabla}`;
  }
  return `campo inválido en "${tabla}.${ruta.join('.') || campo}"`;
}

/**
 * Parsea los `datos` de una fila de `tabla`: esquema loose (preserva
 * desconocidas), normaliza números canónicos y limpia claves
 * peligrosas. Nunca lanza.
 */
export function parsearDatosFila(tabla: string, datos: unknown): ResultadoParseoDatos {
  const esquema = ESQUEMAS_TABLA[tabla];
  if (!esquema) return { ok: false, motivo: 'tabla sin especificación de validación' };
  if (!datos || typeof datos !== 'object' || Array.isArray(datos)) return { ok: false, motivo: 'datos inválidos' };
  const problema = escanearSeguro(datos);
  if (problema) return { ok: false, motivo: problema };
  const r = z.safeParse(esquema, datos);
  if (!r.success) {
    const issue = r.error.issues[0] as { path?: (string | number)[]; code?: string };
    return { ok: false, motivo: motivoDeIssue(tabla, issue, datos as Record<string, unknown>) };
  }
  const limpios = limpiarClavesPeligrosas(r.data as Record<string, unknown>);
  // Empleado de era antigua sin marca: activo (un revocado real trae
  // false explícito); sin esto los lectores lo ven revocado permanente.
  if (tabla === 'empleados' && (limpios.activo === undefined || limpios.activo === null || limpios.activo === '')) {
    limpios.activo = true;
  }
  if (tabla === 'cierres' && !limpios.periodo && !limpios.fecha && !limpios.fechaCierre) {
    return { ok: false, motivo: 'cierre sin período ni fecha' };
  }
  return { ok: true, datos: limpios };
}

// ===== Cursores =====
/** Cursor entero finito en rango; `null` si es basura (NaN, texto, objeto…). */
export function parsearCursor(v: unknown, min = 0): number | null {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > Number.MAX_SAFE_INTEGER) return null;
  return v;
}

// ===== Sobres WiFi =====
export interface MensajeEnlaceParseado {
  t: string;
  dispositivo?: string;
  /** Tienda que declara el saludo (multi-tienda); ausente = teléfono viejo = principal. */
  tiendaId?: string;
  nombreTienda?: string;
  desde?: number;
  filas?: unknown;
  hasta?: number;
  n?: number;
  prueba?: string;
  v?: number;
  sal?: string;
  reto?: string;
  [clave: string]: unknown;
}

const enteroSobre = (min: number) =>
  z.number().check(z.refine((v) => Number.isInteger(v) && v >= min && v <= Number.MAX_SAFE_INTEGER));

const ESQUEMAS_ENLACE: Record<string, z.ZodMiniType> = {
  // Saludo con identidad de tienda (multi-tienda, frente 04): el
  // `tiendaId` es opcional SOLO porque un teléfono viejo no lo manda y
  // se trata como la principal. Si viene, tiene que ser texto no vacío:
  // un `tiendaId: ''` o numérico es sobre malformado y corta la sesión
  // en vez de leerse como principal y mezclar tiendas. El nombre es
  // solo para el mensaje llano: opcional y laxo como el resto.
  hola: z.looseObject({
    t: z.literal('hola'),
    dispositivo: textoNoVacio(MAX_ID),
    tiendaId: z.optional(textoNoVacio(MAX_ID)),
    nombreTienda: opcional(texto(MAX_NOMBRE)),
  }),
  pide: z.looseObject({ t: z.literal('pide'), desde: enteroSobre(-1) }),
  cab: z.looseObject({ t: z.literal('cab'), filas: enteroSobre(0), hasta: enteroSobre(0) }),
  lote: z.looseObject({
    t: z.literal('lote'),
    n: enteroSobre(0),
    filas: z.array(z.unknown()).check(z.maxLength(MAX_FILAS_LOTE)),
  }),
  ack: z.looseObject({ t: z.literal('ack'), n: enteroSobre(0) }),
  fin: z.looseObject({ t: z.literal('fin') }),
  'fin-ok': z.looseObject({ t: z.literal('fin-ok') }),
  // Autenticación mutua v2 (zona D): reto de quien se une y pruebas
  // HMAC de los dos lados. `v`/`reto` opcionales porque la huella
  // legacy de un teléfono viejo viaja como `auth` sin ellos.
  'auth-reto': z.looseObject({
    t: z.literal('auth-reto'),
    v: enteroSobre(0),
    sal: textoNoVacio(128),
    reto: textoNoVacio(128),
  }),
  auth: z.looseObject({
    t: z.literal('auth'),
    prueba: textoNoVacio(512),
    v: opcional(enteroSobre(0)),
    reto: opcional(textoNoVacio(128)),
  }),
  'auth-ok': z.looseObject({ t: z.literal('auth-ok') }),
  'auth-no': z.looseObject({ t: z.literal('auth-no') }),
};

const ESQUEMAS_CANAL: Record<string, z.ZodMiniType> = {
  latido: z.looseObject({
    t: z.literal('latido'),
    dispositivo: textoNoVacio(MAX_ID),
    nombre: texto(MAX_NOMBRE),
    rol: enumerado(['jefe', 'empleado']),
    hora: marcaMs(),
    empleadoId: opcional(texto(MAX_ID)),
    pendientes: opcional(enteroSobre(0)),
    // Latido espaciado en fondo (oleada batería/sync): el otro lado
    // alarga su ventana de presencia en vez de darlo por caído.
    fondo: opcional(booleano()),
  }),
  pedir: z.looseObject({ t: z.literal('pedir'), desde: enteroSobre(-1) }),
  delta: z.looseObject({
    t: z.literal('delta'),
    de: textoNoVacio(MAX_ID),
    filas: z.array(z.unknown()).check(z.maxLength(MAX_FILAS_LOTE)),
    hasta: enteroSobre(0),
  }),
  'delta-ack': z.looseObject({ t: z.literal('delta-ack'), hasta: enteroSobre(0) }),
};

export type ResultadoSobre =
  { ok: true; mensaje: MensajeEnlaceParseado } | { ok: false; motivo: string; conocido: boolean };

function parsearSobre(textoCrudo: string, esquemas: Record<string, z.ZodMiniType>): ResultadoSobre {
  if (typeof textoCrudo !== 'string' || textoCrudo.length > MAX_MENSAJE_WIFI) {
    return { ok: false, motivo: 'mensaje-wifi-demasiado-grande', conocido: false };
  }
  let crudo: unknown;
  try {
    crudo = JSON.parse(textoCrudo);
  } catch {
    return { ok: false, motivo: 'mensaje-wifi-no-json', conocido: false };
  }
  if (!crudo || typeof crudo !== 'object' || Array.isArray(crudo)) {
    return { ok: false, motivo: 'mensaje-wifi-invalido', conocido: false };
  }
  const t = (crudo as Record<string, unknown>).t;
  if (typeof t !== 'string' || !(t in esquemas)) {
    // Tipo desconocido: compatibilidad con un teléfono más nuevo; se ignora.
    return { ok: false, motivo: 'mensaje-wifi-desconocido', conocido: false };
  }
  const r = z.safeParse(esquemas[t] as z.ZodMiniType, crudo);
  if (!r.success) return { ok: false, motivo: `mensaje-wifi-invalido:${t}`, conocido: true };
  return { ok: true, mensaje: limpiarClavesPeligrosas(r.data as MensajeEnlaceParseado) };
}

/** Sobre de la sesión WiFi puntual (`enlace.ts`). Las filas del lote se parsean fila a fila en el motor. */
export function parsearMensajeEnlace(textoCrudo: string): ResultadoSobre {
  return parsearSobre(textoCrudo, ESQUEMAS_ENLACE);
}

/** Sobre del canal persistente (`canalPersistente.ts`). */
export function parsearMensajeCanal(textoCrudo: string): ResultadoSobre {
  return parsearSobre(textoCrudo, ESQUEMAS_CANAL);
}

// ===== cfg (ajustes guardados e importados) =====
function esquemaCampoCfg(campo: DefinicionCampoCfg): z.ZodMiniType {
  switch (campo.tipo) {
    case 'texto':
      return texto(campo.maxTexto ?? 2000);
    case 'numero': {
      const max = campo.maxNumero ?? (campo.clave === 'ultimoBackupAuto' ? MAX_MS : MAX_MAGNITUD);
      return z
        .number()
        .check(z.refine((v) => Number.isFinite(v) && v >= (campo.minNumero ?? -MAX_MAGNITUD) && v <= max));
    }
    case 'booleano':
      return booleano();
    case 'fecha':
      return fechaTexto();
    case 'hora':
      return z.string().check(z.refine((v) => v === '' || /^([01]\d|2[0-3]):[0-5]\d$/.test(v)));
    case 'arregloTexto':
      return z.array(texto(1000)).check(z.maxLength(MAX_ABONOS));
    case 'enum':
      return enumerado(campo.valores ?? []);
  }
}

const ESQUEMAS_CFG = new Map(CAMPOS_CFG.map((c) => [c.clave, esquemaCampoCfg(c)]));

function avisoCfgInvalido(campo: DefinicionCampoCfg): string {
  if (campo.mensajeInvalido) return campo.mensajeInvalido;
  const detalle =
    campo.tipo === 'texto'
      ? 'texto no válido'
      : campo.tipo === 'numero'
        ? 'número no válido'
        : campo.tipo === 'booleano'
          ? 'debe ser sí/no'
          : campo.tipo === 'fecha'
            ? 'fecha no válida'
            : campo.tipo === 'hora'
              ? 'debe ser HH:MM'
              : campo.tipo === 'arregloTexto'
                ? 'debe ser una lista de textos'
                : 'valor no válido';
  return `Ajuste "${campo.clave}" ignorado (${detalle})`;
}

/** ¿Valor desconocido seguro de conservar en la cfg local (versión futura)? */
function valorDesconocidoSeguro(v: unknown): boolean {
  return escanearSeguro(v) === null;
}

/**
 * Parsea una cfg campo a campo (degradar a defecto/local por campo,
 * nunca brick):
 * - `origen: 'importada'`: nunca PIN ni campos no importables; lo
 *   desconocido se ignora con aviso (archivo no confiable, como antes).
 * - `origen: 'guardada'`: cfg de este teléfono (puede venir de una
 *   versión más nueva tras bajar de OTA/APK): lo desconocido seguro se
 *   PRESERVA para no perderlo al volver a subir; lo conocido inválido
 *   se descarta y manda el defecto.
 */
export function parsearCfg(cfg: unknown, origen: 'importada' | 'guardada'): { cfg: Partial<Config>; avisos: string[] } {
  const limpia: Record<string, unknown> = {};
  const avisos: string[] = [];
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return { cfg: limpia, avisos };
  const entrada = cfg as Record<string, unknown>;
  if (origen === 'importada' && ('pin' in entrada || 'pinActivo' in entrada)) {
    avisos.push('El PIN del respaldo se ignoró (se conserva el PIN de este teléfono)');
  }
  for (const [clave, valor] of Object.entries(entrada)) {
    if (CLAVES_PELIGROSAS.has(clave)) continue;
    if (origen === 'importada' && (clave === 'pin' || clave === 'pinActivo')) continue;
    if (clave === 'escanerCodigoActivo') continue; // retirado (ADR-0017), en silencio
    const campo = CAMPO_CFG_POR_CLAVE.get(clave);
    if (!campo) {
      if (origen === 'guardada' && valorDesconocidoSeguro(valor)) {
        limpia[clave] = limpiarClavesPeligrosas(valor);
      } else if (origen === 'importada') {
        avisos.push(`Ajuste "${clave}" ignorado (desconocido)`);
      }
      continue;
    }
    if (origen === 'importada' && campo.importable === false) {
      avisos.push(`Ajuste "${clave}" ignorado (desconocido)`);
      continue;
    }
    const r = z.safeParse(ESQUEMAS_CFG.get(clave) as z.ZodMiniType, valor);
    if (r.success) limpia[clave] = limpiarClavesPeligrosas(r.data);
    else avisos.push(avisoCfgInvalido(campo));
  }
  return { cfg: limpia as Partial<Config>, avisos };
}
