/**
 * Socios, reparto de ganancia y retiro/aporte de CajaView (oleada 4:
 * extraído de la vista, sin cambio de comportamiento).
 */
import { ref, computed, nextTick, type Ref } from 'vue';
import type GastoForm from '../../components/GastoForm.vue';
import { n, m } from '../../utils/numero';
import { fmt } from '../../utils/formato';
import { genId } from '../../utils/id';
import { P } from '../../utils/persistencia';
import { db } from '../../db';
import { useCapitalStore } from '../../stores/useCapitalStore';
import { useSociosStore, calcularMontosReparto } from '../../stores/useSociosStore';
import { useUIStore } from '../../stores/useUIStore';
import { recargarStoresRefs } from '../../stores/recarga';
import { socioSchema, validar } from '../../schemas/index';
import { TOAST } from '../../constants';
import { toastMsg } from '../../utils/toast';
import { comportamientoScroll } from '../../utils/navegacion';

export function useSociosCaja(deps: {
  socioForm: Ref<{ editId: string; nombre: string; porcentaje: string; aporte: string }>;
  socioFormAbierto: Ref<boolean>;
  gastoAbierto: Ref<boolean>;
  gastoFormRef: Ref<InstanceType<typeof GastoForm> | null>;
}) {
  const { socioForm, socioFormAbierto, gastoAbierto, gastoFormRef } = deps;
  const ui = useUIStore();
  const capitalStore = useCapitalStore();
  const sociosStore = useSociosStore();
  const sociosActivos = computed(() => sociosStore.sociosActivos);
  const sumaPorcentajes = computed(() => sociosStore.sumaPorcentajes);

  // ===== FORMULARIO DE SOCIO (local a la vista) =====
  // Oleada 2: el formulario de socio es ocasional; si ya hay socios
  // arranca colapsado (se decide tras la carga de onMounted) y lo
  // diario (merma/gastos/arqueo) va primero en la pantalla. Sin socios
  // se muestra para crear el primero; al editar un socio se abre solo.
  // (socioForm/socioFormAbierto se declaran arriba, junto a los demás
  // formularios plegables, porque onMounted los lee.)
  const socioFormVisible = computed(() => socioFormAbierto.value || !!socioForm.value.editId);

  function resetSocio() {
    socioForm.value = { editId: '', nombre: '', porcentaje: '', aporte: '' };
  }

  async function guardarSocio() {
    const f = socioForm.value;
    // C-P4 (lote r15): la validación de campos vive en socioSchema: la
    // vista ya no valida a mano (nombre, porcentaje 0-100, aporte finito
    // >= 0). Quedan aquí las reglas de negocio: duplicado, suma <= 100%
    // y aporte inicial inmutable en edición.
    const v = validar(socioSchema, { nombre: f.nombre, porcentaje: f.porcentaje, aporte: f.aporte });
    if (!v.ok) return toastMsg(v.error, TOAST.BAD);
    const nombre = v.data.nombre;
    const pct = v.data.porcentaje;
    const aporte = v.data.aporte;
    const dup = sociosStore.socios.find(
      (x) => (x.nombre || '').toLowerCase() === nombre.toLowerCase() && x.id !== f.editId
    );
    if (dup) return toastMsg('Ya existe ese socio', TOAST.BAD);
    // P19 (HITO 3): la suma de porcentajes no puede superar 100% — ni al
    // crear ni al editar (el reparto ya exige exactamente 100% para
    // ejecutar; aquí se frena antes, al guardar el socio).
    const sumaTras = m(
      sociosStore.sociosActivos.filter((x) => x.id !== f.editId).reduce((s, x) => s + n(x.porcentaje), 0) + pct
    );
    if (sumaTras > 100.01)
      return toastMsg('Los porcentajes no pueden superar 100% (quedaría ' + sumaTras + '%)', TOAST.BAD);
    if (f.editId) {
      const o = sociosStore.socios.find((x) => x.id === f.editId);
      // El aporte inicial es un hecho contable (Caja↔Capital): editarlo movería
      // el saldo de caja sin que entre o salga un peso. Para ajustar capital
      // existe "Aporte adicional" (o un retiro de capital). El input está
      // deshabilitado en edición; esto es la red de seguridad.
      if (o && Math.abs(n(o.aporte) - aporte) > 0.009)
        return toastMsg(
          'El aporte inicial no se puede editar (afecta la caja). Registra un aporte adicional o elimina y crea el socio de nuevo.',
          TOAST.BAD
        );
      await P(db.socios, { ...o, nombre, porcentaje: pct, aporte });
      // El asiento del aporte inicial lleva el nombre del socio: al
      // renombrarlo hay que regenerarlo (mismo mecanismo que el alta).
      await recargarStoresRefs([{ tabla: 'socios', id: f.editId }], 'socios', 'asientos');
      toastMsg('Socio actualizado');
    } else {
      const nuevoId = genId('so');
      await P(db.socios, {
        id: nuevoId,
        nombre,
        porcentaje: pct,
        aporte,
        fecha: new Date().toISOString(),
        activo: true,
      });
      // E9 (parte 1): el aporte inicial es un asiento del libro diario
      // (Caja↔Capital); sin regenerar, el libro no lo veía hasta la
      // próxima regeneración completa.
      await recargarStoresRefs([{ tabla: 'socios', id: nuevoId }], 'socios', 'asientos');
      toastMsg('Socio agregado');
    }
    resetSocio();
  }

  function editarSocio(id: string) {
    const s = sociosStore.socios.find((x) => x.id === id);
    if (!s) return;
    socioForm.value = {
      editId: id,
      nombre: s.nombre,
      porcentaje: String(s.porcentaje || ''),
      aporte: String(s.aporte || ''),
    };
    socioFormAbierto.value = true;
    window.scrollTo(0, 0);
  }

  function eliminarSocio(id: string) {
    const s = sociosStore.socios.find((x) => x.id === id);
    if (!s) return;
    const aporte = n(s.aporte);
    ui.confirmar({
      titulo: 'Eliminar socio',
      msg:
        aporte > 0
          ? 'Eliminar a "' +
            s.nombre +
            '"? Su aporte de ' +
            fmt(aporte) +
            ' queda en el negocio como capital (la caja NO cambia). Las distribuciones previas se conservan.'
          : 'Eliminar a "' + s.nombre + '"? Las distribuciones previas se conservan.',
      onOk: async () => {
        try {
          // El store conserva el aporte como movimiento de capital (caja intacta)
          await sociosStore.eliminarSocio(id);
          toastMsg('Socio eliminado');
        } catch (e) {
          toastMsg('Error: ' + (e instanceof Error ? e.message : String(e)), TOAST.BAD);
        }
      },
    });
  }

  // ===== REPARTO DE GANANCIA =====
  const repartoForm = ref({ monto: '', concepto: '' });

  // P3 (HITO 3): el preview usa la misma regla que registrarReparto
  // (calcularMontosReparto): el residuo del redondeo va al socio de
  // mayor porcentaje y la suma del preview es exactamente el monto.
  const repartoPreview = computed(() => {
    const monto = n(repartoForm.value.monto);
    if (!(monto > 0) || !sociosActivos.value.length) return [];
    return calcularMontosReparto(monto, sociosActivos.value).map((r) => ({
      socio: sociosActivos.value.find((s) => s.id === r.socioId) || sociosActivos.value[0],
      monto: r.monto,
    }));
  });
  const repartoPreviewTotal = computed(() => m(repartoPreview.value.reduce((s, p) => s + n(p.monto), 0)));

  function repartirGanancia() {
    const monto = n(repartoForm.value.monto);
    const concepto = (repartoForm.value.concepto || '').trim() || 'Reparto de ganancia';
    // Pre-checks de UX contra el snapshot (feedback inmediato); la validación
    // autoritativa con datos FRESCOS vive en sociosStore.registrarReparto
    // DENTRO de la transacción (#16 red-team: otra pestaña podía editar
    // socios/retirar entre este check y la escritura)
    if (monto <= 0) return toastMsg('Monto inválido', TOAST.BAD);
    if (!sociosActivos.value.length) return toastMsg('Sin socios activos', TOAST.BAD);
    if (monto > capitalStore.gananciaDisponible + 0.01)
      return toastMsg('Máximo ' + fmt(capitalStore.gananciaDisponible), TOAST.BAD);
    if (Math.abs(sumaPorcentajes.value - 100) > 0.01)
      return toastMsg('Los porcentajes deben sumar 100% (actual: ' + sumaPorcentajes.value + '%)', TOAST.BAD);
    ui.pedirPin(async () => {
      try {
        await sociosStore.registrarReparto(monto, concepto);
        repartoForm.value = { monto: '', concepto: '' };
        toastMsg(`Repartido ${fmt(monto)}`);
      } catch (e) {
        toastMsg(e instanceof Error ? e.message : String(e), TOAST.BAD);
      }
    });
  }

  // ===== RETIRO / APORTE (formularios locales a la vista, C-P6 lote r15:
  // antes vivían en useCapitalStore y los tests de stores arrastraban
  // estado de UI; el store ahora recibe los valores como parámetros) =====
  const retiroForm = ref({ monto: '', concepto: '', tipo: 'ganancia', socioId: '' });
  const aporteForm = ref({ monto: '', nota: '', socioId: '' });

  function registrarRetiro() {
    // Sacar dinero de la caja: mismo PIN que el reparto (antes el reparto lo
    // pedía y el retiro no — inconsistencia)
    ui.pedirPin(async () => {
      try {
        await capitalStore.registrarRetiro({ ...retiroForm.value, socioId: retiroForm.value.socioId || null });
        retiroForm.value = { monto: '', concepto: '', tipo: 'ganancia', socioId: '' };
        ui.retiroAbierto = false;
        toastMsg('Retiro registrado');
      } catch (e) {
        toastMsg(e instanceof Error ? e.message : String(e), TOAST.BAD);
      }
    });
  }

  async function registrarAporte() {
    try {
      await capitalStore.registrarAporte({ ...aporteForm.value });
      aporteForm.value = { monto: '', nota: '', socioId: '' };
      ui.aporteAbierto = false;
      toastMsg('Aporte registrado');
    } catch (e) {
      toastMsg(e instanceof Error ? e.message : String(e), TOAST.BAD);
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
    socioFormVisible,
    repartoForm,
    repartoPreview,
    repartoPreviewTotal,
    retiroForm,
    aporteForm,
    resetSocio,
    guardarSocio,
    editarSocio,
    eliminarSocio,
    repartirGanancia,
    registrarRetiro,
    registrarAporte,
    editarGastoHistorial,
    eliminarGastoHistorial,
  };
}
