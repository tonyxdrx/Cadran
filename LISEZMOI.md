<p align="center"><img src="ressources/icone.svg" alt="" width="96"></p>

<h1 align="center">Cadran</h1>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/visite/titre-accroche-fr-sombre.svg">
    <img src="docs/visite/titre-accroche-fr-clair.svg" alt="Une idée. Toute une équipe d’IA." width="100%">
  </picture>
</p>

<p align="center">Claude Code, Codex et Antigravity construisent ton projet ensemble, dans une seule fenêtre.</p>

<p align="center">
  <a href="../../releases"><strong>Télécharger pour Windows</strong></a>
  &nbsp;·&nbsp;
  <a href="#installer">Installer</a>
  &nbsp;·&nbsp;
  <a href="README.md">English</a>
</p>

<br>

<p align="center">
  <a href="docs/visite/visite-fr.mp4"><img src="docs/visite/visite-fr.webp" alt="La visite de Cadran en 30 secondes : l’idée, le plan, le contrôle, l’historique, les terminaux, les quotas et les autres IA." width="100%"></a>
</p>

<div align="center">
<details>
<summary><strong>Regarder avec le son</strong>, 30 secondes</summary>

https://github.com/user-attachments/assets/0b7017b6-d716-4dff-89f6-fcd121e31287

</details>
</div>

<br><br>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/visite/titre-canvas-fr-sombre.svg">
    <img src="docs/visite/titre-canvas-fr-clair.svg" alt="Un chef découpe. L’équipe avance." width="100%">
  </picture>
</p>

<p align="center">Écris une phrase. Le chef en fait un plan, chaque étape devient une carte, chaque carte reçoit son IA.<br>Celles qui peuvent avancer en même temps partent ensemble.</p>

<p align="center"><img src="docs/visite/canvas.webp" alt="Le Canvas : les cartes apparaissent, passent au bleu quand une IA travaille, puis au vert." width="100%"></p>

<br><br>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/visite/titre-controle-fr-sombre.svg">
    <img src="docs/visite/titre-controle-fr-clair.svg" alt="Une IA code. Une autre vérifie." width="100%">
  </picture>
</p>

<p align="center">Raté ? La carte passe au rouge et repart en correction toute seule.<br>Donne ta commande de test : elle passe avant chaque ajout à ton projet.</p>

<p align="center"><img src="docs/visite/controle.webp" alt="La carte « Carnet d’ordres » passe en contrôle, puis en rouge, puis au vert une fois corrigée." width="100%"></p>

<br><br>

<table>
<tr>
<td width="50%" valign="top">
<p><img src="docs/visite/terminaux.webp" alt="Un terminal où Claude écrit, teste et corrige son code." width="100%"></p>
<h3>Entre dans chaque terminal</h3>
<p>Chaque IA travaille dans sa propre copie du projet. Regarde-la faire, écris-lui quand tu veux.</p>
</td>
<td width="50%" valign="top">
<p><img src="docs/visite/historique.webp" alt="Le curseur de l’historique remonte, les cartes retrouvent leur état d’avant." width="100%"></p>
<h3>Rejoue tout</h3>
<p>Tire le curseur et revois ton projet à n’importe quel moment. Une étape ne te plaît pas ? Annule son travail.</p>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<p><img src="docs/visite/quotas.webp" alt="Trois jauges se remplissent : Claude, Codex et Antigravity." width="100%"></p>
<h3>Garde l’œil sur tes quotas</h3>
<p>Une jauge par IA, et l’heure de remise à zéro. Quota vide ? Une autre IA peut reprendre l’étape.</p>
</td>
<td width="50%" valign="top">
<p><img src="docs/visite/ia.webp" alt="La fenêtre « Connecter une autre IA », avec DeepSeek puis Ollama." width="100%"></p>
<h3>Ajoute DeepSeek ou une IA locale</h3>
<p>DeepSeek, Ollama, Ollama Cloud ou un service compatible. Ta clé est chiffrée par Windows.</p>
</td>
</tr>
</table>

<br><br>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/visite/titre-grand-fr-sombre.svg">
    <img src="docs/visite/titre-grand-fr-clair.svg" alt="Même avec 240 étapes." width="100%">
  </picture>
</p>

<p align="center"><img src="docs/visite/grand.webp" alt="Un très grand plan défile : des dizaines de cartes vertes, bleues et orange." width="100%"></p>

<br><br>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/visite/titre-depart-fr-sombre.svg">
    <img src="docs/visite/titre-depart-fr-clair.svg" alt="À toi de jouer." width="100%">
  </picture>
</p>

## Installer

1. **Prépare ton PC** : Windows 10 ou 11, et [Git](https://git-scm.com/downloads/win).
2. **Installe au moins une IA** et connecte-toi : [Claude Code](https://code.claude.com/docs/en/setup), [Codex](https://learn.chatgpt.com/docs/codex/cli) ou [Antigravity](https://antigravity.google/docs/cli/install). À deux, elles se vérifient entre elles.
3. **Installe Cadran** : prends `Cadran-….exe` dans les [versions](../../releases) et double-clique.
4. **Lance-toi** : un dossier, ta phrase, **Démarrer**.

<details>
<summary><strong>Tu préfères partir du code ?</strong></summary>

<br>

Il te faut en plus Node.js 24 et Go 1.27.

```bash
npm ci --ignore-scripts
npm run verifier
npm run installeur
```

`verifier` lance les tests. `installeur` crée `Cadran-….exe` dans `sortie/installeur`.

</details>

<br>

<p align="center">
  Gratuit et open source, sous licence <a href="LICENSE">MIT</a>.<br>
  <sub>Pas de compte Cadran. Ton historique reste sur ton PC.<br>Projet indépendant, sans lien avec Anthropic, OpenAI ou Google.</sub>
</p>
