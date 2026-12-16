import React, { useState, useEffect, useCallback } from 'react';
import {
  Sparkles,
  ShieldCheck,
  Cpu,
  EyeOff,
  HardDrive,
  Gamepad2,
  Zap,
  FileCode2,
  Server,
  Trash2,
  MousePointer,
  Monitor,
  Flame,
  CheckCircle2,
  AlertTriangle,
  Play,
  RotateCcw,
  RefreshCw,
  ExternalLink,
  ChevronRight,
  Gauge,
  Activity,
  Layers,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { formatBytes, formatDateTime } from '../../utils/formatters';

const STEPS_LIST = [
  { id: 1, title: 'PASO 1 — Punto de Restauración y Backup', icon: ShieldCheck, impact: 'Crítico', desc: 'Punto de restauración de Windows "Antes de TURBO PC" + snapshot JSON.' },
  { id: 2, title: 'PASO 2 — Asistente XMP / EXPO', icon: Cpu, impact: 'Alto (5-15% FPS)', desc: 'Detección de reloj de RAM y guía personalizada para ASUS, MSI, Gigabyte o ASRock.' },
  { id: 3, title: 'PASO 3 — Privacidad y Telemetría Gaming', icon: EyeOff, impact: 'Medio', desc: 'Desactiva ID de publicidad, apps de fondo y telemetría sin tocar Defender.' },
  { id: 4, title: 'PASO 4 — Disco, TRIM y Almacenamiento', icon: HardDrive, impact: 'Medio / Espacio', desc: 'Verifica TRIM, limpia temporales seguros y alerta si hay juegos en HDD.' },
  { id: 5, title: 'PASO 5 — Optimización Gaming & Game Mode', icon: Gamepad2, impact: 'Alto', desc: 'Game Mode, DirectX Flip Model y GameDVR desactivado.' },
  { id: 6, title: 'PASO 6 — Plan de Energía y CPU', icon: Zap, impact: 'Medio / Estabilidad', desc: 'Plan Máximo Rendimiento sin ahorro en CPU, USB, PCIe ni Disco.' },
  { id: 7, title: 'PASO 7 — Registro Seguro con Copia .REG', icon: FileCode2, impact: 'Medio', desc: 'Exporta copia de seguridad .reg previa y aplica tweaks seguros.' },
  { id: 8, title: 'PASO 8 — Servicios de Windows Gaming', icon: Server, impact: 'Medio', desc: 'Pausa fax, mapas, telemetría y servicios opcionales con preguntas.' },
  { id: 9, title: 'PASO 9 — Gestión Segura de Bloatware', icon: Trash2, impact: 'Medio', desc: 'Identifica apps prescindibles y protege Microsoft Store y componentes críticos.' },
  { id: 10, title: 'PASO 10 — Latencia Ultra y Ratón 1:1', icon: MousePointer, impact: 'Alto (Respuesta)', desc: 'Desactiva aceleración artificial del puntero para memoria muscular pura.' },
  { id: 11, title: 'PASO 11 — Optimización NVIDIA Real', icon: Monitor, impact: 'Alto', desc: 'nvidia-smi en vivo, detección de driver y guía de latencia ultrabaja.' },
  { id: 12, title: 'PASO 12 — Soporte AMD Radeon', icon: Flame, impact: 'Alto', desc: 'Detección de Adrenalin, Anti-Lag y FreeSync.' },
];

export default function ProWizardView() {
  const { addToast } = useApp();
  const [selectedStep, setSelectedStep] = useState(1);
  const [stepData, setStepData] = useState({});
  const [loading, setLoading] = useState(false);
  const [optimizingAll, setOptimizingAll] = useState(false);
  const [progressMsg, setProgressMsg] = useState('');
  const [progressPercent, setProgressPercent] = useState(0);

  // Estados específicos de submódulos
  const [benchRunning, setBenchRunning] = useState(false);
  const [benchData, setBenchData] = useState(null);
  const [bottleneckData, setBottleneckData] = useState(null);

  // Escuchar progreso de Optimización Total
  useEffect(() => {
    if (!window.turboApi?.onWizardFullProgress) return;
    const unsub = window.turboApi.onWizardFullProgress((payload) => {
      setProgressPercent(payload.percent || 0);
      setProgressMsg(payload.stage || '');
    });
    return () => unsub();
  }, []);

  const loadStepInfo = useCallback(async (stepId) => {
    setLoading(true);
    try {
      if (stepId === 2) {
        const res = await window.turboApi.wizardStep2Xmp();
        setStepData((prev) => ({ ...prev, 2: res }));
      } else if (stepId === 9) {
        const res = await window.turboApi.wizardStep9BloatwareScan();
        setStepData((prev) => ({ ...prev, 9: res }));
      } else if (stepId === 10) {
        const res = await window.turboApi.wizardStep10MouseStatus();
        setStepData((prev) => ({ ...prev, 10: res }));
      } else if (stepId === 11) {
        const res = await window.turboApi.wizardStep11Nvidia();
        setStepData((prev) => ({ ...prev, 11: res }));
      } else if (stepId === 12) {
        const res = await window.turboApi.wizardStep12Amd();
        setStepData((prev) => ({ ...prev, 12: res }));
      }
    } catch (err) {
      console.warn('Error cargando paso:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStepInfo(selectedStep);
  }, [selectedStep, loadStepInfo]);

  const handleApplySingleStep = async (stepId) => {
    setLoading(true);
    try {
      let res;
      if (stepId === 1) res = await window.turboApi.wizardStep1({ allowBypassIfFailed: true });
      else if (stepId === 3) res = await window.turboApi.wizardStep3Privacy();
      else if (stepId === 4) res = await window.turboApi.wizardStep4Storage();
      else if (stepId === 5) res = await window.turboApi.wizardStep5Gaming(null);
      else if (stepId === 6) res = await window.turboApi.wizardStep6Power();
      else if (stepId === 7) res = await window.turboApi.wizardStep7Registry();
      else if (stepId === 8) res = await window.turboApi.wizardStep8Services({ usePrinter: true, useXbox: true, useIndexing: true });
      else if (stepId === 10) res = await window.turboApi.wizardStep10MouseSet(true);

      if (res?.ok) {
        addToast({
          type: 'success',
          title: `Paso ${stepId} aplicado`,
          message: res.message || 'Optimización aplicada correctamente.',
        });
        loadStepInfo(stepId);
      } else {
        addToast({
          type: 'warning',
          title: `Aviso en Paso ${stepId}`,
          message: res?.message || 'Verificá los permisos de Administrador.',
        });
      }
    } catch (err) {
      addToast({ type: 'error', title: 'Error', message: err.message });
    } finally {
      setLoading(false);
    }
  };

  const handleOptimizeAll = async () => {
    setOptimizingAll(true);
    setProgressPercent(2);
    setProgressMsg('Iniciando Optimización Profesional Completa...');
    try {
      const res = await window.turboApi.wizardOptimizeAll();
      if (res?.ok) {
        addToast({
          type: 'success',
          title: '¡OPTIMIZACIÓN COMPLETA FINALIZADA!',
          message: `Se completaron los 12 pasos y se liberaron ${(res.summaryReport.freedBytes / 1048576).toFixed(1)} MB.`,
        });
      }
    } catch (err) {
      addToast({ type: 'error', title: 'Error en optimización', message: err.message });
    } finally {
      setOptimizingAll(false);
    }
  };

  const handleRunBenchmark = async (label) => {
    setBenchRunning(true);
    try {
      const res = await window.turboApi.wizardBenchmark30s(label);
      setBenchData(res);
      addToast({
        type: 'info',
        title: `Medición completada: ${label}`,
        message: `CPU promedio: ${res.avgCpuPercent}% • RAM promedio: ${res.avgRamPercent}%`,
      });
    } catch (err) {
      addToast({ type: 'error', title: 'Fallo al medir', message: err.message });
    } finally {
      setBenchRunning(false);
    }
  };

  const handleCheckBottleneck = async () => {
    try {
      const res = await window.turboApi.wizardBottleneck();
      setBottleneckData(res);
    } catch (err) {
      addToast({ type: 'error', title: 'Error en análisis', message: err.message });
    }
  };

  const activeStepMeta = STEPS_LIST.find((s) => s.id === selectedStep) || STEPS_LIST[0];
  const StepIcon = activeStepMeta.icon;

  return (
    <section className="space-y-6">
      {/* BANNER PRINCIPAL Y BOTÓN GIGANTE “OPTIMIZAR TODO” */}
      <header className="rounded-3xl bg-gradient-to-br from-obsidian-900 via-obsidian-850 to-purple-900/25 border border-purple-500/40 p-6 flex flex-col xl:flex-row xl:items-center justify-between gap-6 shadow-2xl">
        <div className="space-y-2 max-w-3xl">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-purple-500/15 border border-purple-500/40 text-xs font-black text-purple-300">
            <Sparkles className="w-4 h-4 text-purple-400" />
            SUITE PROFESIONAL DE 12 PASOS — WINDOWS 10 & 11
          </div>
          <h1 className="text-3xl font-black text-white tracking-tight">
            OPTIMIZACIÓN PROFESIONAL COMPLETA
          </h1>
          <p className="text-xs text-slate-300 leading-relaxed">
            Acondiciona tu sistema operativo como un técnico especialista en gaming competitivo:
            Punto de restauración automático, XMP, privacidad, TRIM, DirectX Flip Model, registro seguro .reg,
            latencia ultra de ratón y perfiles reales de GPU. <strong>100% auditable y reversible.</strong>
          </p>
        </div>

        <div className="shrink-0 flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            disabled={optimizingAll}
            onClick={handleOptimizeAll}
            className="px-6 py-4 rounded-2xl bg-gradient-to-r from-purple-600 via-electric-600 to-neon-500 hover:from-purple-500 hover:to-neon-400 text-white font-black text-sm shadow-electric transition flex items-center justify-center gap-3 transform hover:scale-[1.02]"
          >
            <Play className={`w-5 h-5 ${optimizingAll ? 'animate-spin' : ''}`} />
            {optimizingAll ? 'OPTIMIZANDO EN CADENA...' : 'OPTIMIZAR TODO (12 PASOS)'}
          </button>
        </div>
      </header>

      {/* BARRA DE PROGRESO GLOBAL SI SE ESTÁ EJECUTANDO */}
      {optimizingAll && (
        <div className="rounded-2xl bg-obsidian-900 border border-purple-500/50 p-4 space-y-2 animate-pulse">
          <div className="flex items-center justify-between text-xs font-bold text-slate-200">
            <span>{progressMsg}</span>
            <span className="text-neon-400">{progressPercent}%</span>
          </div>
          <div className="w-full h-3 rounded-full bg-obsidian-950 overflow-hidden border border-slate-800">
            <div
              className="h-full bg-gradient-to-r from-purple-500 via-electric-400 to-neon-400 transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
      )}

      {/* GRID PRINCIPAL: CHECKLIST DE 12 PASOS + PANEL DE DETALLE DEL PASO SELECCIONADO */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* CHECKLIST LATERAL DE 12 PASOS */}
        <aside className="lg:col-span-5 rounded-2xl bg-obsidian-900/90 border border-slate-800 p-4 space-y-2">
          <div className="flex items-center justify-between px-2 pb-2 border-b border-slate-800">
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
              Checklist de Optimización
            </h2>
            <span className="text-[11px] text-purple-400 font-bold">12 Pasos</span>
          </div>

          <div className="space-y-1.5 max-h-[600px] overflow-y-auto pr-1">
            {STEPS_LIST.map((step) => {
              const Icon = step.icon;
              const isSelected = selectedStep === step.id;
              return (
                <button
                  key={step.id}
                  type="button"
                  onClick={() => setSelectedStep(step.id)}
                  className={`w-full p-3 rounded-xl text-left border transition flex items-center justify-between gap-3 ${
                    isSelected
                      ? 'bg-gradient-to-r from-purple-500/20 to-electric-500/20 border-purple-500/50 text-white shadow-electric'
                      : 'bg-obsidian-950/70 border-slate-800/80 text-slate-400 hover:text-white hover:bg-obsidian-800'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Icon className={`w-4 h-4 shrink-0 ${isSelected ? 'text-neon-400' : 'text-slate-400'}`} />
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate">{step.title}</div>
                      <div className="text-[10px] text-slate-500 truncate">{step.desc}</div>
                    </div>
                  </div>
                  <span className="shrink-0 px-2 py-0.5 rounded text-[10px] font-extrabold bg-obsidian-900 text-electric-300 border border-slate-800">
                    {step.impact}
                  </span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* DETALLE Y CONTROL DEL PASO SELECCIONADO */}
        <main className="lg:col-span-7 rounded-2xl bg-obsidian-900/90 border border-slate-800 p-6 space-y-5">
          <div className="flex items-center justify-between border-b border-slate-800 pb-4">
            <div className="flex items-center gap-3">
              <div className="p-3 rounded-2xl bg-purple-500/20 border border-purple-500/40 text-purple-300">
                <StepIcon className="w-6 h-6 text-neon-400" />
              </div>
              <div>
                <h2 className="text-lg font-black text-white">{activeStepMeta.title}</h2>
                <span className="text-xs text-slate-400">{activeStepMeta.desc}</span>
              </div>
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={() => handleApplySingleStep(selectedStep)}
              className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-electric-600 to-neon-600 hover:from-electric-500 hover:to-neon-500 text-white text-xs font-extrabold transition shadow-electric flex items-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4" />
              {loading ? 'Aplicando...' : 'Aplicar Este Paso'}
            </button>
          </div>

          {/* CONTENIDO INTERACTIVO SEGÚN EL PASO */}
          {selectedStep === 1 && (
            <div className="space-y-4 text-xs text-slate-300">
              <div className="p-4 rounded-xl bg-obsidian-950 border border-slate-800 space-y-2">
                <div className="font-bold text-white flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  Garantía de Restauración Completa
                </div>
                <p>
                  Antes de modificar cualquier valor de Windows, TURBO PC solicita la creación de un
                  Punto de Restauración del Sistema y genera un respaldo atómico interno en{' '}
                  <code>backup_pre_extremo.json</code>.
                </p>
              </div>
              <ul className="space-y-1.5 list-disc list-inside text-slate-400">
                <li>Permite devolver el registro, energía y servicios con un clic.</li>
                <li>Si no ejecutás como Administrador, Windows no permite crear el punto de restauración nativo, pero el respaldo interno JSON se genera siempre.</li>
              </ul>
            </div>
          )}

          {selectedStep === 2 && (
            <div className="space-y-4 text-xs">
              {stepData[2] && (
                <>
                  <div className={`p-4 rounded-xl border ${stepData[2].isSuboptimal ? 'bg-amber-500/15 border-amber-500/40 text-amber-200' : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'}`}>
                    <div className="font-extrabold text-sm mb-1">{stepData[2].warning}</div>
                    <div>Placa Madre detectada: <strong>{stepData[2].motherboardVendor} ({stepData[2].motherboardModel})</strong></div>
                    <div>Frecuencia actual: <strong>{stepData[2].currentSpeedMHz} MHz</strong> • Frecuencia soportada: <strong>{stepData[2].nominalSpeedMHz} MHz</strong></div>
                  </div>

                  <div className="p-4 rounded-xl bg-obsidian-950 border border-slate-800 space-y-2">
                    <div className="font-extrabold text-white text-sm">
                      Guía paso a paso para tu BIOS {stepData[2].brand}:
                    </div>
                    <ol className="list-decimal list-inside space-y-1.5 text-slate-300">
                      {(stepData[2].guideSteps || []).map((step, idx) => (
                        <li key={idx}>{step}</li>
                      ))}
                    </ol>
                    <div className="p-3 rounded-lg bg-obsidian-900 border border-slate-800 text-[11px] text-slate-400 mt-2">
                      <strong>Nota de seguridad:</strong> Si por alguna incompatibilidad tu PC no inicia con el Perfil 1, simplemente apagala, volvé a ingresar a la BIOS con {stepData[2].biosKey} y seleccioná el Perfil 2 o desactiva XMP.
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {selectedStep === 9 && (
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between text-slate-300">
                <span>Apps analizadas: <strong>{stepData[9]?.totalApps || 0}</strong></span>
                <span className="text-amber-400 font-bold">Seguras de quitar: {stepData[9]?.safeToRemoveCount || 0}</span>
              </div>
              <div className="max-h-80 overflow-y-auto divide-y divide-slate-800/80 pr-1">
                {(stepData[9]?.apps || []).slice(0, 30).map((app) => (
                  <div key={app.fullName} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-bold text-white truncate">{app.name}</div>
                      <div className="text-[11px] text-slate-400 truncate">{app.explanation}</div>
                    </div>
                    <span className={`shrink-0 px-2 py-0.5 rounded text-[10px] font-bold ${
                      app.classification === 'Seguro de quitar'
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                        : app.classification === 'No tocar'
                          ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                          : 'bg-slate-800 text-slate-400'
                    }`}>
                      {app.classification}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {selectedStep === 10 && (
            <div className="space-y-4 text-xs text-slate-300">
              <div className="p-4 rounded-xl bg-obsidian-950 border border-slate-800 space-y-2">
                <div className="text-sm font-extrabold text-white">Estado del Puntero del Ratón</div>
                <div className="text-electric-400 font-bold">{stepData[10]?.currentSetting}</div>
                <p className="text-slate-400">{stepData[10]?.advice}</p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl bg-obsidian-950 border border-slate-800">
                  <div className="font-bold text-white">Modo Competitivo (Recomendado)</div>
                  <p className="text-[11px] text-slate-400 mt-1">Desactiva la aceleración de Windows. El cursor se mueve con precisión idéntica sin importar la velocidad de la mano.</p>
                </div>
                <div className="p-3.5 rounded-xl bg-obsidian-950 border border-slate-800">
                  <div className="font-bold text-white">Pantalla Completa vs Ventana</div>
                  <p className="text-[11px] text-slate-400 mt-1">Con el DXGI Flip Model (Paso 5), jugar en modo ventana sin bordes tiene casi la misma latencia que pantalla completa exclusiva.</p>
                </div>
              </div>
            </div>
          )}

          {selectedStep === 11 && (
            <div className="space-y-4 text-xs">
              {stepData[11]?.isNvidia ? (
                <>
                  <div className="p-4 rounded-xl bg-obsidian-950 border border-emerald-500/40 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-emerald-400 uppercase tracking-wider text-[11px]">NVIDIA GeForce Detectada</span>
                      <span className="text-slate-400">Driver: <strong>{stepData[11].driverVersion}</strong></span>
                    </div>
                    <div className="text-base font-black text-white">{stepData[11].model}</div>
                    {stepData[11].telemetry && (
                      <div className="grid grid-cols-4 gap-2 pt-2 text-center">
                        <div className="p-2 rounded bg-obsidian-900 border border-slate-800">
                          <div className="text-[10px] text-slate-400">GPU Uso</div>
                          <div className="font-bold text-white">{stepData[11].telemetry.utilizationGpu}%</div>
                        </div>
                        <div className="p-2 rounded bg-obsidian-900 border border-slate-800">
                          <div className="text-[10px] text-slate-400">Temp</div>
                          <div className="font-bold text-amber-300">{stepData[11].telemetry.temperatureC} °C</div>
                        </div>
                        <div className="p-2 rounded bg-obsidian-900 border border-slate-800">
                          <div className="text-[10px] text-slate-400">Reloj GPU</div>
                          <div className="font-bold text-neon-400">{stepData[11].telemetry.graphicsClockMHz} MHz</div>
                        </div>
                        <div className="p-2 rounded bg-obsidian-900 border border-slate-800">
                          <div className="text-[10px] text-slate-400">VRAM</div>
                          <div className="font-bold text-electric-400">{stepData[11].telemetry.vramUsedMB} MB</div>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <div className="font-bold text-white">Ajustes recomendados para el Panel de Control NVIDIA:</div>
                    <div className="space-y-2">
                      {(stepData[11].recommendedSettings || []).map((item) => (
                        <div key={item.name} className="p-2.5 rounded-lg bg-obsidian-950 border border-slate-800 flex items-center justify-between gap-3">
                          <div>
                            <span className="font-bold text-white">{item.name}</span>
                            <span className="text-slate-400 ml-2">→ {item.reason}</span>
                          </div>
                          <span className="shrink-0 px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold text-[10px]">
                            {item.value}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              ) : (
                <div className="p-4 rounded-xl bg-obsidian-950 border border-slate-800 text-slate-400">
                  {stepData[11]?.message || 'Consultando placa gráfica...'}
                </div>
              )}
            </div>
          )}

          {selectedStep === 12 && (
            <div className="space-y-4 text-xs">
              <div className="p-4 rounded-xl bg-obsidian-950 border border-rose-500/40 space-y-2">
                <div className="font-bold text-rose-400 uppercase tracking-wider text-[11px]">Módulo AMD Radeon</div>
                <p className="text-slate-300">
                  {stepData[12]?.isAmd
                    ? `GPU AMD detectada: ${stepData[12].model}. Podés aplicar AMD Anti-Lag y optimizaciones de texturas.`
                    : 'En este equipo tenés una placa NVIDIA RTX; este módulo queda listo para cuando conectes hardware AMD Radeon.'}
                </p>
              </div>
            </div>
          )}

          {/* PASOS 3, 4, 5, 6, 7, 8 (Vistas informativas genéricas) */}
          {[3, 4, 5, 6, 7, 8].includes(selectedStep) && (
            <div className="space-y-3 text-xs text-slate-300">
              <div className="p-4 rounded-xl bg-obsidian-950 border border-slate-800 space-y-2">
                <div className="font-bold text-white">Acciones incluidas en este paso:</div>
                <p>{activeStepMeta.desc}</p>
              </div>
              <p className="text-slate-400">
                Pulsá <strong>“Aplicar Este Paso”</strong> para ejecutar únicamente esta optimización o usá el botón superior para aplicar los 12 pasos en orden.
              </p>
            </div>
          )}
        </main>
      </div>

      {/* SECCIÓN TRANSVERSAL 3 & 4: MEDICIÓN ANTES/DESPUÉS Y DETECCIÓN DE CUELLO DE BOTELLA */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* MEDICIÓN 30 SEGUNDOS */}
        <article className="lg:col-span-6 rounded-2xl bg-obsidian-900/90 border border-slate-800 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
              <Gauge className="w-4 h-4 text-electric-400" />
              Medición Real 30 Segundos (Antes vs Después)
            </h3>
            <span className="text-[10px] text-slate-500">Sin estimaciones</span>
          </div>
          <p className="text-xs text-slate-300">
            Toma muestras en tiempo real de carga de CPU, RAM, GPU y conteo de procesos durante 30s.
          </p>

          <div className="flex gap-3">
            <button
              type="button"
              disabled={benchRunning}
              onClick={() => handleRunBenchmark('Antes de Optimizar')}
              className="flex-1 py-2.5 rounded-xl bg-obsidian-800 hover:bg-obsidian-700 text-slate-200 text-xs font-bold border border-slate-700 transition"
            >
              {benchRunning ? 'Midiendo (30s)...' : 'Medir Muestra Inicial (Antes)'}
            </button>
            <button
              type="button"
              disabled={benchRunning}
              onClick={() => handleRunBenchmark('Después de Optimizar')}
              className="flex-1 py-2.5 rounded-xl bg-electric-600/30 hover:bg-electric-600/40 text-electric-300 text-xs font-bold border border-electric-500/50 transition"
            >
              {benchRunning ? 'Midiendo (30s)...' : 'Medir Muestra Final (Después)'}
            </button>
          </div>

          {benchData && (
            <div className="p-3.5 rounded-xl bg-obsidian-950 border border-slate-800 grid grid-cols-4 gap-2 text-center text-xs">
              <div>
                <div className="text-[10px] text-slate-400">CPU Prom.</div>
                <div className="font-bold text-white">{benchData.avgCpuPercent}%</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">RAM Prom.</div>
                <div className="font-bold text-amber-300">{benchData.avgRamPercent}%</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">GPU Prom.</div>
                <div className="font-bold text-neon-400">{benchData.avgGpuPercent}%</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">Procesos</div>
                <div className="font-bold text-emerald-400">{benchData.avgProcesses}</div>
              </div>
            </div>
          )}
        </article>

        {/* DETECCIÓN DE CUELLO DE BOTELLA EN JUEGO */}
        <article className="lg:col-span-6 rounded-2xl bg-obsidian-900/90 border border-slate-800 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
              <Activity className="w-4 h-4 text-neon-400" />
              Análisis de Cuello de Botella en Juego
            </h3>
            <button
              type="button"
              onClick={handleCheckBottleneck}
              className="px-3 py-1 rounded-lg bg-obsidian-800 text-[11px] font-bold text-slate-200 border border-slate-700 hover:text-white"
            >
              Analizar Ahora
            </button>
          </div>

          {bottleneckData ? (
            <div className="p-3.5 rounded-xl bg-obsidian-950 border border-slate-800 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Juego detectado: <strong>{bottleneckData.gameName}</strong></span>
                <span className="px-2 py-0.5 rounded bg-purple-500/20 text-purple-300 font-bold text-[10px]">
                  {bottleneckData.bottleneckType}
                </span>
              </div>
              <p className="text-slate-200">{bottleneckData.explanation}</p>
              <div className="p-2.5 rounded bg-obsidian-900 border border-slate-800 text-electric-300">
                <strong>Recomendación:</strong> {bottleneckData.advice}
              </div>
            </div>
          ) : (
            <div className="p-4 rounded-xl bg-obsidian-950 border border-slate-800 text-xs text-slate-400 text-center">
              Abrí tu juego favorito y pulsá <strong>“Analizar Ahora”</strong> para diagnosticar si estás limitado por CPU o por GPU.
            </div>
          )}
        </article>
      </div>
    </section>
  );
}
