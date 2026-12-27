/**
 * Les fichiers de réglage que l'app prépare pour les outils.
 *
 * Claude Code : deux fichiers à nous, donnés au lancement. Codex : aucun fichier.
 * Antigravity : ses alertes et ses outils vivent dans deux fichiers communs à tous ses usages. On y ajoute
 * une seule entrée, à notre nom, sans toucher au reste, et on sait la retirer.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { NOM_ANTIGRAVITY } from './alertes.ts'
import { commandeRelais } from './commande.ts'

const ALERTES_CLAUDE = ['UserPromptSubmit', 'Stop', 'StopFailure', 'Interrupt', 'PermissionRequest', 'Notification']

/** Écrits à chaque démarrage : le port change. Les jetons restent dans l'environnement de chaque fenêtre. */
export function ecrireReglagesClaude(dossier: string, port: number): { reglages: string; outilsMcp: string } {
  mkdirSync(dossier, { recursive: true })
  const reglages = path.join(dossier, 'claude.json')
  const outilsMcp = path.join(dossier, 'claude-outils.json')
  // En HTTP : sous Windows, une alerte par commande trop longue peut bloquer toute la session.
  const alerte = [{ hooks: [{ type: 'http', url: `http://127.0.0.1:${port}/alerte/claude`, timeout: 3600, headers: { Authorization: 'Bearer $TDECK_JETON' }, allowedEnvVars: ['TDECK_JETON'] }] }]
  ecrireNet(reglages, {
    // L'avertissement du full auto s'affiche sinon dans un terminal que personne ne regarde.
    skipDangerousModePermissionPrompt: true,
    // Au repos, Claude Code relit sinon toute la conversation pour proposer une phrase ou un résumé que personne ne lit.
    promptSuggestionEnabled: false,
    awaySummaryEnabled: false,
    idleCompaction: false,
    hooks: Object.fromEntries(ALERTES_CLAUDE.map((a) => [a, alerte])),
  })
  ecrireNet(outilsMcp, { mcpServers: { tdeck: { type: 'http', url: `http://127.0.0.1:${port}/mcp`, headers: { Authorization: 'Bearer ${TDECK_JETON}' } } } })
  return { reglages, outilsMcp }
}

/**
 * Dossier de réglages d'un service (DeepSeek, Ollama…), séparé de celui de l'abonnement Claude. Il est à nous :
 * on y répond d'avance aux questions du premier lancement, que personne ne verrait.
 */
export function preparerMaisonService(maison: string, projet: string): void {
  mkdirSync(maison, { recursive: true })
  const confiance = { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true }
  modifier(path.join(maison, '.claude.json'), (j) => {
    const projets = objet(j['projects'])
    const avec = Object.fromEntries([projet, projet.replaceAll('\\', '/')].map((p) => [p, { ...objet(projets[p]), ...confiance }]))
    return { theme: 'dark', ...j, hasCompletedOnboarding: true, projects: { ...projets, ...avec } }
  })
}

export class ReglageIllisible extends Error {
  constructor(fichier: string) {
    super(`${fichier} n'est pas lisible : Cadran n'y touche pas. Corrige-le ou renomme-le, puis réessaie.`)
    this.name = 'ReglageIllisible'
  }
}

/** `racine` : le dossier de l'utilisateur. Rend vrai si quelque chose a changé. */
export function relierAntigravity(racine: string, relais: string): boolean {
  const a = { type: 'command', command: commandeRelais(relais, 'alerte', 'antigravity', '--attente', '3500'), timeout: 3600 }
  const alertes = modifier(fichiers(racine).alertes, (j) => ({ ...j, [NOM_ANTIGRAVITY]: { SessionStart: [a], PreInvocation: [a], Stop: [a], PreToolUse: [{ matcher: '*', hooks: [a] }] } }))
  const outils = modifier(fichiers(racine).outils, (j) => ({ ...j, mcpServers: { ...objet(j['mcpServers']), [NOM_ANTIGRAVITY]: { command: relais, args: ['mcp'] } } }))
  return alertes || outils
}

export function delierAntigravity(racine: string): void {
  const f = fichiers(racine)
  const sans = (o: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([k]) => k !== NOM_ANTIGRAVITY))
  if (existsSync(f.alertes)) modifier(f.alertes, sans)
  if (existsSync(f.outils)) modifier(f.outils, (j) => ({ ...j, mcpServers: sans(objet(j['mcpServers'])) }))
}

const fichiers = (racine: string): { alertes: string; outils: string } => ({
  alertes: path.join(racine, '.gemini', 'config', 'hooks.json'),
  outils: path.join(racine, '.gemini', 'config', 'mcp_config.json'),
})
const objet = (x: unknown): Record<string, unknown> => (typeof x === 'object' && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : {})

function modifier(fichier: string, changer: (j: Record<string, unknown>) => Record<string, unknown>): boolean {
  let avant: Record<string, unknown> = {}
  if (existsSync(fichier)) {
    const texte = readFileSync(fichier, 'utf8').replace(/^\uFEFF/, '')
    if (texte.trim() !== '') {
      let lu: unknown
      try {
        lu = JSON.parse(texte)
      } catch {
        throw new ReglageIllisible(fichier)
      }
      if (typeof lu !== 'object' || lu === null || Array.isArray(lu)) throw new ReglageIllisible(fichier)
      avant = lu as Record<string, unknown>
    }
  }
  const apres = changer(avant)
  if (isDeepStrictEqual(avant, apres)) return false
  // L'original d'avant TDeck, gardé une fois pour toutes.
  const copie = `${fichier}.avant-tdeck2`
  if (existsSync(fichier) && !existsSync(copie)) copyFileSync(fichier, copie)
  mkdirSync(path.dirname(fichier), { recursive: true })
  ecrireNet(fichier, apres)
  return true
}

/** Écrit à côté puis remplace : un fichier à moitié écrit casserait l'outil. */
function ecrireNet(fichier: string, contenu: unknown): void {
  const essai = `${fichier}.tdeck2.tmp`
  writeFileSync(essai, JSON.stringify(contenu, null, 2) + '\n')
  renameSync(essai, fichier)
}
