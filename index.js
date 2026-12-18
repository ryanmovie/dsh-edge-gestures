import z from '@deepseek-ai/schemastery'

export const Config = z.object({
  leftGesture: z.boolean().default(true).volatile(),
  rightGesture: z.boolean().default(true).volatile(),
  autoFocusOnSwitch: z.boolean().default(false).volatile(),
})

export function apply() {}
