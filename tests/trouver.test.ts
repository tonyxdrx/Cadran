import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { trouverProgramme } from '../src/terminaux/trouver.ts'

const base = mkdtempSync(path.join(tmpdir(), 'trouver-'))
afterAll(() => rmSync(base, { recursive: true, force: true }))
const poser = (...morceaux: string[]): string => {
  const f = path.join(base, ...morceaux)
  mkdirSync(path.dirname(f), { recursive: true })
  writeFileSync(f, '')
  return f
}

describe('trouver le vrai programme', () => {
  it('prend le .exe, dans l’ordre du PATH', () => {
    const a = poser('a', 'claude.exe')
    poser('b', 'claude.exe')
    expect(trouverProgramme('claude', `C-relatif;"${path.dirname(a)}";${path.join(base, 'b')}`, true)).toBe(a)
  })

  it('passe derrière un raccourci npm global, paquet principal ou voisin', () => {
    poser('npm', 'codex.cmd')
    poser('npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js')
    const vrai = poser('npm', 'node_modules', '@openai', 'codex', 'node_modules', '@openai', 'codex-win32-x64', 'vendor', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe')
    expect(trouverProgramme('codex', path.join(base, 'npm'), true)).toBe(vrai)
  })

  it('passe derrière un raccourci npm local', () => {
    poser('p', 'node_modules', '.bin', 'claude.cmd')
    const vrai = poser('p', 'node_modules', '@anthropic-ai', 'claude-code-win32-x64', 'claude.exe')
    expect(trouverProgramme('claude', path.join(base, 'p', 'node_modules', '.bin'), true)).toBe(vrai)
  })

  it('ne renvoie jamais un raccourci : mieux vaut « absent »', () => {
    poser('seul', 'agy.cmd')
    poser('vide', 'codex.cmd')
    expect(trouverProgramme('agy', path.join(base, 'seul'), true)).toBeNull()
    expect(trouverProgramme('codex', path.join(base, 'vide'), true)).toBeNull()
    expect(trouverProgramme('claude', '', true)).toBeNull()
  })
})
