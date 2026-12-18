import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const PLUGIN_SRC = path.join(ROOT_DIR, 'plugin');
const PLUGIN_DST = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'agy-chrome-bridge');
const MCP_SERVER_PATH = path.resolve(ROOT_DIR, 'server', 'mcp.js');
const EXTENSION_DIR = path.resolve(ROOT_DIR, 'extension');

const filesToCopy = [
  'plugin.json',
  path.join('assets', 'logo.svg'),
  path.join('rules', 'AGENTS.md'),
  path.join('skills', 'agy-chrome', 'SKILL.md'),
];

for (const relPath of filesToCopy) {
  const srcFile = path.join(PLUGIN_SRC, relPath);
  const dstFile = path.join(PLUGIN_DST, relPath);
  fs.mkdirSync(path.dirname(dstFile), { recursive: true });
  if (relPath.endsWith('SKILL.md')) {
    const content = fs.readFileSync(srcFile, 'utf8').replaceAll('{{EXTENSION_DIR}}', EXTENSION_DIR);
    fs.writeFileSync(dstFile, content, 'utf8');
  } else {
    fs.copyFileSync(srcFile, dstFile);
  }
}

const mcpConfig = {
  mcpServers: {
    'agy-chrome': {
      command: 'node',
      args: [MCP_SERVER_PATH],
    },
  },
};

fs.writeFileSync(
  path.join(PLUGIN_DST, 'mcp_config.json'),
  JSON.stringify(mcpConfig, null, 2) + '\n',
  'utf8'
);

console.log(`Installed agy-chrome-bridge plugin to ${PLUGIN_DST}`);
console.log(`MCP server path: ${MCP_SERVER_PATH}`);
