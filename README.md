<p align="center"><img src="ressources/icone.svg" alt="" width="96"></p>

<h1 align="center">Cadran</h1>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/visite/titre-accroche-en-sombre.svg">
    <img src="docs/visite/titre-accroche-en-clair.svg" alt="One idea. A whole team of AIs." width="100%">
  </picture>
</p>

<p align="center">Claude Code, Codex and Antigravity build your project together, in a single window.</p>

<p align="center">
  <a href="../../releases"><strong>Download for Windows</strong></a>
  &nbsp;·&nbsp;
  <a href="#install">Install</a>
  &nbsp;·&nbsp;
  <a href="LISEZMOI.md">Français</a>
</p>

<br>

<p align="center">
  <a href="docs/visite/visite-en.mp4"><img src="docs/visite/visite-en.webp" alt="The 30-second tour of Cadran: the idea, the plan, the checks, the history, the terminals, the quotas and the other AIs." width="100%"></a>
</p>

<div align="center">
<details>
<summary><strong>Watch with sound</strong>, 30 seconds</summary>

https://github.com/user-attachments/assets/26bb00d3-16fa-49fc-a369-cfab0c9441dc

</details>
</div>

<br><br>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/visite/titre-canvas-en-sombre.svg">
    <img src="docs/visite/titre-canvas-en-clair.svg" alt="A lead splits it up. The team gets going." width="100%">
  </picture>
</p>

<p align="center">Write one sentence. The lead turns it into a plan, every step becomes a card, every card gets its AI.<br>The ones that can move at the same time start together.</p>

<p align="center"><img src="docs/visite/canvas.webp" alt="The Canvas: cards appear, turn blue while an AI works, then green." width="100%"></p>

<br><br>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/visite/titre-controle-en-sombre.svg">
    <img src="docs/visite/titre-controle-en-clair.svg" alt="One AI codes. Another checks." width="100%">
  </picture>
</p>

<p align="center">Missed something? The card turns red and goes back for a fix on its own.<br>Give your test command: it runs before anything is added to your project.</p>

<p align="center"><img src="docs/visite/controle.webp" alt="The “Carnet d’ordres” card goes to review, turns red, then green once fixed." width="100%"></p>

<br><br>

<table>
<tr>
<td width="50%" valign="top">
<p><img src="docs/visite/terminaux.webp" alt="A terminal where Claude writes, tests and fixes its code." width="100%"></p>
<h3>Step into every terminal</h3>
<p>Every AI works in its own copy of the project. Watch it work, write to it whenever you like.</p>
</td>
<td width="50%" valign="top">
<p><img src="docs/visite/historique.webp" alt="The history slider goes back, the cards return to their earlier state." width="100%"></p>
<h3>Replay it all</h3>
<p>Drag the slider and see your project at any moment. Don’t like a step? Undo its work.</p>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<p><img src="docs/visite/quotas.webp" alt="Three gauges fill up: Claude, Codex and Antigravity." width="100%"></p>
<h3>Keep an eye on your quotas</h3>
<p>One gauge per AI, and the time it resets. Quota empty? Another AI can take over the step.</p>
</td>
<td width="50%" valign="top">
<p><img src="docs/visite/ia.webp" alt="The “Connecter une autre IA” window, with DeepSeek then Ollama." width="100%"></p>
<h3>Add DeepSeek or a local AI</h3>
<p>DeepSeek, Ollama, Ollama Cloud or a compatible service. Your key is encrypted by Windows.</p>
</td>
</tr>
</table>

<br><br>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/visite/titre-grand-en-sombre.svg">
    <img src="docs/visite/titre-grand-en-clair.svg" alt="Even with 240 steps." width="100%">
  </picture>
</p>

<p align="center"><img src="docs/visite/grand.webp" alt="A very large plan scrolls by: dozens of green, blue and orange cards." width="100%"></p>

<br><br>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/visite/titre-depart-en-sombre.svg">
    <img src="docs/visite/titre-depart-en-clair.svg" alt="Your turn." width="100%">
  </picture>
</p>

## Install

1. **Get your PC ready**: Windows 10 or 11, and [Git](https://git-scm.com/downloads/win).
2. **Install at least one AI** and sign in: [Claude Code](https://code.claude.com/docs/en/setup), [Codex](https://learn.chatgpt.com/docs/codex/cli) or [Antigravity](https://antigravity.google/docs/cli/install). With two, they check each other.
3. **Install Cadran**: grab `Cadran-….exe` from the [releases](../../releases) and double-click.
4. **Start**: a folder, your sentence, **Démarrer**. The app speaks French for now.

<details>
<summary><strong>Rather build it yourself?</strong></summary>

<br>

You also need Node.js 24 and Go 1.27.

```bash
npm ci --ignore-scripts
npm run verifier
npm run installeur
```

`verifier` runs the tests. `installeur` creates `Cadran-….exe` in `sortie/installeur`.

</details>

<br>

<p align="center">
  Free and open source, under the <a href="LICENSE">MIT</a> license.<br>
  <sub>No Cadran account. Your history stays on your PC.<br>Independent project, not affiliated with Anthropic, OpenAI or Google.</sub>
</p>
