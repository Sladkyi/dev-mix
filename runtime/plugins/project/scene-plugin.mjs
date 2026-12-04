import { clearRoute, scenes } from './navigation.mjs';
import { ProjectScreen } from './screen.mjs';

export const name = 'devneya-project-screen';
export const inject = ['commands', 'tuiScenes'];

export function apply(ctx) {
  ctx.tuiScenes.register({ id: scenes.project, title: 'Project overview', component: ProjectScreen });
  ctx.commands.register({
    name: 'project', description: 'Open the project overview for conversations, files, and analysis', recordInput: false,
    handler() {
      clearRoute(scenes.project);
      return ctx.tuiScenes.open(scenes.project)
        ? { kind: 'success' }
        : { kind: 'error', text: 'Cannot open the project overview.' };
    },
  });
}
