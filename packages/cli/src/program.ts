import { Command } from 'commander'

/** The `system` program, with no command yet: the thin client's here, the process that boots DSH's in `@system/app`. */
export const newProgram = () => new Command('system')
  .description('System: a durable work control plane for replaceable AI Workers')
