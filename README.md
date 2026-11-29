# 🏪 Tienda Pro

Aplicación web progresiva (PWA) para gestión completa de tienda: ventas, compras, inventario por lotes, caja, patrimonio, socios, contabilidad y reportes. Funciona 100% offline con datos locales (IndexedDB) y se puede instalar como app en el celular.

**Demo:** https://alain314159.github.io/Tienda-ultima/

---

## ✨ Características

### 📊 Dashboard

- Saldo de caja, valor de inventario, ventas y ganancia del período
- Gráfico de ventas vs ganancia (últimos 6 meses)
- Top productos más rentables
- **Detección de anomalías** con niveles (baja / media / alta)
- Accesos rápidos a las operaciones más usadas

### 🛒 Ventas

- Búsqueda de productos por nombre o código
- Carrito con cantidades y precios editables
- **Costo real por FIFO** (respeta lotes con costos distintos)
- Cálculo automático de ganancia por venta
- Cobro con cálculo de vuelto
- Anulación con restauración de stock

### 📦 Compras

- Registro de compras con costo unitario
- Creación automática de lotes
- Edición y eliminación (solo si el lote no tiene ventas)
- Historial completo

### 🏷️ Productos e Inventario

- Gestión de productos con unidad de medida (kg, lb, u, etc.)
- Control de stock por lotes con costo específico
- Alertas de stock bajo y agotado
- Merma / ajuste con cálculo de pérdida real
- Valor del inventario en tiempo real

### 💰 Caja

- Saldo acumulativo con desglose completo
- Arqueo con detección de faltantes / sobrantes
- Alertas de caja negativa

### 💎 Patrimonio

- Capital, aportes y retiros
- Ganancias acumuladas
- Disponible para retiro
- Historial de movimientos

### 👥 Socios

- CRUD de socios con porcentaje de participación
- **Reparto de ganancia neta** proporcional al porcentaje
- Registro automático en retiros y caja
- Historial de distribuciones

### 💵 Gastos operativos

- Categorías: Luz, Agua, Alquiler, Internet, Transporte, Publicidad, Mantenimiento, Limpieza, Otros
- Método de pago: efectivo, transferencia, tarjeta
- Vinculación automática con caja
- Afecta la ganancia neta

### 📈 Contabilidad

- **Balance general** con partida doble (activos: caja e inventario; patrimonio: capital, resultado histórico y retiros)
- **Estado de resultados del período** en el Resumen del Cuadre (ingresos, COGS, bruta, gastos, mermas, neta)
- **Libro diario** con asientos automáticos por cada movimiento
- **Balanza de comprobación** (debe = haber)
- Cierres de período con desglose completo

> El Libro Diario es histórico (todos los asientos desde el inicio) y no se filtra por período. No hay reporte de flujo de caja ni pantalla de cuentas por pagar: la base guarda una tabla de pasivos, pero no hay forma de ver, crear o pagar deudas desde la app.

### 📄 Reportes

- Cuadre por período personalizable (día / mes / rango)
- Tabla consolidada por producto **con desglose por costo/precio**
- Alineación con el dashboard cuando usas "Período actual" (ventas, compras y margen; la Ganancia del dashboard es la disponible acumulada, no la neta del período)
- **Exportar PDF profesional**:
  - Página 1: resumen financiero + situación + reparto socios
  - Página 2+: tabla única consolidada con subfilas por lote
  - Footer en todas las páginas

### 🔔 Sistema

- **Notificaciones push** (stock bajo, hora de arqueo, anomalías críticas, cierre pendiente)
- **PWA instalable** con soporte offline
- Tema claro / oscuro
- PIN de seguridad para operaciones sensibles
- Backup automático local + exportar / importar respaldo
- Sincronización en la nube (Supabase) y por WiFi entre dispositivos
- Consola de desarrollo (Eruda) activable desde Ajustes

---

## 🚀 Tecnologías

- **Vue 3.5 + TypeScript** — framework principal, todo el código en TS
- **`<script setup>` + Pinia** — Composition API en toda la app
- **Vite 8** — bundler y dev server
- **Dexie.js 4** — wrapper de IndexedDB para datos locales (tipado)
- **Vue Router 5** — navegación con lazy loading (hash history)
- **vue-sonner** — toasts
- **reka-ui** — modales accesibles (focus trap, Escape)
- **Zod** — validación de esquemas
- **VueUse** — composables utilitarios (online, watchDebounced, useSwipe, …)
- **Chart.js + vue-chartjs** — gráficos declarativos y reactivos (chunks diferidos)
- **MiniSearch** — búsqueda global con tolerancia a errores de tipeo
- **@lucide/vue** — iconos como componentes (tree-shaken, sin `v-html`; sustituye a
  `lucide-vue-next`, que quedó depreciado en 1.0.0)
- **jsPDF + autoTable** — generación de PDF
- **vite-plugin-pwa** — soporte PWA con Service Worker
- **Capacitor 8** — empaquetado APK Android + notificaciones nativas

Datos locales primero: **todo vive en el navegador.** La sincronización opcional usa Supabase (nube) y WiFi directo entre dispositivos.

---

## 📱 Instalación como app

**APK Android (recomendado):** cada push a las ramas de entrega corre el pipeline completo (tests → build → deploy) y deja el **APK firmado** como artifact de la run. Descárgalo desde _Actions → Tests, Build & Deploy → artifact `tiendapro-release-…`_ e instálalo en el teléfono (permitir "orígenes desconocidos"). También funciona el clásico PWA:

1. Abre la demo en Chrome o Edge desde el celular
2. Menú del navegador → **"Instalar aplicación"** o **"Agregar a pantalla de inicio"**
3. La app se abre en modo standalone (sin barra del navegador)
4. Funciona offline
5. Las notificaciones del sistema quedan disponibles

**En iPhone (Safari):** Compartir → "Agregar a pantalla de inicio". Las notificaciones requieren iOS 16.4+.

### 🔏 Firma del APK

El APK de entrega se firma con un keystore dedicado (PKCS12, RSA 2048) que vive como secrets de GitHub Actions (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) — nunca en el repo, que es público. El job `apk` verifica con `apksigner` que el certificado sea el de la tienda antes de publicar el artifact.

**Importante:** Android solo acepta actualizaciones firmadas con la MISMA clave. Guarda una copia del keystore y su contraseña fuera del repo (por ejemplo, en tu nube personal); sin él no se podrá actualizar la app instalada.

Build firmado en local (con el keystore a mano):

```bash
export TIENDA_KEYSTORE=ruta/al/tienda-pro-release.keystore
export TIENDA_STORE_PASS='…' TIENDA_KEY_ALIAS=tiendapro TIENDA_KEY_PASS='…'
npm run apk:release
```

Sin esas variables, `assembleRelease` cae a firma debug (solo para pruebas locales: no se puede actualizar una instalación release con un APK debug-firmado).

---

## 🛠️ Desarrollo local

```bash
# Clonar
git clone https://github.com/Alain314159/Tienda-ultima.git
cd Tienda-ultima

# Instalar dependencias
npm install

# Servidor de desarrollo
npm run dev

# Build de producción
npm run build

# Preview del build
npm run preview

# Tests (unitarios + montaje de la app)
npm test

# Verificación de tipos (vue-tsc)
npm run typecheck

# Lint (ESLint + Stylelint) y formato (Prettier)
npm run lint
npm run lint:css
npm run format
```

---

## 📂 Estructura

```
Tienda-ultima/
├── .github/workflows/       # Deploy automático a GitHub Pages + APK
├── public/                   # Iconos PWA
├── src/
│   ├── App.vue               # Shell de la app (script setup)
│   ├── main.ts               # Entry point + SW + botón back nativo
│   ├── db.ts                 # Dexie tipado (TiendaProDB, versiones 1-12)
│   ├── types/                # Interfaces de dominio (Producto, Venta, ...)
│   ├── constants.ts          # Constantes globales
│   ├── insights.ts           # Motor de recomendaciones
│   ├── router/               # Rutas con lazy loading
│   ├── sync/                 # Sincronización (nube Supabase + WiFi directo)
│   ├── stores/               # Pinia: un store por responsabilidad
│   │   ├── useUIStore        # Modales, confirm/prompt, PIN
│   │   ├── useConfigStore    # Configuración
│   │   ├── useProductos/Lotes/Ventas/Compras/Ajustes/
│   │   ├── useCaja/Capital/Gastos/Cierres
│   │   ├── useBackupStore    # Export/import/cifrado
│   │   ├── useNubeStore      # Estado de sync en la nube
│   │   ├── useNotificaciones # Notificaciones nativas
│   │   └── useInsightsStore  # Recomendaciones
│   ├── composables/          # useGestos, useHistorial, useGraficos,
│   │                         # useCobro, useCompartir, useCuadre, ...
│   ├── components/           # AjustesModal, BottomNav, SheetMas, ...
│   ├── views/                # 8 vistas (dashboard, ventas, compras, ...)
│   ├── services/             # fifo, fechas, pdf, backup, logger, ...
│   ├── utils/                # numero, formato, id, toast, navegacion
│   └── styles.css
├── tests/                    # vitest (db + montaje completo de la app)
├── supabase/                 # Migración de sincronización en la nube
├── tsconfig.json
└── vite.config.ts
```

---

## 🗄️ Modelo de datos

La app usa **IndexedDB** a través de Dexie con 20 tablas (versión 11):

| Tabla            | Propósito                                |
| ---------------- | ---------------------------------------- |
| `productos`      | Catálogo de productos                    |
| `lotes`          | Lotes de inventario con costo específico |
| `ventas`         | Ventas con items y lotes usados          |
| `compras`        | Compras registradas                      |
| `ajustes`        | Mermas y sobrantes                       |
| `arqueos`        | Arqueos de caja                          |
| `movCaja`        | Movimientos de caja                      |
| `cierres`        | Cierres de período                       |
| `capital`        | Aportes de capital                       |
| `retiros`        | Retiros de ganancia                      |
| `socios`         | Socios con porcentaje                    |
| `distribuciones` | Reparto de ganancias                     |
| `gastos`         | Gastos operativos con categoría          |
| `asientos`       | Libro diario (partida doble)             |
| `pasivos`        | Cuentas por pagar                        |
| `auditorias`     | Auditorías físicas de inventario         |
| `config`         | Configuración y backups                  |
| `cambios`        | Registro de cambios para sincronización  |
| `descartes`      | Versiones que perdieron un conflicto     |
| `syncMeta`       | Cursores y estado de la sincronización   |

De estas, **15 viajan en la sincronización** (productos, lotes, ventas, compras, ajustes, arqueos, movCaja, cierres, capital, retiros, socios, distribuciones, gastos, pasivos y auditorias). No viajan: los asientos (se reconstruyen en cada dispositivo), la configuración (por teléfono) ni el registro de transporte. Ver [docs/SINCRONIZACION.md](docs/SINCRONIZACION.md).

---

## 📊 Lógica de costos (FIFO)

Cada venta descuenta del **lote más antiguo con stock disponible** (First In, First Out). Esto garantiza:

- Costo de venta real por lote
- Ganancia exacta por venta
- Valor de inventario fiel a la realidad

Ejemplo:

```
Compra 1: 10 kg a $5  (lote A)
Compra 2: 10 kg a $8  (lote B)

Venta: 15 kg a $12
→ 10 kg del lote A ($50) + 5 kg del lote B ($40)
→ Costo total: $90 · Ingreso: $180 · Ganancia: $90
```

---

## 🔒 Privacidad

- **Sin servidores.** Todo se procesa en tu dispositivo.
- **Sin cuentas propias.** La única cuenta es tu Google, y solo para la sincronización en la nube (opcional).
- **Sin rastreo.** No hay analytics ni cookies de terceros.
- **Tus datos son tuyos.** Puedes exportarlos e importarlos cuando quieras.
- **PIN hasheado.** El PIN de seguridad se guarda como hash PBKDF2-SHA256 (nunca en claro).
- **Backups cifrados.** AES-256-GCM con derivación PBKDF2 de 600k iteraciones.
- **Auditoría.** Ver [docs/AUDITORIA-2026-10.md](docs/AUDITORIA-2026-10.md) para el informe completo de seguridad y calidad.

---

## 🤝 Contribuir

1. Fork del repo
2. Crea una rama (`git checkout -b feature/nueva-funcionalidad`)
3. Commit (`git commit -m 'Agrega nueva funcionalidad'`)
4. Push (`git push origin feature/nueva-funcionalidad`)
5. Abre un Pull Request

---

## 📄 Licencia

Licencia propietaria. Copyright (c) 2026 Alain (Alain314159). Todos los derechos reservados: nadie puede usar, copiar, modificar ni distribuir este código sin la aprobación previa por escrito del autor. Ver [LICENSE](LICENSE).

---

## 👤 Autor

**Alain** · [@Alain314159](https://github.com/Alain314159)

---

<p align="center">
  Hecho para tiendas que quieren control real de su negocio.
</p>
