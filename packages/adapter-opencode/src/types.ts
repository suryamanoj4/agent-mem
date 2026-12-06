import type { Plugin } from "@opencode/plugin";

type PluginDefinition = Parameters<typeof Plugin.define>[0];
export type OpenCodeContext = Parameters<PluginDefinition["setup"]>[0];
