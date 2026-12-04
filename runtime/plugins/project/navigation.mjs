const routes = new Map();

export const scenes = Object.freeze({ project: 'devneya-project', analytics: 'devneya-analytics', assistant: 'devneya-assistant' });

export function navigate(channel, scene, route) {
  routes.set(scene, route);
  if (channel.openPluginScene(scene)) return true;
  routes.delete(scene);
  return false;
}

export function sceneRoute(scene) {
  return routes.get(scene);
}

export function clearRoute(scene) {
  routes.delete(scene);
}
