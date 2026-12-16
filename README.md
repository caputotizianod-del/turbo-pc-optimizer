# ⚡ TURBO PC — Ultimate Game Optimizer (Edición Universal)

**TURBO PC — Ultimate Game Optimizer** es una aplicación universal, potente, segura y 100% honesta para **Windows 10 y Windows 11** que analiza toda tu PC, detecta qué está frenando realmente el rendimiento, optimiza Windows y cualquier juego instalado de forma **100% reversible** y muestra únicamente datos reales del sistema (sin inventar números ni prometer FPS irreales).

---

## 🎯 Filosofía de Seguridad y Honestidad

- **Cero humo y cero métricas inventadas**: Lectura real mediante `WMI/CIM`, `powercfg`, `nvidia-smi`, contadores `WDDM`, `SMART`, `fsutil` y el Registro de Windows.
- **100% Reversible**: Todo cambio queda respaldado en `backup_pre_extremo.json`, copias `.reg`, `GameProfilesBackups/` y `historial_cambios.json`. Con el botón **“RESTAURAR PC ORIGINAL”** volvés al estado exacto previo en un clic.
- **Límites estrictos de seguridad**:
  - Jamás modifica automáticamente `BIOS`, `bcdedit`, `HPET`, voltajes, curvas de ventiladores ni overclock.
  - Jamás toca procesos críticos de Windows, antivirus (Windows Defender), Firewall, Windows Update, audio, red, drivers ni anti-cheats (`Vanguard`, `EasyAntiCheat`, `BattlEye`, `FACEIT`, `RICOCHET`).
  - Jamás cierra juegos abiertos ni launchers activos durante una partida.
  - Jamás borra archivos personales, partidas guardadas, skins ni programas sin tu confirmación explícita (todo archivo pesado eliminado por el usuario pasa primero **7 días** por la **Papelera Segura**).

---

## 🚀 Flujo Único: Un Solo Botón Principal “OPTIMIZAR TODO”

Al presionar **“OPTIMIZAR TODO”** en el Dashboard, la aplicación ejecuta automáticamente y en orden las **8 etapas universales**:

1. **Analizar la PC**: Relevamiento completo de CPU, RAM, XMP/EXPO, GPU, discos, Windows, red y juegos.
2. **Crear backup y Punto de Restauración**: Genera `backup_pre_extremo.json`, exporta llaves `.reg` y crea un Punto de Restauración oficial de Windows si corre como Administrador.
3. **Optimizar Windows**:
   - **Rendimiento**: Activa plan Alto Rendimiento o Rendimiento Extremo (en PC de escritorio o notebook enchufada), evita ahorros innecesarios en CPU/USB/PCIe/disco, depura Working Set de procesos inactivos y cierra solo procesos secundarios seguros.
   - **Inicio**: Clasifica programas de arranque por impacto (`Alto`, `Medio`, `Bajo`), desactiva los innecesarios de forma reversible y lista tareas programadas de terceros únicamente como recomendación.
   - **Efectos visuales**: Configura Windows en mejor rendimiento conservando nitidez tipográfica ClearType y miniaturas de imágenes.
   - **Servicios**: Pasa a Manual únicamente servicios opcionales seguros (sin tocar seguridad, audio, red ni almacenamiento).
   - **Privacidad**: Desactiva ID de publicidad, sugerencias y apps UWP innecesarias en segundo plano sin afectar Windows Defender ni Firewall.
4. **Optimizar almacenamiento**: Limpia temporales, cachés de navegadores, miniaturas bloqueadas viejas, logs WER, crash dumps y restos de Windows Update, preservando shaders gráficos; verifica `TRIM` en SSD/NVMe y alerta sobre juegos en HDD.
5. **Optimizar red**: Desactiva ahorro energético del adaptador activo, detecta Wi-Fi vs Ethernet y ofrece DNS rápidos únicamente con tu confirmación explícita.
6. **Optimizar GPU (GPU Tuner Universal)**: Configura Game Mode, Optimizaciones para Juegos en Ventana (DXGI Flip Model + VRR), desactiva GameDVR en segundo plano y prepara la guía específica según tu GPU (**NVIDIA**, **AMD** o **Intel**).
7. **Detectar y configurar juegos**: Detecta cualquier juego instalado, respeta si está abierto y aplica su perfil universal con backup previo.
8. **Informe final real**: Muestra exactamente qué optimizó, qué omitió y por qué, junto con espacio liberado real, RAM liberada real, procesos optimizados, inicios desactivados y juegos optimizados.

---

## 🖥️ Interfaz Limpia (5 Secciones Sin Saturación)

1. **Dashboard**: Estado actual (`✅ SISTEMA OPTIMIZADO`, `⚠️ NECESITA OPTIMIZAR`, `❌ OPTIMIZACIÓN CRÍTICA RECOMENDADA`), puntaje de salud `0–100`, última optimización, cuello de botella detectado, **IA de Diagnóstico y Explicaciones Honestas**, **Asistente XMP / EXPO** y botón gigante **“OPTIMIZAR TODO”**.
2. **Mis Juegos**: Detección universal desde **Steam**, **Epic Games**, **Riot Client**, **Battle.net**, **Ubisoft Connect**, **GOG Galaxy**, **EA App**, **Xbox / Microsoft Store**, carpetas manuales y archivos `.exe`. Clasificación automática y manual (`Competitivo / esports`, `AAA / juego pesado`, `Liviano / indie`, `Emulador o juego viejo`) y 4 perfiles universales (**Competitivo**, **Equilibrado**, **Visual**, **Máximo Rendimiento**).
3. **Diagnóstico Real**: Verificación en vivo de CPU por núcleo, RAM y velocidad XMP/EXPO, **GPU Tuner Universal** (con descarga oficial y lanzador verificado de instalación limpia), discos (`NVMe`/`SSD`/`HDD`, `SMART`, `TRIM`), Windows, Red y archivos JSON persistentes.
4. **Historial**: Registro auditable con valor anterior y nuevo (`historial_cambios.json`), sesiones ejecutadas y botón maestro **“RESTAURAR PC ORIGINAL”**.
5. **Papelera Segura**: Resguardo de **7 días** con restauración en un clic y buscador integrado de archivos grandes, instaladores antiguos, duplicados y programas sin uso.

---

## 🛠️ Requisitos, Ejecución y Pruebas

- **Sistema Operativo**: Windows 10 o Windows 11 (x64)
- **Node.js**: 18 LTS o superior

```bash
# Instalar dependencias
npm install

# Ejecutar en modo desarrollo (Vite + Electron)
npm run dev

# Compilar interfaz de producción
npm run build:renderer

# Ejecutar la suite completa de pruebas automatizadas
npm test

# Generar ejecutable portable para Windows (.exe)
npm run dist
```

---

## 📂 Persistencia Auditable

Todos los respaldos y registros se almacenan en `%APPDATA%\TURBO PC — Ultimate Game Optimizer\turbo-data`:
- `backup_pre_extremo.json` — Estado original íntegro previo a optimizar.
- `historial_cambios.json` — Bitácora auditable cambio por cambio (antes, después, comando/API, fecha y estado de reversión).
- `estado_actual.json` — Puntaje `0–100`, fecha de última optimización, cuello de botella, espacio liberado y juegos optimizados (persiste tras cerrar la app y reiniciar Windows).
- `SafeTrashVault/` — Bóveda local con retención de 7 días.
