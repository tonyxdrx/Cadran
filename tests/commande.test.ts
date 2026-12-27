import { describe, expect, it } from 'vitest'
import { ABONNEMENTS, commande, SERVICES_CONNUS, type Accord, type ConfigIa, commandeRelais } from '../src/adaptateurs/commande.ts'

const [claude, codex, antigravity] = ABONNEMENTS as [ConfigIa, ConfigIa, ConfigIa]
const deepseek: ConfigIa = { id: 'deepseek', nom: 'DeepSeek', outil: 'claude', service: { adresse: SERVICES_CONNUS.deepseek, modele: 'deepseek-v4-pro', modeleRapide: 'deepseek-flash' } }
const local: ConfigIa = { id: 'ollama-qwen', nom: 'Qwen local', outil: 'claude', service: { adresse: SERVICES_CONNUS.ollama, modele: 'qwen3.5' } }

describe('lancer un agent', () => {
  it.each<[ConfigIa, Accord, string]>([
    [claude, 'toujours', '--permission-mode manual --disable-slash-commands --strict-mcp-config --disallowedTools=AskUserQuestion -- GO'],
    [claude, 'important', '--permission-mode auto --disable-slash-commands --strict-mcp-config --disallowedTools=AskUserQuestion -- GO'],
    [claude, 'jamais', '--permission-mode bypassPermissions --disable-slash-commands --strict-mcp-config --disallowedTools=AskUserQuestion -- GO'],
    [codex, 'toujours', '--sandbox workspace-write --ask-for-approval on-request -- GO'],
    [codex, 'important', '--approve-for-me -- GO'],
    [codex, 'jamais', '--dangerously-bypass-approvals-and-sandbox -- GO'],
    [antigravity, 'toujours', '-i GO'],
    [antigravity, 'important', '--mode auto -i GO'],
    [antigravity, 'jamais', '--dangerously-skip-permissions -i GO'],
  ])('$nom, %s', (ia, accord, attendu) => {
    const c = commande({ ia, accord, consigne: 'GO' })
    expect(c.args.join(' ')).toBe(attendu)
    expect(c.env).toEqual({})
  })

  it('sans Git Bash : PowerShell seul, jamais zéro commande', () => {
    const c = commande({ ia: claude, accord: 'jamais', consigne: 'GO', sansGitBash: true })
    expect(c.args).toContain('--disallowedTools=AskUserQuestion,Bash')
    expect(c.env).toEqual({ CLAUDE_CODE_USE_POWERSHELL_TOOL: '1' })
    expect(commande({ ia: claude, accord: 'toujours', consigne: 'GO', sansGitBash: true }).args).toContain('--disallowedTools=AskUserQuestion,Bash')
    expect(commande({ ia: deepseek, accord: 'jamais', consigne: 'GO', sansGitBash: true, cle: 'k', maison: 'm' }).env['CLAUDE_CODE_USE_POWERSHELL_TOOL']).toBe('1')
  })

  it('liaison : ni port ni jeton dans les alertes de Codex, sinon il redemanderait à chaque fois', () => {
    const l = { relais: 'C:\\Users\\User Name\\relais.exe', port: 4242 }
    const c = commande({ ia: codex, accord: 'toujours', consigne: 'GO', liaison: l, dossier: 'C:\\t\\lynx' }).args
    const alertes = c.filter((a) => a.startsWith('hooks.'))
    expect(alertes).toHaveLength(5)
    expect(alertes[2]).toBe(String.raw`hooks.Stop=[{hooks=[{type="command",command="\"C:\\Users\\User Name\\relais.exe\" alerte codex --attente 3500",timeout=3600}]}]`)
    expect(alertes.join()).not.toContain('4242')
    expect(c.find((a) => a.startsWith('mcp_servers'))).toContain('127.0.0.1:4242/mcp')
    expect(c.find((a) => a.startsWith('projects'))).toBe(String.raw`projects={"C:\\t\\lynx"={trust_level="trusted"}}`)
    expect(commande({ ia: antigravity, accord: 'jamais', consigne: 'GO', liaison: l, dossier: '/t/a b' }).args).toEqual(['--no-server', '--settings', JSON.stringify({ trustedWorkspaces: ['/t/a b'], statusLine: { type: 'command', command: commandeRelais(l.relais, 'alerte', 'antigravity-etat', '--attente', '5') } }), '--dangerously-skip-permissions', '-i', 'GO'])
    expect(commande({ ia: claude, accord: 'important', consigne: 'GO', outilsMcp: 'm.json' }).args.join(' ')).toBe('--permission-mode auto --disable-slash-commands --strict-mcp-config --mcp-config m.json --allowedTools=mcp__tdeck --disallowedTools=AskUserQuestion -- GO')
  })

  it('un service sans Claude derrière n’utilise jamais le mode auto de Claude', () => {
    const args = (accord: Accord): string => commande({ ia: local, accord, consigne: 'GO', cle: 'ollama', maison: 'm' }).args[1]!
    expect([args('toujours'), args('important'), args('jamais')]).toEqual(['manual', 'acceptEdits', 'bypassPermissions'])
  })

  it('DeepSeek : sa clé, son adresse, son dossier, et rien de l’abonnement', () => {
    const c = commande({ ia: deepseek, accord: 'jamais', consigne: 'GO', cle: 'secret', maison: 'C:\\ia\\deepseek' })
    expect(c.env).toMatchObject({ ANTHROPIC_BASE_URL: 'https://api.deepseek.com/anthropic', ANTHROPIC_AUTH_TOKEN: 'secret', ANTHROPIC_API_KEY: '', ANTHROPIC_MODEL: 'deepseek-v4-pro', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'deepseek-flash', CLAUDE_CONFIG_DIR: 'C:\\ia\\deepseek' })
    expect(c.args.join(' ')).not.toContain('secret')
    for (const v of ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK']) expect(c.retirer!.test(v)).toBe(true)
    expect(c.retirer!.test('CLAUDE_CODE_GIT_BASH_PATH')).toBe(false)
  })

  it('refuse un service sans clé ou sans dossier : la connexion Claude partirait chez lui', () => {
    expect(() => commande({ ia: deepseek, accord: 'jamais', consigne: 'GO', maison: 'm' })).toThrow('clé')
    expect(() => commande({ ia: deepseek, accord: 'jamais', consigne: 'GO', cle: 'k' })).toThrow('dossier')
    expect(() => commande({ ia: { ...deepseek, outil: 'codex' }, accord: 'jamais', consigne: 'GO', cle: 'k', maison: 'm' })).toThrow('Claude Code')
  })

  it('reprise, et consigne qui ressemble à une option', () => {
    expect(commande({ ia: claude, accord: 'important', consigne: 'x', reprise: 'id1' }).args.slice(-4)).toEqual(['--resume', 'id1', '--', 'x'])
    expect(commande({ ia: codex, accord: 'important', consigne: '', reprise: 'id1' }).args.slice(-2)).toEqual(['resume', 'id1'])
    expect(commande({ ia: { id: 'antigravity', nom: 'Antigravity', outil: 'antigravity' }, accord: 'toujours', consigne: 'x', reprise: 'id1' }).args).toEqual(['--conversation', 'id1', '-i', 'x'])
    expect(commande({ ia: codex, accord: 'important', consigne: '--version' }).args.slice(-2)).toEqual(['--', '--version'])
  })
})
