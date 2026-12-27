import { describe, expect, it } from 'vitest'
import { enResume, enTexte, masquer } from '../src/partage/textes.ts'

describe('masquer les secrets', () => {
  it.each([
    ['clé sk-ant-api03-abcdefghijklmnop1234 utilisée', 'sk-ant'],
    ['ghp_abcdefghijklmnopqrstuvwxyz0123456789', 'ghp_'],
    ['github_pat_11ABCDEFG0abcdefghijkl_mnop', 'github_pat'],
    ['AKIAIOSFODNN7EXAMPLE', 'AKIA'],
    ['password=Tr0ub4dor', 'Tr0ub4dor'],
    ['PASSWORD: "deux mots"', 'deux mots'],
    ['mot de passe : azerty', 'azerty'],
    ['{"api_key":"abc123def"}', 'abc123def'],
    ['ACCESS_TOKEN=abcdef123', 'abcdef123'],
    ['postgres://tony:motdepasse@serveur/base', 'motdepasse'],
    ['-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----', 'MIIabc'],
    ['-----BEGIN PRIVATE KEY-----\nMIIcoupé', 'MIIcoupé'],
  ])('%s', (texte, secret) => {
    expect(masquer(texte)).not.toContain(secret)
    expect(masquer(texte)).toContain('[masqué]')
  })

  it.each(['14 fichiers modifiés', 'tokens: 4 500', 'jeton : 12', 'Le mot de passe est demandé', 'https://code.claude.com:443/docs', 'commit 6b84144'])('laisse : %s', (t) => {
    expect(masquer(t)).toBe(t)
  })
})

describe('résumé', () => {
  it('tient en 300 caractères, comptés comme SQLite, sans couper un emoji', () => {
    const r = enResume('🙂'.repeat(400))
    expect([...r]).toHaveLength(300)
    expect(r.isWellFormed()).toBe(true)
    expect(enResume(r)).toBe(r)
  })
  it('sur une ligne, sans caractère invisible', () => {
    expect(enResume('  a\r\n\tb\u0000c\u001b[31m d ')).toBe('a b c [31m d')
    expect(enResume('x\ud800y').isWellFormed()).toBe(true)
  })
  it('un texte long garde ses lignes', () => {
    expect(enTexte('a\r\n\tb\u0000')).toBe('a\n\tb')
  })
})
