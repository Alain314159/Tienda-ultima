/**
 * Store de Clientes (directorio de deudores, falta #1 del análisis
 * de mercado).
 *
 * DECISIÓN DE ALAIN (no negociable): el directorio es SOLO para
 * fiados. Solo se crean clientes que deben algo o han debido; NO se
 * crea cliente para cada comprador en efectivo. Un cliente = una
 * persona que debe o ha debido.
 *
 * El nombre se guarda NORMALIZADO (primera letra de cada palabra en
 * mayúscula, resto en minúscula, sin espacios de más): «maría»,
 * «María» y «MARÍA  PÉREZ» son el mismo cliente y la deuda no se
 * parte en dos por un error de tipeo o de capitalización.
 *
 * Los clientes SÍ se sincronizan (oleada 1, punto 2): viajan por nube
 * y WiFi como el resto de tablas, con fusión por nombre normalizado
 * en el motor (dos teléfonos que crearon «María» sin conexión acaban
 * con UN cliente: sobrevive el id menor y los fiados se re-enlazan).
 * Así el segundo teléfono ve teléfono, límite y notas, y el
 * recordatorio por WhatsApp funciona igual que en el primero.
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Cliente, Fiado } from '../types';
import { saldoPendienteDe } from '../types';
import { db } from '../db';
import { genId } from '../utils/id';
import { clean, P } from '../utils/persistencia';
import { m, n } from '../utils/numero';
import { EPSILON_DINERO } from '../utils/dinero';
import { ordenarPorFecha } from '../utils/fecha';
import {
  claveNombreCliente,
  claveNombreExactaCliente,
  nombreVisibleFusionClientes,
  normalizarNombreCliente,
} from '../utils/clienteNombre';
import { contienePlegado } from '../utils/texto';
import { crearRegistroCargas } from './cargaPerezosa';

// La normalización vive en utils/clienteNombre.ts (la comparte el
// motor de sync); se re-exporta para los consumidores de siempre.
export { claveNombreCliente, claveNombreExactaCliente, normalizarNombreCliente } from '../utils/clienteNombre';

/** Grupo de clientes que solo difieren en tildes: propuesta de unión. */
export interface PropuestaFusionClientes {
  clave: string;
  clientes: Cliente[];
}

/** Rastro guardado en `descartes` al unir dos clientes a mano. */
export interface RastroFusionClientes {
  fusionadoEn: string;
  /** Grupo confirmado de una vez (3+ clientes, P2-2): deshacer deshace todo el grupo. */
  grupoFusionId?: string;
  supervivienteAntes: Cliente;
  perdedor: Cliente;
  fiadosMovidos: string[];
  fiadosSuperviviente: string[];
}

/**
 * ¿La venta fiada nueva supera el límite de crédito del cliente?
 * (falta #5 del segundo informe de mercado, función pura).
 *
 * - Sin límite (vacío, 0 o negativo) = nunca supera: siempre false.
 * - Con límite: supera si el saldo pendiente actual + la venta nueva
 *   es MAYOR que el tope. Igual al tope exacto NO supera (el tope es
 *   lo máximo que puede deber, no un peso menos).
 */
export function superaLimiteCredito(
  saldoPendiente: number,
  montoVenta: number,
  limite?: number | null
): { excede: boolean; nuevoSaldo: number } {
  const nuevoSaldo = m(n(saldoPendiente) + n(montoVenta));
  const tope = n(limite);
  if (!isFinite(tope) || tope <= 0) return { excede: false, nuevoSaldo };
  return { excede: nuevoSaldo > tope + EPSILON_DINERO, nuevoSaldo };
}

export type EstadoLimiteCredito = 'sin-limite' | 'con-margen' | 'cerca' | 'excedido';

/**
 * Estado del límite para mostrarlo en la ficha y la lista: cuánto margen
 * queda antes del tope. «Cerca» desde el 80 % del tope. Es solo aviso:
 * vender por encima sigue siendo decisión del dueño al cobrar.
 */
export function estadoLimiteCredito(
  saldoPendiente: number,
  limite?: number | null
): { estado: EstadoLimiteCredito; margen: number } {
  const tope = n(limite);
  const saldo = m(n(saldoPendiente));
  if (!isFinite(tope) || tope <= 0) return { estado: 'sin-limite', margen: 0 };
  const margen = m(tope - saldo);
  if (saldo > tope + EPSILON_DINERO) return { estado: 'excedido', margen };
  if (saldo >= tope * 0.8) return { estado: 'cerca', margen };
  return { estado: 'con-margen', margen };
}

/**
 * Resultado esperado de unir dos clientes (misma regla en unir y en
 * deshacer): nombre con más tildes; teléfono/notas rellenan huecos;
 * límite el menor si los dos tienen; creadoEn el más viejo.
 */
function fusionEsperada(superviviente: Cliente, perdedor: Cliente): Cliente {
  const limites = [superviviente.limiteCredito, perdedor.limiteCredito].filter(
    (v): v is number => typeof v === 'number' && v > 0
  );
  return clean({
    ...superviviente,
    nombre: nombreVisibleFusionClientes(superviviente.nombre, perdedor.nombre),
    telefono: superviviente.telefono || perdedor.telefono,
    notas: superviviente.notas || perdedor.notas,
    limiteCredito: limites.length ? Math.min(...limites) : undefined,
    creadoEn: Math.min(superviviente.creadoEn || Date.now(), perdedor.creadoEn || Date.now()),
  });
}

/**
 * Alias de fusión (P2-3): si `clienteId` era el perdedor de una
 * unión, devuelve el superviviente siguiendo la cadena de rastros
 * `fusionado-cliente` en `descartes` (A→B→C). Sin rastro o con ciclo
 * devuelve undefined y quien llama decide (crear, como antes). Debe
 * llamarse dentro de una transacción que incluya clientes+descartes
 * cuando se usa en el cobro, para que alias y fiado sean atómicos.
 */
export async function resolverClienteFusionado(clienteId: string): Promise<Cliente | undefined> {
  const visitados = new Set<string>();
  let actualId = clienteId;
  for (let salto = 0; salto < 20; salto++) {
    if (visitados.has(actualId)) return undefined;
    visitados.add(actualId);
    const rastros = await db.descartes.where('tabla').equals('clientes').toArray();
    const rastro = rastros
      .filter((d) => d.registroId === actualId && d.motivo === 'fusionado-cliente')
      .sort((a, b) => (b.id || 0) - (a.id || 0))[0];
    const datos = (rastro?.datos || {}) as Record<string, unknown>;
    const destino = typeof datos.fusionadoEn === 'string' ? datos.fusionadoEn : '';
    if (!destino) return undefined;
    const superviviente = await db.clientes.get(destino);
    if (superviviente) return superviviente;
    actualId = destino;
  }
  return undefined;
}

export const useClientesStore = defineStore('clientes', () => {
  // ===== ESTADO =====
  const clientes = ref<Cliente[]>([]);
  /** Saldo pendiente actual por clienteId (lo que debe ahora). */
  const saldos = ref<Record<string, number>>({});
  /**
   * Última unión manual que se puede deshacer (rastro en `descartes`):
   * la vista ofrece «Deshacer unión» mientras exista.
   */
  const ultimaFusionDeshacible = ref<{ descarteId: number; rastro: RastroFusionClientes } | null>(null);

  const cargas = crearRegistroCargas({ clientes: cargarClientes });

  // ===== GETTERS =====

  /** Clientes ordenados por nombre. */
  const clientesOrdenados = computed(() =>
    clientes.value.slice().sort((a, b) => a.nombre.localeCompare(b.nombre, 'es-ES'))
  );

  /** Deudores: clientes con saldo pendiente > 0, del que más debe al que menos. */
  const deudores = computed(() =>
    clientesOrdenados.value.filter((c) => saldoDe(c.id) > 0).sort((a, b) => saldoDe(b.id) - saldoDe(a.id))
  );

  /** Clientes que ya no deben nada (debieron antes). */
  const sinDeuda = computed(() => clientesOrdenados.value.filter((c) => saldoDe(c.id) <= 0));

  /** Total por cobrar sumando todos los deudores. */
  const totalPorCobrarClientes = computed(() => m(deudores.value.reduce((s, c) => s + saldoDe(c.id), 0)));

  /** Saldo pendiente actual de un cliente (0 si no debe nada o no existe). */
  function saldoDe(clienteId: string): number {
    return m(n(saldos.value[clienteId] || 0));
  }

  /** Cliente por id. */
  function clientePorId(id: string): Cliente | undefined {
    return clientes.value.find((c) => c.id === id);
  }

  /**
   * Cliente por nombre sin importar capitalización, espacios ni tildes
   * de vocales («Maria» encuentra a «María»: la deuda no se parte).
   * Si ya conviven las dos variantes históricas, gana la escrita igual
   * que lo tecleado; si no, la de id menor (determinista).
   */
  function clientePorNombre(nombre: string): Cliente | undefined {
    const clave = claveNombreCliente(nombre);
    if (!clave) return undefined;
    const candidatos = clientes.value.filter((c) => claveNombreCliente(c.nombre) === clave);
    if (candidatos.length === 0) return undefined;
    const exacta = claveNombreExactaCliente(nombre);
    return (
      candidatos.find((c) => claveNombreExactaCliente(c.nombre) === exacta) ||
      candidatos.slice().sort((a, b) => (a.id < b.id ? -1 : 1))[0]
    );
  }

  /** Busca clientes por texto (nombre, teléfono o notas), plegando acentos. */
  function buscarClientes(q: string): Cliente[] {
    const texto = String(q || '').trim();
    if (!texto) return clientesOrdenados.value;
    return clientesOrdenados.value.filter(
      (c) =>
        contienePlegado(c.nombre, texto) ||
        contienePlegado(c.telefono || '', texto) ||
        contienePlegado(c.notas || '', texto)
    );
  }

  /**
   * Propuestas de unión: grupos de clientes cuyo nombre solo difiere
   * en tildes (o está duplicado exacto). NO se unen solos — podrían
   * ser dos personas —: la vista los muestra con sus deudas y Alain
   * confirma si es la misma persona.
   */
  const propuestasFusion = computed<PropuestaFusionClientes[]>(() => {
    const porClave = new Map<string, Cliente[]>();
    for (const c of clientes.value) {
      const clave = claveNombreCliente(c.nombre);
      if (!clave) continue;
      const grupo = porClave.get(clave) || [];
      grupo.push(c);
      porClave.set(clave, grupo);
    }
    return [...porClave.entries()]
      .filter(([, grupo]) => grupo.length > 1)
      .map(([clave, grupo]) => ({
        clave,
        clientes: grupo.slice().sort((a, b) => saldoDe(b.id) - saldoDe(a.id) || (a.id < b.id ? -1 : 1)),
      }));
  });

  // ===== ACCIONES =====

  /** Carga los clientes desde IndexedDB. Los saldos NO se recalculan
   * aquí (sería una segunda lectura de `fiados` en serie): quien los
   * necesita llama a `actualizarSaldos()` (ClientesView al entrar, la
   * migración tras ligar fiados). */
  async function cargarClientes() {
    try {
      clientes.value = await db.clientes.toArray();
      cargas.clientes.marcarCargado();
      await cargarUltimaFusion().catch((e) => console.warn('rastro de unión de clientes', e));
    } catch (e) {
      console.error('Error cargando clientes:', e);
      throw e;
    }
  }

  /** Relee el rastro de la última unión manual deshacible, si lo hay. */
  async function cargarUltimaFusion() {
    const descartes = await db.descartes.where('tabla').equals('clientes').toArray();
    const conRastro = descartes
      .filter((d) => {
        const datos = d.datos as Partial<RastroFusionClientes> | null;
        return d.motivo === 'fusionado-cliente' && !!datos?.perdedor && !!datos?.supervivienteAntes;
      })
      .sort((a, b) => (b.id || 0) - (a.id || 0));
    const ultimo = conRastro[0];
    ultimaFusionDeshacible.value =
      ultimo && ultimo.id != null ? { descarteId: ultimo.id, rastro: ultimo.datos as RastroFusionClientes } : null;
  }

  /**
   * Recalcula la caché de saldos desde la fuente SSOT de cada fiado
   * (`total + abonos[]`, saldo derivado: un saldado aporta 0 y una
   * copia vieja no suma ni resta deuda inventada). Suma por
   * `clienteId`; los fiados viejos sin `clienteId` no cuentan para
   * nadie hasta que la migración los ligue. Quien ya tiene los
   * fiados en memoria (`cargarFiados`, el punto único de recarga)
   * los pasa y no se re-lee la BD; sin lista se lee de IndexedDB.
   */
  async function actualizarSaldos(fiadosDados?: Fiado[]) {
    try {
      const fiados: Fiado[] = fiadosDados ?? (await db.fiados.toArray());
      const mapa: Record<string, number> = {};
      for (const f of fiados) {
        if (!f.clienteId) continue;
        mapa[f.clienteId] = m(n(mapa[f.clienteId] || 0) + saldoPendienteDe(f));
      }
      saldos.value = mapa;
    } catch (e) {
      console.error('Error calculando saldos de clientes:', e);
    }
  }

  /**
   * Crea un cliente (deudor). El nombre se normaliza; si ya existe un
   * cliente con ese nombre (sin importar capitalización), devuelve el
   * existente en vez de duplicarlo. Nombre vacío = error en voz alta.
   */
  async function crearCliente(nombre: string, telefono = '', notas = ''): Promise<Cliente> {
    const normalizado = normalizarNombreCliente(nombre);
    if (!normalizado) throw new Error('Escribe el nombre del cliente');
    // Sin duplicar por tilde: «Maria» con «María» ya en el directorio
    // devuelve a María. Se busca también en la BD (la memoria puede no
    // estar cargada) por clave plegada, no solo por nombre exacto.
    let existente = clientePorNombre(normalizado);
    if (!existente) {
      const clave = claveNombreCliente(normalizado);
      const exacta = claveNombreExactaCliente(normalizado);
      const candidatos = (await db.clientes.toArray()).filter((c) => claveNombreCliente(c.nombre) === clave);
      existente =
        candidatos.find((c) => claveNombreExactaCliente(c.nombre) === exacta) ||
        candidatos.sort((a, b) => (a.id < b.id ? -1 : 1))[0];
    }
    if (existente) return existente;
    const cliente: Cliente = clean({
      id: genId('c'),
      nombre: normalizado,
      telefono: telefono.trim() || undefined,
      notas: notas.trim() || undefined,
      creadoEn: Date.now(),
    });
    await P(db.clientes, cliente);
    await cargarClientes();
    return cliente;
  }

  /**
   * Obtiene el cliente por nombre normalizado o lo crea si no existe.
   * Es la vía que usan el cobro fiado y la migración: dos nombres con
   * distinta capitalización devuelven el MISMO cliente.
   */
  async function obtenerOCrear(nombre: string, telefono = '', notas = ''): Promise<Cliente> {
    const normalizado = normalizarNombreCliente(nombre);
    if (!normalizado) throw new Error('Escribe el nombre del cliente');
    return crearCliente(normalizado, telefono, notas);
  }

  /**
   * Edita teléfono, notas y límite de crédito de un cliente (el nombre
   * no se renombra: es la clave del directorio). `limiteCredito`:
   * undefined = sin cambio; null o ≤ 0 = sin límite (se borra el tope).
   */
  async function actualizarCliente(
    id: string,
    datos: { telefono?: string; notas?: string; limiteCredito?: number | null }
  ): Promise<Cliente> {
    const actual = clientePorId(id) || (await db.clientes.get(id));
    if (!actual) throw new Error('El cliente no existe');
    const limite =
      datos.limiteCredito === undefined
        ? actual.limiteCredito
        : n(datos.limiteCredito) > 0
          ? m(n(datos.limiteCredito))
          : undefined;
    const actualizado: Cliente = clean({
      ...actual,
      telefono: datos.telefono !== undefined ? datos.telefono.trim() || undefined : actual.telefono,
      notas: datos.notas !== undefined ? datos.notas.trim() || undefined : actual.notas,
      limiteCredito: limite,
    });
    await P(db.clientes, actualizado);
    await cargarClientes();
    return actualizado;
  }

  /**
   * MIGRACIÓN one-shot (idempotente): cada nombre distinto normalizado
   * que tenga o haya tenido deuda se convierte en un cliente; los
   * fiados viejos (sin `clienteId`) se ligan a su cliente.
   *
   * - Solo fiados sin `clienteId` y con nombre válido: un fiado sin
   *   nombre válido queda como está (no se inventan datos).
   * - Dos nombres con distinta capitalización («María» / «MARÍA») dan
   *   UN solo cliente: la deuda no se parte en dos.
   * - Idempotente: volver a correrla no crea duplicados ni re-liga nada
   *   (los fiados ya ligados se saltan), así que puede correr en cada
   *   carga de fiados sin riesgo.
   */
  async function migrarDesdeFiados(): Promise<{ clientesCreados: number; fiadosLigados: number }> {
    const fiados: Fiado[] = await db.fiados.toArray();
    const pendientes = fiados.filter((f) => !f.clienteId && normalizarNombreCliente(f.cliente) !== '');
    if (pendientes.length === 0) return { clientesCreados: 0, fiadosLigados: 0 };

    // Agrupar por clave de identidad (tildes plegadas): fiados viejos
    // «Maria» y «María» sin ligar caen en el mismo cliente, con el
    // nombre visible de la variante con tilde.
    const porNombre = new Map<string, { nombre: string; fiados: Fiado[] }>();
    for (const f of pendientes) {
      const nombre = normalizarNombreCliente(f.cliente);
      const clave = claveNombreCliente(nombre);
      const grupo = porNombre.get(clave) || { nombre, fiados: [] };
      grupo.nombre = nombreVisibleFusionClientes(grupo.nombre, nombre);
      grupo.fiados.push(f);
      porNombre.set(clave, grupo);
    }

    let clientesCreados = 0;
    let fiadosLigados = 0;
    await db.transaction('rw', [db.clientes, db.fiados, db.cambios], async () => {
      const existentes = await db.clientes.toArray();
      for (const { nombre, fiados: grupo } of porNombre.values()) {
        const clave = claveNombreCliente(nombre);
        let cliente = existentes
          .filter((c) => claveNombreCliente(c.nombre) === clave)
          .sort((a, b) => (a.id < b.id ? -1 : 1))[0];
        if (!cliente) {
          cliente = { id: genId('c'), nombre, creadoEn: Date.now() };
          await P(db.clientes, cliente);
          existentes.push(cliente);
          clientesCreados++;
        }
        for (const f of grupo) {
          await db.fiados.put({ ...f, cliente: cliente.nombre, clienteId: cliente.id });
          fiadosLigados++;
        }
      }
    });
    await cargarClientes();
    // La migración cambia los saldos (fiados recién ligados): recalcular.
    await actualizarSaldos();
    return { clientesCreados, fiadosLigados };
  }

  /**
   * Une dos clientes que solo difieren en tildes, SOLO cuando Alain lo
   * confirma desde la propuesta visible (nunca automático: podrían ser
   * dos personas). Transacción clientes+fiados+cambios+descartes: los
   * fiados del perdedor se re-enlazan al superviviente, el perdedor se
   * borra con lápida en `cambios` (la unión viaja por sync) y el rastro
   * completo queda en `descartes` para poder deshacerla. Ningún monto,
   * fecha ni asiento se toca: solo cambia de quién es la deuda.
   * Campos: nombre con más tildes; teléfono/notas rellenan huecos (si
   * hay dos distintos gana el superviviente y el otro queda en el
   * rastro); límite el menor si los dos tienen (tope prudente).
   */
  async function unirClientes(supervivienteId: string, perdedorId: string, grupoFusionId?: string): Promise<Cliente> {
    if (supervivienteId === perdedorId) throw new Error('Elige dos clientes distintos para unir');
    let resultado: Cliente | null = null;
    await db.transaction('rw', [db.clientes, db.fiados, db.cambios, db.descartes], async () => {
      const superviviente = await db.clientes.get(supervivienteId);
      const perdedor = await db.clientes.get(perdedorId);
      if (!superviviente || !perdedor) throw new Error('Uno de los clientes ya no está. Revisa la lista.');
      if (claveNombreCliente(superviviente.nombre) !== claveNombreCliente(perdedor.nombre)) {
        throw new Error('Esos nombres no son el mismo con distinta tilde: no se unen desde aquí.');
      }
      const fusionado = fusionEsperada(superviviente, perdedor);
      const nombre = fusionado.nombre;
      const fiadosPerdedor = await db.fiados.where('clienteId').equals(perdedorId).toArray();
      const fiadosSuperviviente = await db.fiados.where('clienteId').equals(supervivienteId).toArray();
      const rastro: RastroFusionClientes = {
        fusionadoEn: supervivienteId,
        ...(grupoFusionId ? { grupoFusionId } : {}),
        supervivienteAntes: superviviente,
        perdedor,
        fiadosMovidos: fiadosPerdedor.map((f) => f.id),
        fiadosSuperviviente: fiadosSuperviviente.map((f) => f.id),
      };
      await db.descartes.add({
        tabla: 'clientes',
        registroId: perdedorId,
        ts: Date.now(),
        origen: 'local',
        motivo: 'fusionado-cliente',
        datos: rastro,
      });
      await P(db.clientes, fusionado);
      for (const f of fiadosPerdedor) {
        await db.fiados.put({ ...f, clienteId: supervivienteId, cliente: nombre });
      }
      if (nombre !== superviviente.nombre) {
        for (const f of fiadosSuperviviente) {
          await db.fiados.put({ ...f, cliente: nombre });
        }
      }
      await db.clientes.delete(perdedorId);
      resultado = fusionado;
    });
    if (!resultado) throw new Error('No se pudieron unir los clientes');
    await cargarClientes();
    await actualizarSaldos();
    return resultado;
  }

  /**
   * Deshace la última unión manual (o el grupo entero si se confirmó
   * de una vez, P2-2): restaura a cada perdedor, devuelve cada fiado
   * a su cliente y restaura al superviviente conservando los campos
   * editados después de unir. Viaja por sync como puts normales. Si
   * un perdedor volvió a existir, no se pisa nada: se avisa.
   */
  async function deshacerUnionClientes(): Promise<void> {
    await db.transaction('rw', [db.clientes, db.fiados, db.cambios, db.descartes], async () => {
      // Rastro fresco dentro de la transacción (el reactivo puede
      // estar viejo si otra pestaña unió/deshizo entremedias).
      const descartes = await db.descartes.where('tabla').equals('clientes').toArray();
      const conRastro = descartes
        .filter((d) => {
          const datos = d.datos as Partial<RastroFusionClientes> | null;
          return d.motivo === 'fusionado-cliente' && !!datos?.perdedor && !!datos?.supervivienteAntes;
        })
        .sort((a, b) => (b.id || 0) - (a.id || 0));
      const ultimo = conRastro[0];
      if (!ultimo) throw new Error('No hay ninguna unión que deshacer');
      const grupoId = (ultimo.datos as RastroFusionClientes).grupoFusionId;
      // Grupo confirmado de una vez (3+, P2-2): se deshace entero, en
      // orden inverso, en esta misma transacción. Rastros viejos sin
      // grupo se deshacen de uno en uno, como antes.
      const aDeshacer = grupoId
        ? conRastro.filter((d) => (d.datos as RastroFusionClientes).grupoFusionId === grupoId)
        : [ultimo];
      for (const descarte of aDeshacer) {
        const rastro = descarte.datos as RastroFusionClientes;
        const perdedorActual = await db.clientes.get(rastro.perdedor.id);
        if (perdedorActual) {
          throw new Error('Ese cliente volvió a existir: no se deshace la unión para no pisar datos.');
        }
        // Conservar lo editado DESPUÉS de unir (P2-2): si un campo del
        // superviviente ya no vale lo que dejó la fusión, es una
        // edición posterior y se queda; si vale lo mismo, vuelve el
        // valor de antes de unir.
        const actual = await db.clientes.get(rastro.fusionadoEn);
        const esperado = fusionEsperada(rastro.supervivienteAntes, rastro.perdedor);
        const restaurado: Cliente = { ...rastro.supervivienteAntes };
        if (actual) {
          for (const campo of ['nombre', 'telefono', 'notas', 'limiteCredito'] as const) {
            if (actual[campo] !== esperado[campo]) {
              if (actual[campo] === undefined) delete restaurado[campo];
              else restaurado[campo] = actual[campo] as never;
            }
          }
        }
        await P(db.clientes, clean(restaurado));
        await P(db.clientes, rastro.perdedor);
        for (const id of rastro.fiadosMovidos) {
          const f = await db.fiados.get(id);
          if (f && f.clienteId === rastro.fusionadoEn) {
            await db.fiados.put({ ...f, clienteId: rastro.perdedor.id, cliente: rastro.perdedor.nombre });
          }
        }
        for (const id of rastro.fiadosSuperviviente) {
          const f = await db.fiados.get(id);
          if (f && f.clienteId === rastro.fusionadoEn) {
            await db.fiados.put({ ...f, cliente: restaurado.nombre });
          }
        }
        if (descarte.id != null) await db.descartes.delete(descarte.id);
      }
    });
    await cargarClientes();
    await actualizarSaldos();
  }

  /**
   * Fiados de un cliente (su historial: cada fiado es una venta fiada
   * con sus abonos). Se lee de la BD para no depender del orden de
   * carga de los stores.
   */
  async function fiadosDeCliente(clienteId: string): Promise<Fiado[]> {
    const lista = await db.fiados.where('clienteId').equals(clienteId).toArray();
    return ordenarPorFecha(lista, (a) => a.fechaVenta);
  }

  /** Carga todos los datos de clientes. */
  async function cargarTodo() {
    await cargarClientes();
  }

  // ===== EXPORTS =====
  return {
    clientes,
    saldos,
    clientesOrdenados,
    deudores,
    sinDeuda,
    totalPorCobrarClientes,
    saldoDe,
    clientePorId,
    clientePorNombre,
    buscarClientes,
    propuestasFusion,
    ultimaFusionDeshacible,
    unirClientes,
    deshacerUnionClientes,
    cargarClientes,
    clientesCargado: cargas.clientes.cargado,
    asegurarClientes: cargas.clientes.asegurar,
    actualizarSaldos,
    crearCliente,
    obtenerOCrear,
    actualizarCliente,
    migrarDesdeFiados,
    fiadosDeCliente,
    cargarTodo,
    cargas,
  };
});

export default useClientesStore;
