import { useEffect, useState, type ReactNode } from 'react'
import type { Jetons, Reponse, Situation } from '../partage/contrat.ts'
import { Choix, useHeure } from './commun.tsx'
import { demander, dire, faire, type Projet } from './magasin.ts'
import { enJetons, heure, motJetons, vueJauge } from './vue.ts'

export function Quotas({ situation, projets }: { situation: Situation; projets: ReadonlyMap<string, Projet> }): ReactNode {
  const [fenetre, poser] = useState<'5h' | 'semaine'>('5h')
  const maintenant = useHeure(1000)
  const minute = useHeure(60_000)
  const relever = useHeure(120_000)
  useEffect(() => faire('releverQuotas', {}), [relever])
  const [jetons, poserJetons] = useState<Reponse<'jetons'> | null>(null)
  const releves = situation.ias.map((i) => i.releve).join()
  useEffect(() => void demander('jetons', {}).then(poserJetons, () => {}), [minute, releves])
  const pretes = situation.ias.filter((i) => i.active && i.installe)
  /** Gardé dans l'historique : le compte reste, agents ouverts ou non. */
  const dansTDeck = (ia: string): string => {
    const n = jetons?.ias.find((x) => x.ia === ia)?.[fenetre]
    return n === undefined || n.total === 0 ? 'Aucun jeton utilisé dans Cadran' : `${enJetons(n.total)} ${motJetons(n.relus)}`
  }
  const lignes = pretes.filter((i) => !i.service).map((i) => {
    const j = i.jauges.find((x) => x.fenetre === fenetre)
    return { ia: i, v: j === undefined || i.releve === null ? null : vueJauge(j, fenetre, i.releve, maintenant) }
  })
  return (
    <main className="page">
      <div className="colonne">
        <div className="tete">
          <h1 className="titre">Quotas</h1>
          <Choix nom="Période" classe="verre" options={[['5h', '5 heures'], ['semaine', 'Semaine']]} valeur={fenetre} choisir={(v) => poser(v as '5h' | 'semaine')} />
        </div>
        <section className="carte jauges">
          {lignes.map(({ ia, v }) => (
            <div key={ia.id} className="jauge">
              <div><b>{ia.nom}</b><span className={`c-${v?.signe ?? 'queue'}`} style={{ fontWeight: 600 }}>{v?.allure ?? 'Pas encore de relevé'}</span><span className="pousse mut chiffres">{v?.remise}</span></div>
              <div className="tube">
                <div className="creux">{v !== null && <div className={`plein gloss ${v.vieux ? 'c-queue' : v.signe === 'fail' ? 'c-fail' : v.signe === 'wait' ? 'c-wait' : 'c-work'}`} style={{ width: `${v.pour}%` }} />}</div>
                {v !== null && <span className={`pour chiffres ${v.pour < 7 ? 'dehors' : ''}`} style={v.pour < 7 ? { left: `calc(${v.pour}% + 14px)` } : undefined}>{v.pour} %</span>}
                {v?.ecoule != null && <span aria-hidden="true" className="trait-temps" style={{ left: `${v.ecoule}%` }} />}
              </div>
              <div className="petit mut"><span className="chiffres">{dansTDeck(ia.id)}</span>{ia.releve !== null && v !== null && !v.vieux && <span className="pousse chiffres">Relevé à {heure(ia.releve)}</span>}</div>
            </div>
          ))}
          {pretes.filter((i) => i.service).map((ia) => (
            <div key={ia.id} className="jauge"><div><b>{ia.nom}</b><span className="mut">Pas de quota annoncé par ce service</span></div><div className="petit mut chiffres">{dansTDeck(ia.id)}</div></div>
          ))}
          <p className="mut petit">Le trait vertical marque le temps déjà écoulé. Si la barre le dépasse, tu consommes trop vite. Relus : la conversation, que l’IA relit à chaque réponse.</p>
        </section>
        <div className="cote">
          <Usage projets={projets} jetons={jetons?.projets ?? []} />
          <Repartir situation={situation} lignes={lignes} />
        </div>
      </div>
    </main>
  )
}

function Usage({ projets, jetons }: { projets: ReadonlyMap<string, Projet>; jetons: readonly ({ projetId: string } & Jetons)[] }): ReactNode {
  const lignes = jetons.filter((j) => j.total > 0 && projets.has(j.projetId)).sort((a, b) => b.total - a.total).slice(0, 8)
  const repos = jetons.reduce((n, j) => n + j.repos, 0)
  return (
    <section className="carte">
      <h2>Jetons par projet, 7 derniers jours</h2>
      {lignes.length === 0 && <p className="mut">Rien pour l’instant.</p>}
      {lignes.map((j) => <div key={j.projetId} className="usage"><span className="coupe">{projets.get(j.projetId)!.etat.projet!.nom}</span><span><span style={{ width: `${(j.total / lignes[0]!.total) * 100}%` }} /></span><span className="chiffres" title={motJetons(j.relus)}>{enJetons(j.total)}</span></div>)}
      {repos > 0 && <p className="c-wait petit">{enJetons(repos)} jetons consommés par des agents au repos. Ce n’est pas normal : montre-le à Claude.</p>}
    </section>
  )
}

/** Une IA va trop vite pendant qu'une autre a de la marge : proposer de lui confier la suite. */
function Repartir({ situation, lignes }: { situation: Situation; lignes: readonly { ia: Situation['ias'][number]; v: ReturnType<typeof vueJauge> | null }[] }): ReactNode {
  const choisie = situation.ias.find((i) => i.id === situation.reglages.preference)
  const vus = lignes.flatMap(({ ia, v }) => (v === null || v.vieux ? [] : [{ ia, v }]))
  const presse = vus.filter((x) => x.v.signe === 'wait' || x.v.signe === 'fail').sort((a, b) => b.v.pour - a.v.pour)[0]
  // Une IA pleine est arrêtée : toute autre à moitié libre peut prendre la suite, même si elle suit son rythme.
  const large = vus.filter((x) => x.ia !== presse?.ia && ((x.v.ecoule ?? 100) - x.v.pour > 25 || (presse?.v.signe === 'fail' && x.v.pour <= 50))).sort((a, b) => a.v.pour - b.v.pour)[0]
  const regler = (valeur: string): void => faire('regler', { cle: 'preference', valeur })
  return (
    <section className="carte">
      <h2>Mieux répartir</h2>
      {choisie !== undefined
        ? <><p>Les prochaines recherches partiront chez {choisie.nom}.</p><button className="b trait discret" onClick={() => regler('')}>Annuler</button></>
        : presse !== undefined && large !== undefined
          ? <><p>{presse.v.signe === 'fail' ? `${presse.ia.nom} est plein` : `${presse.ia.nom} consomme vite`} et {large.ia.nom} a de la marge. Les prochaines recherches peuvent changer de main.</p><button className="b trait discret" onClick={() => (regler(large.ia.id), dire(`C’est noté : ${large.ia.nom} d’abord.`))}>Confier à {large.ia.nom}</button></>
          : <p className="mut">Rien à changer pour l’instant.</p>}
    </section>
  )
}
