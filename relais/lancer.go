package main

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

// Temps laissé à l'outil pour finir quand Windows ferme la console. Windows coupe lui-même après 5 s.
const graceFermeture = 2 * time.Second

func lancer(programme string, args []string, erreurs io.Writer) int {
	if !filepath.IsAbs(programme) {
		fmt.Fprintln(erreurs, "TDeck : le chemin complet du programme est nécessaire :", programme)
		return codeUsage
	}
	// Un .cmd ou .bat passerait par cmd.exe, qui interprète %, &, | et coupe les lignes de la consigne.
	if e := strings.ToLower(filepath.Ext(programme)); e == ".cmd" || e == ".bat" {
		fmt.Fprintln(erreurs, "TDeck : il faut le vrai programme (.exe), pas un raccourci", e+" :", programme)
		return codeUsage
	}
	// Sans groupe, on ne lance rien : mieux vaut un message clair que des programmes oubliés.
	if err := entrerDansLeGroupe(); err != nil {
		fmt.Fprintln(erreurs, "TDeck : groupe de programmes refusé par Windows :", err)
		return codeEchec
	}
	// Si l'app disparaît, ce relais ne sert plus à rien.
	surveillerParent(func() { os.Exit(codeEchec) })

	// Ctrl+C est pour l'outil : Windows le lui envoie directement, le relais l'ignore.
	ctrlC := make(chan os.Signal, 1)
	signal.Notify(ctrlC, os.Interrupt)
	go func() {
		for range ctrlC {
		}
	}()
	// Fermeture de la console, de la session ou du PC.
	fermeture := make(chan os.Signal, 1)
	signal.Notify(fermeture, syscall.SIGTERM)

	outil := exec.Command(programme, args...)
	outil.Stdin, outil.Stdout, outil.Stderr = os.Stdin, os.Stdout, os.Stderr
	if err := outil.Start(); err != nil {
		fmt.Fprintln(erreurs, "TDeck : lancement impossible :", err)
		if errors.Is(err, os.ErrNotExist) {
			return codeAbsent
		}
		return codeEchec
	}
	fini := make(chan error, 1)
	go func() { fini <- outil.Wait() }()

	var err error
	select {
	case err = <-fini:
	case <-fermeture:
		select {
		case err = <-fini:
		case <-time.After(graceFermeture):
			return codeEchec // la fin du relais ferme le groupe, donc l'outil
		}
	}
	if err == nil {
		return 0
	}
	var sortie *exec.ExitError
	if errors.As(err, &sortie) {
		return sortie.ExitCode()
	}
	fmt.Fprintln(erreurs, "TDeck : l'outil s'est arrêté sans code :", err)
	return codeEchec
}
