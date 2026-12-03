import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'

/** `$DSH_HOME` (an empty value is unset), else `~/.dsh`. */
export function dshHomeFromEnv(env: Record<string, string | undefined> = process.env): string {
  return env.DSH_HOME || join(homedir(), '.dsh')
}

/** `$SYSTEM_INSTALL` (an empty value is unset), else `~/.system`: where `system` keeps its releases and `current` link. */
export function installDir(env: Record<string, string | undefined> = process.env): string {
  return env.SYSTEM_INSTALL || join(homedir(), '.system')
}

/** `$DSH_HOME`: the launcher's home resolver when present. */
export function dshHome(ctx: Context): string {
  const homePath = ctx.get('dshHomePath' as never) as ((...s: string[]) => string) | undefined
  return homePath ? homePath() : dshHomeFromEnv()
}

/** `$DSH_HOME/system/...`: the launcher's home resolver when present. */
export function systemPath(ctx: Context, ...segments: string[]): string {
  const homePath = ctx.get('dshHomePath' as never) as ((...s: string[]) => string) | undefined
  return homePath ? homePath('system', ...segments) : join(dshHomeFromEnv(), 'system', ...segments)
}
