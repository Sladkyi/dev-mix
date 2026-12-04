import { AssistantScreen } from './screen.mjs';
import { clearRoute, scenes } from '../project/navigation.mjs';
import { forgetWorkflowRequest, observeWorkflow } from './workflows.mjs';

export const name = 'devneya-assistant-screen';
export const inject = ['commands', 'tuiScenes'];

export function apply(ctx) {
  ctx.on('session/event', (session, event) => {
    try { observeWorkflow(session.id, event); }
    catch (error) { ctx.logger.warn('Could not save project workflow state: %s', error.code ?? error.name); }
  });
  ctx.on('session/disposed', session => forgetWorkflowRequest(session.id));
  ctx.tuiScenes.register({ id: scenes.assistant, title: 'Assistant', component: AssistantScreen });
  ctx.commands.register({
    name: 'assistant',
    description: 'Open Assistant with projects and conversations',
    recordInput: false,
    handler() {
      clearRoute(scenes.assistant);
      return ctx.tuiScenes.open(scenes.assistant)
        ? { kind: 'success' }
        : { kind: 'error', text: 'Cannot open Assistant.' };
    },
  });
}
