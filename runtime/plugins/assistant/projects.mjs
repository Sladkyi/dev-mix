import { lstat, mkdir, mkdtemp, rmdir } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';

export function sameProject(left, right) {
  return !!left && !!right && relative(left, right) === '';
}

export async function createProject(channel, title, reference) {
  let ownedDirectory;
  let opened = false;
  try {
    if (!reference) {
      const home = process.env.DEVNEYA_HOME;
      if (!home || !isAbsolute(home)) throw new Error('The application storage directory is unavailable.');
      const parent = join(home, 'data', 'assistant-projects');
      await mkdir(parent, { recursive: true, mode: 0o700 });
      const status = await lstat(parent);
      if (!status.isDirectory() || status.isSymbolicLink()) throw new Error('The Assistant projects directory is unavailable.');
      ownedDirectory = await mkdtemp(join(parent, 'project-'));
    }
    const target = await channel.resolveWorkspace(reference || ownedDirectory);
    if (!target || target.kind !== 'local') throw new Error('Choose an accessible local directory.');
    opened = await channel.switchWorkspace(target);
    if (!opened) throw new Error('Could not open the project.');
    const named = await channel.renameWorkspaceAt(target.cwd, title);
    return { path: target.cwd, named };
  } finally {
    if (ownedDirectory && !opened) await rmdir(ownedDirectory).catch(() => {});
  }
}
