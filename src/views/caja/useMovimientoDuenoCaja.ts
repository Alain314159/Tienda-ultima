/**
 * Movimiento del dueño en CajaView (ADR-0016, sin socios, 2026-12-22):
 * añadir inversión y retirar ganancias o inversión, sin selectores de
 * socio. Por dentro se escribe en las tablas de siempre
 * (`capital` sin socioId al añadir; `retiros` con los tipoRetiro de
 * siempre al retirar, ver registrarSalidaDueno), así que un teléfono en
 * la versión anterior y un respaldo viejo entienden las filas igual.
 *
 * Oleada 2 (capital, frentes 05/19): tercer movimiento «Capitalizar
 * ganancias» (monto manual, par enlazado, Deshacer), corregir
 * aporte/retiro/par desde el historial con el diálogo compartido de
 * abono/ajuste/arqueo, guard anti-doble-toque y aviso de cero de más
 * al añadir inversión. PIN solo si está activo, al guardar: retirar y
 * corregir (el diálogo compartido lo pide); capitalizar y añadir no
 * retiran efectivo y no lo piden.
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
import { EPSILON_DINERO } from '../../utils/dinero';
import { comportamientoScroll } from '../../utils/navegacion';
import type { DatosCorreccionRegistro } from '../../types/correcciones';
import type { CorregibleDueno } from './useHistorialCaja';

/**
 * Aviso de cero de más al añadir inversión (frente 19): solo con historia y un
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
    'Vas a añadir una inversión de ' +
    fmt(monto) +
    '. El efectivo en caja pasará a ' +
    fmt(m(n(saldoCaja) + n(monto))) +
    '. ¿Es correcto? Revisa si escribiste un cero de más.'
  );
}

/**
 * Frase de consecuencia de capitalizar ganancias, en vivo al escribir.
 * `gananciaDisponible` es la mostrada en la tarjeta (el máximo
 * capitalizable); `gananciaDespues`/`inversionDespues` son los sacos
 * tras capitalizar, que con inversión base negativa no se mueven 1:1
 * (parte del aporte rellena el hueco). Sin ellos, el caso normal.
 */
export function fraseDejarGanancia(datos: {
  monto: number;
  gananciaDisponible: number;
  inversion: number;
  saldoCaja: number;
  gananciaDespues?: number;
  inversionDespues?: number;
}): string {
  const monto = m(n(datos.monto));
  if (!(monto > 0)) return 'Escribe el monto de ganancia que quieres capitalizar.';
  if (monto > n(datos.gananciaDisponible) + EPSILON_DINERO) {
    return (
      'El monto máximo a capitalizar es ' +
      fmt(Math.max(0, n(datos.gananciaDisponible))) +
      ', equivalente a la ganancia disponible.'
    );
  }
  let frase =
    'La ganancia disponible quedará en ' +
    fmt(m(datos.gananciaDespues ?? n(datos.gananciaDisponible) - monto)) +
    ' y la inversión aumentará a ' +
    fmt(m(datos.inversionDespues ?? n(datos.inversion) + monto)) +
    '. El efectivo en caja no cambia: seguirá en ' +
    fmt(datos.saldoCaja) +
    '.';
  if (monto > Math.max(0, n(datos.saldoCaja))) {
    frase += ' Parte de esa ganancia aún está en mercancía o cuentas por cobrar; puede capitalizarse igualmente.';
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
  /** Origen elegido al retirar: ganancias o inversión, nunca mezclado. */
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
      'Después del retiro: ganancia disponible ' +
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
        ' El retiro máximo hoy es ' +
        fmt(maximoSacarSaco.value) +
        ' en efectivo; el resto del saldo está en mercancía o cuentas por cobrar.';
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

  // Capitalizable = la «Ganancia disponible» de la tarjeta, misma
  // fuente (`gananciaCapitalizable`), nunca la bruta interna.
  const gananciaParaDejar = computed(() => capitalStore.gananciaCapitalizable);
  const fraseDejar = computed(() => {
    const monto = nDinero(dejarForm.value.monto);
    const despues = sacosDueno(
      capitalStore.gananciaDisponible - monto,
      capitalStore.capitalDisponible - capitalStore.fantasmaDejado + monto
    );
    return fraseDejarGanancia({
      monto,
      gananciaDisponible: capitalStore.gananciaCapitalizable,
      inversion: capitalStore.inversionDisponible,
      saldoCaja: cajaStore.saldoCaja,
      gananciaDespues: despues.ganancia,
      inversionDespues: despues.inversion,
    });
  });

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
      toastMsg('Inversión añadida');
    } catch (e) {
      mostrarError(e, { contexto: 'No se pudo añadir la inversión' });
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
        tono: 'ok',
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
        'Ganancias capitalizadas: ' + fmt(r.monto),
        TOAST.OK,
        'Deshacer',
        () => {
          void (async () => {
            try {
              await capitalStore.deshacerDejarGanancia(r.traspasoId);
              toastMsg('Capitalización deshecha: el importe volvió a la ganancia disponible');
            } catch (e) {
              mostrarError(e, { contexto: 'No se pudo deshacer' });
            }
          })();
        },
        8000
      );
    } catch (e) {
      mostrarError(e, { contexto: 'No se pudieron capitalizar las ganancias' });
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

  /** Frase viva del diálogo: consecuencia sobre el efectivo en caja. */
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
        ? 'El importe volverá a la ganancia disponible. El efectivo en caja seguirá en ' +
            fmt(cajaStore.saldoCaja) +
            '.'
        : 'Quedarán capitalizados ' +
            fmt(valor) +
            ' de ganancias. El efectivo en caja seguirá en ' +
            fmt(cajaStore.saldoCaja) +
            ': no se mueve efectivo.';
    }
    if (cajaDespues < -EPSILON_DINERO) {
      return (
        'No es posible: el efectivo en caja es ' +
        fmt(Math.max(0, cajaStore.saldoCaja)) +
        ' y ese importe ya se gastó o se retiró.'
      );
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
      // Mismo máximo que el store: ganancia disponible mostrada sin
      // este par (fuera su mitad retiro y su mitad inversión de la
      // base, sin contar dos veces el fantasma de un medio par).
      const enCapital = m(
        capitalStore.capital.filter((x) => x.traspasoId === item.traspasoId).reduce((sum, x) => sum + n(x.monto), 0)
      );
      const enRetiros = m(
        capitalStore.retiros.filter((r) => r.traspasoId === item.traspasoId).reduce((sum, r) => sum + n(r.monto), 0)
      );
      const fantasmaDeEstePar = Math.max(0, m(enCapital - enRetiros));
      const baseSinPar = m(
        capitalStore.capitalDisponible -
          capitalStore.fantasmaDejado -
          enCapital +
          Math.min(capitalStore.fantasmaDejado, fantasmaDeEstePar)
      );
      const maximo = sacosDueno(capitalStore.gananciaDisponible + enRetiros, baseSinPar).ganancia;
      return valor > maximo + EPSILON_DINERO
        ? 'El monto máximo a capitalizar es ' + fmt(Math.max(0, maximo)) + ', equivalente a la ganancia disponible.'
        : null;
    }
    const cajaDespues =
      item.tipo === 'meter'
        ? m(cajaStore.saldoCaja + (valor - item.monto))
        : m(cajaStore.saldoCaja + item.monto - valor);
    if (cajaDespues < -EPSILON_DINERO)
      return (
        'No es posible: el efectivo en caja es ' +
        fmt(Math.max(0, cajaStore.saldoCaja)) +
        ' y ese importe ya se gastó o se retiró.'
      );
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
        if (valor > maximo + EPSILON_DINERO) {
          return (
            'El monto supera ' +
            (esCapital ? 'la inversión' : 'la ganancia disponible') +
            ': este retiro se cargó solo a ese saldo y puede corregirse hasta un máximo de ' +
            fmt(maximo) +
            '. Escribe ese monto o uno menor.' +
            (esCapital && sacosExcl.perdida > 0
              ? ' Hay ' +
                fmt(sacosExcl.perdida) +
                ' de pérdida registrada: la inversión disponible es menor que el importe aportado.'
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
      else if (datos.valor === 0)
        toastMsg('Movimiento anulado: el efectivo en caja quedó en ' + fmt(cajaStore.saldoCaja));
      else toastMsg('Movimiento corregido: el efectivo en caja quedó en ' + fmt(cajaStore.saldoCaja));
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
      toastMsg(modo === 'completar' ? 'Registro completado: ganancias capitalizadas' : 'Registro deshecho');
    } catch (e) {
      mostrarError(e, { contexto: 'No se pudo resolver el registro incompleto' });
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
