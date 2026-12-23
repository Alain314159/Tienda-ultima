/**
 * Tests de la regla única de búsqueda de productos (frente 14,
 * oleada 1 pieza 9): src/utils/buscarProductos.ts.
 *
 * Una sola regla para Ventas, Compras, Ajuste/merma, Inventario y
 * búsqueda global: multipalabra AND, número+unidad («aceite 1l»
 * encuentra «Aceite vegetal 1 L»), acentos plegados, orden por
 * exactitud antes del corte, contador real, recientes sin escribir
 * y agotados partidos solo cuando la pantalla pasa `stockDe`.
 */
import { describe, it, expect } from 'vitest';
import { prepararIndice, buscarEnIndice, normalizarPalabrasBusqueda, idsRecientes } from '../src/utils/buscarProductos';

const ids = (lista) => lista.map((p) => p.id);
const buscar = (productos, consulta, opciones) => buscarEnIndice(prepararIndice(productos), consulta, opciones);

describe('normalizarPalabrasBusqueda', () => {
  it('separa número+unidad pegados y canoniza la unidad', () => {
    expect(normalizarPalabrasBusqueda('Aceite 1l')).toEqual(['aceite', '1', 'l']);
    expect(normalizarPalabrasBusqueda('Aceite 1 L')).toEqual(['aceite', '1', 'l']);
    expect(normalizarPalabrasBusqueda('Aceite 1 litro')).toEqual(['aceite', '1', 'l']);
    expect(normalizarPalabrasBusqueda('Café 500 gramos')).toEqual(['cafe', '500', 'g']);
    expect(normalizarPalabrasBusqueda('Arroz 5 libras')).toEqual(['arroz', '5', 'lb']);
    expect(normalizarPalabrasBusqueda('Queso 2 kilos')).toEqual(['queso', '2', 'kg']);
    expect(normalizarPalabrasBusqueda('Ron 750 ml')).toEqual(['ron', '750', 'ml']);
    expect(normalizarPalabrasBusqueda('Atún 5 onzas')).toEqual(['atun', '5', 'oz']);
  });

  it('decimal con coma y punto son el mismo número; ceros sobrantes fuera', () => {
    expect(normalizarPalabrasBusqueda('Refresco 1,5 L')).toEqual(['refresco', '1.5', 'l']);
    expect(normalizarPalabrasBusqueda('Refresco 1.50 L')).toEqual(['refresco', '1.5', 'l']);
    expect(normalizarPalabrasBusqueda('Aceite 01 L')).toEqual(['aceite', '1', 'l']);
  });

  it('pliega acentos y ñ; lo no cadena no rompe', () => {
    expect(normalizarPalabrasBusqueda('Café Ñandú')).toEqual(['cafe', 'nandu']);
    expect(normalizarPalabrasBusqueda(null)).toEqual([]);
    expect(normalizarPalabrasBusqueda(123)).toEqual([]);
    expect(normalizarPalabrasBusqueda('')).toEqual([]);
  });
});

describe('coincidencia: acentos, multipalabra AND y número+unidad', () => {
  const catalogo = [
    { id: 'aceite1', nombre: 'Aceite vegetal 1 L' },
    { id: 'aceite5', nombre: 'Aceite vegetal 5 L' },
    { id: 'cafe', nombre: 'Café molido 500 g' },
    { id: 'refresco', nombre: 'Refresco 1.5 L' },
    { id: 'coca', nombre: 'Coca Cola' },
  ];

  it('«cafe» encuentra «Café» y «CAFÉ» también', () => {
    expect(ids(buscar(catalogo, 'cafe').resultados)).toEqual(['cafe']);
    expect(ids(buscar(catalogo, 'CAFÉ').resultados)).toEqual(['cafe']);
  });

  it('«aceite 1l», «1l aceite» y «aceite 1 litro» encuentran «Aceite vegetal 1 L» y no el de 5', () => {
    for (const q of ['aceite 1l', '1l aceite', 'aceite 1 litro', 'aceite 1 L', '1 litro aceite']) {
      expect(ids(buscar(catalogo, q).resultados)).toEqual(['aceite1']);
    }
  });

  it('«500g» y «cafe 500 gramos» encuentran «Café molido 500 g»', () => {
    expect(ids(buscar(catalogo, '500g').resultados)).toEqual(['cafe']);
    expect(ids(buscar(catalogo, 'cafe 500 gramos').resultados)).toEqual(['cafe']);
  });

  it('«1,5l» encuentra «Refresco 1.5 L»', () => {
    expect(ids(buscar(catalogo, '1,5l').resultados)).toEqual(['refresco']);
    expect(ids(buscar(catalogo, 'refresco 1.5 litros').resultados)).toEqual(['refresco']);
  });

  it('multipalabra es AND: todas las palabras deben coincidir', () => {
    expect(buscar(catalogo, 'aceite cafe').total).toBe(0);
    expect(ids(buscar(catalogo, 'vegetal aceite').resultados)).toEqual(['aceite1', 'aceite5']);
  });

  it('subcadena de palabra y nombre compacto se conservan', () => {
    expect(ids(buscar(catalogo, 'fresco').resultados)).toEqual(['refresco']);
    expect(ids(buscar(catalogo, 'cocacola').resultados)).toEqual(['coca']);
    expect(ids(buscar(catalogo, 'coca cola').resultados)).toEqual(['coca']);
  });

  it('el número solo coincide como palabra entera: «1» no casa «10»', () => {
    const grande = [{ id: 'a10', nombre: 'Aceite 10 L' }];
    expect(buscar(grande, 'aceite 1').total).toBe(0);
    expect(ids(buscar(grande, 'aceite 10l').resultados)).toEqual(['a10']);
    // La «l» de «1l» no casa la «l» de «vegetal» sin el número:
    expect(buscar([{ id: 'v', nombre: 'Aceite vegetal' }], 'aceite 1l').total).toBe(0);
  });

  it('sin fuzzy en el diario: «cafee» no encuentra «Café»', () => {
    expect(buscar(catalogo, 'cafee').total).toBe(0);
  });

  it('solo signos no es «sin escribir»: no salen recientes', () => {
    const r = buscar(catalogo, '---', { recientesIds: ['cafe'] });
    expect(r.resultados).toEqual([]);
    expect(r.total).toBe(0);
  });
});

describe('código', () => {
  const catalogo = [
    { id: 'parcial', nombre: 'Arroz 1234 especial' },
    { id: 'exacto', nombre: 'Frijol negro', codigo: '1234' },
    { id: 'con-guion', nombre: 'Sal', codigo: 'ABC-123' },
  ];

  it('el código exacto gana al nombre parcial', () => {
    const r = buscar(catalogo, '1234');
    expect(ids(r.resultados)).toEqual(['exacto', 'parcial']);
    expect(r.ganadorEnterId).toBe('exacto');
  });

  it('el código se busca por subcadena y sin guiones/espacios', () => {
    expect(ids(buscar(catalogo, 'abc123').resultados)).toEqual(['con-guion']);
    expect(ids(buscar(catalogo, 'abc-123').resultados)).toEqual(['con-guion']);
    expect(ids(buscar(catalogo, 'bc-1').resultados)).toEqual(['con-guion']);
  });

  it('dos productos con el mismo código salen ambos, alfabéticos, sin ganador', () => {
    const dup = [
      { id: 'b', nombre: 'Zanahoria', codigo: '777' },
      { id: 'a', nombre: 'Ajo', codigo: '777' },
    ];
    const r = buscar(dup, '777');
    expect(ids(r.resultados)).toEqual(['a', 'b']);
    expect(r.ganadorEnterId).toBeNull();
  });

  it('código numérico corrupto no rompe y se busca como texto', () => {
    const r = buscar([{ id: 'n', nombre: 'Te', codigo: 555 }], '555');
    expect(ids(r.resultados)).toEqual(['n']);
  });
});

describe('orden por exactitud, corte y contador real', () => {
  it('con 25 coincidencias y el exacto creado el último, el exacto es el primero y total es 25', () => {
    const catalogo = [];
    for (let i = 1; i <= 24; i++) catalogo.push({ id: 'p' + i, nombre: 'Arroz variedad ' + i });
    catalogo.push({ id: 'exacto', nombre: 'Arroz' });
    const r = buscar(catalogo, 'arroz');
    expect(r.resultados).toHaveLength(20);
    expect(r.resultados[0].id).toBe('exacto');
    expect(r.total).toBe(25);
    expect(r.ganadorEnterId).toBe('exacto');
  });

  it('niveles: exacto, empieza, principio de palabra, frase, AND', () => {
    const catalogo = [
      { id: 'and', nombre: 'Molido de cafe' },
      { id: 'frase', nombre: 'El cafe molido' },
      { id: 'principio', nombre: 'Cafeina molida' },
      { id: 'empieza', nombre: 'Cafe molido fino' },
      { id: 'exacto', nombre: 'Cafe molido' },
    ];
    // «principio»: cafe es principio de cafeina y molido no es
    // principio de molida (molido ⊄ molida): en realidad no casa.
    const r = buscar(catalogo, 'cafe molido');
    expect(ids(r.resultados)).toEqual(['exacto', 'empieza', 'frase', 'and']);
  });

  it('mismo texto dos veces y catálogo barajado dan el mismo orden', () => {
    const catalogo = [
      { id: '3', nombre: 'Arroz negro' },
      { id: '1', nombre: 'Arroz blanco' },
      { id: '2', nombre: 'Arroz' },
      { id: '4', nombre: 'Harina de arroz' },
    ];
    const a = ids(buscar(catalogo, 'arroz').resultados);
    const b = ids(buscar([...catalogo].reverse(), 'arroz').resultados);
    const c = ids(buscar(catalogo, 'arroz').resultados);
    expect(a).toEqual(['2', '1', '3', '4']);
    expect(b).toEqual(a);
    expect(c).toEqual(a);
  });

  it('límite Infinity devuelve todo (Inventario pagina después)', () => {
    const catalogo = Array.from({ length: 30 }, (_, i) => ({ id: 'p' + i, nombre: 'Arroz ' + i }));
    const r = buscar(catalogo, 'arroz', { limite: Infinity });
    expect(r.resultados).toHaveLength(30);
    expect(r.total).toBe(30);
  });
});

describe('ganadorEnterId', () => {
  it('único resultado gana', () => {
    expect(buscar([{ id: 'a', nombre: 'Arroz blanco' }], 'arroz').ganadorEnterId).toBe('a');
  });

  it('empate de nivel no gana: «arroz» con blanco y negro sin exacto', () => {
    const r = buscar(
      [
        { id: 'b', nombre: 'Arroz blanco' },
        { id: 'n', nombre: 'Arroz negro' },
      ],
      'arroz'
    );
    expect(r.ganadorEnterId).toBeNull();
  });

  it('nivel estrictamente mejor gana aunque no sea exacto', () => {
    const r = buscar(
      [
        { id: 'parcial', nombre: 'Harina de arroz' },
        { id: 'empieza', nombre: 'Arroz blanco' },
      ],
      'arroz'
    );
    expect(ids(r.resultados)).toEqual(['empieza', 'parcial']);
    expect(r.ganadorEnterId).toBe('empieza');
  });

  it('sin resultados y sin texto no hay ganador', () => {
    expect(buscar([{ id: 'a', nombre: 'Arroz' }], 'cafe').ganadorEnterId).toBeNull();
    expect(buscar([{ id: 'a', nombre: 'Arroz' }], '').ganadorEnterId).toBeNull();
  });
});

describe('agotados partidos con stockDe (Ventas) y sin partir (Compras/Ajuste)', () => {
  const catalogo = [
    { id: 'cafe', nombre: 'Café' },
    { id: 'cafe-leche', nombre: 'Café con leche' },
    { id: 'te', nombre: 'Té' },
  ];
  const stock = { cafe: 0, 'cafe-leche': 3, te: 5 };
  const stockDe = (p) => stock[p.id] ?? 0;

  it('el agotado exacto aparece en agotados aunque haya parcial con stock', () => {
    const r = buscar(catalogo, 'cafe', { stockDe });
    expect(ids(r.resultados)).toEqual(['cafe-leche']);
    expect(ids(r.agotados)).toEqual(['cafe']);
    expect(r.total).toBe(1);
    expect(r.totalAgotados).toBe(1);
    expect(r.exactoAgotado?.id).toBe('cafe');
  });

  it('P1-1: exacto agotado bloquea Enter aunque haya un parcial con stock (nunca vende otro)', () => {
    // Caso del revisor: «cafe» con «Café» agotado y «Café con leche»
    // con stock metía el de leche al pulsar Enter.
    const r = buscar(catalogo, 'cafe', { stockDe });
    expect(ids(r.resultados)).toEqual(['cafe-leche']);
    expect(r.exactoAgotado?.id).toBe('cafe');
    expect(r.ganadorEnterId).toBeNull();
    expect(r.enterBloqueadoPorAgotado).toBe(true);
  });

  it('P1-1: exacto agotado también bloquea si el vendible empata en nivel exacto', () => {
    const r = buscar(
      [
        { id: 'agotado', nombre: 'Café' },
        { id: 'vendible', nombre: 'Cafe' },
      ],
      'cafe',
      { stockDe: (p) => (p.id === 'vendible' ? 2 : 0) }
    );
    expect(r.ganadorEnterId).toBeNull();
    expect(r.enterBloqueadoPorAgotado).toBe(true);
  });

  it('P1-1: un vendible estrictamente más exacto (código) sí gana al nombre exacto agotado', () => {
    const r = buscar(
      [
        { id: 'agotado', nombre: 'Cafe' },
        { id: 'codigo', nombre: 'Té verde', codigo: 'cafe' },
      ],
      'cafe',
      { stockDe: (p) => (p.id === 'codigo' ? 2 : 0) }
    );
    expect(r.exactoAgotado?.id).toBe('agotado');
    expect(r.ganadorEnterId).toBe('codigo');
    expect(r.enterBloqueadoPorAgotado).toBe(false);
  });

  it('sin stockDe el agotado sigue en la lista principal (Compras/Ajuste)', () => {
    const r = buscar(catalogo, 'cafe');
    expect(ids(r.resultados)).toEqual(['cafe', 'cafe-leche']);
    expect(r.agotados).toEqual([]);
    expect(r.totalAgotados).toBe(0);
    expect(r.exactoAgotado).toBeNull();
  });

  it('agotados se cortan a 5 con total real (para «y N más»)', () => {
    const muchos = Array.from({ length: 8 }, (_, i) => ({ id: 'a' + i, nombre: 'Arroz ' + i }));
    const r = buscar(muchos, 'arroz', { stockDe: () => 0 });
    expect(r.resultados).toEqual([]);
    expect(r.agotados).toHaveLength(5);
    expect(r.totalAgotados).toBe(8);
  });

  it('exactoAgotado es null si el agotado solo es parcial', () => {
    const r = buscar(catalogo, 'cafe con', { stockDe: () => 0 });
    expect(ids(r.agotados)).toEqual(['cafe-leche']);
    expect(r.exactoAgotado).toBeNull();
  });

  it('stock negativo o NaN cuenta como agotado, nunca vendible', () => {
    const r = buscar(catalogo, 'te', { stockDe: () => Number.NaN });
    expect(r.resultados).toEqual([]);
    expect(ids(r.agotados)).toEqual(['te']);
  });
});

describe('sin texto: recientes primero, resto alfabético, sin agotados', () => {
  const catalogo = [
    { id: 'z', nombre: 'Zanahoria' },
    { id: 'a', nombre: 'Ajo' },
    { id: 'm', nombre: 'Maíz' },
    { id: 'arch', nombre: 'Aaa archivado', archivado: true },
  ];

  it('recientes en su orden y el resto alfabético; archivados fuera', () => {
    const r = buscar(catalogo, '', { recientesIds: ['m', 'z'] });
    expect(ids(r.resultados)).toEqual(['m', 'z', 'a']);
    expect(r.total).toBe(3);
    expect(r.agotados).toEqual([]);
    expect(r.ganadorEnterId).toBeNull();
  });

  it('sin recientes, alfabético (Inventario sin texto)', () => {
    expect(ids(buscar(catalogo, '  ').resultados)).toEqual(['a', 'm', 'z']);
  });

  it('con stockDe sin texto solo vendibles y ningún agotado nombrado', () => {
    const r = buscar(catalogo, '', { stockDe: (p) => (p.id === 'a' ? 0 : 2), recientesIds: ['a', 'm'] });
    expect(ids(r.resultados)).toEqual(['m', 'z']);
    expect(r.agotados).toEqual([]);
    expect(r.totalAgotados).toBe(0);
  });

  it('recientes que ya no existen o están archivados se ignoran', () => {
    const r = buscar(catalogo, '', { recientesIds: ['no-existe', 'arch', 'z'] });
    expect(ids(r.resultados)).toEqual(['z', 'a', 'm']);
  });

  it('idsRecientes deduplica conservando el orden más reciente primero', () => {
    expect(idsRecientes([['a', 'b'], ['b', 'c', 'a'], []])).toEqual(['a', 'b', 'c']);
    expect(idsRecientes([])).toEqual([]);
  });
});

describe('archivados, filtro extra y datos corruptos', () => {
  it('archivados fuera salvo opción explícita (toggle de Inventario)', () => {
    const catalogo = [
      { id: 'act', nombre: 'Café' },
      { id: 'arch', nombre: 'Café viejo', archivado: true },
    ];
    expect(ids(buscar(catalogo, 'cafe').resultados)).toEqual(['act']);
    expect(ids(buscar(catalogo, 'cafe', { incluirArchivados: true }).resultados)).toEqual(['act', 'arch']);
  });

  it('filtro extra se aplica antes de contar (filtro de stock de Inventario)', () => {
    const catalogo = [
      { id: 'a', nombre: 'Arroz blanco' },
      { id: 'b', nombre: 'Arroz negro' },
    ];
    const r = buscar(catalogo, 'arroz', { filtro: (p) => p.id === 'b' });
    expect(ids(r.resultados)).toEqual(['b']);
    expect(r.total).toBe(1);
  });

  it('nombre/código corruptos no rompen', () => {
    const catalogo = [
      { id: 'sin-nombre', nombre: null, codigo: '999' },
      { id: 'nombre-numero', nombre: 123, codigo: null },
      { id: 'normal', nombre: 'Arroz' },
    ];
    expect(() => buscar(catalogo, 'arroz')).not.toThrow();
    expect(ids(buscar(catalogo, 'arroz').resultados)).toEqual(['normal']);
    expect(ids(buscar(catalogo, '999').resultados)).toEqual(['sin-nombre']);
    expect(ids(buscar(catalogo, '').resultados)).toContain('normal');
  });

  it('el índice se reusa: buscar N veces no lo reconstruye ni lo muta', () => {
    const indice = prepararIndice([{ id: 'a', nombre: 'Café 500 g' }]);
    const antes = JSON.stringify(indice.entradas.map((e) => e.nombreNorm));
    for (let i = 0; i < 50; i++) buscarEnIndice(indice, 'cafe 500g');
    expect(JSON.stringify(indice.entradas.map((e) => e.nombreNorm))).toBe(antes);
    expect(buscarEnIndice(indice, 'cafe').resultados[0].id).toBe('a');
  });
});
