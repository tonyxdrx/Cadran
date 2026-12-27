/**
 * Variables données à un outil. On retire ce qui vient d'un agent ou d'une app qui aurait lancé TDeck :
 * avec CLAUDE_CODE_CHILD_SESSION, Claude n'écrirait plus son journal.
 */
export function environnement(parent: NodeJS.ProcessEnv, propres: Readonly<Record<string, string>>): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [nom, valeur] of Object.entries(parent)) {
    if (valeur === undefined || /^(TDECK_|CLAUDECODE$|CLAUDE_CODE_CHILD_|ELECTRON_RUN_AS_NODE$|NODE_OPTIONS$)/i.test(nom)) continue
    env[nom] = valeur
  }
  return { ...env, ...propres }
}
