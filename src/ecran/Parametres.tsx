import type { ReactNode } from 'react'
import type { Reglages, Situation } from '../partage/contrat.ts'
import { Choix } from './commun.tsx'
import { faire } from './magasin.ts'

const REGLAGES: readonly (readonly [Exclude<keyof Reglages, 'preference'>, string, readonly (readonly [string, string])[]])[] = [
  ['apparence', 'Apparence', [['clair', 'Clair'], ['sombre', 'Sombre']]],
  ['verre', 'Effet de verre', [['discret', 'Discret'], ['normal', 'Normal'], ['fort', 'Fort']]],
  ['terminal', 'Texte des terminaux', [['petit', 'Petit'], ['normal', 'Normal'], ['grand', 'Grand']]],
  ['alerte', 'M’alerter si un agent attend', [['oui', 'Oui'], ['non', 'Non']]],
  ['accord', 'Me demander l’accord', [['toujours', 'Toujours'], ['important', "L'important"], ['jamais', 'Jamais']]],
]
const ACCORDS: Record<Reglages['accord'], string> = {
  toujours: 'Les agents demandent avant chaque action.',
  important: 'Les agents demandent avant de supprimer, publier ou modifier une base.',
  jamais: 'Les agents valident tout seuls, sans aucune pause.',
}

export function Parametres({ situation, connecter }: { situation: Situation; connecter: () => void }): ReactNode {
  const { reglages, ias, avertissements } = situation
  const eteindre = (id: string, active: boolean): void => {
    const eteintes = ias.filter((i) => (i.id === id ? active : !i.active)).map((i) => i.id)
    faire('regler', { cle: 'ias_eteintes', valeur: eteintes.join(',') })
  }
  return (
    <main className="page">
      <div className="colonne etroite">
        <h1 className="titre">Paramètres</h1>
        <section className="carte reglages">
          {REGLAGES.map(([cle, nom, options]) => <div key={cle} className="reglage"><span>{nom}</span><Choix nom={nom} options={options} valeur={reglages[cle]} choisir={(valeur) => faire('regler', { cle, valeur })} /></div>)}
          <p className="mut petit">{ACCORDS[reglages.accord]}</p>
        </section>
        <section className="carte mes-ias">
          <h2>Mes IA</h2>
          {ias.map((i) => (
            <div key={i.id} className="ia">
              <span>{i.nom}</span>
              {i.service && <button className="b discret petit mut" style={{ padding: '0 14px' }} onClick={() => faire('retirerService', { id: i.id })}>Retirer</button>}
              <span className="mut petit">{i.installe ? (i.service ? 'Clé API' : 'Abonnement') : 'Pas installé'}</span>
              <button role="switch" className="bascule" aria-checked={i.active} aria-label={i.nom} onClick={() => eteindre(i.id, i.active)}><span><span /></span></button>
            </div>
          ))}
          <button className="b lien discret" onClick={connecter}>Connecter une autre IA</button>
        </section>
        {avertissements.length > 0 && <section className="carte mes-ias"><h2>À savoir</h2>{avertissements.map((a) => <p key={a} className="petit c-wait" style={{ paddingBottom: 10 }}>{a}</p>)}</section>}
      </div>
    </main>
  )
}
