import { useEffect, useRef, type ReactNode } from 'react'
import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
import { Terminal as Xterm, type ITheme } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import type { Reglages } from '../partage/contrat.ts'
import { demander, faire } from './magasin.ts'

const TAILLES: Record<Reglages['terminal'], number> = { petit: 13, normal: 15, grand: 18 }

/** Les couleurs viennent des jetons : le terminal se fond dans sa carte, en clair comme en sombre. */
function theme(e: Element): ITheme {
  const v = (nom: string): string => getComputedStyle(e).getPropertyValue(nom).trim()
  return { background: v('--card'), foreground: v('--ink'), cursor: v('--work'), cursorAccent: v('--card'), selectionBackground: v('--line'), scrollbarSliderBackground: v('--line') }
}

/** Le vrai terminal de l'agent. l'utilisateur peut y écrire comme dans n'importe quelle fenêtre de commande. */
export function Terminal({ fenetreId, reglages }: { fenetreId: string; reglages: Reglages }): ReactNode {
  const boite = useRef<HTMLDivElement>(null)
  const terminal = useRef<{ t: Xterm; ajuster: () => void } | null>(null)

  useEffect(() => {
    const hote = boite.current!
    const t = new Xterm({
      allowProposedApi: true, fontFamily: "'Geist Mono Variable', monospace", fontSize: TAILLES[reglages.terminal], lineHeight: 1.5, scrollback: 5000, cursorBlink: true,
      // Les outils choisissent leurs couleurs sans connaître le fond : le contraste reste lisible.
      minimumContrastRatio: 4.5, theme: theme(hote),
    })
    muet(t)
    const ajusteur = new FitAddon()
    t.loadAddon(ajusteur)
    t.open(hote)
    try {
      const webgl = new WebglAddon()
      webgl.onContextLoss(() => webgl.dispose())
      t.loadAddon(webgl)
    } catch {
      // Pas de carte graphique : l'affichage simple suffit.
    }
    let parti = false
    let connu: number | null = null
    const attente: { texte: string; numero: number }[] = []
    const oublier = window.tdeck.ecouter('texte', (x) => {
      if (x.fenetreId !== fenetreId) return
      if (connu === null) attente.push(x)
      else if (x.numero > connu) t.write(x.texte)
    })
    const ajuster = (): void => {
      if (connu === null || hote.clientWidth === 0) return
      const d = ajusteur.proposeDimensions()
      if (d === undefined || Number.isNaN(d.cols) || (d.cols === t.cols && d.rows === t.rows)) return
      t.resize(d.cols, d.rows)
      faire('redimensionner', { fenetreId, colonnes: d.cols, lignes: d.rows })
    }
    terminal.current = { t, ajuster }
    void document.fonts.load("15px 'Geist Mono Variable'").then(() => demander('lireTerminal', { fenetreId })).then((image) => {
      if (parti || image === null) return
      t.resize(image.colonnes, image.lignes)
      t.write(image.contenu)
      connu = image.numero
      for (const x of attente) if (x.numero > connu) t.write(x.texte)
      ajuster()
      t.focus()
    }).catch(() => {})
    t.onData((touches) => {
      // Entrer dans la fenêtre ou la quitter n'est pas une touche de l'utilisateur.
      if (touches !== '\x1b[I' && touches !== '\x1b[O') faire('taper', { fenetreId, touches })
    })
    t.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown' || !e.ctrlKey || e.altKey) return true
      // Ctrl+C copie s'il y a une sélection, sinon il interrompt, comme dans le Terminal de Windows.
      if (e.key.toLowerCase() === 'c' && t.hasSelection()) {
        void navigator.clipboard.writeText(t.getSelection())
        t.clearSelection()
        return false
      }
      return e.key.toLowerCase() !== 'v' // le collage normal du navigateur s'en charge
    })
    let prevu = 0
    const taille = new ResizeObserver(() => {
      clearTimeout(prevu)
      // Une taille stable avant de prévenir l'outil : deux changements de suite brouillent son affichage.
      prevu = window.setTimeout(ajuster, 250)
    })
    taille.observe(hote)
    return () => {
      parti = true
      clearTimeout(prevu)
      taille.disconnect()
      oublier()
      terminal.current = null
      t.dispose()
    }
  }, [fenetreId])

  useEffect(() => {
    const x = terminal.current
    if (x === null) return
    x.t.options.theme = theme(boite.current!)
    x.t.options.fontSize = TAILLES[reglages.terminal]
    x.ajuster()
  }, [reglages.apparence, reglages.terminal])

  return <div className="ecran-terminal" ref={boite} />
}

/**
 * Les outils posent des questions au terminal (sa couleur, sa position). C'est l'app qui y répond : si l'écran
 * répondait aussi, l'outil recevrait deux réponses, dont une prise pour des touches de l'utilisateur.
 */
function muet(t: Xterm): void {
  const oui = (): boolean => true
  for (const id of [{ final: 'c' }, { prefix: '>', final: 'c' }, { prefix: '=', final: 'c' }, { final: 'n' }, { prefix: '?', final: 'n' }, { intermediates: '$', final: 'p' }, { prefix: '?', intermediates: '$', final: 'p' }, { prefix: '>', final: 'q' }, { final: 't' }]) t.parser.registerCsiHandler(id, oui)
  for (const n of [4, 10, 11, 12]) t.parser.registerOscHandler(n, (d) => d.includes('?'))
  t.parser.registerDcsHandler({ intermediates: '$', final: 'q' }, oui)
}
