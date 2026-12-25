import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');

test('dist/uno-caos-standalone.html possui JS válido, módulos ordenados e sem import/export residuais', () => {
  const html = readFileSync(
    resolve(rootDir, 'dist/uno-caos-standalone.html'),
    'utf8'
  );

  // Inline styles and flight layer present; external stylesheet/module script removed
  assert.ok(html.includes('<style>\n'), 'Bloco <style> inline ausente no standalone');
  assert.ok(
    html.includes('id="fx-flight-layer"'),
    'Camada #fx-flight-layer ausente no standalone'
  );
  assert.equal(
    /<link\s+rel="stylesheet"\s+href="\.\/src\/styles\/theme\.css"/.test(html),
    false,
    'Link externo para theme.css não deveria existir no standalone'
  );
  assert.equal(
    /<script\s+type="module"\s+src="\.\/src\/ui\/app\.js">/.test(html),
    false,
    'Script externo module não deveria existir no standalone'
  );

  const scriptMatch = html.match(/<script>\n([\s\S]*?)\n<\/script>/);
  assert.ok(scriptMatch, 'Bloco <script> inline ausente no standalone');
  const js = scriptMatch[1];

  // Syntax & duplicate top-level identifier check
  assert.doesNotThrow(() => new Function(js), 'JS do bundle standalone tem erro de sintaxe ou colisão de identificadores');

  // Verify no unstripped static ES module syntax remains
  assert.equal(
    /^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"]/m.test(js),
    false,
    'Declaração import residual encontrada no standalone'
  );
  assert.equal(
    /^\s*export\s+(const|let|var|function|async\s+function|class|default|\{)/m.test(js),
    false,
    'Declaração export residual encontrada no standalone'
  );

  // Verify required modules appear in strict topological order
  const expectedOrder = [
    '/* === src/engine/constants.js === */',
    '/* === src/engine/deck.js === */',
    '/* === src/engine/rules.js === */',
    '/* === src/engine/gameEngine.js === */',
    '/* === src/ai/botMemory.js === */',
    '/* === src/ai/botAI.js === */',
    '/* === src/audio/soundEngine.js === */',
    '/* === src/storage/statsStore.js === */',
    '/* === src/ui/cardRenderer.js === */',
    '/* === src/ui/modals.js === */',
    '/* === src/ui/pacing.js === */',
    '/* === src/ui/animator.js === */',
    '/* === src/ui/app.js === */',
  ];

  let prevIdx = -1;
  for (const marker of expectedOrder) {
    const idx = js.indexOf(marker);
    assert.ok(idx > prevIdx, `Módulo ausente ou fora de ordem no standalone: ${marker}`);
    prevIdx = idx;
  }
});
