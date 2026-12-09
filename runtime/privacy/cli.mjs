import { createReadStream } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { parseArgs } from 'node:util';
import { complete, MAX_INPUT_BYTES, preview } from './service.mjs';
import { PrivacyError } from './masking.mjs';

const DEFAULT_CONFIG = {
  detector: { url: 'http://127.0.0.1:11434', model: 'qwen2.5:1.5b' },
  provider: { url: '', model: '', keyEnv: 'DEVNEYA_PRIVACY_API_KEY' },
  sensitiveTerms: [],
  localOnlyTerms: [],
};

const HELP = `devneya privacy — protect text before sending it to a model API

  devneya privacy --init [--config FILE]
  devneya privacy [--preview] [--file FILE] [--config FILE]

Without --file the command reads UTF-8 text from standard input.
--preview prints the masked text without contacting the answer provider.
By default the command reads privacy.json under DEVNEYA_HOME.
`;

async function loadConfig(path) {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > 64 * 1024) throw new Error();
    const config = JSON.parse(await readFile(path, 'utf8'));
    if (!config || Array.isArray(config) || typeof config !== 'object') throw new Error();
    return config;
  } catch (error) {
    if (error.code === 'ENOENT') throw new PrivacyError('Create privacy.json with devneya privacy --init.');
    throw new PrivacyError('Cannot read the privacy configuration. Use a valid JSON file.');
  }
}

async function readInput(path) {
  const chunks = [];
  let bytes = 0;
  try {
    if (path && !(await stat(path)).isFile()) throw new Error();
    for await (const chunk of path ? createReadStream(path) : process.stdin) {
      bytes += chunk.length;
      if (bytes > MAX_INPUT_BYTES) throw new PrivacyError('Input exceeds the 12 KiB limit.');
      chunks.push(chunk);
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  } catch (error) {
    if (error instanceof PrivacyError) throw error;
    throw new PrivacyError('Cannot read input as UTF-8 text.');
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    help: { type: 'boolean', short: 'h' },
    init: { type: 'boolean' },
    preview: { type: 'boolean' },
    file: { type: 'string' },
    config: { type: 'string' },
  } });
  if (values.help) {
    process.stdout.write(HELP);
    return;
  }
  const root = process.env.DEVNEYA_HOME;
  if (!values.config && (!root || !isAbsolute(root))) throw new PrivacyError('DEVNEYA_HOME must be an absolute path.');
  const configPath = values.config ?? join(root, 'privacy.json');
  if (values.init) {
    if (values.file || values.preview) throw new PrivacyError('--init creates the configuration and accepts only --config.');
    try { await writeFile(configPath, JSON.stringify(DEFAULT_CONFIG, null, 2) + '\n', { flag: 'wx', mode: 0o600 }); }
    catch (error) {
      if (error.code === 'EEXIST') throw new PrivacyError('The privacy configuration already exists.');
      throw new PrivacyError('Cannot create the privacy configuration.');
    }
    process.stdout.write(`Created ${configPath}\n`);
    return;
  }
  const config = await loadConfig(configPath);
  const input = await readInput(values.file);
  const result = await (values.preview ? preview : complete)(input, config);
  process.stdout.write(result + (result.endsWith('\n') ? '' : '\n'));
}

if (process.platform !== 'win32') process.umask(0o077);
try { await main(); }
catch (error) {
  const detail = error instanceof PrivacyError ? error.message : 'Invalid arguments or privacy request. Use devneya privacy --help.';
  process.stderr.write(`devneya privacy: ${detail}\n`);
  process.exitCode = 1;
}
