// relais.exe : le seul programme que TDeck place entre lui et les outils.
//
//	relais lancer <programme.exe> [arguments...]
//	    Lance un outil dans un groupe Windows. Quand le relais s'arrête, pour
//	    n'importe quelle raison, tout ce que l'outil a lancé s'arrête aussi.
//
//	relais alerte <outil> [--attente SECONDES] [--defaut TEXTE]
//	    Lit une alerte sur l'entrée, l'envoie à l'app, écrit sa réponse.
//	    Hors de TDeck (sans TDECK_FENETRE), ne fait rien.
//
//	relais mcp
//	    Donne les outils de l'app à un outil qui ne sait parler qu'à un programme.
//
//	relais ouvrir
//	    Lance l'outil décrit par TDECK_OUVRIR dans la fenêtre de commande courante.
//
//	relais version
//
// Une alerte ne doit JAMAIS gêner un outil : « alerte » finit toujours par le code 0.
// Le code 2, celui d'un programme Go qui échoue, voudrait dire « refusé » pour les outils.
package main

import (
	"fmt"
	"io"
	"os"
)

const version = "3"

// Codes de sortie propres à « lancer », choisis hors des codes courants des outils.
const (
	codeUsage  = 64
	codeEchec  = 125
	codeAbsent = 127
)

func main() { os.Exit(executer(os.Args[1:], os.Stdin, os.Stdout, os.Stderr)) }

func executer(args []string, entree io.Reader, sortie, erreurs io.Writer) int {
	if len(args) == 0 {
		return usage(erreurs)
	}
	switch args[0] {
	case "version":
		fmt.Fprintln(sortie, version)
		return 0
	case "alerte":
		alerte(args[1:], entree, sortie, os.Getenv)
		return 0
	case "mcp":
		mcp(entree, sortie, os.Getenv)
		return 0
	case "ouvrir":
		return ouvrir(entree, erreurs, os.Getenv)
	case "lancer":
		if len(args) < 2 {
			return usage(erreurs)
		}
		return lancer(args[1], args[2:], erreurs)
	}
	return usage(erreurs)
}

func usage(erreurs io.Writer) int {
	fmt.Fprintln(erreurs, "TDeck : usage : relais lancer <programme.exe> [arguments] | relais alerte <outil> | relais mcp | relais version")
	return codeUsage
}
