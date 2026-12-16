const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const gameProfilesService = require('../electron/services/gameProfilesService');
const { getDataDir } = require('../electron/utils/storage');

describe('GAME PROFILES — Verificación de Configuración Competitiva', () => {
  test('1. Detección de Monitor y Cálculo de FPS Cap Competitivo', async () => {
    const hw = await gameProfilesService.getMonitorAndHardwareContext();

    assert.ok(hw, 'Debe devolver un objeto de contexto de hardware');
    assert.ok(typeof hw.refreshRate === 'number' && hw.refreshRate >= 60, 'La tasa de refresco debe ser >= 60 Hz');
    assert.ok(typeof hw.recommendedFpsCap === 'number', 'Debe calcular el límite recomendado de FPS');
    assert.equal(
      hw.recommendedFpsCap,
      Math.max(60, hw.refreshRate - 3),
      'El FPS cap óptimo para G-Sync/FreeSync debe ser Hz - 3'
    );
    assert.ok(hw.primaryResX > 0 && hw.primaryResY > 0, 'Debe detectar resolución de pantalla');
  });

  test('2. Detección Automática de Juegos en Launchers y Discos', async () => {
    const games = await gameProfilesService.detectAllGames();

    assert.ok(Array.isArray(games), 'Debe devolver un arreglo de juegos');
    assert.ok(games.length > 0, 'Debe haber detectado al menos un juego en la máquina');

    // Verificar que cada juego tiene estructura completa
    for (const game of games) {
      assert.ok(game.id, 'Cada juego debe tener un id único');
      assert.ok(game.name, 'Cada juego debe tener un nombre legible');
      assert.ok(game.launcher, 'Cada juego debe especificar su launcher');
      assert.ok(typeof game.installed === 'boolean', 'Debe indicar si está instalado');
      assert.ok(typeof game.isRunning === 'boolean', 'Debe indicar si está en ejecución');
    }
  });

  test('3. Resolución de Rutas de Configuración Seguras', () => {
    // Fortnite config path check
    const fnConfig = gameProfilesService.resolveGameConfigPath('fortnite');
    if (fnConfig) {
      assert.ok(fnConfig.endsWith('GameUserSettings.ini'), 'Fortnite debe apuntar a GameUserSettings.ini');
    }

    // CS2 config path check
    const cs2Config = gameProfilesService.resolveGameConfigPath('cs2');
    if (cs2Config) {
      assert.ok(cs2Config.endsWith('cs2_video.txt'), 'CS2 debe apuntar a cs2_video.txt');
    }

    // Valorant config path check
    const valConfig = gameProfilesService.resolveGameConfigPath('valorant');
    if (valConfig) {
      assert.ok(valConfig.endsWith('GameUserSettings.ini'), 'Valorant debe apuntar a GameUserSettings.ini');
    }
  });

  test('4. Aplicación de Perfil con Respaldo Automático y Restauración', async () => {
    const games = await gameProfilesService.detectAllGames();
    const targetGame = games.find((g) => g.canAutoTweakConfig && !g.isRunning);

    if (targetGame) {
      // 1. Aplicar perfil competitivo
      const applyRes = await gameProfilesService.applyGameProfile(targetGame.id, 'COMPETITIVO_RANKED');
      assert.ok(applyRes.ok, `Debe aplicar perfil con éxito a ${targetGame.name}`);
      assert.ok(applyRes.backupPath, 'Debe haber generado una ruta de backup');
      assert.ok(fs.existsSync(applyRes.backupPath), 'El archivo de backup debe existir en disco');

      // 2. Restaurar configuración original
      const restoreRes = await gameProfilesService.restoreGameOriginalConfig(targetGame.id);
      assert.ok(restoreRes.ok, `Debe restaurar con éxito a ${targetGame.name}`);
    } else {
      // Si no hay juego instalado con archivo directo desocupado, probamos con juego manual simulado
      const testDir = path.join(getDataDir(), 'test_game_mock');
      if (!fs.existsSync(testDir)) fs.mkdirSync(testDir, { recursive: true });
      const testExe = path.join(testDir, 'testgame.exe');
      fs.writeFileSync(testExe, 'MZ_MOCK');

      const addRes = gameProfilesService.addCustomGameManual(testExe);
      assert.ok(addRes.ok, 'Debe permitir agregar juego manual');

      const applyRes = await gameProfilesService.applyGameProfile(addRes.game.id, 'COMPETITIVO_RANKED');
      assert.ok(applyRes.ok, 'Debe aplicar DirectX preferences al juego manual');

      // Limpiar juego manual
      gameProfilesService.removeCustomGameManual(addRes.game.id);
      try {
        fs.unlinkSync(testExe);
        fs.rmdirSync(testDir);
      } catch {}
    }
  });

  test('5. Integridad y Seguridad Anti-Cheat (No tocar binarios ni memoria)', async () => {
    const games = await gameProfilesService.detectAllGames();
    for (const game of games) {
      const configPath = gameProfilesService.resolveGameConfigPath(game.id);
      if (configPath) {
        const ext = path.extname(configPath).toLowerCase();
        assert.ok(
          ['.ini', '.txt', '.xml', '.cfg', '.json'].includes(ext),
          `Solo se deben modificar archivos de texto/configuración de usuario, jamás binarios: ${configPath}`
        );
        assert.notEqual(ext, '.exe', 'JAMÁS debe modificar un archivo .exe');
        assert.notEqual(ext, '.dll', 'JAMÁS debe modificar un archivo .dll');
        assert.notEqual(ext, '.sys', 'JAMÁS debe modificar un archivo de driver .sys');
      }
    }
  });

  test('6. Guías de Ajustes In-Game y Panel NVIDIA', () => {
    const fnGuide = gameProfilesService.getInGameGuide('fortnite');
    assert.ok(Array.isArray(fnGuide) && fnGuide.length >= 3, 'Debe devolver pasos para Fortnite');

    const cs2Guide = gameProfilesService.getInGameGuide('cs2');
    assert.ok(Array.isArray(cs2Guide) && cs2Guide.length >= 3, 'Debe devolver pasos para CS2');

    const valGuide = gameProfilesService.getInGameGuide('valorant');
    assert.ok(Array.isArray(valGuide) && valGuide.length >= 3, 'Debe devolver pasos para Valorant');

    const nvGuide = gameProfilesService.getNvidiaPanelGuide({ hasNvidia: true });
    assert.ok(Array.isArray(nvGuide) && nvGuide.length >= 3, 'Debe devolver guía del panel NVIDIA');
  });
});
