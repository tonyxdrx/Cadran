/** Deux étapes prévoient-elles de toucher les mêmes fichiers ? */
const net = (z: string): string => z.replaceAll('\\', '/').replace(/^\.?\/+/, '').replace(/\/?\*+$/, '').replace(/\/+$/, '').toLowerCase()

export function zonesCommunes(a: readonly string[], b: readonly string[]): string[] {
  return a.filter((x) => b.some((y) => contient(net(x), net(y)) || contient(net(y), net(x))))
}
/** Fichiers modifiés hors de la zone annoncée. Sans zone annoncée, rien à signaler. */
export function horsZone(fichiers: readonly string[], zone: readonly string[]): string[] {
  return zone.length === 0 ? [] : fichiers.filter((f) => !zone.some((z) => contient(net(z), net(f))))
}
const contient = (dossier: string, fichier: string): boolean => dossier === '' || fichier === dossier || fichier.startsWith(dossier + '/')
