/** Noms des agents : courts, faciles à dire, jamais deux fois dans un projet. */
const NOMS = 'lynx raven koi onyx slate moth owl dusk fennec ibis orca cobra panda heron gecko bison mako vega nova lotus cedar flint ember pixel comet atlas indigo jade kiwi maple nimbus opal quartz rune sable tango umbra viper willow zephyr aster basil coral delta echo falcon'.split(' ')

export function nouveauNom(pris: ReadonlySet<string>): string {
  for (let tour = 1; ; tour++) {
    for (const n of NOMS) {
      const nom = `@${n}${tour === 1 ? '' : tour}`
      if (!pris.has(nom)) return nom
    }
  }
}
