import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { consigneControle, consigneRealisation } from '../src/principal/consignes.ts'
import { lireFrontmatterSkill, listerSkills, MAX_SKILLS_PAR_AGENT, resoudreSkills, scannerSkills } from '../src/principal/skills.ts'

const DOSSIER_SKILLS = path.resolve(import.meta.dirname, '..', 'skills')

describe('skills internes Cadran', () => {
  it('scanne uniquement le dossier interne de Cadran', () => {
    const tous = scannerSkills(DOSSIER_SKILLS)
    expect(tous.length).toBeGreaterThanOrEqual(30)
    expect(tous.every((s) => s.chemin.startsWith(DOSSIER_SKILLS))).toBe(true)
    expect(scannerSkills('')).toEqual([])
    expect(scannerSkills(undefined)).toEqual([])
  })

  it('lit le frontmatter YAML simple et multiligne', () => {
    const r = lireFrontmatterSkill('---\nname: demo-skill\ndescription: >\n  Première ligne\n  deuxième ligne\n---\n# Corps', 'defaut')
    expect(r.nom).toBe('demo-skill')
    expect(r.description).toBe('Première ligne deuxième ligne')
  })

  it('filtre par mot-clé via listerSkills', () => {
    const r = listerSkills(DOSSIER_SKILLS, 'ponytail')
    expect(r.total).toBeGreaterThan(0)
    expect(r.items.some((s) => s.nom.includes('ponytail'))).toBe(true)
  })

  it('résout jusqu à 3 skills max et signale les inconnus', () => {
    const r = resoudreSkills(['ponytail', 'caveman', 'surgical-patch', 'rea-bug-fix'], DOSSIER_SKILLS)
    expect(r.inconnus).toEqual([])
    expect(r.trouves.length).toBe(MAX_SKILLS_PAR_AGENT)

    const bad = resoudreSkills(['skill-qui-nexiste-pas'], DOSSIER_SKILLS)
    expect(bad.trouves).toEqual([])
    expect(bad.inconnus).toEqual(['skill-qui-nexiste-pas'])
  })

  it('n ajoute rien à la consigne sans skill, et injecte les chemins si assignés', () => {
    const sans = consigneRealisation({ nom: '@a', etape: 'E1', zone: [], preparer: undefined, tester: undefined, texte: 'Fais X', suite: false, regles: null })
    expect(sans).not.toContain('Skills assignés')

    const avec = consigneRealisation({ nom: '@a', etape: 'E1', zone: [], preparer: undefined, tester: undefined, texte: 'Fais X', suite: false, regles: null, skills: [{ nom: 'caveman', chemin: '/skills/caveman/SKILL.md' }] })
    expect(avec).toContain('Skills assignés')
    expect(avec).toContain('- caveman : /skills/caveman/SKILL.md')

    const ctrl = consigneControle({ nom: '@b', etape: 'E1', auteur: '@a', resume: 'ok', fichiers: ['a.ts'], tester: undefined, texte: 'Vérifie', regles: null, skills: [{ nom: 'ponytail-review', chemin: '/skills/ponytail-review/SKILL.md' }] })
    expect(ctrl).toContain('- ponytail-review : /skills/ponytail-review/SKILL.md')
  })
})
