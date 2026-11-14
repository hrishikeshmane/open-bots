export type RootStack = {
  Bots: undefined;
  Chat: { readonly environmentId: string; readonly slug: string; readonly threadId: string };
  Pair: { readonly link?: string } | undefined;
  Hosts: undefined;
};
