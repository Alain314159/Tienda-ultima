/**
 * Movimiento del dueño en CajaView (ADR-0016, sin socios, 2026-12-22):
 * meter dinero y sacar dinero, sin selectores de socio ni de
 * ganancia/capital. Por dentro se escribe en las tablas de siempre
 * (`capital` sin socioId al meter; `retiros` con los tipoRetiro de
 * siempre al sacar, ver registrarSalidaDueno), así que un teléfono en
 * la versión anterior y un respaldo viejo entienden las filas igual.
 *
 * Oleada 2 (capital, frentes 05/19): tercer movimiento «Dejar
 * ganancia en la tienda» (monto manual, par enlazado, Deshacer),
 * corregir aporte/retiro/par desde el historial con el diálogo
 * compartido de abono/ajuste/arqueo, guard anti-doble-toque y aviso
 * de cero de más al meter. PIN solo si está activo, al guardar:
 * sacar y corregir (el diálogo compartido lo pide); dejar ganancia
 * y meter no sacan dinero y no lo piden.
 */
import { ref, computed, nextTick, type Ref } from 'vue';
import { mostrarError } from '../../utils/errorClaro';
import type GastoForm from '../../components/GastoForm.vue';
import { sacosDueno, useCapitalStore } from '../../stores/useCapitalStore';
import { useCajaStore } from '../../stores/useCajaStore';
import { useUIStore } from '../../stores/useUIStore';
import { toastMsg } from '../../utils/toast';
import { TOAST } from '../../constants';
import { fmt } from '../../utils/formato';
import { n, m, nDinero } from '../../utils/numero';
import { comportamientoScroll } from '../../utils/navegacion';
import type { DatosCorreccionRegistro } from '../../types/correcciones';
import type { CorregibleDueno } from './useHistorialCaja';

/**
 * Aviso de cero de más al meter (frente 19): solo con historia y un
 * monto desproporcionado frente a caja+disponible. El primer aporte
 * con caja 0 no avisa (enseñaría a ignorarlo). Sin tope duro ni PIN.
 */
export function avisoCeroDeMasMeter(
  monto: number,
  saldoCaja: number,
  disponibleDueno: number,
  hayHistoria: boolean
): string | null {
  if (!hayHistoria || !isFinite(n(monto))) return null;
  if (n(monto) < 10000 || n(monto) <= 5 * (Math.max(0, n(saldoCaja)) + Math.max(0, n(disponibleDueno)))) return null;
  return (
    'Vas a meter ' +
    fmt(monto) +
    '. La caja pasará a ' +
    fmt(m(n(saldoCaja) + n(monto))) +
    '. ¿Es correcto? Revisa si tecleaste un cero de más.'
  );
}

/** Frase de efecto de dejar ganancia, en vivo al teclear. */
export function fraseDejarGanancia(datos: {
  monto: number;
  gananciaDisponible: number;
  dineroTienda: number;
  saldoCaja: number;
}): string {
  const monto = m(n(datos.monto));
  if (!(monto > 0)) return 'Escribe cuánto de tu ganancia se queda trabajando en la tienda.';
  if (monto > n(datos.gananciaDisponible) + 0.01) {
    return (
      'Solo puedes dejar ' + fmt(Math.max(0, n(datos.gananciaDisponible))) + ': es la ganancia que tienes sin sacar.'
    );
  }
  let frase =
    'Tu ganancia por sacar baja a ' +
    fmt(m(n(datos.gananciaDisponible) - monto)) +
    '. El dinero de la tienda sube a ' +
    fmt(m(n(datos.dineroTienda) + monto)) +
    '. En caja sigue habiendo ' +
    fmt(datos.saldoCaja) +
    ': no se mueve efectivo.';
  if (monto > Math.max(0, n(datos.saldoCaja))) {
    frase += ' Parte de esa ganancia todavía está en mercancía o por cobrar; igual puedes dejarla en la tienda.';
  }
  return frase;
}

export function useMovimientoDuenoCaja(deps: {
  gastoAbierto: Ref<boolean>;
  gastoFormRef: Ref<InstanceType<typeof GastoForm> | null>;
}) {
  const { gastoAbierto, gastoFormRef } = deps;
  const ui = useUIStore();
  const capitalStore = useCapitalStore();
  const cajaStore = useCajaStore();

  const sacarForm = ref({ monto: '', concepto: '' });
  /** Saco elegido al retirar: ganancias o inversión, nunca mezclado. */
  const sacarSaco = ref<'ganancia' | 'inversion'>('ganancia');
  const maximoSacarSaco = computed(() =>
    m(
      Math.min(
        sacarSaco.value === 'ganancia' ? capitalStore.gananciaSinRetirar : capitalStore.inversionDisponible,
        Math.max(0, cajaStore.saldoCaja)
      )
    )
  );
  const fraseSacar = computed(() => {
    const monto = nDinero(sacarForm.value.monto);
    const ganancia = capitalStore.gananciaSinRetirar;
    const inversion = capitalStore.inversionDisponible;
    const quedaGanancia = sacarSaco.value === 'ganancia' ? m(ganancia - monto) : ganancia;
    const quedaInversion = sacarSaco.value === 'inversion' ? m(inversion - monto) : inversion;
    let frase =
      'Tras retirar quedan: ganancia sin retirar ' +
      fmt(Math.max(0, quedaGanancia)) +
      ' · inversión ' +
      fmt(Math.max(0, quedaInversion)) +
      '.';
    const enSaco = sacarSaco.value === 'ganancia' ? ganancia : inversion;
    if (sacarSaco.value === 'inversion' && capitalStore.perdidaInversion > 0) {
      frase +=
        ' Pusiste ' +
        fmt(capitalStore.inversionPuesta) +
        ' y hay ' +
        fmt(capitalStore.perdidaInversion) +
        ' de pérdida: tu inversión que queda ya es lo puesto menos esa pérdida.';
    }
    if (enSaco > Math.max(0, cajaStore.saldoCaja)) {
      frase +=
        ' Hoy solo puedes sacar ' +
        fmt(maximoSacarSaco.value) +
        ' en efectivo; el resto de ese saco está en mercancía o por cobrar, no en el cajón.';
    }
    return frase;
  });
  function abrirRetirar(saco: 'ganancia' | 'inversion') {
    sacarSaco.value = saco;
    ui.retiroAbierto = true;
  }
  const meterForm = ref({ monto: '', nota: '' });
  const dejarForm = ref({ monto: '', nota: '' });
  const dejarAbierto = ref(false);
  /** Guard anti-doble-toque: una operación del dueño en curso. */
  const guardandoDueno = ref(false);

  const gananciaParaDejar = computed(() => Math.max(0, capitalStore.gananciaDisponible));
  const fraseDejar = computed(() =>
    fraseDejarGanancia({
      monto: nDinero(dejarForm.value.monto),
      gananciaDisponible: capitalStore.gananciaDisponible,
      dineroTienda: capitalStore.capitalDisponible,
      saldoCaja: cajaStore.saldoCaja,
    })
  );

  function sacarDinero() {
    // PIN si está activo; el guard se toma dentro del callback (si el
    // PIN se cancela, el botón no queda muerto) y el doble toque sin
    // PIN entra una sola vez.
    ui.pedirPin(async () => {
      if (guardandoDueno.value) return;
      guardandoDueno.value = true;
      try {
        await capitalStore.registrarSalidaDueno({ ...sacarForm.value, saco: sacarSaco.value });
        sacarForm.value = { monto: '', concepto: '' };
        ui.retiroAbierto = false;
        toastMsg(sacarSaco.value === 'ganancia' ? 'Ganancias retiradas' : 'Inversión retirada');
      } catch (e) {
        mostrarError(e, { contexto: 'No se pudo retirar' });
      } finally {
        guardandoDueno.value = false;
      }
    });
  }

  async function meterDineroConfirmado() {
    if (guardandoDueno.value) return;
    guardandoDueno.value = true;
    try {
      await capitalStore.registrarAporte({ monto: meterForm.value.monto, nota: meterForm.value.nota });
      meterForm.value = { monto: '', nota: '' };
      ui.aporteAbierto = false;
      toastMsg('Dinero metido');
    } catch (e) {
      mostrarError(e, { contexto: 'No se pudo meter el dinero' });
    } finally {
      guardandoDueno.value = false;
    }
  }

  async function meterDinero() {
    if (guardandoDueno.value) return;
    const aviso = avisoCeroDeMasMeter(
      nDinero(meterForm.value.monto),
      cajaStore.saldoCaja,
      capitalStore.disponibleDueno,
      capitalStore.capital.length + capitalStore.retiros.length > 0
    );
    if (aviso) {
      ui.confirmar({
        titulo: 'Añadir inversión',
        msg: aviso,
        onOk: () => void meterDineroConfirmado(),
      });
      return;
    }
    await meterDineroConfirmado();
  }

  function atajoDejar(parte: 'todo' | 'mitad') {
    const total = gananciaParaDejar.value;
    dejarForm.value.monto = String(parte === 'todo' ? total : m(total / 2));
  }

  async function dejarGanancia() {
    if (guardandoDueno.value) return;
    guardandoDueno.value = true;
    try {
      const r = await capitalStore.dejarGananciaEnTienda({ ...dejarForm.value });
      dejarForm.value = { monto: '', nota: '' };
      dejarAbierto.value = false;
      toastMsg(
        'Ganancia dejada en la tienda: ' + fmt(r.monto),
        TOAST.OK,
        'Deshacer',
        () => {
          void (async () => {
            try {
              await capitalStore.deshacerDejarGanancia(r.traspasoId);
              toastMsg('Deshecho: la ganancia volvió a estar por sacar');
            } catch (e) {
              mostrarError(e, { contexto: 'No se pudo deshacer' });
            }
          })();
        },
        8000
      );
    } catch (e) {
      mostrarError(e, { contexto: 'No se pudo dejar la ganancia en la tienda' });
    } finally {
      guardandoDueno.value = false;
    }
  }

  // ===== Corregir desde el historial (diálogo compartido) =====
  const corrigiendoDueno = ref<CorregibleDueno | null>(null);
  const corregirDuenoAbierto = ref(false);

  function abrirCorregirDueno(item: CorregibleDueno) {
    corrigiendoDueno.value = item;
    corregirDuenoAbierto.value = true;
  }

  /** Frase viva del diálogo: qué pasa con la caja y lo sacable. */
  function resumenCorregirDueno(valor: number, anulando: boolean): string {
    const item = corrigiendoDueno.value;
    if (!item) return '';
    const cajaDespues =
      item.tipo === 'meter'
        ? m(cajaStore.saldoCaja + (valor - item.monto))
        : item.tipo === 'sacar'
          ? m(cajaStore.saldoCaja + item.monto - valor)
          : cajaStore.saldoCaja;
    if (item.tipo === 'dejar-ganancia') {
      return anulando || valor === 0
        ? 'La ganancia volverá a estar por sacar y en caja seguirá habiendo ' + fmt(cajaStore.saldoCaja) + '.'
        : 'Quedarán ' +
            fmt(valor) +
            ' de ganancia en la tienda. En caja seguirá habiendo ' +
            fmt(cajaStore.saldoCaja) +
            ': no se mueve efectivo.';
    }
    if (cajaDespues < -0.01) {
      return 'No cabe: en caja hay ' + fmt(Math.max(0, cajaStore.saldoCaja)) + '; ese dinero ya se gastó o se sacó.';
    }
    return (
      (anulando || valor === 0 ? 'Quedará anulado, como si nunca hubiera pasado. ' : '') +
      'La caja pasará de ' +
      fmt(cajaStore.saldoCaja) +
      ' a ' +
      fmt(cajaDespues) +
      '.'
    );
  }

  /** Bloqueo vivo del diálogo: la frase llana si no cabe (el store
   * revalida fresco al guardar; esto solo evita tocar Guardar). */
  function bloqueoCorregirDueno(valor: number): string | null {
    const item = corrigiendoDueno.value;
    if (!item) return null;
    if (item.tipo === 'dejar-ganancia') {
      const maximo = m(capitalStore.gananciaDisponible + item.monto);
      return valor > maximo + 0.01
        ? 'Solo puedes dejar ' + fmt(Math.max(0, maximo)) + ': es la ganancia que tienes sin sacar.'
        : null;
    }
    const cajaDespues =
      item.tipo === 'meter'
        ? m(cajaStore.saldoCaja + (valor - item.monto))
        : m(cajaStore.saldoCaja + item.monto - valor);
    if (cajaDespues < -0.01)
      return 'No cabe: en caja hay ' + fmt(Math.max(0, cajaStore.saldoCaja)) + '; ese dinero ya se gastó o se sacó.';
    // Retiro de un solo saco: el diálogo bloquea con el mismo tope
    // que el store (saco excluyendo este retiro y efectivo), para
    // no ofrecer guardar un monto que va a rebotar (ronda 2).
    if (item.tipo === 'sacar') {
      const filas = capitalStore.retiros.filter((r) => item.ids.includes(r.id));
      const tipos = new Set(filas.map((r) => r.tipoRetiro || 'ganancia'));
      if (filas.length > 0 && tipos.size === 1) {
        const esCapital = tipos.has('capital');
        const sacosExcl = sacosDueno(
          capitalStore.gananciaDisponible + (esCapital ? 0 : item.monto),
          capitalStore.capitalDisponible - capitalStore.fantasmaDejado + (esCapital ? item.monto : 0)
        );
        const enSaco = esCapital ? sacosExcl.inversion : sacosExcl.ganancia;
        const maximo = m(Math.min(enSaco, Math.max(0, cajaStore.saldoCaja + item.monto)));
        if (valor > maximo + 0.01) {
          return (
            'No cabe en tu ' +
            (esCapital ? 'inversión que te queda' : 'ganancia sin retirar') +
            ': ese retiro salió solo de ese saco y solo puedes corregirlo hasta ' +
            fmt(maximo) +
            '. Escribe ese monto o menos.' +
            (esCapital && sacosExcl.perdida > 0
              ? ' Hay ' + fmt(sacosExcl.perdida) + ' de pérdida: por eso queda menos de lo que pusiste.'
              : '')
          );
        }
      }
    }
    return null;
  }

  async function guardarCorreccionDueno(datos: DatosCorreccionRegistro): Promise<void> {
    const item = corrigiendoDueno.value;
    if (!item || guardandoDueno.value) return;
    guardandoDueno.value = true;
    try {
      const r =
        item.tipo === 'dejar-ganancia' && item.traspasoId
          ? await capitalStore.corregirDejarGanancia(item.traspasoId, datos.valor, datos.motivo)
          : await capitalStore.corregirMovimientoDueno({
              tipo: item.tipo === 'meter' ? 'meter' : 'sacar',
              ids: item.ids,
              montoNuevo: datos.valor,
              motivo: datos.motivo,
            });
      if (!r.cambiado) toastMsg('Ya estaba así: no hubo nada que corregir');
      else if (datos.valor === 0) toastMsg('Movimiento anulado: la caja quedó en ' + fmt(cajaStore.saldoCaja));
      else toastMsg('Movimiento corregido: la caja quedó en ' + fmt(cajaStore.saldoCaja));
    } finally {
      guardandoDueno.value = false;
    }
  }

  /** Reparación guiada de un medio par llegado por sync. */
  async function repararHuerfano(traspasoId: string, modo: 'completar' | 'deshacer') {
    if (guardandoDueno.value) return;
    guardandoDueno.value = true;
    try {
      await capitalStore.repararTraspasoHuerfano(traspasoId, modo);
      toastMsg(modo === 'completar' ? 'Arreglado: la ganancia quedó en la tienda' : 'Arreglado: quedó deshecho');
    } catch (e) {
      mostrarError(e, { contexto: 'No se pudo arreglar' });
    } finally {
      guardandoDueno.value = false;
    }
  }

  /** Editar un gasto desde el historial único: abre el formulario y lo precarga. */
  async function editarGastoHistorial(id: string) {
    gastoAbierto.value = true;
    await nextTick();
    gastoFormRef.value?.editarGasto(id);
    document.getElementById('ref-gasto')?.scrollIntoView({ behavior: comportamientoScroll(), block: 'center' });
  }

  function eliminarGastoHistorial(id: string) {
    gastoFormRef.value?.eliminarGasto(id);
  }

  return {
    sacarForm,
    sacarSaco,
    maximoSacarSaco,
    fraseSacar,
    abrirRetirar,
    meterForm,
    dejarForm,
    dejarAbierto,
    guardandoDueno,
    gananciaParaDejar,
    fraseDejar,
    atajoDejar,
    sacarDinero,
    meterDinero,
    dejarGanancia,
    corrigiendoDueno,
    corregirDuenoAbierto,
    abrirCorregirDueno,
    resumenCorregirDueno,
    bloqueoCorregirDueno,
    guardarCorreccionDueno,
    repararHuerfano,
    editarGastoHistorial,
    eliminarGastoHistorial,
  };
}
