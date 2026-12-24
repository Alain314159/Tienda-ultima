/**
 * Búsqueda de productos: UNA sola regla para las cinco pantallas
 * (Ventas, Compras, Ajuste/merma, Inventario y búsqueda global).
 * Frente 14 (oleada 1, pieza 9).
 *
 * Antes había tres reglas: el diario exigía la frase entera como
 * subcadena y cortaba a 20 en orden de creación (el exacto podía
 * quedar fuera y Enter añadía el primero creado), Inventario era
 * alfabético y la global usaba MiniSearch solo por nombre. Por eso
 * «aceite 1l» no encontraba «Aceite vegetal 1 L» en ninguna pantalla
 * y el agotado exacto era invisible si otro parcial tenía stock.
 *
 * Reglas con texto (consulta y nombre pasan por la misma
 * normalización):
 * - Acentos plegados y minúsculas («cafe» encuentra «Café», «ñ»→«n»).
 * - Multipalabra AND: cada palabra buscada debe coincidir, en el
 *   nombre o en el código, en cualquier orden («1l aceite» vale).
 * - Número+unidad se separa y la unidad se canoniza con un mapa
 *   corto y cerrado: «1l» = «1 L» = «1 litro», «500g» = «500 g»,
 *   «1,5» = «1.5». Fuera del mapa no se inventa equivalencia.
 * - Palabra normal: subcadena de alguna palabra del nombre o del
 *   nombre compacto («fresco» encuentra «Refresco», «cocacola»
 *   encuentra «Coca Cola») o subcadena del código.
 * - Palabra que es solo número o unidad canonizada: solo como
 *   palabra entera del nombre (que «1» no coincida con «10» ni la
 *   «l» de «1l» con la de «vegetal»); en el código sí vale subcadena.
 * - Orden determinista por exactitud ANTES de cortar al límite:
 *   0 código exacto, 1 nombre exacto, 2 el nombre empieza así,
 *   3 cada palabra es principio de una palabra del nombre,
 *   4 la frase es subcadena, 5 AND por subcadenas. Desempate:
 *   nombre normalizado (`localeCompare` 'es') y luego `id`. Mismo
 *   texto, mismo orden, siempre: nada de frecuencia, recencia ni
 *   orden de creación cuando hay texto (rompería la memoria
 *   muscular de una sola persona).
 * - El total es real: se cuentan todas las coincidencias aunque se
 *   devuelvan 20.
 * - `ganadorEnterId`: el primero solo si es el único resultado, o
 *   su nivel es 0/1 y único en ese nivel, o su nivel es
 *   estrictamente mejor que el del segundo. En empate, `null`:
 *   Enter no añade a ciegas. Y si el exacto buscado está agotado
 *   con nivel igual o mejor que el del ganador con stock, tampoco
 *   hay ganador: Enter avisa «está agotado», nunca vende otro
 *   producto en su lugar (revisión oleada 1, P1-1).
 *
 * Sin texto no se busca: mandan los recientes que pase la pantalla
 * (`recientesIds`, derivados de ventas/compras/ajustes que ya
 * existen; buscar no escribe ningún dato) y el resto alfabético.
 * La sección de agotados no aparece sin texto (estorbaría).
 *
 * Sin fuzzy que añada: una errata («cafee») no encuentra en Ventas,
 * pero sin coincidencias se sugiere «¿Quisiste decir…?»
 * (`sugerenciasErrata`, Z01-01) y tocarla solo rellena la búsqueda. La nota interna no se busca (no está confirmado que
 * se use como alias y expondría texto interno en Ventas).
 *
 * Función pura (sin Pinia ni DOM): el índice se construye una vez
 * por cambio de catálogo (`computed` en useProductosStore) y cada
 * pulsación solo compara cadenas ya plegadas.
 */
import { plegarAcentos } from './texto';

/** Lo mínimo que necesita un producto para ser buscable. */
export interface ProductoBuscable {
  id: string;
  nombre?: string | null | undefined;
  codigo?: string | number | null | undefined;
  archivado?: boolean | undefined;
}

export interface OpcionesBusqueda<P extends ProductoBuscable> {
  /** Tope de resultados devueltos (20 en el diario; `Infinity` en Inventario, que pagina). */
  limite?: number;
  /** Tope de agotados devueltos (sección «Agotados» de Ventas). */
  limiteAgotados?: number;
  /**
   * Si viene, parte las coincidencias: `resultados` solo con
   * stock > 0 (vendibles) y `agotados` con stock <= 0. Sin
   * `stockDe` entran todos en `resultados` y `agotados` va vacío
   * (Compras/Ajuste: el agotado es lo que se viene a reponer).
   */
  stockDe?: (producto: P) => number;
  /** Incluir archivados (solo Inventario con su toggle). */
  incluirArchivados?: boolean;
  /** Filtro extra de la pantalla (p. ej. el filtro de stock de Inventario). */
  filtro?: (producto: P) => boolean;
  /** Ids recientes primero, solo sin texto. Derivados, nunca guardados. */
  recientesIds?: readonly string[];
}

export interface ResultadoBusqueda<P extends ProductoBuscable> {
  resultados: P[];
  agotados: P[];
  /** Coincidencias reales de `resultados`, antes del corte. */
  total: number;
  /** Coincidencias reales de `agotados`, antes del corte. */
  totalAgotados: number;
  /** Id que Enter puede añadir sin dudar, o `null` si hay empate. */
  ganadorEnterId: string | null;
  /** Primer agotado exacto (código o nombre), para ««X» está agotado». */
  exactoAgotado: P | null;
  /**
   * Primer producto exacto (código o nombre), tenga stock o no. Si
   * existe, crear «lo buscado» como producto nuevo sería un duplicado:
   * la pantalla no lo ofrece.
   */
  exactoExistente: P | null;
  /**
   * Enter no debe añadir nada porque lo exacto buscado está agotado
   * (nivel igual o mejor que el mejor vendible, o no hay vendible):
   * la pantalla avisa «está agotado» en vez de vender otro producto
   * o de decir que hay varios parecidos.
   */
  enterBloqueadoPorAgotado: boolean;
}

interface EntradaIndice<P extends ProductoBuscable> {
  producto: P;
  /** Palabras del nombre normalizadas (número+unidad separados y canonizados). */
  palabras: string[];
  /** Palabras pegadas: «cocacola» encuentra «Coca Cola». */
  compacto: string;
  /** Nombre normalizado con espacios, para niveles y desempate. */
  nombreNorm: string;
  /** Código plegado tal cual (subcadena). */
  codigoPlegado: string;
  /** Código solo alfanumérico, para el exacto («ABC-123» = «abc123»). */
  codigoAlfanumerico: string;
}

/** Índice opaco: se construye con `prepararIndice` y se reusa por pulsación. */
export interface IndiceBusqueda<P extends ProductoBuscable> {
  readonly entradas: readonly EntradaIndice<P>[];
}

/**
 * Mapa cerrado de unidades: forma escrita → forma canónica. Solo
 * estas equivalencias; fuera del mapa no se inventa nada.
 */
const UNIDADES: Record<string, string> = {
  l: 'l',
  litro: 'l',
  litros: 'l',
  ml: 'ml',
  g: 'g',
  gr: 'g',
  gramo: 'g',
  gramos: 'g',
  kg: 'kg',
  kilo: 'kg',
  kilos: 'kg',
  lb: 'lb',
  libra: 'lb',
  libras: 'lb',
  oz: 'oz',
  onza: 'oz',
  onzas: 'oz',
};

const UNIDADES_CANONICAS = new Set(Object.values(UNIDADES));
const ES_NUMERO = /^\d+(\.\d+)?$/;

/**
 * Normaliza un texto a palabras buscables: pliega acentos, separa
 * número+unidad pegados («1l» → «1», «l»), canoniza la unidad
 * («litro» → «l») y el número («1,50» → «1.5», «01» → «1»).
 * La misma normalización para el nombre guardado y para la consulta.
 */
export function normalizarPalabrasBusqueda(texto: unknown): string[] {
  if (typeof texto !== 'string') return [];
  // Decimal con coma o punto entre dígitos: «1,5» = «1.5». Se repite
  // por si hay más de un separador («1.000,50» no es un tamaño de
  // producto; queda como número raro pero determinista).
  let plegado = plegarAcentos(texto);
  let anterior = '';
  while (anterior !== plegado) {
    anterior = plegado;
    plegado = plegado.replace(/(\d)[.,](\d)/g, '$1.$2');
  }
  const crudas = plegado.match(/[a-z]+|\d+(?:\.\d+)?/g) ?? [];
  return crudas.map((palabra) => {
    if (ES_NUMERO.test(palabra)) return String(Number(palabra));
    return UNIDADES[palabra] ?? palabra;
  });
}

function codigoComoTexto(codigo: unknown): string {
  if (typeof codigo === 'string') return codigo;
  if (typeof codigo === 'number' && Number.isFinite(codigo)) return String(codigo);
  return '';
}

/**
 * Construye el índice una vez por cambio de catálogo: nombre y
 * código plegados de antemano, para que cada pulsación compare
 * cadenas ya normalizadas y nunca re-pliegue el catálogo.
 * Nombre/código corruptos (no cadena) no rompen: se tratan como
 * vacíos, como hacía el buscador anterior.
 */
export function prepararIndice<P extends ProductoBuscable>(productos: readonly P[]): IndiceBusqueda<P> {
  const entradas = productos.map((producto) => {
    const palabras = normalizarPalabrasBusqueda(producto.nombre);
    const codigoPlegado = plegarAcentos(codigoComoTexto(producto.codigo)).trim();
    return {
      producto,
      palabras,
      compacto: palabras.join(''),
      nombreNorm: palabras.join(' '),
      codigoPlegado,
      codigoAlfanumerico: codigoPlegado.replace(/[^a-z0-9]/g, ''),
    };
  });
  return { entradas };
}

/**
 * Ids recientes sin duplicados, en el orden dado (más reciente
 * primero). La pantalla pasa secuencias ya ordenadas (ítems de las
 * ventas recientes, compras recientes, ajustes recientes) y esto
 * solo deduplica: no se guarda ningún historial de búsquedas.
 */
export function idsRecientes(secuencias: Iterable<Iterable<string>>): string[] {
  const vistos = new Set<string>();
  const out: string[] = [];
  for (const secuencia of secuencias) {
    for (const id of secuencia) {
      if (typeof id !== 'string' || !id || vistos.has(id)) continue;
      vistos.add(id);
      out.push(id);
    }
  }
  return out;
}

function palabraCoincide<P extends ProductoBuscable>(entrada: EntradaIndice<P>, palabra: string): boolean {
  if (ES_NUMERO.test(palabra) || UNIDADES_CANONICAS.has(palabra)) {
    // Número/unidad: palabra entera en el nombre («1» no casa «10»,
    // la «l» no casa «vegetal»); en el código vale subcadena.
    return entrada.palabras.includes(palabra) || entrada.codigoPlegado.includes(palabra);
  }
  return (
    entrada.palabras.some((p) => p.includes(palabra)) ||
    entrada.compacto.includes(palabra) ||
    entrada.codigoPlegado.includes(palabra)
  );
}

function nivelExactitud<P extends ProductoBuscable>(
  entrada: EntradaIndice<P>,
  palabrasConsulta: string[],
  consultaAlfanumerica: string
): number {
  if (consultaAlfanumerica && entrada.codigoAlfanumerico && consultaAlfanumerica === entrada.codigoAlfanumerico)
    return 0;
  const frase = palabrasConsulta.join(' ');
  if (entrada.nombreNorm === frase) return 1;
  if (entrada.nombreNorm.startsWith(frase) || entrada.compacto.startsWith(palabrasConsulta.join(''))) return 2;
  const principioDePalabra = palabrasConsulta.every((palabra) =>
    ES_NUMERO.test(palabra) || UNIDADES_CANONICAS.has(palabra)
      ? entrada.palabras.includes(palabra)
      : entrada.palabras.some((p) => p.startsWith(palabra))
  );
  if (principioDePalabra) return 3;
  if (entrada.nombreNorm.includes(frase) || entrada.compacto.includes(palabrasConsulta.join(''))) return 4;
  return 5;
}

function compararNombreId<P extends ProductoBuscable>(a: EntradaIndice<P>, b: EntradaIndice<P>): number {
  const porNombre = a.nombreNorm.localeCompare(b.nombreNorm, 'es');
  if (porNombre !== 0) return porNombre;
  if (a.producto.id < b.producto.id) return -1;
  if (a.producto.id > b.producto.id) return 1;
  return 0;
}

function cortar<P>(lista: P[], limite: number | undefined, defecto: number): P[] {
  const tope = limite === undefined ? defecto : limite;
  if (tope === Infinity) return lista;
  return lista.slice(0, Math.max(0, Math.floor(tope)));
}

/**
 * Busca en el índice con la regla única. Con texto ordena por
 * exactitud y cuenta el total real antes de cortar; sin texto
 * devuelve recientes primero y el resto alfabético (y ningún
 * agotado: la sección «Agotados» solo aparece buscando).
 */
export function buscarEnIndice<P extends ProductoBuscable>(
  indice: IndiceBusqueda<P>,
  consulta: string,
  opciones: OpcionesBusqueda<P> = {}
): ResultadoBusqueda<P> {
  const { stockDe, incluirArchivados = false, filtro, recientesIds } = opciones;
  const candidatas = indice.entradas.filter(
    (e) => (incluirArchivados || !e.producto.archivado) && (!filtro || filtro(e.producto))
  );
  const palabrasConsulta = normalizarPalabrasBusqueda(typeof consulta === 'string' ? consulta : '');

  if (palabrasConsulta.length === 0 && typeof consulta === 'string' && consulta.trim()) {
    // Solo signos («---»): hay texto pero nada buscable; no es el
    // estado sin escribir, así que no salen los recientes.
    return {
      resultados: [],
      agotados: [],
      total: 0,
      totalAgotados: 0,
      ganadorEnterId: null,
      exactoAgotado: null,
      exactoExistente: null,
      enterBloqueadoPorAgotado: false,
    };
  }

  if (palabrasConsulta.length === 0) {
    // Sin texto: recientes primero (en su orden), resto alfabético.
    // Con stockDe solo vendibles: qué se puede vender no cambia.
    const vendibles = stockDe ? candidatas.filter((e) => stockDe(e.producto) > 0) : candidatas;
    const ordenReciente = new Map<string, number>();
    (recientesIds ?? []).forEach((id, i) => {
      if (!ordenReciente.has(id)) ordenReciente.set(id, i);
    });
    const ordenadas = [...vendibles].sort((a, b) => {
      const ra = ordenReciente.get(a.producto.id);
      const rb = ordenReciente.get(b.producto.id);
      if (ra !== undefined && rb !== undefined) return ra - rb;
      if (ra !== undefined) return -1;
      if (rb !== undefined) return 1;
      return compararNombreId(a, b);
    });
    const productos = ordenadas.map((e) => e.producto);
    return {
      resultados: cortar(productos, opciones.limite, 20),
      agotados: [],
      total: productos.length,
      totalAgotados: 0,
      ganadorEnterId: null,
      exactoAgotado: null,
      exactoExistente: null,
      enterBloqueadoPorAgotado: false,
    };
  }

  const consultaAlfanumerica = plegarAcentos(consulta).replace(/[^a-z0-9]/g, '');
  const coincidencias: { entrada: EntradaIndice<P>; nivel: number }[] = [];
  for (const entrada of candidatas) {
    if (!palabrasConsulta.every((palabra) => palabraCoincide(entrada, palabra))) continue;
    coincidencias.push({ entrada, nivel: nivelExactitud(entrada, palabrasConsulta, consultaAlfanumerica) });
  }
  coincidencias.sort((a, b) => a.nivel - b.nivel || compararNombreId(a.entrada, b.entrada));

  const conStock = stockDe ? coincidencias.filter((c) => stockDe(c.entrada.producto) > 0) : coincidencias;
  const sinStock = stockDe ? coincidencias.filter((c) => !(stockDe(c.entrada.producto) > 0)) : [];

  let ganadorEnterId: string | null = null;
  const primeroConStock = conStock[0];
  const segundoConStock = conStock[1];
  if (conStock.length === 1 && primeroConStock) {
    ganadorEnterId = primeroConStock.entrada.producto.id;
  } else if (primeroConStock && segundoConStock && primeroConStock.nivel < segundoConStock.nivel) {
    // Incluye código/nombre exacto único (nivel 0/1 con el segundo
    // peor): si el segundo comparte nivel, hay empate y Enter no
    // añade a ciegas.
    ganadorEnterId = primeroConStock.entrada.producto.id;
  }

  const exacto = sinStock.find((c) => c.nivel <= 1);
  const exactoExistente = coincidencias.find((c) => c.nivel <= 1);

  // P1-1 (revisión oleada 1): si lo exacto buscado está agotado con
  // nivel igual o mejor que el mejor vendible, Enter no puede vender
  // otro producto en su lugar («cafe» con «Café» agotado y «Café con
  // leche» con stock metía el de leche). Sin vendible también bloquea
  // (aviso de agotado). Solo un vendible estrictamente más exacto
  // (p. ej. código exacto nivel 0 frente a nombre exacto agotado
  // nivel 1) sigue ganando.
  const enterBloqueadoPorAgotado =
    !!exacto && (conStock.length === 0 || (primeroConStock !== undefined && exacto.nivel <= primeroConStock.nivel));
  if (enterBloqueadoPorAgotado) ganadorEnterId = null;

  return {
    resultados: cortar(
      conStock.map((c) => c.entrada.producto),
      opciones.limite,
      20
    ),
    agotados: cortar(
      sinStock.map((c) => c.entrada.producto),
      opciones.limiteAgotados,
      5
    ),
    total: conStock.length,
    totalAgotados: sinStock.length,
    ganadorEnterId,
    exactoAgotado: exacto ? exacto.entrada.producto : null,
    exactoExistente: exactoExistente ? exactoExistente.entrada.producto : null,
    enterBloqueadoPorAgotado,
  };
}

/** Distancia de edición acotada: corta en cuanto supera `max`. */
function distanciaAcotada(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let previa = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const fila = [i];
    let minimo = i;
    for (let j = 1; j <= b.length; j++) {
      // Las filas se construyen completas; un hueco (no debería
      // pasar) cuenta como coste infinito y no gana el mínimo.
      const costo = Math.min(
        (previa[j] ?? Number.POSITIVE_INFINITY) + 1,
        (fila[j - 1] ?? Number.POSITIVE_INFINITY) + 1,
        (previa[j - 1] ?? Number.POSITIVE_INFINITY) + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
      fila[j] = costo;
      minimo = Math.min(minimo, costo);
    }
    if (minimo > max) return max + 1;
    previa = fila;
  }
  return previa[b.length] ?? max + 1;
}

/**
 * Sugerencia por errata (Z01-01): solo cuando la búsqueda normal no
 * dio nada, productos cuyo nombre tiene una palabra a 1 edición
 * (palabra corta) o 2 (larga) de alguna palabra buscada. Es una
 * sugerencia tocable que rellena la búsqueda; nunca añade al
 * carrito ni gana Enter: vender otro producto por parecido sería
 * peor que el «Sin coincidencias». Sin librería, sobre el índice ya
 * plegado. Archivados fuera, como en la búsqueda normal.
 */
export function sugerenciasErrata<P extends ProductoBuscable>(
  indice: IndiceBusqueda<P>,
  consulta: string,
  limite = 3
): P[] {
  const palabras = normalizarPalabrasBusqueda(consulta).filter((p) => /^[a-z]{3,}$/.test(p));
  if (!palabras.length) return [];
  const halladas: { entrada: EntradaIndice<P>; distancia: number }[] = [];
  for (const entrada of indice.entradas) {
    if (entrada.producto.archivado) continue;
    let mejor = Infinity;
    for (const buscada of palabras) {
      const max = buscada.length <= 5 ? 1 : 2;
      for (const palabra of entrada.palabras) {
        if (!/^[a-z]{3,}$/.test(palabra) || palabra === buscada) continue;
        const d = distanciaAcotada(buscada, palabra, max);
        if (d <= max) mejor = Math.min(mejor, d);
      }
    }
    if (mejor !== Infinity && mejor <= 2) halladas.push({ entrada, distancia: mejor });
  }
  halladas.sort((a, b) => a.distancia - b.distancia || compararNombreId(a.entrada, b.entrada));
  return halladas.slice(0, Math.max(0, limite)).map((h) => h.entrada.producto);
}
