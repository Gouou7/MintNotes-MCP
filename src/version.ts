import manifest from '../package.json' with { type: 'json' };

declare const __MINTNOTES_MCP_VERSION__: string | undefined;

export const APP_VERSION: string = typeof __MINTNOTES_MCP_VERSION__ === 'string' && __MINTNOTES_MCP_VERSION__
  ? __MINTNOTES_MCP_VERSION__
  : manifest.version;
