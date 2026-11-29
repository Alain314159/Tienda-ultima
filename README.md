# 🏪 Tienda Pro

Aplicación web progresiva (PWA) para gestión completa de tienda: ventas, compras, inventario por lotes, caja, patrimonio, socios, contabilidad y reportes. Funciona **100% offline** con datos locales (IndexedDB) y se puede instalar como app en el celular.

**Demo:** <https://alain314159.github.io/Tienda-ultima/>

---

## ✨ Qué hace

- **Ventas** con costo real por FIFO (lotes con costos distintos), cobro con vuelto y anulación con restauración de stock.
- **Compras e inventario** por lotes, con alertas de stock bajo y mermas.
- **Caja** con arqueos, **patrimonio** con capital y retiros, **socios** con reparto proporcional de ganancia.
- **Contabilidad completa:** balance con partida doble, estado de resultados, libro diario, balanza de comprobación, cierres y reportes en PDF.
- **Cuadre por turno** y **modo empleado** (solo Ventas, salida con PIN del dueño).
- **Sincronización opcional:** en la nube (Supabase, con Google) o por WiFi directo entre dos teléfonos.
- **Respaldos** automáticos, planos y cifrados (AES-256-GCM), y **actualizaciones OTA** manuales.

El detalle de cada módulo está en el [manual de usuario](docs/MANUAL-USUARIO.md).

---

## 📱 Instalar

- **APK Android (recomendado):** cada push a `main` deja el APK firmado como artifact de la run de GitHub Actions (`tiendapro-release-…`). Instálalo encima de la versión anterior (misma clave de firma); nunca desinstales antes, porque perderías los datos locales.
- **PWA:** abre la demo en Chrome/Edge y usa «Instalar aplicación»; en iPhone, Safari → Compartir → «Agregar a pantalla de inicio».

Detalle en [docs/INSTALACION.md](docs/INSTALACION.md).

---

## 🛠️ Desarrollo local

```bash
git clone https://github.com/Alain314159/Tienda-ultima.git
cd Tienda-ultima
npm install
npm run dev       # servidor de desarrollo
npm run build     # build de producción
npm test          # tests (Vitest)
npm run typecheck # tipos
npm run lint      # lint
```

Requisitos: Node.js 22, 24 o 26. Tutorial completo en [docs/COMO-EMPEZAR.md](docs/COMO-EMPEZAR.md); stack, estructura y base de datos en [docs/DESARROLLO.md](docs/DESARROLLO.md).

---

## 📚 Documentación

Toda la documentación vive en [`docs/`](docs/README.md), repartida en varios archivos (nunca en uno solo):

| Documento | Qué cubre |
| --- | --- |
| [docs/COMO-EMPEZAR.md](docs/COMO-EMPEZAR.md) | De cero a la app corriendo. |
| [docs/MANUAL-USUARIO.md](docs/MANUAL-USUARIO.md) | Guía de uso por módulo. |
| [docs/MODELO-DATOS.md](docs/MODELO-DATOS.md) | Esquema IndexedDB canónico (21 tablas, v12) y migraciones. |
| [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md) | Mapa C4, rutas, stores y flujo de un dato. |
| [docs/SINCRONIZACION.md](docs/SINCRONIZACION.md) | Sync en nube y por WiFi, conflictos y límites. |
| [docs/SEGURIDAD.md](docs/SEGURIDAD.md) | PIN, cifrado, qué datos salen del teléfono. |
| [docs/CONFIGURACION.md](docs/CONFIGURACION.md) | Scripts, variables de entorno y manifiesto PWA. |
| [docs/PRUEBAS.md](docs/PRUEBAS.md) | Suites de tests y checklist manual de PWA. |
| [docs/decisions/](docs/decisions/README.md) | Decisiones de arquitectura (ADR). |
| [CHANGELOG.md](CHANGELOG.md) | Cambios por versión (Keep a Changelog, SemVer). |

---

## 🔒 Privacidad

- **Sin servidores.** Todo se procesa en tu dispositivo; la única cuenta es tu Google, y solo para la sincronización en la nube (opcional).
- **Sin rastreo.** No hay analytics ni cookies de terceros.
- **PIN hasheado** (PBKDF2-SHA256) y **backups cifrados** (AES-256-GCM).

Detalle en [docs/SEGURIDAD.md](docs/SEGURIDAD.md).

---

## 🤝 Contribuir

Ver [CONTRIBUTING.md](CONTRIBUTING.md): cada cambio visible, de datos o de seguridad viaja en el mismo cambio con su documentación y su entrada en `CHANGELOG.md`.

---

## 📄 Licencia

Licencia propietaria. Copyright (c) 2026 Alain (Alain314159). Todos los derechos reservados: nadie puede usar, copiar, modificar ni distribuir este código sin la aprobación previa por escrito del autor. Ver [LICENSE](LICENSE).

---

## 👤 Autor

**Alain** · [@Alain314159](https://github.com/Alain314159)
