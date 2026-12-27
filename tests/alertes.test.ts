import { describe, expect, it } from 'vitest'
import { lireAlerte, repondreAccord, repondreFullAuto, trierAntigravity } from '../src/adaptateurs/alertes.ts'

const agy = (hookEventName: string, plus: object = {}) => lireAlerte('antigravity', { hookEventName, conversationId: 'c', transcriptPath: '/t', lastUserInput: 'GO', ...plus })

describe('alertes', () => {
  it('Claude et Codex', () => {
    const de = (hook_event_name: string, plus: object = {}) => lireAlerte('codex', { hook_event_name, session_id: 's', transcript_path: '/t', ...plus })
    expect(de('UserPromptSubmit', { prompt: 'GO' })).toEqual({ genre: 'tour_commence', consigne: 'GO', session: 's', journal: '/t' })
    expect(de('Stop', { last_assistant_message: 'Fait' })).toMatchObject({ genre: 'tour_fini', dernierTexte: 'Fait' })
    expect(de('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'x' } })).toEqual({ genre: 'accord', outil: 'Bash', detail: { command: 'x' } })
    expect(de('PermissionRequest', { tool_name: 'AskUserQuestion', tool_input: 1 })).toEqual({ genre: 'question', detail: 1 })
    expect(de('SessionStart')).toEqual({ genre: 'session', session: 's', journal: '/t' })
    expect(de('Interrupt')).toMatchObject({ genre: 'tour_fini', fin: 'echap' })
    expect(de('StopFailure', { error: 'rate_limit', last_assistant_message: 'limite' })).toMatchObject({ fin: 'quota', dernierTexte: 'limite' })
    expect(de('StopFailure', { error: 'server_error', error_details: '500' })).toMatchObject({ fin: 'erreur', dernierTexte: '500' })
    expect(de('Nouveau')).toBeNull()
  })

  it('Antigravity : un tour ne commence qu’une fois, même avec plusieurs appels au modèle', () => {
    expect(agy('PreInvocation', { invocationNum: 0 })).toMatchObject({ genre: 'tour_commence', consigne: 'GO', session: 'c' })
    expect(agy('PreInvocation', { invocationNum: 1 })).toBeNull()
    expect(agy('Stop', { fullyIdle: true })).toMatchObject({ genre: 'tour_fini', fin: 'normale', enFond: false })
    expect(agy('Stop', { fullyIdle: true, terminationReason: 'USER_CANCELED' })).toMatchObject({ fin: 'echap' })
    expect(agy('Stop', { terminationReason: 'ERROR', error: 'RESOURCE_EXHAUSTED: quota' })).toMatchObject({ fin: 'quota' })
    expect(agy('Stop', { terminationReason: 'ERROR', error: 'boum' })).toMatchObject({ fin: 'erreur', dernierTexte: 'boum' })
    expect(agy('Stop', { fullyIdle: false })).toMatchObject({ enFond: true })
    expect(agy('PreToolUse', { toolCall: { name: 'run_command', args: { CommandLine: 'ls' } } })).toMatchObject({ genre: 'accord', outil: 'run_command' })
    expect(agy('PreToolUse', { toolCall: { name: 'ask_question', args: 1 } })).toMatchObject({ genre: 'question' })
  })

  it('Antigravity annonce tout : seul ce qui compte arrive à Tony', () => {
    const t = (nom: string, d: unknown = {}, important = false) => trierAntigravity(nom, d, important)
    expect(t('read_file')).toBe('oui')
    expect(t('call_mcp_tool', { ServerName: 'tdeck2' })).toBe('oui')
    expect(t('mcp_tdeck2_lire_messages')).toBe('oui')
    expect(t('call_mcp_tool', { ServerName: 'autre' })).toBeNull()
    expect(t('run_command', { CommandLine: 'x' }, true)).toBeNull()
    expect(t('write_file')).toBeNull()
    expect(t('write_file', {}, true)).toBe('oui')
    expect(t('nouvel_outil', null)).toBeNull()
  })

  it.each([null, undefined, 3, 'x', [], {}])('illisible : %j', (x) => {
    expect(lireAlerte('claude', x)).toBeNull()
    expect(lireAlerte('antigravity', x)).toBeNull()
  })

  it('réponses au format de chaque outil', () => {
    expect(repondreAccord('antigravity', 'oui')).toBe('{"decision":"auto_approve"}')
    expect(repondreAccord('antigravity', 'laisser')).toBe('{"decision":"ask"}')
    expect(repondreAccord('claude', 'laisser')).toBe('{}')
    expect(JSON.parse(repondreAccord('codex', 'non', 'r'))).toEqual({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: 'r' } } })
    expect(repondreFullAuto('antigravity', { genre: 'question', detail: 1 })).toContain('deny')
    expect(repondreFullAuto('claude', { genre: 'accord', outil: 'Bash', detail: 1 })).toContain('allow')
  })
})

it('Claude : une question posée dans son terminal se voit, un simple repos non', () => {
  const n = (type: string) => lireAlerte('claude', { hook_event_name: 'Notification', notification_type: type, message: 'Auto mode has a notice' })
  expect(n('agent_needs_input')).toEqual({ genre: 'attend', texte: 'Auto mode has a notice' })
  expect(n('permission_prompt')).toMatchObject({ genre: 'attend' })
  expect(n('idle_prompt')).toBeNull()
})
