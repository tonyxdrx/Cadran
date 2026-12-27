package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"os/signal"
)

// ouvrir lance un outil seul, dans sa propre fenêtre de commande : se connecter, approuver les alertes.
// La commande arrive par l'environnement : elle contient des guillemets que « start » abîmerait.
func ouvrir(entree io.Reader, erreurs io.Writer, env func(string) string) int {
	var commande []string
	if err := json.Unmarshal([]byte(env("TDECK_OUVRIR")), &commande); err != nil || len(commande) == 0 {
		return usage(erreurs)
	}
	_ = os.Unsetenv("TDECK_OUVRIR")
	signal.Ignore(os.Interrupt)
	outil := exec.Command(commande[0], commande[1:]...)
	outil.Stdin, outil.Stdout, outil.Stderr = os.Stdin, os.Stdout, os.Stderr
	if err := outil.Run(); err != nil {
		fmt.Fprintln(erreurs, "\nTDeck :", err, "\nAppuie sur Entrée pour fermer.")
		_, _ = bufio.NewReader(entree).ReadString('\n')
		return codeEchec
	}
	return 0
}
