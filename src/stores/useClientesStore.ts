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
 * Los clientes NO se sincronizan (aún): el directorio es local a este
 * teléfono. Los fiados SÍ viajan y su `clienteId` es solo un enlace
 * local; el nombre `cliente` del fiado sigue siendo la fuente de
 * verdad al mostrarlo en otro dispositivo.
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Cliente, Fiado } from '../types';
import { db } from '../db';
import { genId } from '../utils/id';
import { clean } from '../utils/persistencia';
import { m, n } from '../utils/numero';
import { ordenarPorFecha } from '../utils/fecha';
import { crearCargaPerezosa } from './cargaPerezosa';

/**
 * Normaliza un nombre de cliente: quita espacios de más (también al
 * principio y al final) y deja la primera letra de cada palabra en
 * mayúscula y el resto en minúscula. Devuelve '' si no queda nada.
 */
export function normalizarNombreCliente(nombre: string): string {
  const limpio = String(nombre || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!limpio) return '';
  return limpio
    .split(' ')
    .map((palabra) => palabra.charAt(0).toLocaleUpperCase('es-ES') + palabra.slice(1).toLocaleLowerCase('es-ES'))
    .join(' ');
}

/** Clave de igualdad entre nombres: el normalizado en minúsculas. */
export function claveNombreCliente(nombre: string): string {
  return normalizarNombreCliente(nombre).toLocaleLowerCase('es-ES');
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
  return { excede: nuevoSaldo > tope + 0.01, nuevoSaldo };
}

export const useClientesStore = defineStore('clientes', () => {
  // ===== ESTADO =====
  const clientes = ref<Cliente[]>([]);
  /** Saldo pendiente actual por clienteId (lo que debe ahora). */
  const saldos = ref<Record<string, number>>({});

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

  /** Cliente por nombre (sin importar capitalización ni espacios de más). */
  function clientePorNombre(nombre: string): Cliente | undefined {
    const clave = claveNombreCliente(nombre);
    if (!clave) return undefined;
    return clientes.value.find((c) => claveNombreCliente(c.nombre) === clave);
  }

  /** Busca clientes por texto (nombre, teléfono o notas). */
  function buscarClientes(q: string): Cliente[] {
    const texto = String(q || '')
      .trim()
      .toLocaleLowerCase('es-ES');
    if (!texto) return clientesOrdenados.value;
    return clientesOrdenados.value.filter(
      (c) =>
        c.nombre.toLocaleLowerCase('es-ES').includes(texto) ||
        (c.telefono || '').toLocaleLowerCase('es-ES').includes(texto) ||
        (c.notas || '').toLocaleLowerCase('es-ES').includes(texto)
    );
  }

  // ===== ACCIONES =====

  const cargaClientes = crearCargaPerezosa(cargarClientes);

  /** Carga los clientes desde IndexedDB. Los saldos NO se recalculan
   * aquí (sería una segunda lectura de `fiados` en serie): quien los
   * necesita llama a `actualizarSaldos()` (ClientesView al entrar, la
   * migración tras ligar fiados). */
  async function cargarClientes() {
    try {
      clientes.value = await db.clientes.toArray();
      cargaClientes.marcarCargado();
    } catch (e) {
      console.error('Error cargando clientes:', e);
      throw e;
    }
  }

  /**
   * Recalcula los saldos desde los fiados de la BD (fuente de verdad):
   * suma el saldo pendiente de cada fiado por su `clienteId`. Los fiados
   * viejos sin `clienteId` no cuentan para nadie hasta que la migración
   * los ligue.
   */
  async function actualizarSaldos() {
    try {
      const fiados: Fiado[] = await db.fiados.toArray();
      const mapa: Record<string, number> = {};
      for (const f of fiados) {
        if (!f.clienteId) continue;
        // Saldo pendiente = total − abonado (misma regla que
        // saldoPendienteDe en useFiadosStore; se calcula aquí para no
        // crear un ciclo de imports entre los dos stores).
        mapa[f.clienteId] = m(n(mapa[f.clienteId] || 0) + m(n(f.total) - n(f.abonado)));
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
    const existente = clientePorNombre(normalizado) || (await db.clientes.where('nombre').equals(normalizado).first());
    if (existente) return existente;
    const cliente: Cliente = clean({
      id: genId('c'),
      nombre: normalizado,
      telefono: telefono.trim() || undefined,
      notas: notas.trim() || undefined,
      creadoEn: Date.now(),
    });
    await db.clientes.put(cliente);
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
    await db.clientes.put(actualizado);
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

    // Agrupar por nombre normalizado (clave en minúsculas).
    const porNombre = new Map<string, { nombre: string; fiados: Fiado[] }>();
    for (const f of pendientes) {
      const nombre = normalizarNombreCliente(f.cliente);
      const clave = nombre.toLocaleLowerCase('es-ES');
      const grupo = porNombre.get(clave) || { nombre, fiados: [] };
      grupo.fiados.push(f);
      porNombre.set(clave, grupo);
    }

    let clientesCreados = 0;
    let fiadosLigados = 0;
    await db.transaction('rw', [db.clientes, db.fiados], async () => {
      for (const { nombre, fiados: grupo } of porNombre.values()) {
        let cliente = await db.clientes.where('nombre').equals(nombre).first();
        if (!cliente) {
          cliente = { id: genId('c'), nombre, creadoEn: Date.now() };
          await db.clientes.put(cliente);
          clientesCreados++;
        }
        for (const f of grupo) {
          await db.fiados.put({ ...f, cliente: nombre, clienteId: cliente.id });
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
    cargarClientes,
    clientesCargado: cargaClientes.cargado,
    asegurarClientes: cargaClientes.asegurar,
    actualizarSaldos,
    crearCliente,
    obtenerOCrear,
    actualizarCliente,
    migrarDesdeFiados,
    fiadosDeCliente,
    cargarTodo,
  };
});

export default useClientesStore;
