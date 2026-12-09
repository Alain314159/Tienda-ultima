/**
 * Regresión de privacidad: la demo pública no puede traer precargados
 * datos reales de contacto (hallazgo de la prueba en dos pestañas
 * 2026-12-09: «Mi tienda» venía con dirección real en Cuba, 5 teléfonos
 * reales y un enlace a un grupo de WhatsApp real).
 *
 * El código no distingue demo web de app real, así que los valores por
 * defecto son VACÍOS para todos: un usuario nuevo empieza con su tienda
 * vacía y rellena sus propios datos en Ajustes. La tienda real de Alain
 * no se ve afectada: sus datos viven en su IndexedDB, no en el código.
 *
 * Las aserciones son por PATRÓN (no por valor concreto) para que el test
 * siga cazando el problema aunque alguien cambie los valores por defecto
 * por otros datos reales: ningún número con formato de teléfono cubano
 * (8 dígitos) ni URL de WhatsApp en los campos de contacto por defecto,
 * y la lista de precios compartida con la config por defecto no incluye
 * bloque de contacto.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';

import { db } from '../src/db';
import { useConfigStore } from '../src/stores/useConfigStore';
import { useCompartir } from '../src/composables/useCompartir';
import { useProductosStore } from '../src/stores/useProductosStore';

beforeEach(async () => {
  setActivePinia(createPinia());
  await Promise.all([db.productos.clear(), db.lotes.clear(), db.config.clear()]);
});

// Móvil cubano: 8 dígitos seguidos (con o sin separadores habituales).
const TELEFONO_CUBANO = /\b\d[\d\s·\-()]{6,}\d\b/;
// Cualquier enlace de WhatsApp (grupo o wa.me), real o no: por defecto
// no debe haber ninguno.
const URL_WHATSAPP = /chat\.whatsapp\.com|wa\.me/i;

function camposContactoPorDefecto() {
  const config = useConfigStore();
  return [
    config.cfg.contactoDireccion,
    config.cfg.contactoTelefonos,
    config.cfg.contactoGrupoWa,
  ];
}

describe('privacidad: contacto por defecto sin datos reales', () => {
  it('los tres campos de contacto nacen vacíos', () => {
    const [direccion, telefonos, grupoWa] = camposContactoPorDefecto();
    expect(direccion).toBe('');
    expect(telefonos).toBe('');
    expect(grupoWa).toBe('');
  });

  it('ningún valor por defecto contiene un teléfono cubano', () => {
    for (const valor of camposContactoPorDefecto()) {
      expect(valor, `valor por defecto con pinta de teléfono: ${valor}`).not.toMatch(TELEFONO_CUBANO);
    }
  });

  it('ningún valor por defecto contiene un enlace de WhatsApp', () => {
    for (const valor of camposContactoPorDefecto()) {
      expect(valor, `valor por defecto con enlace de WhatsApp: ${valor}`).not.toMatch(URL_WHATSAPP);
    }
  });

  it('la lista de precios compartida con la config por defecto no expone contacto', async () => {
    const productos = useProductosStore();
    await db.productos.put({ id: 'p1', nombre: 'Café', precio: 160 });
    await productos.cargarProductos();

    const { generarTextoPrecios } = useCompartir();
    const texto = generarTextoPrecios();

    expect(texto).not.toContain('📍');
    expect(texto).not.toContain('📞');
    expect(texto).not.toContain('Únete a nuestro grupo');
    expect(texto).not.toMatch(URL_WHATSAPP);
    expect(texto).not.toMatch(TELEFONO_CUBANO);
  });
});
