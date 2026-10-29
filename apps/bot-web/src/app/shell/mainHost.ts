/**
 * A route whose page the shell hosts (registry `mainHosts`): it keeps the path, params and the
 * chunk's preload on hover or intent, and renders nothing in the Outlet.
 */
export function hostedPage(preload?: () => Promise<unknown>) {
  const Hosted = () => null;
  return preload ? Object.assign(Hosted, { preload: () => preload().then(() => undefined) }) : Hosted;
}
