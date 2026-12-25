import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');

const MODULE_ORDER = [
  'src/engine/constants.js',
  'src/engine/deck.js',
  'src/engine/rules.js',
  'src/engine/gameEngine.js',
  'src/ai/botMemory.js',
  'src/ai/botAI.js',
  'src/audio/soundEngine.js',
  'src/storage/statsStore.js',
  'src/net/peerRoom.js',
  'src/ui/cardRenderer.js',
  'src/ui/modals.js',
  'src/ui/pacing.js',
  'src/ui/animator.js',
  'src/ui/app.js',
];

function stripModuleSyntax(source) {
  let code = source;
  // Remove static imports (single-line and multi-line)
  code = code.replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '');
  code = code.replace(/^\s*import\s+['"][^'"]+['"];?\s*$/gm, '');
  // Remove re-export blocks like `export { resetStats };`
  code = code.replace(/^\s*export\s*\{[\s\S]*?\};?\s*$/gm, '');
  // Remove `export default `
  code = code.replace(/^\s*export\s+default\s+/gm, '');
  // Remove leading `export ` before declarations
  code = code.replace(
    /^\s*export\s+(?=(const|let|var|function|async\s+function|class)\b)/gm,
    ''
  );
  return code.trim();
}

function build() {
  const html = readFileSync(resolve(rootDir, 'index.html'), 'utf8');
  const css = readFileSync(resolve(rootDir, 'src/styles/theme.css'), 'utf8');

  const bundledParts = MODULE_ORDER.map((relPath) => {
    const raw = readFileSync(resolve(rootDir, relPath), 'utf8');
    const cleaned = stripModuleSyntax(raw);
    return `/* === ${relPath} === */\n${cleaned}`;
  });

  const bundledJs = `(() => {\n'use strict';\n\n${bundledParts.join('\n\n')}\n})();`;

  // Validate syntax & duplicate top-level identifiers before writing output
  new Function(bundledJs);

  let outHtml = html.replace(
    /\s*<link\s+rel="manifest"\s+href="\.\/manifest\.webmanifest"\s*\/?>/,
    () => ''
  );

  outHtml = outHtml.replace(
    /<link\s+rel="stylesheet"\s+href="\.\/src\/styles\/theme\.css(?:\?[^"]*)?"\s*\/?>/,
    () => `<style>\n${css}\n</style>`
  );

  outHtml = outHtml.replace(
    /<script\s+type="module"\s+src="\.\/src\/ui\/app\.js(?:\?[^"]*)?"><\/script>/,
    () => `<script>\n${bundledJs}\n</script>`
  );

  const distPath = resolve(rootDir, 'dist/uno-caos-standalone.html');
  mkdirSync(dirname(distPath), { recursive: true });
  writeFileSync(distPath, outHtml, 'utf8');

  console.log(`Bundle standalone gerado com sucesso: ${distPath} (${outHtml.length} bytes)`);
}

build();
