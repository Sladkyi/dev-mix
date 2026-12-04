import { AnalyticsScreen } from './screen.mjs';
import { createAnalysisTracker } from './results.mjs';
import { clearRoute, scenes } from '../project/navigation.mjs';

export const name = 'devneya-analytics-screen';
export const inject = ['commands', 'tuiScenes'];

export function apply(ctx) {
  const tracker = createAnalysisTracker();
  ctx.on('session/event', (session, event) => {
    try { tracker.observe(session.id, event); }
    catch (error) { ctx.logger.warn('Could not save an analysis result: %s', error.code ?? error.name); }
  });
  ctx.on('session/disposed', session => tracker.dispose(session.id));
  ctx.tuiScenes.register({
    id: scenes.analytics, title: 'Analytics workspace',
    component: props => props.React.createElement(AnalyticsScreen, { ...props, trackAnalysis: tracker.begin }),
  });
  ctx.commands.register({
    name: 'analytics',
    description: 'Open Analytics to preview a table and set up an analysis',
    recordInput: false,
    handler() {
      clearRoute(scenes.analytics);
      return ctx.tuiScenes.open(scenes.analytics)
        ? { kind: 'success' }
        : { kind: 'error', text: 'Cannot open the Analytics workspace.' };
    },
  });
}
