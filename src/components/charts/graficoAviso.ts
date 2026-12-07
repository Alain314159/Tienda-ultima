/**
 * Aviso de los gráficos del Dashboard cuando el vendor no carga (W-P4).
 *
 * Un solo componente para `loadingComponent` y `errorComponent`:
 * `defineAsyncComponent` le pasa el error de carga como prop `error` al
 * componente de error, y nada al de carga. Sin error = «Cargando…»; con
 * error = el aviso claro con el patrón del PDF («la primera vez necesita
 * internet»). Vive en un archivo aparte (no en DashboardView.vue) porque
 * la regla `vue/one-component-per-file` no admite `defineComponent` dentro
 * del SFC. Se renderiza con `h()`: no necesita compilador de plantillas.
 */
import { defineComponent, h } from 'vue';

/** Mensaje del patrón PDF: «la primera vez necesita internet». */
export const MENSAJE_GRAFICOS_SIN_INTERNET =
  'Los gráficos necesitan internet la primera vez: conéctate una vez y después funcionan sin internet.';

export const GraficoAviso = defineComponent({
  name: 'GraficoAviso',
  props: {
    /** Error de carga (solo lo recibe el errorComponent). */
    error: { type: [Error, Object, String], default: null },
  },
  setup(props) {
    return () => h('p', { class: 'chart-aviso' }, props.error ? MENSAJE_GRAFICOS_SIN_INTERNET : 'Cargando gráficos…');
  },
});
